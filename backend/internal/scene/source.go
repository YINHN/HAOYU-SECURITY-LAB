package scene

import (
	"context"
	"log/slog"
	"os"
	"time"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// Source 从 PostgreSQL 读取线上版本，构建不可变快照。
type Source struct {
	DB  *store.DB
	Log *slog.Logger
}

// NewSource 构造数据源。
func NewSource(db *store.DB, logger *slog.Logger) *Source {
	return &Source{DB: db, Log: logger}
}

// Load 读取所有 published / gray 版本并组装快照。
// 包文件缺失只告警不阻断，保证数据库短暂不一致时平台仍可服务。
func (s *Source) Load(ctx context.Context) (*Snapshot, error) {
	rows, err := s.DB.LoadLiveVersions(ctx)
	if err != nil {
		return nil, err
	}
	grouped := make(map[string][]*Version, len(rows))
	for _, row := range rows {
		manifest, err := manifestFromJSON(row.Version.Manifest)
		if err != nil {
			s.Log.Warn("skip scene version with broken manifest", "scene", row.SceneKey, "semver", row.Version.Semver, "error", err)
			continue
		}
		publishedAt := time.Time{}
		if row.Version.PublishedAt != nil {
			publishedAt = *row.Version.PublishedAt
		}
		version := &Version{
			ID:          row.Version.ID.String(),
			SceneID:     row.Version.SceneID.String(),
			SceneKey:    row.SceneKey,
			Semver:      row.Version.Semver,
			SHA256:      row.Version.PackageSHA256,
			State:       row.Version.State,
			GrayPercent: row.Version.GrayPercent,
			PackagePath: row.Version.PackagePath,
			PublishedAt: publishedAt,
			Manifest:    manifest,
			Objectives:  toObjectiveRecords(row.Objectives),
			Targets:     toTargetRecords(row.Targets),
		}
		if _, err := os.Stat(row.Version.PackagePath); err != nil {
			s.Log.Warn("scene package missing on disk", "scene", row.SceneKey, "semver", row.Version.Semver, "path", row.Version.PackagePath)
		}
		grouped[row.SceneKey] = append(grouped[row.SceneKey], version)
	}
	return BuildSnapshot(grouped), nil
}

func toObjectiveRecords(items []store.Objective) []ObjectiveRecord {
	out := make([]ObjectiveRecord, 0, len(items))
	for _, o := range items {
		out = append(out, ObjectiveRecord{
			ID:          o.ID.String(),
			Key:         o.Key,
			Name:        o.Name,
			Points:      o.Points,
			SkillPoints: o.SkillPoints,
			FlagHash:    o.FlagHash,
		})
	}
	return out
}

func toTargetRecords(items []store.Target) []TargetRecord {
	out := make([]TargetRecord, 0, len(items))
	for _, t := range items {
		out = append(out, TargetRecord{
			ID:           t.ID.String(),
			Key:          t.Key,
			Name:         t.Name,
			Image:        t.Image,
			Scheme:       t.Scheme,
			InternalPort: t.InternalPort,
			Network:      t.Network,
			Channel:      t.Channel,
		})
	}
	return out
}
