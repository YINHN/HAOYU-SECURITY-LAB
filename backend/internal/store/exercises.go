package store

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const exerciseColumns = `id, code, name, scene_key, authorization_id, status, start_at, end_at, created_by, created_at, updated_at,
	activated_at, closed_at, destroyed_at`

func scanExercise(row pgx.Row) (*Exercise, error) {
	var e Exercise
	if err := row.Scan(&e.ID, &e.Code, &e.Name, &e.SceneKey, &e.AuthorizationID, &e.Status, &e.StartAt, &e.EndAt, &e.CreatedBy,
		&e.CreatedAt, &e.UpdatedAt, &e.ActivatedAt, &e.ClosedAt, &e.DestroyedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &e, nil
}

// CreateExercise 创建演练（初始为 draft）。
func (db *DB) CreateExercise(ctx context.Context, e *Exercise) error {
	if e.ID == uuid.Nil {
		e.ID = uuid.New()
	}
	_, err := db.pool.Exec(ctx, `INSERT INTO exercises (id, code, name, scene_key, authorization_id, status, start_at, end_at, created_by)
		VALUES ($1, $2, $3, $4, $5, COALESCE(NULLIF($6, ''), 'draft'), $7, $8, $9)`,
		e.ID, e.Code, e.Name, e.SceneKey, e.AuthorizationID, e.Status, e.StartAt, e.EndAt, e.CreatedBy)
	return err
}

// ExerciseByID 按 ID 查询演练。
func (db *DB) ExerciseByID(ctx context.Context, id uuid.UUID) (*Exercise, error) {
	return scanExercise(db.pool.QueryRow(ctx, `SELECT `+exerciseColumns+` FROM exercises WHERE id = $1`, id))
}

// ListExercises 列出演练（最新在前）。
func (db *DB) ListExercises(ctx context.Context, limit int) ([]Exercise, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows, err := db.pool.Query(ctx, `SELECT `+exerciseColumns+` FROM exercises ORDER BY created_at DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Exercise, 0, limit)
	for rows.Next() {
		e, err := scanExercise(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *e)
	}
	return items, rows.Err()
}

// ActivateExercise 激活演练；仅 draft/ready 可激活，且必须落在时间窗内。
func (db *DB) ActivateExercise(ctx context.Context, id uuid.UUID, now time.Time) error {
	tag, err := db.pool.Exec(ctx, `UPDATE exercises SET status = 'active', activated_at = now(), updated_at = now()
		WHERE id = $1 AND status IN ('draft', 'ready') AND start_at <= $2 AND end_at > $2`, id, now)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

// CloseExercise 关闭演练。
func (db *DB) CloseExercise(ctx context.Context, id uuid.UUID) error {
	tag, err := db.pool.Exec(ctx, `UPDATE exercises SET status = 'closed', closed_at = now(), updated_at = now()
		WHERE id = $1 AND status IN ('active', 'ready', 'draft')`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

// DestroyExercise 销毁演练（终态）。
func (db *DB) DestroyExercise(ctx context.Context, id uuid.UUID) error {
	tag, err := db.pool.Exec(ctx, `UPDATE exercises SET status = 'destroyed', destroyed_at = now(), updated_at = now()
		WHERE id = $1 AND status <> 'destroyed'`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConflict
	}
	return nil
}

// ExpiredActiveExercises 返回时间窗已结束但仍为 active 的演练。
func (db *DB) ExpiredActiveExercises(ctx context.Context, now time.Time) ([]Exercise, error) {
	rows, err := db.pool.Query(ctx, `SELECT `+exerciseColumns+` FROM exercises
		WHERE status = 'active' AND end_at <= $1`, now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Exercise, 0, 8)
	for rows.Next() {
		e, err := scanExercise(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *e)
	}
	return items, rows.Err()
}

// ActiveExercises 统计进行中的演练。
func (db *DB) ActiveExercises(ctx context.Context) ([]Exercise, error) {
	rows, err := db.pool.Query(ctx, `SELECT `+exerciseColumns+` FROM exercises WHERE status = 'active' ORDER BY start_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Exercise, 0, 8)
	for rows.Next() {
		e, err := scanExercise(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, *e)
	}
	return items, rows.Err()
}
