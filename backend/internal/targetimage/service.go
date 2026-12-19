package targetimage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/runtime"
)

const (
	JobQueued    = "queued"
	JobRunning   = "running"
	JobSucceeded = "succeeded"
	JobFailed    = "failed"

	maxStoredLogLines = 2000
)

// ErrNothingToBuild 表示所选镜像都已就绪。
var ErrNothingToBuild = errors.New("没有需要构建的缺失镜像")

// BusyError 表示相同镜像已有构建任务在执行。
type BusyError struct {
	Job   Job
	Image string
}

func (e *BusyError) Error() string {
	return fmt.Sprintf("镜像 %s 正在构建中（任务 %s）", e.Image, e.Job.ID)
}

// Image 是管理端展示的靶标镜像视图。
type Image struct {
	ID           string    `json:"id"`
	SceneKey     string    `json:"sceneKey"`
	SceneName    string    `json:"sceneName"`
	SceneVersion string    `json:"sceneVersion"`
	TargetKey    string    `json:"targetKey"`
	TargetName   string    `json:"targetName"`
	Image        string    `json:"image"`
	Name         string    `json:"name"`
	Tag          string    `json:"tag"`
	Reference    string    `json:"reference"`
	Status       string    `json:"status"`
	SizeBytes    int64     `json:"sizeBytes"`
	ImageID      string    `json:"imageId"`
	UpdatedAt    time.Time `json:"updatedAt"`
	Message      string    `json:"message,omitempty"`
	Context      string    `json:"context,omitempty"`
	Buildable    bool      `json:"buildable"`
	Present      bool      `json:"present"`
}

// BuildRequest 指定要构建的场景或镜像；两者都为空时构建全部缺失镜像。
type BuildRequest struct {
	SceneKeys []string
	Images    []string
}

// Job 是串行构建队列中的任务视图。
type Job struct {
	ID         uuid.UUID  `json:"id"`
	Kind       string     `json:"kind"`
	Status     string     `json:"status"`
	SceneKeys  []string   `json:"sceneKeys"`
	Images     []string   `json:"images"`
	Total      int        `json:"total"`
	Completed  int        `json:"completed"`
	Current    string     `json:"current,omitempty"`
	ExitCode   *int       `json:"exitCode,omitempty"`
	Error      string     `json:"error,omitempty"`
	CreatedBy  string     `json:"createdBy,omitempty"`
	CreatedAt  time.Time  `json:"createdAt"`
	StartedAt  *time.Time `json:"startedAt,omitempty"`
	FinishedAt *time.Time `json:"finishedAt,omitempty"`
	Logs       []string   `json:"logs"`

	targets []CatalogEntry
}

// AuditFunc 记录镜像管理动作；构建完成等后台动作由服务端以 system 主体写入。
type AuditFunc func(ctx context.Context, action, resourceID, result string, detail map[string]any)

// Options 是镜像管理服务配置。
type Options struct {
	SourceDir    string
	BuildTimeout time.Duration
	LogTailLines int
	Logger       *slog.Logger
	Audit        AuditFunc
}

// Service 提供镜像目录、构建队列与导入能力。
type Service struct {
	rt           runtime.Runtime
	sourceDir    string
	buildTimeout time.Duration
	logTail      int
	log          *slog.Logger
	audit        AuditFunc

	queue     chan *Job
	startOnce sync.Once

	mu     sync.Mutex
	jobs   map[uuid.UUID]*Job
	active map[string]uuid.UUID
}

// New 构造镜像管理服务。
func New(rt runtime.Runtime, opts Options) *Service {
	if opts.BuildTimeout <= 0 {
		opts.BuildTimeout = 30 * time.Minute
	}
	if opts.LogTailLines <= 0 {
		opts.LogTailLines = 200
	}
	if opts.Logger == nil {
		opts.Logger = slog.Default()
	}
	return &Service{
		rt: rt, sourceDir: opts.SourceDir, buildTimeout: opts.BuildTimeout,
		logTail: opts.LogTailLines, log: opts.Logger, audit: opts.Audit,
		queue: make(chan *Job, 32), jobs: map[uuid.UUID]*Job{}, active: map[string]uuid.UUID{},
	}
}

// Start 启动单个串行构建 worker。
func (s *Service) Start(ctx context.Context) {
	s.startOnce.Do(func() { go s.worker(ctx) })
}

