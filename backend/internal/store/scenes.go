package store

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const sceneColumns = `id, key, name, type, knowledge_domain, depth, summary, skill_points, attack_path, status, current_version, created_at, updated_at`

func scanScene(row pgx.Row) (*Scene, error) {
	var s Scene
	if err := row.Scan(&s.ID, &s.Key, &s.Name, &s.Type, &s.KnowledgeDomain, &s.Depth, &s.Summary,
		&s.SkillPoints, &s.AttackPath, &s.Status, &s.CurrentVersion, &s.CreatedAt, &s.UpdatedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &s, nil
}

// LiveVersion 是带靶标与关卡的线上场景版本。
type LiveVersion struct {
	Version    SceneVersion
	SceneKey   string
	Targets    []Target
	Objectives []Objective
}

// LoadLiveVersions 加载所有 published / gray 版本，用于构建内存注册表。
func (db *DB) LoadLiveVersions(ctx context.Context) ([]LiveVersion, error) {
	rows, err := db.pool.Query(ctx, `SELECT sv.id, sv.scene_id, s.key, sv.semver, sv.package_sha256, sv.package_size,
			sv.package_path, sv.manifest, sv.state, sv.gray_percent, sv.uploaded_by, sv.uploaded_at, sv.promoted_at, sv.published_at
		FROM scene_versions sv
		JOIN scenes s ON s.id = sv.scene_id
		WHERE sv.state IN ('published', 'gray')
		ORDER BY s.key, sv.semver`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	versions := make([]LiveVersion, 0, 16)
	ids := make([]uuid.UUID, 0, 16)
	for rows.Next() {
		var item LiveVersion
		var v SceneVersion
		if err := rows.Scan(&v.ID, &v.SceneID, &item.SceneKey, &v.Semver, &v.PackageSHA256, &v.PackageSize,
			&v.PackagePath, &v.Manifest, &v.State, &v.GrayPercent, &v.UploadedBy, &v.UploadedAt, &v.PromotedAt, &v.PublishedAt); err != nil {
			return nil, err
		}
		item.Version = v
		versions = append(versions, item)
		ids = append(ids, v.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return versions, nil
	}

	targetsByVersion, err := db.targetsByVersionIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	objectivesByVersion, err := db.objectivesByVersionIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	for i := range versions {
		versions[i].Targets = targetsByVersion[versions[i].Version.ID]
		versions[i].Objectives = objectivesByVersion[versions[i].Version.ID]
	}
	return versions, nil
}

func (db *DB) targetsByVersionIDs(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID][]Target, error) {
	rows, err := db.pool.Query(ctx, `SELECT id, scene_version_id, key, name, image, scheme, internal_port, network, channel, healthcheck
		FROM targets WHERE scene_version_id = ANY($1) ORDER BY key`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[uuid.UUID][]Target, len(ids))
	for rows.Next() {
		var t Target
		if err := rows.Scan(&t.ID, &t.SceneVersionID, &t.Key, &t.Name, &t.Image, &t.Scheme, &t.InternalPort, &t.Network, &t.Channel, &t.Healthcheck); err != nil {
			return nil, err
		}
		out[t.SceneVersionID] = append(out[t.SceneVersionID], t)
	}
	return out, rows.Err()
}

func (db *DB) objectivesByVersionIDs(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID][]Objective, error) {
	rows, err := db.pool.Query(ctx, `SELECT id, scene_version_id, key, name, points, skill_points, hints, flag_hash
		FROM objectives WHERE scene_version_id = ANY($1) ORDER BY key`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[uuid.UUID][]Objective, len(ids))
	for rows.Next() {
		var o Objective
		if err := rows.Scan(&o.ID, &o.SceneVersionID, &o.Key, &o.Name, &o.Points, &o.SkillPoints, &o.Hints, &o.FlagHash); err != nil {
			return nil, err
		}
		out[o.SceneVersionID] = append(out[o.SceneVersionID], o)
	}
	return out, rows.Err()
}

// TargetByVersionAndKey 按版本与靶标 key 查询，用于校验作业通道。
func (db *DB) TargetByVersionAndKey(ctx context.Context, versionID uuid.UUID, key string) (*Target, error) {
	var t Target
	err := db.pool.QueryRow(ctx, `SELECT id, scene_version_id, key, name, image, scheme, internal_port, network, channel, healthcheck
		FROM targets WHERE scene_version_id = $1 AND key = $2`, versionID, key).
		Scan(&t.ID, &t.SceneVersionID, &t.Key, &t.Name, &t.Image, &t.Scheme, &t.InternalPort, &t.Network, &t.Channel, &t.Healthcheck)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &t, nil
}

// TargetsByVersion 列出场景版本下的全部靶标，用于镜像构建状态核对。
func (db *DB) TargetsByVersion(ctx context.Context, versionID uuid.UUID) ([]Target, error) {
	rows, err := db.pool.Query(ctx, `SELECT id, scene_version_id, key, name, image, scheme, internal_port, network, channel, healthcheck
		FROM targets WHERE scene_version_id = $1 ORDER BY key`, versionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Target, 0, 4)
	for rows.Next() {
		var t Target
		if err := rows.Scan(&t.ID, &t.SceneVersionID, &t.Key, &t.Name, &t.Image, &t.Scheme, &t.InternalPort, &t.Network, &t.Channel, &t.Healthcheck); err != nil {
			return nil, err
		}
		items = append(items, t)
	}
	return items, rows.Err()
}

// SceneByKey 按场景 key 查询。
func (db *DB) SceneByKey(ctx context.Context, key string) (*Scene, error) {
	return scanScene(db.pool.QueryRow(ctx, `SELECT `+sceneColumns+` FROM scenes WHERE key = $1`, key))
}

// ListScenes 列出全部场景（管理端）。
func (db *DB) ListScenes(ctx context.Context) ([]Scene, error) {
	rows, err := db.pool.Query(ctx, `SELECT `+sceneColumns+` FROM scenes ORDER BY key`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	scenes := make([]Scene, 0, 16)
	for rows.Next() {
		s, err := scanScene(rows)
		if err != nil {
			return nil, err
		}
		scenes = append(scenes, *s)
	}
	return scenes, rows.Err()
}

// UpsertScene 写入或更新场景元数据（以 key 为幂等键）。
func (db *DB) UpsertScene(ctx context.Context, s *Scene) (*Scene, error) {
	if s.ID == uuid.Nil {
		s.ID = uuid.New()
	}
	const query = `INSERT INTO scenes (id, key, name, type, knowledge_domain, depth, summary, skill_points, attack_path, status)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, type = EXCLUDED.type,
			knowledge_domain = EXCLUDED.knowledge_domain, depth = EXCLUDED.depth, summary = EXCLUDED.summary,
			skill_points = EXCLUDED.skill_points, attack_path = EXCLUDED.attack_path, updated_at = now()
		RETURNING ` + sceneColumns
	return scanScene(db.pool.QueryRow(ctx, query, s.ID, s.Key, s.Name, s.Type, s.KnowledgeDomain, s.Depth,
		s.Summary, s.SkillPoints, s.AttackPath, s.Status))
}

// CreateSceneVersion 写入版本及其靶标、关卡，整体在一个事务内完成。
func (db *DB) CreateSceneVersion(ctx context.Context, v *SceneVersion, targets []Target, objectives []Objective) error {
	if v.ID == uuid.Nil {
		v.ID = uuid.New()
	}
	return db.InTx(ctx, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO scene_versions (id, scene_id, semver, package_sha256, package_size, package_path, manifest, state, uploaded_by)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
			v.ID, v.SceneID, v.Semver, v.PackageSHA256, v.PackageSize, v.PackagePath, v.Manifest, v.State, v.UploadedBy)
		if err != nil {
			return err
		}
		for _, t := range targets {
			if t.ID == uuid.Nil {
				t.ID = uuid.New()
			}
			if _, err := tx.Exec(ctx, `INSERT INTO targets (id, scene_version_id, key, name, image, scheme, internal_port, network, channel, healthcheck)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
				t.ID, v.ID, t.Key, t.Name, t.Image, t.Scheme, t.InternalPort, t.Network, t.Channel, t.Healthcheck); err != nil {
				return err
			}
		}
		for _, o := range objectives {
			if o.ID == uuid.Nil {
				o.ID = uuid.New()
			}
			if _, err := tx.Exec(ctx, `INSERT INTO objectives (id, scene_version_id, key, name, points, skill_points, hints, flag_hash)
				VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, '{}'::text[]), $8)`,
				o.ID, v.ID, o.Key, o.Name, o.Points, o.SkillPoints, o.Hints, o.FlagHash); err != nil {
				return err
			}
		}
		return nil
	})
}

const sceneVersionColumns = `id, scene_id, semver, package_sha256, package_size, package_path, manifest, state, gray_percent, uploaded_by, uploaded_at, promoted_at, published_at`

func scanSceneVersion(row pgx.Row) (*SceneVersion, error) {
	var v SceneVersion
	if err := row.Scan(&v.ID, &v.SceneID, &v.Semver, &v.PackageSHA256, &v.PackageSize, &v.PackagePath, &v.Manifest,
		&v.State, &v.GrayPercent, &v.UploadedBy, &v.UploadedAt, &v.PromotedAt, &v.PublishedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &v, nil
}

// SceneVersionByID 按 ID 查询版本。
func (db *DB) SceneVersionByID(ctx context.Context, id uuid.UUID) (*SceneVersion, error) {
	return scanSceneVersion(db.pool.QueryRow(ctx, `SELECT `+sceneVersionColumns+` FROM scene_versions WHERE id = $1`, id))
}

// SceneVersionBySemver 按场景与版本号查询。
func (db *DB) SceneVersionBySemver(ctx context.Context, sceneID uuid.UUID, semver string) (*SceneVersion, error) {
	return scanSceneVersion(db.pool.QueryRow(ctx, `SELECT `+sceneVersionColumns+` FROM scene_versions WHERE scene_id = $1 AND semver = $2`, sceneID, semver))
}

// ListSceneVersions 列出某场景的所有版本（新版本在前）。
func (db *DB) ListSceneVersions(ctx context.Context, sceneID uuid.UUID) ([]SceneVersion, error) {
	rows, err := db.pool.Query(ctx, `SELECT `+sceneVersionColumns+` FROM scene_versions WHERE scene_id = $1 ORDER BY uploaded_at DESC`, sceneID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	versions := make([]SceneVersion, 0, 8)
	for rows.Next() {
		v, err := scanSceneVersion(rows)
		if err != nil {
			return nil, err
		}
		versions = append(versions, *v)
	}
	return versions, rows.Err()
}

// ListAllVersions 列出全部版本，供管理端场景工作室使用。
func (db *DB) ListAllVersions(ctx context.Context, limit int) ([]SceneVersion, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	rows, err := db.pool.Query(ctx, `SELECT `+sceneVersionColumns+` FROM scene_versions ORDER BY uploaded_at DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	versions := make([]SceneVersion, 0, limit)
	for rows.Next() {
		v, err := scanSceneVersion(rows)
		if err != nil {
			return nil, err
		}
		versions = append(versions, *v)
	}
	return versions, rows.Err()
}

// SceneSemvers 返回某场景的全部版本号字符串。
func (db *DB) SceneSemvers(ctx context.Context, sceneID uuid.UUID) ([]string, error) {
	rows, err := db.pool.Query(ctx, `SELECT semver FROM scene_versions WHERE scene_id = $1`, sceneID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]string, 0, 8)
	for rows.Next() {
		var semver string
		if err := rows.Scan(&semver); err != nil {
			return nil, err
		}
		out = append(out, semver)
	}
	return out, rows.Err()
}

// MarkVersionTrial 将上传版本置为沙箱试跑状态。
func (db *DB) MarkVersionTrial(ctx context.Context, versionID uuid.UUID) error {
	return db.InTx(ctx, func(tx pgx.Tx) error {
		var sceneID uuid.UUID
		if err := tx.QueryRow(ctx, `UPDATE scene_versions SET state = 'trial' WHERE id = $1 AND state IN ('uploaded', 'trial') RETURNING scene_id`, versionID).Scan(&sceneID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrConflict
			}
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE scenes SET status = 'trial', updated_at = now()
			WHERE id = $1 AND status NOT IN ('published', 'gray', 'offline')`, sceneID)
		return err
	})
}

// MarkVersionGray 将版本置为灰度并设置比例，同时更新场景状态。
func (db *DB) MarkVersionGray(ctx context.Context, versionID uuid.UUID, percent int) error {
	return db.InTx(ctx, func(tx pgx.Tx) error {
		var sceneID uuid.UUID
		if err := tx.QueryRow(ctx, `UPDATE scene_versions SET state = 'gray', gray_percent = $2, promoted_at = now()
			WHERE id = $1 AND state IN ('uploaded', 'trial', 'gray') RETURNING scene_id`, versionID, percent).Scan(&sceneID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrConflict
			}
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE scenes SET status = 'gray', updated_at = now() WHERE id = $1 AND status <> 'offline'`, sceneID)
		return err
	})
}

