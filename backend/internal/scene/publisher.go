package scene

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// Publisher 负责场景包的上传、试跑、灰度、上架与下线。
//
// 上架/灰度只写数据库并原子替换内存快照，不重启进程，实现场景更新零停机。
type Publisher struct {
	db         *store.DB
	registry   *Registry
	packageDir string
	log        *slog.Logger
}

// NewPublisher 构造发布器。
func NewPublisher(db *store.DB, registry *Registry, packageDir string, logger *slog.Logger) *Publisher {
	return &Publisher{db: db, registry: registry, packageDir: packageDir, log: logger}
}

// UploadResult 是上传后的场景与版本。
type UploadResult struct {
	Scene   *store.Scene
	Version *store.SceneVersion
	Package *Package
}

// Upload 接收场景包：校验 → 版本递增 → 落库（uploaded）。
// 上传临时文件落在包目录下的 incoming 子目录，不占用系统 /tmp。
func (p *Publisher) Upload(ctx context.Context, r io.Reader, maxBytes int64, limits Limits, uploaderID uuid.UUID) (*UploadResult, error) {
	pkg, err := SaveUpload(r, p.packageDir, IncomingDir(p.packageDir), maxBytes, limits)
	if err != nil {
		return nil, httpx.Wrap(httpx.CodeSceneInvalid, err, nil)
	}
	manifest := pkg.Manifest
	attackPath, err := json.Marshal(manifest.AttackPath)
	if err != nil {
		return nil, err
	}
	// 数据库保存 JSON 快照（含明文 flag 之外的元数据），原始 scene.yaml 留在包内。
	manifestJSON, err := json.Marshal(manifest)
	if err != nil {
		return nil, err
	}
	sceneItem, err := p.db.UpsertScene(ctx, &store.Scene{
		Key: manifest.Key, Name: manifest.Name, Type: manifest.Type,
		KnowledgeDomain: manifest.KnowledgeDomain, Depth: manifest.Depth,
		Summary: manifest.Summary, SkillPoints: manifest.SkillPoints,
		AttackPath: attackPath, Status: store.SceneDraft,
	})
	if err != nil {
		return nil, err
	}

	semvers, err := p.db.SceneSemvers(ctx, sceneItem.ID)
	if err != nil {
		return nil, err
	}
	for _, existing := range semvers {
		greater, err := GreaterThan(manifest.Semver, existing)
		if err != nil {
			return nil, httpx.Newf(httpx.CodeSceneVersion, "版本号比较失败: %v", err)
		}
		if !greater {
			return nil, httpx.Newf(httpx.CodeSceneVersion, "版本 %s 必须大于已存在的 %s（semver 只增不减）", manifest.Semver, existing)
		}
	}

	targets := make([]store.Target, 0, len(manifest.Targets))
	for _, target := range manifest.Targets {
		targets = append(targets, store.Target{
			Key: target.Key, Name: target.Name, Image: target.Image, Scheme: target.Scheme,
			InternalPort: target.InternalPort, Network: target.Network, Channel: target.Channel, Healthcheck: target.Healthcheck,
		})
	}
	objectives := make([]store.Objective, 0, len(manifest.Objectives))
	for _, objective := range manifest.Objectives {
		objectives = append(objectives, store.Objective{
			Key: objective.Key, Name: objective.Name, Points: objective.Points,
			SkillPoints: objective.SkillPoints, Hints: objective.Hints,
			// 平台只保存答案哈希，明文 flag 仅存在于原始场景包内。
			FlagHash: auth.HashFlag(objective.Key, objective.Flag),
		})
	}

	version := &store.SceneVersion{
		ID: uuid.New(), SceneID: sceneItem.ID, Semver: manifest.Semver,
		PackageSHA256: pkg.SHA256, PackageSize: pkg.Size, PackagePath: pkg.Path,
		Manifest: manifestJSON, State: store.VersionUploaded, UploadedBy: &uploaderID,
	}
	if err := p.db.CreateSceneVersion(ctx, version, targets, objectives); err != nil {
		return nil, err
	}
	p.log.Info("scene package uploaded", "scene", manifest.Key, "semver", manifest.Semver, "sha256", pkg.SHA256)
	return &UploadResult{Scene: sceneItem, Version: version, Package: pkg}, nil
}

// Trial 标记版本进入沙箱试跑。
func (p *Publisher) Trial(ctx context.Context, versionID uuid.UUID) error {
	return p.db.MarkVersionTrial(ctx, versionID)
}

// Gray 设置灰度比例并立即生效（新实例按比例命中新版本）。
func (p *Publisher) Gray(ctx context.Context, versionID uuid.UUID, percent int) error {
	if percent < 0 || percent > 100 {
		return httpx.Newf(httpx.CodeValidation, "灰度比例必须在 0-100 之间")
	}
	if err := p.db.MarkVersionGray(ctx, versionID, percent); err != nil {
		if errors.Is(err, store.ErrConflict) {
			return httpx.New(httpx.CodeSceneState, map[string]string{"hint": "仅 uploaded/trial/gray 状态可进入灰度"})
		}
		return err
	}
	if err := p.registry.Reload(ctx); err != nil {
		p.log.Error("registry reload failed after gray", "error", err)
		return httpx.Wrap(httpx.CodeInternal, fmt.Errorf("灰度已写入但快照刷新失败: %w", err), nil)
	}
	return nil
}

// Publish 上架版本，旧 published 自动降级，流量原子切换。
func (p *Publisher) Publish(ctx context.Context, versionID uuid.UUID) error {
	version, err := p.db.SceneVersionByID(ctx, versionID)
	if err != nil {
		return err
	}
	if version.State == store.VersionPublished {
		return nil
	}
	if version.State == store.VersionOffline || version.State == store.VersionDeprecated {
		return httpx.New(httpx.CodeSceneState, map[string]string{"state": version.State})
	}
	if err := p.db.PublishVersion(ctx, versionID, version.Semver); err != nil {
		return err
	}
	if err := p.registry.Reload(ctx); err != nil {
		p.log.Error("registry reload failed after publish", "error", err)
		return httpx.Wrap(httpx.CodeInternal, fmt.Errorf("上架已写入但快照刷新失败: %w", err), nil)
	}
	p.log.Info("scene version published", "version", versionID, "semver", version.Semver)
	return nil
}

// Rollback 回滚到曾上架的历史版本；仅 deprecated 且已发布过的版本可回滚。
func (p *Publisher) Rollback(ctx context.Context, versionID uuid.UUID) error {
	if err := p.db.RollbackVersion(ctx, versionID); err != nil {
		if errors.Is(err, store.ErrConflict) {
			return httpx.New(httpx.CodeSceneState, map[string]string{
				"hint": "仅已下架且曾上架的历史版本可回滚，场景下线状态不可回滚",
			})
		}
		return err
	}
	if err := p.registry.Reload(ctx); err != nil {
		p.log.Error("registry reload failed after rollback", "error", err)
		return httpx.Wrap(httpx.CodeInternal, fmt.Errorf("回滚已写入但快照刷新失败: %w", err), nil)
	}
	p.log.Info("scene version rolled back", "version", versionID)
	return nil
}

// Deprecate 下线单个版本。
func (p *Publisher) Deprecate(ctx context.Context, versionID uuid.UUID) error {
	if err := p.db.DeprecateVersion(ctx, versionID); err != nil {
		return err
	}
	return p.registry.Reload(ctx)
}

// Offline 下线整个场景。
func (p *Publisher) Offline(ctx context.Context, key string) error {
	if err := p.db.OfflineScene(ctx, key); err != nil {
		return err
	}
	return p.registry.Reload(ctx)
}
