package store

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const instanceColumns = `id, exercise_id, scene_version_id, scene_key, target_key, target_network, owner_id, status,
	container_id, access_url, jumpbox_password, expires_at, created_at, started_at, stopped_at, destroyed_at, destroy_reason`

// instanceColumnsQualified 用于 JOIN 查询，避免 id/created_at 等列名歧义。
const instanceColumnsQualified = `i.id, i.exercise_id, i.scene_version_id, i.scene_key, i.target_key, i.target_network,
	i.owner_id, i.status, i.container_id, i.access_url, i.jumpbox_password, i.expires_at, i.created_at, i.started_at,
	i.stopped_at, i.destroyed_at, i.destroy_reason`

func scanInstance(row pgx.Row) (*Instance, error) {
	var i Instance
	if err := row.Scan(&i.ID, &i.ExerciseID, &i.SceneVersionID, &i.SceneKey, &i.TargetKey, &i.TargetNetwork, &i.OwnerID,
		&i.Status, &i.ContainerID, &i.AccessURL, &i.JumpboxPassword, &i.ExpiresAt, &i.CreatedAt, &i.StartedAt,
		&i.StoppedAt, &i.DestroyedAt, &i.DestroyReason); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &i, nil
}

// CountInstancesByExercise 返回每个演练的实例总数（含已停止与已销毁），用于演练列表统计。
func (db *DB) CountInstancesByExercise(ctx context.Context) (map[uuid.UUID]int, error) {
	rows, err := db.pool.Query(ctx, `SELECT exercise_id, count(*) FROM instances GROUP BY exercise_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	counts := map[uuid.UUID]int{}
	for rows.Next() {
		var id uuid.UUID
		var count int
		if err := rows.Scan(&id, &count); err != nil {
			return nil, err
		}
		counts[id] = count
	}
	return counts, rows.Err()
}

// CreateInstance 创建实例记录（pending 状态，随后异步编排）。
func (db *DB) CreateInstance(ctx context.Context, i *Instance) error {
	if i.ID == uuid.Nil {
		i.ID = uuid.New()
	}
	return db.pool.QueryRow(ctx, `INSERT INTO instances
		(id, exercise_id, scene_version_id, scene_key, target_key, target_network, owner_id, status, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE(NULLIF($8, ''), 'pending'), $9)
		RETURNING status, created_at`,
		i.ID, i.ExerciseID, i.SceneVersionID, i.SceneKey, i.TargetKey, i.TargetNetwork, i.OwnerID, i.Status, i.ExpiresAt).
		Scan(&i.Status, &i.CreatedAt)
}

// InstanceByID 按 ID 查询实例。
func (db *DB) InstanceByID(ctx context.Context, id uuid.UUID) (*Instance, error) {
	return scanInstance(db.pool.QueryRow(ctx, `SELECT `+instanceColumns+` FROM instances WHERE id = $1`, id))
}

// InstanceFilter 是实例列表过滤条件。
type InstanceFilter struct {
	OwnerID    *uuid.UUID
	ExerciseID *uuid.UUID
	Statuses   []string
	Limit      int
}

// ListInstances 按条件列出实例。
func (db *DB) ListInstances(ctx context.Context, filter InstanceFilter) ([]Instance, error) {
	var where []string
	args := make([]any, 0, 4)
	if filter.OwnerID != nil {
		args = append(args, *filter.OwnerID)
		where = append(where, "(owner_id = $"+itoa(len(args))+")")
	}
	if filter.ExerciseID != nil {
		args = append(args, *filter.ExerciseID)
		where = append(where, "(exercise_id = $"+itoa(len(args))+")")
	}
	if len(filter.Statuses) > 0 {
		args = append(args, filter.Statuses)
		where = append(where, "(status = ANY($"+itoa(len(args))+"))")
	}
	limit := filter.Limit
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	args = append(args, limit)
	query := `SELECT ` + instanceColumns + ` FROM instances`
	if len(where) > 0 {
		query += ` WHERE ` + strings.Join(where, " AND ")
	}
	query += ` ORDER BY created_at DESC LIMIT $` + itoa(len(args))

	rows, err := db.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Instance, 0, limit)
	for rows.Next() {
		instance, err := scanInstance(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *instance)
	}
	return items, rows.Err()
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [8]byte
	pos := len(buf)
	for n > 0 {
		pos--
		buf[pos] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[pos:])
}

// MarkProvisioning 将实例从 pending 推进到 provisioning。
func (db *DB) MarkProvisioning(ctx context.Context, id uuid.UUID) error {
	return db.transition(ctx, id, []string{InstancePending}, InstanceProvisioning, `status = $2`)
}

// MarkRunning 记录实例就绪信息。
func (db *DB) MarkRunning(ctx context.Context, id uuid.UUID, containerID, accessURL, jumpboxPassword string) error {
	tag, err := db.pool.Exec(ctx, `UPDATE instances
		SET status = 'running', container_id = $2, access_url = $3, jumpbox_password = NULLIF($4, ''), started_at = now()
		WHERE id = $1 AND status IN ('pending', 'provisioning', 'stopped')`, id, containerID, accessURL, jumpboxPassword)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

// MarkStopped 将实例置为 stopped。
func (db *DB) MarkStopped(ctx context.Context, id uuid.UUID) error {
	return db.transition(ctx, id, []string{InstanceRunning}, InstanceStopped, `status = $2, stopped_at = now()`)
}

// MarkDestroying 将实例置为 destroying，阻止并发操作。
func (db *DB) MarkDestroying(ctx context.Context, id uuid.UUID) error {
	return db.transition(ctx, id, []string{InstancePending, InstanceProvisioning, InstanceRunning, InstanceStopped, InstanceFailed}, InstanceDestroying, `status = $2`)
}

// MarkDestroyed 记录实例销毁。
func (db *DB) MarkDestroyed(ctx context.Context, id uuid.UUID, reason string) error {
	tag, err := db.pool.Exec(ctx, `UPDATE instances SET status = 'destroyed', destroyed_at = now(), destroy_reason = $2, container_id = NULL, access_url = NULL, jumpbox_password = NULL
		WHERE id = $1 AND status <> 'destroyed'`, id, reason)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

// MarkFailed 记录编排失败。
func (db *DB) MarkFailed(ctx context.Context, id uuid.UUID, reason string) error {
	_, err := db.pool.Exec(ctx, `UPDATE instances SET status = 'failed', destroy_reason = $2 WHERE id = $1 AND status IN ('pending', 'provisioning')`, id, reason)
	return err
}

// AttachContainer 在容器创建成功后立即记录容器 ID。
// 容器 ID 若只在实例转为 running 时才落库，进程在创建成功与落库之间退出会留下无索引的容器。
func (db *DB) AttachContainer(ctx context.Context, id uuid.UUID, containerID string) error {
	tag, err := db.pool.Exec(ctx, `UPDATE instances SET container_id = $2
		WHERE id = $1 AND status IN ('pending', 'provisioning')`, id, containerID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

// FailedInstancesWithContainer 返回编排失败但仍持有容器 ID 的实例，供清扫器回收残留容器。
func (db *DB) FailedInstancesWithContainer(ctx context.Context, limit int) ([]Instance, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	rows, err := db.pool.Query(ctx, `SELECT `+instanceColumns+` FROM instances
		WHERE status = 'failed' AND container_id IS NOT NULL
		ORDER BY created_at LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Instance, 0, limit)
	for rows.Next() {
		instance, err := scanInstance(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *instance)
	}
	return items, rows.Err()
}

