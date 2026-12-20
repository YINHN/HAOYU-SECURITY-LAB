package api

import (
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/runtime"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// nextPackagePart 从 multipart 流中取第一个名为 package 的文件字段。
// 流式读取避免 multipart 临时文件写到系统 /tmp。
func nextPackagePart(r *http.Request) (*multipart.Part, string, error) {
	reader, err := r.MultipartReader()
	if err != nil {
		return nil, "", err
	}
	for {
		part, err := reader.NextPart()
		if err != nil {
			if errors.Is(err, io.EOF) {
				return nil, "", errors.New("缺少 package 文件字段")
			}
			return nil, "", err
		}
		if part.FormName() == "package" && part.FileName() != "" {
			return part, part.FileName(), nil
		}
		_ = part.Close()
	}
}

// sceneLimits 把配置中的场景包上限转为校验参数。
func (a *API) sceneLimits() scene.Limits {
	return scene.Limits{
		MaxUncompressedBytes: a.cfg.Scene.MaxUncompressedBytes,
		MaxFiles:             a.cfg.Scene.MaxPackageFiles,
	}
}

// writeMultipartError 区分“请求体超限”和“报文格式错误”，给出明确错误码。
func writeMultipartError(w http.ResponseWriter, r *http.Request, err error) {
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodePayloadTooLarge, "场景包超出上限 %d 字节", tooLarge.Limit))
		return
	}
	httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "解析上传内容失败: %v", err))
}

// sceneFailure 处理场景包读写中的“请求体超限/磁盘写满”，返回 true 表示已写出明确错误。
func sceneFailure(w http.ResponseWriter, r *http.Request, err error) bool {
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodePayloadTooLarge, "场景包超出上限 %d 字节", tooLarge.Limit))
		return true
	}
	if errors.Is(err, scene.ErrTooLarge) {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodePayloadTooLarge, "%v", err))
		return true
	}
	if scene.IsStorageFull(err) {
		httpx.WriteError(w, r, httpx.New(httpx.CodeStorageFull, nil))
		return true
	}
	return false
}

func (a *API) handleListScenes(w http.ResponseWriter, r *http.Request) {
	rows, err := a.db.ListScenes(r.Context())
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	snapshot := a.registry.Snapshot()
	items := make([]map[string]any, 0, len(rows))
	for i := range rows {
		row := rows[i]
		view := map[string]any{
			"key": row.Key, "name": row.Name, "type": row.Type,
			"knowledgeDomain": row.KnowledgeDomain, "depth": row.Depth,
			"status": row.Status, "currentVersion": row.CurrentVersion,
			"summary": row.Summary, "skillPoints": row.SkillPoints, "updatedAt": row.UpdatedAt,
		}
		if entry, ok := snapshot.Get(row.Key); ok {
			detailed := buildSceneSummary(entry)
			view["manifest"] = detailed
			if entry.Live != nil {
				view["liveSemver"] = entry.Live.Semver
				view["name"] = entry.Live.Manifest.Name
			}
			if entry.Gray != nil {
				view["graySemver"] = entry.Gray.Semver
				view["grayPercent"] = entry.Gray.GrayPercent
			}
		}
		items = append(items, view)
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"scenes": items, "total": len(items), "registryLoadedAt": snapshot.LoadedAt()})
}

