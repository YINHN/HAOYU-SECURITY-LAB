package store

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const sessionRecordingColumns = `id, instance_id, channel, actor_id, actor_name, storage_path, started_at, ended_at,
	bytes, events, sha256, sealed, retain_until, created_at`

func scanSessionRecording(row pgx.Row) (*SessionRecording, error) {
	var r SessionRecording
	if err := row.Scan(&r.ID, &r.InstanceID, &r.Channel, &r.ActorID, &r.ActorName, &r.StoragePath, &r.StartedAt,
		&r.EndedAt, &r.Bytes, &r.Events, &r.SHA256, &r.Sealed, &r.RetainUntil, &r.CreatedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &r, nil
}

// CreateSessionRecording 写入录制索引（会话开始时调用），返回数据库生成的开录时间。
func (db *DB) CreateSessionRecording(ctx context.Context, r *SessionRecording) error {
	if r.ID == uuid.Nil {
		r.ID = uuid.New()
	}
	if r.StartedAt.IsZero() {
		r.StartedAt = time.Now()
	}
	return db.pool.QueryRow(ctx, `INSERT INTO session_recordings
		(id, instance_id, channel, actor_id, actor_name, storage_path, started_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING created_at`,
		r.ID, r.InstanceID, r.Channel, r.ActorID, r.ActorName, r.StoragePath, r.StartedAt).Scan(&r.CreatedAt)
}

// SealSessionRecording 封存录制索引：写入结束时间、字节数、事件数、文件哈希与留存截止时间。
func (db *DB) SealSessionRecording(ctx context.Context, id uuid.UUID, endedAt time.Time, bytes, events int64, sha256 string, retainUntil time.Time) error {
	tag, err := db.pool.Exec(ctx, `UPDATE session_recordings
		SET ended_at = $2, bytes = $3, events = $4, sha256 = $5, sealed = true, retain_until = $6
		WHERE id = $1 AND NOT sealed`, id, endedAt, bytes, events, sha256, retainUntil)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

// SessionRecordingByID 按 ID 查询录制索引。
func (db *DB) SessionRecordingByID(ctx context.Context, id uuid.UUID) (*SessionRecording, error) {
	return scanSessionRecording(db.pool.QueryRow(ctx, `SELECT `+sessionRecordingColumns+` FROM session_recordings WHERE id = $1`, id))
}

// ListSessionRecordings 按实例与时间窗列出录制索引。
func (db *DB) ListSessionRecordings(ctx context.Context, instanceID uuid.UUID, from, to *time.Time) ([]SessionRecording, error) {
	query := `SELECT ` + sessionRecordingColumns + ` FROM session_recordings WHERE instance_id = $1`
	args := []any{instanceID}
	if from != nil {
		args = append(args, *from)
		query += ` AND started_at >= $` + itoa(len(args))
	}
	if to != nil {
		args = append(args, *to)
		query += ` AND started_at <= $` + itoa(len(args))
	}
	query += ` ORDER BY started_at`
	rows, err := db.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]SessionRecording, 0, 8)
	for rows.Next() {
		item, err := scanSessionRecording(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *item)
	}
	return items, rows.Err()
}

// ExpiredSessionRecordings 返回已超过留存截止时间的录制索引，供清扫器删除。
func (db *DB) ExpiredSessionRecordings(ctx context.Context, now time.Time, limit int) ([]SessionRecording, error) {
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	rows, err := db.pool.Query(ctx, `SELECT `+sessionRecordingColumns+` FROM session_recordings
		WHERE sealed AND retain_until IS NOT NULL AND retain_until <= $1 ORDER BY retain_until LIMIT $2`, now, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]SessionRecording, 0, limit)
	for rows.Next() {
		item, err := scanSessionRecording(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *item)
	}
	return items, rows.Err()
}

// DeleteSessionRecording 删除录制索引（磁盘文件由调用方先移除）。
func (db *DB) DeleteSessionRecording(ctx context.Context, id uuid.UUID) error {
	_, err := db.pool.Exec(ctx, `DELETE FROM session_recordings WHERE id = $1`, id)
	return err
}

// SealStaleSessionRecordings 封存长时间未正常关闭的录制（进程异常退出兜底），并绑定留存截止时间。
func (db *DB) SealStaleSessionRecordings(ctx context.Context, before, retainUntil time.Time) (int64, error) {
	tag, err := db.pool.Exec(ctx, `UPDATE session_recordings
		SET sealed = true, ended_at = now(), retain_until = $2
		WHERE NOT sealed AND started_at < $1`, before, retainUntil)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}
