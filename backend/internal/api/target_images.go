package api

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"hash"
	"io"
	"mime"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/runtime"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/targetimage"
)

// handleListTargetImages 返回靶标镜像清单与就绪状态。
func (a *API) handleListTargetImages(w http.ResponseWriter, r *http.Request) {
	images, err := a.targetImages.List(r.Context())
	if err != nil {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeImageInvalid, "%s", err.Error()))
		return
	}
	sceneFilter := strings.TrimSpace(r.URL.Query().Get("sceneKey"))
	statusFilter := strings.TrimSpace(r.URL.Query().Get("status"))
	filtered := make([]targetimage.Image, 0, len(images))
	summary := map[string]int{"ready": 0, "missing": 0, "building": 0, "failed": 0}
	for _, image := range images {
		if sceneFilter != "" && image.SceneKey != sceneFilter {
			continue
		}
		if statusFilter != "" && image.Status != statusFilter {
			continue
		}
		filtered = append(filtered, image)
		summary[image.Status]++
	}
	principal := a.principal(r)
	a.audit(r, &principal, "target_image.list", "target_image", "catalog", "success", map[string]any{
		"total": len(filtered), "ready": summary["ready"], "missing": summary["missing"],
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"images": filtered, "total": len(filtered), "summary": summary,
		"sourceDir": a.cfg.TargetImage.SourceDir,
	})
}

// handleBuildTargetImages 将缺失镜像加入串行构建队列。
func (a *API) handleBuildTargetImages(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	var body struct {
		SceneKeys []string `json:"sceneKeys"`
		SceneKey  string   `json:"sceneKey"`
		Scene     string   `json:"scene"`
		ImageIDs  []string `json:"imageIds"`
		Image     string   `json:"image"`
		Images    []string `json:"images"`
	}
	if err := httpx.DecodeJSON(w, r, &body, 64<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	sceneKeys := append([]string(nil), body.SceneKeys...)
	if key := strings.TrimSpace(body.SceneKey); key != "" {
		sceneKeys = append(sceneKeys, key)
	}
	if key := strings.TrimSpace(body.Scene); key != "" {
		sceneKeys = append(sceneKeys, key)
	}
	images := append([]string(nil), body.ImageIDs...)
	images = append(images, body.Images...)
	if image := strings.TrimSpace(body.Image); image != "" {
		images = append(images, image)
	}
	job, imagesStatus, err := a.targetImages.Build(r.Context(), principal.Username, targetimage.BuildRequest{
		SceneKeys: sceneKeys, Images: images,
	})
	if err != nil {
		if errors.Is(err, targetimage.ErrNothingToBuild) {
			a.audit(r, &principal, "target_image.build", "target_image", "all-ready", "success", map[string]any{
				"sceneKeys": sceneKeys, "skipped": true, "images": len(imagesStatus),
			})
			now := time.Now().UTC()
			job := targetimage.Job{
				ID: uuid.New(), Kind: "build", Status: targetimage.JobSucceeded,
				SceneKeys: sceneKeys, Images: []string{}, Total: 0, Completed: 0,
				CreatedAt: now, StartedAt: &now, FinishedAt: &now,
				Logs: []string{"所选镜像均已就绪，无需构建"},
			}
			httpx.Write(w, r, http.StatusOK, map[string]any{
				"job": targetImageJobView(job), "skipped": true, "images": imagesStatus,
				"message": "所选镜像均已就绪，无需构建",
			})
			return
		}
		var busy *targetimage.BusyError
		if errors.As(err, &busy) {
			a.audit(r, &principal, "target_image.build", "target_image", busy.Image, "failure", map[string]any{
				"error": err.Error(), "jobId": busy.Job.ID,
			})
			httpx.WriteError(w, r, httpx.New(httpx.CodeImageBusy, map[string]any{
				"job": targetImageJobView(busy.Job), "image": busy.Image,
			}))
			return
		}
		a.audit(r, &principal, "target_image.build", "target_image", "rejected", "failure", map[string]any{
			"error": err.Error(), "sceneKeys": sceneKeys, "images": images,
		})
		code := httpx.CodeImageInvalid
		if errors.Is(err, runtime.ErrDisabled) {
			code = httpx.CodeRuntimeUnavail
		}
		httpx.WriteError(w, r, httpx.Newf(code, "%s", err.Error()))
		return
	}
	a.audit(r, &principal, "target_image.build", "target_image", job.ID.String(), "success", map[string]any{
		"sceneKeys": job.SceneKeys, "images": job.Images, "jobId": job.ID,
	})
	httpx.Write(w, r, http.StatusAccepted, map[string]any{"job": targetImageJobView(job)})
}

// handleImportTargetImages 流式接收镜像 tar（支持 gzip）并导入本地运行时。
func (a *API) handleImportTargetImages(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	limit := a.cfg.TargetImage.MaxImportBytes
	if limit <= 0 {
		limit = 4 << 30
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)

	filename := "stdin.tar"
	var reader io.Reader = r.Body
	var part io.Closer
	mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if strings.HasPrefix(mediaType, "multipart/") {
		multipartReader, err := r.MultipartReader()
		if err != nil {
			httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "解析上传内容失败: %v", err))
			return
		}
		for {
			next, err := multipartReader.NextPart()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				a.writeImageImportError(w, r, err)
				return
			}
			name := next.FormName()
			if name != "file" && name != "image" && name != "package" {
				_ = next.Close()
				continue
			}
			if next.FileName() != "" {
				filename = next.FileName()
			}
			reader, part = next, next
			break
		}
		if part == nil {
			httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "缺少 package 镜像文件字段"))
			return
		}
		defer func() { _ = part.Close() }()
	}

	counter := newHashingReader(reader)
	images, err := a.targetImages.Import(r.Context(), counter)
	if err != nil {
		a.audit(r, &principal, "target_image.import", "target_image", filename, "failure", map[string]any{
			"error": err.Error(), "bytes": counter.bytes,
		})
		a.writeImageImportError(w, r, err)
		return
	}
	refs := make([]string, 0, len(images))
	for _, image := range images {
		refs = append(refs, image.Reference)
	}
	result := map[string]any{
		"filename": filename, "sha256": counter.sum(), "sizeBytes": counter.bytes,
		"imported": len(images), "skipped": 0, "images": refs,
		"message": fmt.Sprintf("已导入 %d 个镜像", len(images)),
	}
	a.audit(r, &principal, "target_image.import", "target_image", filename, "success", result)
	httpx.Write(w, r, http.StatusOK, map[string]any{"import": result})
}