// ReleaseContainer 清除失败实例的容器引用（容器已确认删除后调用）。
func (db *DB) ReleaseContainer(ctx context.Context, id uuid.UUID) error {
	_, err := db.pool.Exec(ctx, `UPDATE instances SET container_id = NULL WHERE id = $1 AND status = 'failed'`, id)
	return err
}

func (db *DB) transition(ctx context.Context, id uuid.UUID, from []string, to, setClause string) error {
	tag, err := db.pool.Exec(ctx, `UPDATE instances SET `+setClause+` WHERE id = $1 AND status = ANY($3)`, id, to, from)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

// FailStaleProvisioning 将长时间停留在 pending/provisioning 的实例置为 failed，避免占满配额。
func (db *DB) FailStaleProvisioning(ctx context.Context, before time.Time) (int64, error) {
	tag, err := db.pool.Exec(ctx, `UPDATE instances SET status = 'failed', destroy_reason = '编排超时（后台清扫）'
		WHERE status IN ('pending', 'provisioning') AND created_at <= $1`, before)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// CountActiveInstances 统计未销毁实例总数，用于单机配额。
func (db *DB) CountActiveInstances(ctx context.Context) (int, error) {
	var count int
	err := db.pool.QueryRow(ctx, `SELECT count(*) FROM instances WHERE status IN ('pending', 'provisioning', 'running', 'stopped')`).Scan(&count)
	return count, err
}

// CountActiveInstancesByOwner 统计单个用户未销毁实例数。
func (db *DB) CountActiveInstancesByOwner(ctx context.Context, ownerID uuid.UUID) (int, error) {
	var count int
	err := db.pool.QueryRow(ctx, `SELECT count(*) FROM instances
		WHERE owner_id = $1 AND status IN ('pending', 'provisioning', 'running', 'stopped')`, ownerID).Scan(&count)
	return count, err
}

// ExpiredInstances 返回已到期或所属演练已结束的实例。
func (db *DB) ExpiredInstances(ctx context.Context, now time.Time, limit int) ([]Instance, error) {
	if limit <= 0 {
		limit = 200
	}
	rows, err := db.pool.Query(ctx, `SELECT `+instanceColumns+` FROM instances i
		WHERE i.status IN ('pending', 'provisioning', 'running', 'stopped')
		  AND (i.expires_at <= $1 OR EXISTS (
		      SELECT 1 FROM exercises e WHERE e.id = i.exercise_id AND (e.status IN ('closed', 'destroyed') OR e.end_at <= $1)))
		ORDER BY i.expires_at LIMIT $2`, now, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Instance, 0, limit)
	for rows.Next() {
		instance, err := scanInstance(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *instance)
	}
	return items, rows.Err()
}

// InstancesByExercise 列出演练下全部实例。
func (db *DB) InstancesByExercise(ctx context.Context, exerciseID uuid.UUID) ([]Instance, error) {
	return db.ListInstances(ctx, InstanceFilter{ExerciseID: &exerciseID, Limit: 500})
}

// InstancesByAuthorization 列出授权书关联演练下的全部实例（授权到期强制销毁用）。
func (db *DB) InstancesByAuthorization(ctx context.Context, authorizationID uuid.UUID) ([]Instance, error) {
	rows, err := db.pool.Query(ctx, `SELECT `+instanceColumnsQualified+` FROM instances i
		JOIN exercises e ON e.id = i.exercise_id
		WHERE e.authorization_id = $1 AND i.status <> 'destroyed'`, authorizationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Instance, 0, 16)
	for rows.Next() {
		instance, err := scanInstance(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *instance)
	}
	return items, rows.Err()
}

// InstanceStatusCounts 返回各状态实例数量，用于态势大屏。
func (db *DB) InstanceStatusCounts(ctx context.Context) (map[string]int, error) {
	rows, err := db.pool.Query(ctx, `SELECT status, count(*) FROM instances GROUP BY status`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var status string
		var count int
		if err := rows.Scan(&status, &count); err != nil {
			return nil, err
		}
		out[status] = count
	}
	return out, rows.Err()
}

// InstanceParticipants 返回实例参与人明细：负责人（owner）与在实例上留下过程记录、
// 关卡提交、提示使用或报告的用户，合并为一份按首次活动时间排序的清单。
func (db *DB) InstanceParticipants(ctx context.Context, instanceID uuid.UUID) ([]InstanceParticipant, error) {
	rows, err := db.pool.Query(ctx, `WITH actors AS (
			SELECT owner_id AS user_id FROM instances WHERE id = $1
			UNION
			SELECT actor_id FROM process_events WHERE instance_id = $1 AND actor_id IS NOT NULL
			UNION
			SELECT actor_id FROM submissions WHERE instance_id = $1
			UNION
			SELECT actor_id FROM reports WHERE instance_id = $1
			UNION
			SELECT actor_id FROM hint_usages WHERE instance_id = $1
		), activity AS (
			SELECT actor_id, count(*) AS events, min(occurred_at) AS first_seen, max(occurred_at) AS last_seen
			FROM process_events WHERE instance_id = $1 AND actor_id IS NOT NULL GROUP BY actor_id
		), subs AS (
			SELECT actor_id, count(*) AS total, count(*) FILTER (WHERE correct) AS correct
			FROM submissions WHERE instance_id = $1 GROUP BY actor_id
		), hints AS (
			SELECT actor_id, count(*) AS total FROM hint_usages WHERE instance_id = $1 GROUP BY actor_id
		)
		SELECT u.id, u.username, u.display_name, u.role, (u.id = i.owner_id) AS is_owner,
			a.first_seen, a.last_seen, COALESCE(a.events, 0),
			COALESCE(s.total, 0), COALESCE(s.correct, 0), COALESCE(h.total, 0),
			(r.id IS NOT NULL) AS has_report, r.submitted_at, r.archive_no
		FROM actors ac
		JOIN users u ON u.id = ac.user_id
		JOIN instances i ON i.id = $1
		LEFT JOIN activity a ON a.actor_id = u.id
		LEFT JOIN subs s ON s.actor_id = u.id
		LEFT JOIN hints h ON h.actor_id = u.id
		LEFT JOIN reports r ON r.instance_id = $1 AND r.actor_id = u.id
		ORDER BY is_owner DESC, a.first_seen NULLS LAST, u.username`, instanceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]InstanceParticipant, 0, 8)
	for rows.Next() {
		var item InstanceParticipant
		if err := rows.Scan(&item.UserID, &item.Username, &item.DisplayName, &item.Role, &item.IsOwner,
			&item.FirstSeenAt, &item.LastSeenAt, &item.ProcessEvents, &item.Submissions, &item.CorrectSubmissions,
			&item.HintsUsed, &item.HasReport, &item.ReportSubmittedAt, &item.ArchiveNo); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}