// PublishVersion 上架指定版本：旧 published 自动降级为 deprecated，零停机切换。
func (db *DB) PublishVersion(ctx context.Context, versionID uuid.UUID, semver string) error {
	return db.InTx(ctx, func(tx pgx.Tx) error {
		var sceneID uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT scene_id FROM scene_versions WHERE id = $1 FOR UPDATE`, versionID).Scan(&sceneID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE scene_versions SET state = 'deprecated'
			WHERE scene_id = $1 AND state = 'published' AND id <> $2`, sceneID, versionID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE scene_versions SET state = 'published', gray_percent = 0, published_at = now(), promoted_at = now()
			WHERE id = $1`, versionID); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE scenes SET status = 'published', current_version = $2, updated_at = now() WHERE id = $1`, sceneID, semver)
		return err
	})
}

// RollbackVersion 将线上版本回滚到某个曾上架的历史版本。
// 仅 published_at 非空的 deprecated 版本可回滚；当前 published 自动降级为 deprecated，流量原子切换。
func (db *DB) RollbackVersion(ctx context.Context, versionID uuid.UUID) error {
	return db.InTx(ctx, func(tx pgx.Tx) error {
		var sceneID uuid.UUID
		var semver, state, sceneStatus string
		var publishedAt *time.Time
		if err := tx.QueryRow(ctx, `SELECT sv.scene_id, sv.semver, sv.state, sv.published_at, s.status
			FROM scene_versions sv JOIN scenes s ON s.id = sv.scene_id
			WHERE sv.id = $1 FOR UPDATE`, versionID).
			Scan(&sceneID, &semver, &state, &publishedAt, &sceneStatus); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		if sceneStatus == "offline" {
			return ErrConflict
		}
		if state != VersionDeprecated || publishedAt == nil {
			return ErrConflict
		}
		if _, err := tx.Exec(ctx, `UPDATE scene_versions SET state = 'deprecated'
			WHERE scene_id = $1 AND state = 'published' AND id <> $2`, sceneID, versionID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE scene_versions SET state = 'published', gray_percent = 0, published_at = now(), promoted_at = now()
			WHERE id = $1`, versionID); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE scenes SET status = 'published', current_version = $2, updated_at = now() WHERE id = $1`, sceneID, semver)
		return err
	})
}