func (a *API) handleGetScene(w http.ResponseWriter, r *http.Request) {
	key := pathParam(r, "key")
	row, err := a.db.SceneByKey(r.Context(), key)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			httpx.WriteError(w, r, httpx.New(httpx.CodeNotFound, map[string]string{"sceneKey": key}))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	versions, err := a.db.ListSceneVersions(r.Context(), row.ID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	response := map[string]any{
		"scene": map[string]any{
			"key": row.Key, "name": row.Name, "type": row.Type, "knowledgeDomain": row.KnowledgeDomain,
			"depth": row.Depth, "summary": row.Summary, "skillPoints": row.SkillPoints,
			"status": row.Status, "currentVersion": row.CurrentVersion, "attackPath": rawJSON(row.AttackPath, []byte("[]")),
			"updatedAt": row.UpdatedAt,
		},
	}
	if entry, ok := a.registry.Snapshot().Get(key); ok {
		response["manifest"] = buildSceneSummary(entry)
	} else if len(versions) > 0 {
		// 草稿/试跑版本尚未进入注册表：详情回退到最新版本的 manifest，保证管理端可预览。
		manifest, err := scene.ManifestFromJSON(versions[0].Manifest)
		if err != nil {
			httpx.WriteError(w, r, httpx.Wrap(httpx.CodeInternal, err, nil))
			return
		}
		response["manifest"] = buildManifestSummary(key, manifest)
		response["manifestVersion"] = map[string]any{
			"id": versions[0].ID, "semver": versions[0].Semver, "state": versions[0].State,
			"uploadedAt": versions[0].UploadedAt,
		}
	}
	versionItems := make([]map[string]any, 0, len(versions))
	for i := range versions {
		version := versions[i]
		versionItems = append(versionItems, map[string]any{
			"id": version.ID, "semver": version.Semver, "state": version.State,
			"grayPercent": version.GrayPercent, "sha256": version.PackageSHA256, "size": version.PackageSize,
			"uploadedAt": version.UploadedAt, "publishedAt": version.PublishedAt,
		})
	}
	response["versions"] = versionItems
	httpx.Write(w, r, http.StatusOK, response)
}

// handleUploadScene 接收 multipart 场景包（字段名 package）。
// 使用流式 MultipartReader 直接接收文件，不在系统临时目录展开 multipart 临时文件。
func (a *API) handleUploadScene(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	r.Body = http.MaxBytesReader(w, r.Body, a.cfg.Scene.MaxPackageBytes)
	part, filename, err := nextPackagePart(r)
	if err != nil {
		writeMultipartError(w, r, err)
		return
	}
	defer func() { _ = part.Close() }()

	result, err := a.publisher.Upload(r.Context(), part, a.cfg.Scene.MaxPackageBytes, a.sceneLimits(), principal.UserID)
	if err != nil {
		a.audit(r, &principal, "scene.upload", "scene", filename, "failure", map[string]any{"error": err.Error()})
		if sceneFailure(w, r, err) {
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "scene.upload", "scene", result.Scene.Key, "success", map[string]any{
		"semver": result.Version.Semver, "sha256": result.Package.SHA256, "size": result.Package.Size,
	})
	httpx.Write(w, r, http.StatusCreated, map[string]any{
		"sceneId":    result.Scene.ID,
		"sceneKey":   result.Scene.Key,
		"versionId":  result.Version.ID,
		"semver":     result.Version.Semver,
		"sha256":     result.Package.SHA256,
		"size":       result.Package.Size,
		"state":      result.Version.State,
		"objectives": len(result.Package.Manifest.Objectives),
		"targets":    len(result.Package.Manifest.Targets),
		"nextSteps":  []string{"POST /scenes/versions/{id}/trial", "POST /scenes/versions/{id}/gray", "POST /scenes/versions/{id}/publish"},
	})
}

// handleValidateScenePackage 只校验场景包，不入库、不改变场景状态。
func (a *API) handleValidateScenePackage(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	r.Body = http.MaxBytesReader(w, r.Body, a.cfg.Scene.MaxPackageBytes)
	part, filename, err := nextPackagePart(r)
	if err != nil {
		writeMultipartError(w, r, err)
		return
	}
	defer func() { _ = part.Close() }()

	pkg, err := scene.ReadUpload(part, scene.IncomingDir(a.cfg.Storage.PackageDir), a.cfg.Scene.MaxPackageBytes, a.sceneLimits())
	if err != nil {
		a.audit(r, &principal, "scene.package_validate", "scene", filename, "failure", map[string]any{"error": err.Error()})
		if sceneFailure(w, r, err) {
			return
		}
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeSceneInvalid, "场景包校验失败: %s", err.Error()))
		return
	}
	summary := buildManifestSummary(pkg.Manifest.Key, pkg.Manifest)
	a.audit(r, &principal, "scene.package_validate", "scene", pkg.Manifest.Key, "success", map[string]any{
		"filename": filename, "semver": pkg.Manifest.Semver, "sha256": pkg.SHA256, "size": pkg.Size,
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"valid": true, "stored": false,
		"package": map[string]any{
			"key": pkg.Manifest.Key, "name": pkg.Manifest.Name, "semver": pkg.Manifest.Semver,
			"sha256": pkg.SHA256, "size": pkg.Size, "files": len(pkg.Files),
			"targets": len(pkg.Manifest.Targets), "objectives": len(pkg.Manifest.Objectives),
		},
		"manifest": summary,
	})
}