func (a *API) writeImageImportError(w http.ResponseWriter, r *http.Request, err error) {
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodePayloadTooLarge, "镜像文件超过限制 %d 字节", tooLarge.Limit))
		return
	}
	if errors.Is(err, runtime.ErrDisabled) {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeRuntimeUnavail, "%s", err.Error()))
		return
	}
	httpx.WriteError(w, r, httpx.Newf(httpx.CodeImageFailed, "%s", err.Error()))
}

// handleTargetImageJob 返回构建任务进度与最近日志。
func (a *API) handleTargetImageJob(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(pathParam(r, "id"))
	if err != nil {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "任务 ID 不是合法 UUID"))
		return
	}
	job, ok := a.targetImages.Job(id)
	if !ok {
		httpx.WriteError(w, r, httpx.New(httpx.CodeNotFound, map[string]string{"jobId": id.String()}))
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"job": targetImageJobView(job)})
}

func targetImageJobView(job targetimage.Job) map[string]any {
	progress := 0
	if job.Total > 0 {
		progress = job.Completed * 100 / job.Total
	}
	if job.Status == targetimage.JobSucceeded {
		progress = 100
	}
	elapsed := int64(0)
	if job.StartedAt != nil {
		end := time.Now()
		if job.FinishedAt != nil {
			end = *job.FinishedAt
		}
		elapsed = end.Sub(*job.StartedAt).Milliseconds()
	}
	message := ""
	switch job.Status {
	case targetimage.JobQueued:
		message = "等待执行"
	case targetimage.JobRunning:
		message = "正在构建 " + job.Current
	case targetimage.JobSucceeded:
		message = "镜像构建完成"
	case targetimage.JobFailed:
		message = job.Error
	}
	sceneKeys := job.SceneKeys
	if sceneKeys == nil {
		sceneKeys = []string{}
	}
	imageIDs := job.Images
	if imageIDs == nil {
		imageIDs = []string{}
	}
	logs := job.Logs
	if logs == nil {
		logs = []string{}
	}
	return map[string]any{
		"id": job.ID, "status": job.Status, "progress": progress,
		"sceneKeys": sceneKeys, "imageIds": imageIDs,
		"submittedAt": job.CreatedAt, "startedAt": job.StartedAt, "finishedAt": job.FinishedAt,
		"elapsedMs": elapsed, "logs": logs, "message": message,
		"total": job.Total, "completed": job.Completed, "current": job.Current,
		"exitCode": job.ExitCode, "error": job.Error,
	}
}

type hashingReader struct {
	reader io.Reader
	bytes  int64
	hash   hash.Hash
}

func newHashingReader(reader io.Reader) *hashingReader {
	return &hashingReader{reader: reader, hash: sha256.New()}
}

func (c *hashingReader) Read(p []byte) (int, error) {
	n, err := c.reader.Read(p)
	if n > 0 {
		c.bytes += int64(n)
		_, _ = c.hash.Write(p[:n])
	}
	return n, err
}

func (c *hashingReader) sum() string {
	return hex.EncodeToString(c.hash.Sum(nil))
}