// DeprecateVersion 下线指定版本。
func (db *DB) DeprecateVersion(ctx context.Context, versionID uuid.UUID) error {
	return db.InTx(ctx, func(tx pgx.Tx) error {
		var sceneID uuid.UUID
		if err := tx.QueryRow(ctx, `UPDATE scene_versions SET state = 'deprecated' WHERE id = $1 RETURNING scene_id`, versionID).Scan(&sceneID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		var live int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM scene_versions WHERE scene_id = $1 AND state IN ('published', 'gray')`, sceneID).Scan(&live); err != nil {
			return err
		}
		if live == 0 {
			_, err := tx.Exec(ctx, `UPDATE scenes SET status = 'deprecated', updated_at = now() WHERE id = $1`, sceneID)
			return err
		}
		return nil
	})
}

// OfflineScene 下线整个场景。
func (db *DB) OfflineScene(ctx context.Context, key string) error {
	return db.InTx(ctx, func(tx pgx.Tx) error {
		var sceneID uuid.UUID
		if err := tx.QueryRow(ctx, `UPDATE scenes SET status = 'offline', updated_at = now() WHERE key = $1 RETURNING id`, key).Scan(&sceneID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE scene_versions SET state = 'offline' WHERE scene_id = $1 AND state IN ('published', 'gray', 'trial', 'uploaded')`, sceneID)
		return err
	})
}

// CountPublishedScenes 统计线上场景数量，用于大屏指标。
func (db *DB) CountPublishedScenes(ctx context.Context) (int, error) {
	var count int
	err := db.pool.QueryRow(ctx, `SELECT count(DISTINCT scene_id) FROM scene_versions WHERE state IN ('published', 'gray')`).Scan(&count)
	return count, err
}

// TouchScene 更新场景时间戳。
func (db *DB) TouchScene(ctx context.Context, sceneID uuid.UUID) error {
	_, err := db.pool.Exec(ctx, `UPDATE scenes SET updated_at = now() WHERE id = $1`, sceneID)
	return err
}

// LatestUpload 返回某场景最近上传时间。
func (db *DB) LatestUpload(ctx context.Context, sceneID uuid.UUID) (*time.Time, error) {
	var at time.Time
	if err := db.pool.QueryRow(ctx, `SELECT max(uploaded_at) FROM scene_versions WHERE scene_id = $1`, sceneID).Scan(&at); err != nil {
		return nil, err
	}
	return &at, nil
}
