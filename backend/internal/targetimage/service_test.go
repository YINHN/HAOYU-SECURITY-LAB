package targetimage

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/runtime"
)

type stubRuntime struct {
	runtime.Runtime
	mu       sync.Mutex
	statuses map[string]runtime.ImageStatus
	builds   []string
	block    chan struct{}
	logLines int
}

func (s *stubRuntime) ImageStatus(_ context.Context, image string) (runtime.ImageStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if status, ok := s.statuses[image]; ok {
		return status, nil
	}
	return runtime.ImageStatus{Ref: image, State: "missing"}, nil
}

func (s *stubRuntime) BuildImage(ctx context.Context, image, _ string, logf func(string)) error {
	if s.block != nil {
		select {
		case <-s.block:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	for i := 0; i < s.logLines; i++ {
		logf("line " + image)
	}
	s.mu.Lock()
	s.builds = append(s.builds, image)
	s.statuses[image] = runtime.ImageStatus{Ref: image, State: "ready", Present: true, ImageID: "sha256:test"}
	s.mu.Unlock()
	return nil
}

func (s *stubRuntime) LoadImage(context.Context, io.Reader) ([]string, error) {
	return []string{"hysl/target-a:1.0.0"}, nil
}

func newTestService(t *testing.T, rt runtime.Runtime) (*Service, string) {
	t.Helper()
	root := t.TempDir()
	writeCatalog(t, root, "hysl/target-a:1.0.0\tscenes/foo/images/a", "hysl/target-b:1.0.0\tscenes/foo/images/b")
	for _, name := range []string{"a", "b"} {
		dir := filepath.Join(root, "scenes", "foo", "images", name)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "Dockerfile"), []byte("FROM scratch\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	service := New(rt, Options{
		SourceDir: root, BuildTimeout: time.Minute, LogTailLines: 5,
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	service.Start(ctx)
	return service, root
}

func waitJob(t *testing.T, service *Service, id uuid.UUID) Job {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		job, ok := service.Job(id)
		if !ok {
			t.Fatalf("任务 %s 不存在", id)
		}
		if job.Status == JobSucceeded || job.Status == JobFailed {
			return job
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("任务 %s 未在超时内结束", id)
	return Job{}
}

func TestBuildQueuesOnlyMissingImages(t *testing.T) {
	rt := &stubRuntime{statuses: map[string]runtime.ImageStatus{
		"hysl/target-b:1.0.0": {Ref: "hysl/target-b:1.0.0", State: "ready", Present: true},
	}, logLines: 8}
	service, _ := newTestService(t, rt)

	job, images, err := service.Build(context.Background(), "admin", BuildRequest{SceneKeys: []string{"foo"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(job.Images) != 1 || job.Images[0] != "hysl/target-a:1.0.0" {
		t.Fatalf("应只构建缺失镜像，实际 %v", job.Images)
	}
	if len(images) != 2 {
		t.Fatalf("应返回所选镜像状态，实际 %d", len(images))
	}
	finished := waitJob(t, service, job.ID)
	if finished.Status != JobSucceeded || finished.ExitCode == nil || *finished.ExitCode != 0 {
		t.Fatalf("构建任务状态异常: %+v", finished)
	}
	if len(finished.Logs) > 5 {
		t.Fatalf("日志应只保留尾部 5 行，实际 %d", len(finished.Logs))
	}
	rt.mu.Lock()
	defer rt.mu.Unlock()
	if len(rt.builds) != 1 || rt.builds[0] != "hysl/target-a:1.0.0" {
		t.Fatalf("构建调用异常: %v", rt.builds)
	}
}

func TestBuildReturnsBusyForDuplicateImage(t *testing.T) {
	rt := &stubRuntime{statuses: map[string]runtime.ImageStatus{}, block: make(chan struct{})}
	service, _ := newTestService(t, rt)

	first, _, err := service.Build(context.Background(), "admin", BuildRequest{Images: []string{"hysl/target-a:1.0.0"}})
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = service.Build(context.Background(), "admin", BuildRequest{Images: []string{"hysl/target-a:1.0.0"}})
	var busy *BusyError
	if !errors.As(err, &busy) {
		t.Fatalf("重复构建应返回 BusyError，实际 %v", err)
	}
	if busy.Job.ID != first.ID {
		t.Fatalf("BusyError 应带正在执行的任务，实际 %s", busy.Job.ID)
	}
	close(rt.block)
	waitJob(t, service, first.ID)
}

func TestBuildAllReadyReturnsNothingToBuild(t *testing.T) {
	rt := &stubRuntime{statuses: map[string]runtime.ImageStatus{
		"hysl/target-a:1.0.0": {Ref: "hysl/target-a:1.0.0", State: "ready", Present: true},
		"hysl/target-b:1.0.0": {Ref: "hysl/target-b:1.0.0", State: "ready", Present: true},
	}}
	service, _ := newTestService(t, rt)
	_, _, err := service.Build(context.Background(), "admin", BuildRequest{SceneKeys: []string{"foo"}})
	if !errors.Is(err, ErrNothingToBuild) {
		t.Fatalf("全部就绪时应返回 ErrNothingToBuild，实际 %v", err)
	}
}

func TestBuildRejectsMissingContext(t *testing.T) {
	rt := &stubRuntime{statuses: map[string]runtime.ImageStatus{}}
	service, root := newTestService(t, rt)
	if err := os.RemoveAll(filepath.Join(root, "scenes", "foo", "images", "a")); err != nil {
		t.Fatal(err)
	}
	_, _, err := service.Build(context.Background(), "admin", BuildRequest{Images: []string{"hysl/target-a:1.0.0"}})
	if err == nil || !strings.Contains(err.Error(), "构建上下文不存在") {
		t.Fatalf("缺少构建上下文应明确报错，实际 %v", err)
	}
}

func TestImportAttachesCatalogScene(t *testing.T) {
	rt := &stubRuntime{statuses: map[string]runtime.ImageStatus{
		"hysl/target-a:1.0.0": {Ref: "hysl/target-a:1.0.0", State: "ready", Present: true, ImageID: "sha256:abc"},
	}}
	service, _ := newTestService(t, rt)
	images, err := service.Import(context.Background(), strings.NewReader("tar"))
	if err != nil {
		t.Fatal(err)
	}
	if len(images) != 1 || images[0].SceneKey != "foo" || images[0].Tag != "1.0.0" || images[0].ImageID != "sha256:abc" {
		t.Fatalf("导入结果异常: %+v", images)
	}
}

func TestListReturnsFlatImagesWithStatus(t *testing.T) {
	rt := &stubRuntime{statuses: map[string]runtime.ImageStatus{
		"hysl/target-a:1.0.0": {Ref: "hysl/target-a:1.0.0", State: "ready", Present: true, Size: 1024, CheckedAt: time.Now().UTC()},
	}}
	service, _ := newTestService(t, rt)
	images, err := service.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(images) != 2 {
		t.Fatalf("镜像数量异常: %+v", images)
	}
	if images[0].ID != "hysl/target-a:1.0.0" || images[0].SceneKey != "foo" ||
		images[0].Status != "ready" || images[0].SizeBytes != 1024 {
		t.Fatalf("镜像状态异常: %+v", images[0])
	}
}