// List 返回镜像清单与实时状态；构建中的镜像状态为 building。
func (s *Service) List(ctx context.Context) ([]Image, error) {
	entries, err := LoadCatalog(s.sourceDir)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	active := make(map[string]struct{}, len(s.active))
	for image := range s.active {
		active[image] = struct{}{}
	}
	s.mu.Unlock()

	images := make([]Image, 0, len(entries))
	for _, entry := range entries {
		status, statusErr := s.rt.ImageStatus(ctx, entry.Image)
		if statusErr != nil {
			status = runtime.ImageStatus{Ref: entry.Image, State: "error", Message: statusErr.Error()}
		}
		_, building := active[entry.Image]
		images = append(images, imageFromEntry(entry, status, building))
	}
	return images, nil
}

// Build 将缺失镜像加入串行构建队列；相同镜像构建中返回 BusyError。
func (s *Service) Build(ctx context.Context, actor string, req BuildRequest) (Job, []Image, error) {
	entries, err := LoadCatalog(s.sourceDir)
	if err != nil {
		return Job{}, nil, err
	}
	selected, err := selectEntries(entries, req)
	if err != nil {
		return Job{}, nil, err
	}
	buildable := make([]CatalogEntry, 0, len(selected))
	for _, entry := range selected {
		if entry.Context == "" {
			continue
		}
		buildable = append(buildable, entry)
	}
	if len(buildable) == 0 {
		return Job{}, nil, fmt.Errorf("所选镜像没有可用的构建上下文（scenes/images/images.txt 未声明）")
	}
	selected = buildable

	images := make([]Image, 0, len(selected))
	missing := make([]CatalogEntry, 0, len(selected))
	for _, entry := range selected {
		status, statusErr := s.rt.ImageStatus(ctx, entry.Image)
		if statusErr != nil {
			return Job{}, images, fmt.Errorf("查询镜像 %s 状态失败: %w", entry.Image, statusErr)
		}
		image := imageFromEntry(entry, status, false)
		images = append(images, image)
		if status.Present && status.State == "ready" {
			continue
		}
		if status.State == "unavailable" {
			return Job{}, images, fmt.Errorf("%w: 无法构建镜像 %s: %s", runtime.ErrDisabled, entry.Image, status.Message)
		}
		missing = append(missing, entry)
	}
	if err := s.validateContexts(missing); err != nil {
		return Job{}, images, err
	}
	if len(missing) == 0 {
		return Job{}, images, ErrNothingToBuild
	}

	s.mu.Lock()
	for _, entry := range missing {
		if id, ok := s.active[entry.Image]; ok {
			job := s.snapshotLocked(s.jobs[id])
			s.mu.Unlock()
			return Job{}, images, &BusyError{Job: job, Image: entry.Image}
		}
	}
	job := &Job{
		ID: uuid.New(), Kind: "build", Status: JobQueued, SceneKeys: uniqueSceneKeys(missing),
		Images: make([]string, 0, len(missing)), Total: len(missing),
		CreatedBy: actor, CreatedAt: time.Now().UTC(), Logs: []string{},
		targets: missing,
	}
	for _, entry := range missing {
		job.Images = append(job.Images, entry.Image)
		s.active[entry.Image] = job.ID
	}
	s.jobs[job.ID] = job
	s.mu.Unlock()

	select {
	case s.queue <- job:
		s.mu.Lock()
		snapshot := s.snapshotLocked(job)
		s.mu.Unlock()
		return snapshot, images, nil
	default:
		s.finishLocked(job.ID, 1, "构建队列已满，请稍后重试", job.targets)
		return Job{}, images, fmt.Errorf("构建队列已满，请稍后重试")
	}
}

// Import 流式导入镜像 tar（支持 gzip），返回导入的镜像与标签。
func (s *Service) Import(ctx context.Context, body io.Reader) ([]Image, error) {
	refs, err := s.rt.LoadImage(ctx, body)
	if err != nil {
		return nil, err
	}
	if len(refs) == 0 {
		return nil, fmt.Errorf("未从镜像包中识别到镜像，请确认上传的是 docker save 生成的 tar/tar.gz")
	}
	catalog, _ := LoadCatalog(s.sourceDir)
	byRef := make(map[string]CatalogEntry, len(catalog))
	for _, entry := range catalog {
		byRef[entry.Image] = entry
	}
	images := make([]Image, 0, len(refs))
	for _, ref := range refs {
		status, statusErr := s.rt.ImageStatus(ctx, ref)
		if statusErr != nil {
			status = runtime.ImageStatus{Ref: ref, State: "error", Message: statusErr.Error()}
		}
		entry, ok := byRef[ref]
		if !ok {
			name, tag := splitImage(ref)
			entry = CatalogEntry{Image: ref, Name: name, Tag: tag}
		}
		images = append(images, imageFromEntry(entry, status, false))
	}
	return images, nil
}

