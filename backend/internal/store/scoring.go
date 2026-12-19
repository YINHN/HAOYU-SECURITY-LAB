package store

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// InsertSubmission 写入关卡提交；同一实例+关卡+人只保留首次成绩。
func (db *DB) InsertSubmission(ctx context.Context, s *Submission) (bool, error) {
	if s.ID == uuid.Nil {
		s.ID = uuid.New()
	}
	tag, err := db.pool.Exec(ctx, `INSERT INTO submissions (id, instance_id, objective_id, actor_id, value_hash, correct)
		VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (instance_id, objective_id, actor_id) DO NOTHING`,
		s.ID, s.InstanceID, s.ObjectiveID, s.ActorID, s.ValueHash, s.Correct)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// ListSubmissions 列出实例下某人的提交记录。
func (db *DB) ListSubmissions(ctx context.Context, instanceID, actorID uuid.UUID) ([]Submission, error) {
	rows, err := db.pool.Query(ctx, `SELECT id, instance_id, objective_id, actor_id, correct, created_at
		FROM submissions WHERE instance_id = $1 AND actor_id = $2 ORDER BY created_at`, instanceID, actorID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Submission, 0, 8)
	for rows.Next() {
		var s Submission
		if err := rows.Scan(&s.ID, &s.InstanceID, &s.ObjectiveID, &s.ActorID, &s.Correct, &s.CreatedAt); err != nil {
			return nil, err
		}
		items = append(items, s)
	}
	return items, rows.Err()
}

// ObjectivesByVersion 返回版本下全部关卡。
func (db *DB) ObjectivesByVersion(ctx context.Context, versionID uuid.UUID) ([]Objective, error) {
	rows, err := db.pool.Query(ctx, `SELECT id, scene_version_id, key, name, points, skill_points, flag_hash
		FROM objectives WHERE scene_version_id = $1 ORDER BY key`, versionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Objective, 0, 8)
	for rows.Next() {
		var o Objective
		if err := rows.Scan(&o.ID, &o.SceneVersionID, &o.Key, &o.Name, &o.Points, &o.SkillPoints, &o.FlagHash); err != nil {
			return nil, err
		}
		items = append(items, o)
	}
	return items, rows.Err()
}

// ObjectiveByKey 按 key 查询关卡。
func (db *DB) ObjectiveByKey(ctx context.Context, versionID uuid.UUID, key string) (*Objective, error) {
	var o Objective
	err := db.pool.QueryRow(ctx, `SELECT id, scene_version_id, key, name, points, skill_points, flag_hash
		FROM objectives WHERE scene_version_id = $1 AND key = $2`, versionID, key).
		Scan(&o.ID, &o.SceneVersionID, &o.Key, &o.Name, &o.Points, &o.SkillPoints, &o.FlagHash)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &o, nil
}

// UpsertReport 提交或更新演练报告，重新提交会清空既有评分等待复核。
func (db *DB) UpsertReport(ctx context.Context, r *Report) error {
	if r.ID == uuid.Nil {
		r.ID = uuid.New()
	}
	_, err := db.pool.Exec(ctx, `INSERT INTO reports (id, instance_id, actor_id, content)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (instance_id, actor_id) DO UPDATE SET content = EXCLUDED.content, submitted_at = now(),
			reviewed_by = NULL, review_score = NULL, reviewed_at = NULL`,
		r.ID, r.InstanceID, r.ActorID, r.Content)
	return err
}

// ReportByInstanceActor 查询报告。
func (db *DB) ReportByInstanceActor(ctx context.Context, instanceID, actorID uuid.UUID) (*Report, error) {
	var r Report
	err := db.pool.QueryRow(ctx, `SELECT id, instance_id, actor_id, content, submitted_at, reviewed_by, review_score, reviewed_at
		FROM reports WHERE instance_id = $1 AND actor_id = $2`, instanceID, actorID).
		Scan(&r.ID, &r.InstanceID, &r.ActorID, &r.Content, &r.SubmittedAt, &r.ReviewedBy, &r.ReviewScore, &r.ReviewedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &r, nil
}

// ReviewReport 复核报告并给出报告分（0-100）。
func (db *DB) ReviewReport(ctx context.Context, id, reviewerID uuid.UUID, score float64) error {
	tag, err := db.pool.Exec(ctx, `UPDATE reports SET reviewed_by = $2, review_score = $3, reviewed_at = now() WHERE id = $1`, id, reviewerID, score)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// UpsertScoreSheet 写入评分明细（同实例同人只保留最新一次）。
func (db *DB) UpsertScoreSheet(ctx context.Context, s *ScoreSheet) error {
	if s.ID == uuid.Nil {
		s.ID = uuid.New()
	}
	tag, err := db.pool.Exec(ctx, `INSERT INTO score_sheets
		(id, exercise_id, instance_id, actor_id, depth, level_score, depth_coefficient, skill_coverage, deductions,
		 process_score, report_score, total, detail)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
		ON CONFLICT (instance_id, actor_id) DO UPDATE SET depth = EXCLUDED.depth, level_score = EXCLUDED.level_score,
			depth_coefficient = EXCLUDED.depth_coefficient, skill_coverage = EXCLUDED.skill_coverage,
			deductions = EXCLUDED.deductions, process_score = EXCLUDED.process_score, report_score = EXCLUDED.report_score,
			total = EXCLUDED.total, detail = EXCLUDED.detail, computed_at = now()
		WHERE score_sheets.sealed_at IS NULL`,
		s.ID, s.ExerciseID, s.InstanceID, s.ActorID, s.Depth, s.LevelScore, s.DepthCoefficient, s.SkillCoverage,
		s.Deductions, s.ProcessScore, s.ReportScore, s.Total, s.Detail)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrSealed
	}
	return nil
}

// ScoreSheetByInstanceActor 查询评分明细。
func (db *DB) ScoreSheetByInstanceActor(ctx context.Context, instanceID, actorID uuid.UUID) (*ScoreSheet, error) {
	var s ScoreSheet
	err := db.pool.QueryRow(ctx, `SELECT id, exercise_id, instance_id, actor_id, depth, level_score, depth_coefficient,
		skill_coverage, deductions, process_score, report_score, total, detail, sealed_at, computed_at
		FROM score_sheets WHERE instance_id = $1 AND actor_id = $2`, instanceID, actorID).
		Scan(&s.ID, &s.ExerciseID, &s.InstanceID, &s.ActorID, &s.Depth, &s.LevelScore, &s.DepthCoefficient,
			&s.SkillCoverage, &s.Deductions, &s.ProcessScore, &s.ReportScore, &s.Total, &s.Detail, &s.SealedAt, &s.ComputedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &s, nil
}

// ListScoreSheets 列出演练评分（大屏与排行榜）。
func (db *DB) ListScoreSheets(ctx context.Context, exerciseID uuid.UUID) ([]ScoreSheet, error) {
	rows, err := db.pool.Query(ctx, `SELECT id, exercise_id, instance_id, actor_id, depth, level_score, depth_coefficient,
		skill_coverage, deductions, process_score, report_score, total, detail, sealed_at, computed_at
		FROM score_sheets WHERE exercise_id = $1 ORDER BY total DESC`, exerciseID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]ScoreSheet, 0, 16)
	for rows.Next() {
		var s ScoreSheet
		if err := rows.Scan(&s.ID, &s.ExerciseID, &s.InstanceID, &s.ActorID, &s.Depth, &s.LevelScore, &s.DepthCoefficient,
			&s.SkillCoverage, &s.Deductions, &s.ProcessScore, &s.ReportScore, &s.Total, &s.Detail, &s.SealedAt, &s.ComputedAt); err != nil {
			return nil, err
		}
		items = append(items, s)
	}
	return items, rows.Err()
}

// SealScores 封存演练评分，此后不可再改写。
func (db *DB) SealScores(ctx context.Context, exerciseID uuid.UUID) (int64, error) {
	tag, err := db.pool.Exec(ctx, `UPDATE score_sheets SET sealed_at = now() WHERE exercise_id = $1 AND sealed_at IS NULL`, exerciseID)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// AppendProcessEvent 记录过程事件（终端/跳板机双通道）。
func (db *DB) AppendProcessEvent(ctx context.Context, e *ProcessEvent) error {
	payload := e.Payload
	if len(payload) == 0 {
		payload = []byte(`{}`)
	}
	return db.pool.QueryRow(ctx, `INSERT INTO process_events (instance_id, actor_id, channel, kind, payload)
		VALUES ($1, $2, $3, $4, $5) RETURNING id, occurred_at`, e.InstanceID, e.ActorID, e.Channel, e.Kind, payload).
		Scan(&e.ID, &e.OccurredAt)
}

// ProcessStats 汇总某人在某实例上的过程数据，用于过程分。
type ProcessStats struct {
	Events   int
	Channels []string
	FirstAt  *time.Time
	LastAt   *time.Time
}

// ProcessStatsFor 统计过程记录。
func (db *DB) ProcessStatsFor(ctx context.Context, instanceID, actorID uuid.UUID) (ProcessStats, error) {
	var stats ProcessStats
	err := db.pool.QueryRow(ctx, `SELECT count(*), COALESCE(array_agg(DISTINCT channel), '{}'), min(occurred_at), max(occurred_at)
		FROM process_events WHERE instance_id = $1 AND actor_id = $2`, instanceID, actorID).
		Scan(&stats.Events, &stats.Channels, &stats.FirstAt, &stats.LastAt)
	return stats, err
}

// ListProcessEvents 分页读取过程记录（过程回放）。
func (db *DB) ListProcessEvents(ctx context.Context, instanceID uuid.UUID, afterID int64, limit int) ([]ProcessEvent, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	rows, err := db.pool.Query(ctx, `SELECT id, instance_id, actor_id, channel, kind, payload, occurred_at
		FROM process_events WHERE instance_id = $1 AND id > $2 ORDER BY id LIMIT $3`, instanceID, afterID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]ProcessEvent, 0, limit)
	for rows.Next() {
		var e ProcessEvent
		if err := rows.Scan(&e.ID, &e.InstanceID, &e.ActorID, &e.Channel, &e.Kind, &e.Payload, &e.OccurredAt); err != nil {
			return nil, err
		}
		items = append(items, e)
	}
	return items, rows.Err()
}