// handleSceneImageStatus 返回场景版本各靶标镜像在本机运行时的构建产物状态。
func (a *API) handleSceneImageStatus(w http.ResponseWriter, r *http.Request) {
	versionID, err := parseUUIDParam(r, "versionID")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	version, err := a.db.SceneVersionByID(r.Context(), versionID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			httpx.WriteError(w, r, httpx.New(httpx.CodeNotFound, map[string]string{"versionId": versionID.String()}))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	targets, err := a.db.TargetsByVersion(r.Context(), versionID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	images := make([]map[string]any, 0, len(targets))
	ready, missing, issues := 0, 0, 0
	for _, target := range targets {
		status, err := a.rt.ImageStatus(r.Context(), target.Image)
		if err != nil {
			status = runtime.ImageStatus{
				Ref: target.Image, State: "error", Message: err.Error(), CheckedAt: time.Now().UTC(),
			}
		}
		switch status.State {
		case "ready":
			ready++
		case "missing":
			missing++
		default:
			issues++
		}
		images = append(images, map[string]any{
			"targetKey": target.Key, "targetName": target.Name, "channel": target.Channel,
			"image": target.Image, "status": status,
		})
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"versionId": version.ID, "semver": version.Semver, "state": version.State,
		"driver": a.rt.Name(), "images": images,
		"ready": ready, "missing": missing, "issues": issues,
	})
}

func (a *API) handleTrialScene(w http.ResponseWriter, r *http.Request) {
	a.mutateSceneVersion(w, r, "scene.trial", func(versionID uuid.UUID) error {
		return a.publisher.Trial(r.Context(), versionID)
	})
}

func (a *API) handleGrayScene(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Percent int `json:"percent"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 64<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a.mutateSceneVersion(w, r, "scene.gray", func(versionID uuid.UUID) error {
		return a.publisher.Gray(r.Context(), versionID, req.Percent)
	}, map[string]any{"percent": req.Percent})
}

func (a *API) handlePublishScene(w http.ResponseWriter, r *http.Request) {
	a.mutateSceneVersion(w, r, "scene.publish", func(versionID uuid.UUID) error {
		return a.publisher.Publish(r.Context(), versionID)
	})
}

func (a *API) handleDeprecateScene(w http.ResponseWriter, r *http.Request) {
	a.mutateSceneVersion(w, r, "scene.deprecate", func(versionID uuid.UUID) error {
		return a.publisher.Deprecate(r.Context(), versionID)
	})
}

// handleRollbackScene 将线上版本回滚到某个曾上架的历史版本。
func (a *API) handleRollbackScene(w http.ResponseWriter, r *http.Request) {
	a.mutateSceneVersion(w, r, "scene.rollback", func(versionID uuid.UUID) error {
		return a.publisher.Rollback(r.Context(), versionID)
	})
}

func (a *API) mutateSceneVersion(w http.ResponseWriter, r *http.Request, action string, mutate func(uuid.UUID) error, extra ...map[string]any) {
	principal := a.principal(r)
	versionID, err := parseUUIDParam(r, "versionID")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	version, err := a.db.SceneVersionByID(r.Context(), versionID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := mutate(versionID); err != nil {
		a.audit(r, &principal, action, "scene_version", versionID.String(), "failure", map[string]any{"error": err.Error()})
		httpx.WriteError(w, r, err)
		return
	}
	detail := map[string]any{
		"semver": version.Semver,
		"from":   version.State,
		"before": map[string]any{"state": version.State, "grayPercent": version.GrayPercent},
	}
	for _, patch := range extra {
		for key, value := range patch {
			detail[key] = value
		}
	}
	updated, updatedErr := a.db.SceneVersionByID(r.Context(), versionID)
	if updatedErr == nil {
		detail["to"] = updated.State
		detail["after"] = map[string]any{"state": updated.State, "grayPercent": updated.GrayPercent}
	}
	a.audit(r, &principal, action, "scene_version", versionID.String(), "success", detail)
	if updatedErr != nil {
		httpx.WriteError(w, r, updatedErr)
		return
	}

	httpx.Write(w, r, http.StatusOK, map[string]any{
		"versionId": updated.ID, "semver": updated.Semver, "state": updated.State,
		"grayPercent": updated.GrayPercent, "registryScenes": len(a.registry.Snapshot().Entries()),
	})
}

func (a *API) handleOfflineScene(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	key := pathParam(r, "key")
	if err := a.publisher.Offline(r.Context(), key); err != nil {
		a.audit(r, &principal, "scene.offline", "scene", key, "failure", map[string]any{"error": err.Error()})
		if errors.Is(err, store.ErrNotFound) {
			httpx.WriteError(w, r, httpx.New(httpx.CodeNotFound, map[string]string{"sceneKey": key}))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "scene.offline", "scene", key, "success", nil)
	httpx.Write(w, r, http.StatusOK, map[string]any{"sceneKey": key, "status": store.SceneOffline})
}

func rawJSON(raw, fallback []byte) json.RawMessage {
	if len(raw) == 0 {
		return json.RawMessage(fallback)
	}
	return json.RawMessage(raw)
}