// Job 返回任务快照，日志保留尾部 N 行。
func (s *Service) Job(id uuid.UUID) (Job, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	job, ok := s.jobs[id]
	if !ok {
		return Job{}, false
	}
	return s.snapshotLocked(job), true
}

func (s *Service) snapshotLocked(job *Job) Job {
	if job == nil {
		return Job{}
	}
	return snapshotJob(job, s.logTail)
}

func snapshotJob(job *Job, tail int) Job {
	if job == nil {
		return Job{}
	}
	out := *job
	out.Images = append([]string(nil), job.Images...)
	out.SceneKeys = append([]string(nil), job.SceneKeys...)
	out.targets = nil
	logs := job.Logs
	if tail > 0 && len(logs) > tail {
		logs = logs[len(logs)-tail:]
	}
	out.Logs = append([]string(nil), logs...)
	if job.ExitCode != nil {
		code := *job.ExitCode
		out.ExitCode = &code
	}
	if job.StartedAt != nil {
		started := *job.StartedAt
		out.StartedAt = &started
	}
	if job.FinishedAt != nil {
		finished := *job.FinishedAt
		out.FinishedAt = &finished
	}
	return out
}

func (s *Service) worker(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case job := <-s.queue:
			s.run(ctx, job)
		}
	}
}

func (s *Service) run(parent context.Context, job *Job) {
	started := time.Now().UTC()
	s.mu.Lock()
	job.Status = JobRunning
	job.StartedAt = &started
	targets := append([]CatalogEntry(nil), job.targets...)
	s.mu.Unlock()
	s.appendLog(job.ID, fmt.Sprintf("开始构建 %d 个镜像", len(targets)))
	if s.audit != nil {
		s.audit(context.Background(), "target_image.build_started", job.ID.String(), "success", map[string]any{
			"images": job.Images,
		})
	}

	failure := ""
	for index, target := range targets {
		s.mu.Lock()
		job.Current = target.Image
		s.mu.Unlock()

		s.appendLog(job.ID, fmt.Sprintf("=== [%d/%d] %s ===", index+1, len(targets), target.Image))
		ctx, cancel := context.WithTimeout(parent, s.buildTimeout)
		contextDir := filepath.Join(s.sourceDir, filepath.FromSlash(target.Context))
		err := s.rt.BuildImage(ctx, target.Image, contextDir, func(line string) { s.appendLog(job.ID, line) })
		cancel()
		if err != nil {
			failure = fmt.Sprintf("%s: %v", target.Image, err)
			s.appendLog(job.ID, "构建失败: "+err.Error())
		} else {
			s.appendLog(job.ID, "构建完成: "+target.Image)
		}
		s.mu.Lock()
		job.Completed = index + 1
		s.mu.Unlock()
	}

	exitCode := 0
	if failure != "" {
		exitCode = 1
	}
	s.finishLocked(job.ID, exitCode, failure, targets)

	result := "success"
	if failure != "" {
		result = "failure"
	}
	if s.audit != nil {
		s.audit(context.Background(), "target_image.build_finished", job.ID.String(), result, map[string]any{
			"images": job.Images, "exitCode": exitCode, "error": failure, "durationSec": int(time.Since(started).Seconds()),
		})
	}
}

func (s *Service) finishLocked(id uuid.UUID, exitCode int, failure string, targets []CatalogEntry) {
	finished := time.Now().UTC()
	s.mu.Lock()
	defer s.mu.Unlock()
	job, ok := s.jobs[id]
	if !ok {
		return
	}
	if failure == "" {
		job.Status = JobSucceeded
	} else {
		job.Status = JobFailed
	}
	job.ExitCode = &exitCode
	job.FinishedAt = &finished
	job.Error = failure
	job.Current = ""
	for _, target := range targets {
		if s.active[target.Image] == id {
			delete(s.active, target.Image)
		}
	}
	s.appendLogLocked(job, fmt.Sprintf("任务结束：状态 %s，退出码 %d", job.Status, exitCode))
}

func (s *Service) appendLog(id uuid.UUID, line string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	job, ok := s.jobs[id]
	if !ok {
		return
	}
	s.appendLogLocked(job, line)
}

func (s *Service) appendLogLocked(job *Job, line string) {
	line = strings.TrimRight(line, "\r")
	if line == "" {
		return
	}
	job.Logs = append(job.Logs, line)
	if len(job.Logs) > maxStoredLogLines {
		job.Logs = job.Logs[len(job.Logs)-maxStoredLogLines:]
	}
}

func (s *Service) validateContexts(entries []CatalogEntry) error {
	for _, entry := range entries {
		dir := filepath.Join(s.sourceDir, filepath.FromSlash(entry.Context))
		info, err := os.Stat(dir)
		if err != nil || !info.IsDir() {
			return fmt.Errorf("构建上下文不存在：%s（镜像 %s）；请检查源码目录 %s 与 scenes/images/images.txt", dir, entry.Image, s.sourceDir)
		}
		if info, err := os.Stat(filepath.Join(dir, "Dockerfile")); err != nil || info.IsDir() {
			return fmt.Errorf("构建上下文缺少 Dockerfile：%s（镜像 %s）", dir, entry.Image)
		}
	}
	return nil
}

func uniqueSceneKeys(entries []CatalogEntry) []string {
	seen := map[string]struct{}{}
	keys := make([]string, 0, 4)
	for _, entry := range entries {
		if entry.SceneKey == "" {
			continue
		}
		if _, ok := seen[entry.SceneKey]; ok {
			continue
		}
		seen[entry.SceneKey] = struct{}{}
		keys = append(keys, entry.SceneKey)
	}
	return keys
}

func selectEntries(entries []CatalogEntry, req BuildRequest) ([]CatalogEntry, error) {
	sceneSet := make(map[string]struct{}, len(req.SceneKeys))
	for _, key := range req.SceneKeys {
		if key = strings.TrimSpace(key); key != "" {
			sceneSet[key] = struct{}{}
		}
	}
	imageSet := make(map[string]struct{}, len(req.Images))
	for _, image := range req.Images {
		if image = strings.TrimSpace(image); image != "" {
			imageSet[image] = struct{}{}
		}
	}
	if len(sceneSet) == 0 && len(imageSet) == 0 {
		return entries, nil
	}
	selected := make([]CatalogEntry, 0, len(entries))
	foundScenes := make(map[string]struct{}, len(sceneSet))
	foundImages := make(map[string]struct{}, len(imageSet))
	for _, entry := range entries {
		if len(sceneSet) > 0 {
			if _, ok := sceneSet[entry.SceneKey]; !ok {
				continue
			}
			foundScenes[entry.SceneKey] = struct{}{}
		}
		if len(imageSet) > 0 {
			if _, ok := imageSet[entry.Image]; !ok {
				continue
			}
			foundImages[entry.Image] = struct{}{}
		}
		selected = append(selected, entry)
	}
	for key := range sceneSet {
		if _, ok := foundScenes[key]; !ok {
			return nil, fmt.Errorf("场景 %s 没有声明靶标镜像", key)
		}
	}
	for image := range imageSet {
		if _, ok := foundImages[image]; !ok {
			return nil, fmt.Errorf("镜像 %s 不在镜像清单中", image)
		}
	}
	if len(selected) == 0 {
		return nil, fmt.Errorf("没有找到匹配的靶标镜像")
	}
	return selected, nil
}

func imageFromEntry(entry CatalogEntry, status runtime.ImageStatus, building bool) Image {
	state := status.State
	switch state {
	case "ready", "missing":
	case "unavailable", "error":
		state = "failed"
	default:
		if state == "" {
			state = "failed"
		}
	}
	if building {
		state = "building"
	}
	updatedAt := status.CheckedAt
	if updatedAt.IsZero() {
		updatedAt = time.Now().UTC()
	}
	return Image{
		ID: entry.Image, SceneKey: entry.SceneKey, SceneName: entry.SceneName,
		SceneVersion: entry.SceneVersion, TargetKey: entry.TargetKey, TargetName: entry.TargetName,
		Image: entry.Image, Name: entry.Name, Tag: entry.Tag, Reference: entry.Image,
		Status: state, SizeBytes: status.Size, ImageID: status.ImageID, UpdatedAt: updatedAt,
		Message: status.Message, Context: entry.Context, Buildable: entry.Context != "",
		Present: status.Present,
	}
}
