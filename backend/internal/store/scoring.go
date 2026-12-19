package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// InsertSubmission 写入关卡提交并按「正确优先」合并：
// 首次错误不锁定成绩，后续提交正确会改判并参与计分；已正确后重复提交不会回退。
// 返回 created（是否首次提交）、newlyCorrect（本次是否完成改判）、finalCorrect（最终是否已通关）。
func (db *DB) InsertSubmission(ctx context.Context, s *Submission) (bool, bool, bool, error) {
	if s.ID == uuid.Nil {
		s.ID = uuid.New()
	}
	var finalCorrect, previousCorrect, first bool
	err := db.pool.QueryRow(ctx, `WITH previous AS (
			SELECT correct FROM submissions
			WHERE instance_id = $2 AND objective_id = $3 AND actor_id = $4
		), upsert AS (
			INSERT INTO submissions (id, instance_id, objective_id, actor_id, value_hash, correct)
			VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT (instance_id, objective_id, actor_id) DO UPDATE SET
				value_hash = EXCLUDED.value_hash,
				correct = submissions.correct OR EXCLUDED.correct,
				created_at = CASE WHEN EXCLUDED.correct AND NOT submissions.correct THEN now() ELSE submissions.created_at END
			RETURNING correct
		)
		SELECT upsert.correct, COALESCE(previous.correct, false), previous.correct IS NULL
		FROM upsert LEFT JOIN previous ON TRUE`,
		s.ID, s.InstanceID, s.ObjectiveID, s.ActorID, s.ValueHash, s.Correct).
		Scan(&finalCorrect, &previousCorrect, &first)
	if err != nil {
		return false, false, false, err
	}
	return first, finalCorrect && !previousCorrect, finalCorrect, nil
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
	rows, err := db.pool.Query(ctx, `SELECT id, scene_version_id, key, name, points, skill_points, hints, flag_hash
		FROM objectives WHERE scene_version_id = $1 ORDER BY key`, versionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Objective, 0, 8)
	for rows.Next() {
		var o Objective
		if err := rows.Scan(&o.ID, &o.SceneVersionID, &o.Key, &o.Name, &o.Points, &o.SkillPoints, &o.Hints, &o.FlagHash); err != nil {
			return nil, err
		}
		items = append(items, o)
	}
	return items, rows.Err()
}

// ObjectiveByKey 按 key 查询关卡。
func (db *DB) ObjectiveByKey(ctx context.Context, versionID uuid.UUID, key string) (*Objective, error) {
	var o Objective
	err := db.pool.QueryRow(ctx, `SELECT id, scene_version_id, key, name, points, skill_points, hints, flag_hash
		FROM objectives WHERE scene_version_id = $1 AND key = $2`, versionID, key).
		Scan(&o.ID, &o.SceneVersionID, &o.Key, &o.Name, &o.Points, &o.SkillPoints, &o.Hints, &o.FlagHash)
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

const reportColumns = `id, instance_id, actor_id, content, submitted_at, reviewed_by, review_score, reviewed_at,
	archive_no, archived_at, html_path, pdf_path, exported_at`

func scanReport(row pgx.Row) (*Report, error) {
	var r Report
	if err := row.Scan(&r.ID, &r.InstanceID, &r.ActorID, &r.Content, &r.SubmittedAt, &r.ReviewedBy, &r.ReviewScore, &r.ReviewedAt,
		&r.ArchiveNo, &r.ArchivedAt, &r.HTMLPath, &r.PDFPath, &r.ExportedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &r, nil
}

// ReportByInstanceActor 查询报告。
func (db *DB) ReportByInstanceActor(ctx context.Context, instanceID, actorID uuid.UUID) (*Report, error) {
	return scanReport(db.pool.QueryRow(ctx, `SELECT `+reportColumns+` FROM reports WHERE instance_id = $1 AND actor_id = $2`, instanceID, actorID))
}

// ReportByID 按报告 ID 查询。
func (db *DB) ReportByID(ctx context.Context, id uuid.UUID) (*Report, error) {
	return scanReport(db.pool.QueryRow(ctx, `SELECT `+reportColumns+` FROM reports WHERE id = $1`, id))
}

// AssignReportArchive 为报告分配归档编号（幂等）：HYSL-RPT-<YYYYMMDD>-<五位序号>。
func (db *DB) AssignReportArchive(ctx context.Context, instanceID, actorID uuid.UUID) (*Report, error) {
	var seq int64
	if err := db.pool.QueryRow(ctx, `SELECT nextval('report_archive_seq')`).Scan(&seq); err != nil {
		return nil, err
	}
	archiveNo := fmt.Sprintf("HYSL-RPT-%s-%05d", time.Now().Format("20060102"), seq)
	return scanReport(db.pool.QueryRow(ctx, `UPDATE reports
		SET archive_no = COALESCE(archive_no, $3), archived_at = COALESCE(archived_at, now())
		WHERE instance_id = $1 AND actor_id = $2
		RETURNING `+reportColumns, instanceID, actorID, archiveNo))
}

// UpdateReportArtifacts 记录导出文件路径与导出时间。
func (db *DB) UpdateReportArtifacts(ctx context.Context, reportID uuid.UUID, htmlPath, pdfPath string) (*Report, error) {
	return scanReport(db.pool.QueryRow(ctx, `UPDATE reports
		SET html_path = $2, pdf_path = $3, exported_at = now()
		WHERE id = $1
		RETURNING `+reportColumns, reportID, htmlPath, pdfPath))
}

// InsertHintUsage 写入提示使用记录；同一实例、同一人、同一关卡、同一提示只扣一次分。
func (db *DB) InsertHintUsage(ctx context.Context, h *HintUsage) (bool, error) {
	if h.ID == uuid.Nil {
		h.ID = uuid.New()
	}
	tag, err := db.pool.Exec(ctx, `INSERT INTO hint_usages (id, instance_id, actor_id, objective_id, hint_index, hint_text, penalty)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (instance_id, actor_id, objective_id, hint_index) DO NOTHING`,
		h.ID, h.InstanceID, h.ActorID, h.ObjectiveID, h.Index, h.Text, h.Penalty)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() == 0 {
		return false, nil
	}
	if err := db.pool.QueryRow(ctx, `SELECT used_at FROM hint_usages WHERE id = $1`, h.ID).Scan(&h.UsedAt); err != nil {
		return true, err
	}
	return true, nil
}

// ListHintUsages 查询某人在实例上的提示使用记录。
func (db *DB) ListHintUsages(ctx context.Context, instanceID, actorID uuid.UUID) ([]HintUsage, error) {
	rows, err := db.pool.Query(ctx, `SELECT id, instance_id, actor_id, objective_id, hint_index, hint_text, penalty, used_at
		FROM hint_usages WHERE instance_id = $1 AND actor_id = $2 ORDER BY used_at, hint_index`, instanceID, actorID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]HintUsage, 0, 8)
	for rows.Next() {
		var h HintUsage
		if err := rows.Scan(&h.ID, &h.InstanceID, &h.ActorID, &h.ObjectiveID, &h.Index, &h.Text, &h.Penalty, &h.UsedAt); err != nil {
			return nil, err
		}
		items = append(items, h)
	}
	return items, rows.Err()
}

// HintStatsFor 返回提示使用次数与累计扣分。
func (db *DB) HintStatsFor(ctx context.Context, instanceID, actorID uuid.UUID) (int, float64, error) {
	var count int
	var penalty float64
	err := db.pool.QueryRow(ctx, `SELECT count(*), COALESCE(sum(penalty), 0)
		FROM hint_usages WHERE instance_id = $1 AND actor_id = $2`, instanceID, actorID).Scan(&count, &penalty)
	return count, penalty, err
}

// InsertViolation 写入禁止行为违规记录。
func (db *DB) InsertViolation(ctx context.Context, v *Violation) error {
	if v.ID == uuid.Nil {
		v.ID = uuid.New()
	}
	return db.pool.QueryRow(ctx, `INSERT INTO compliance_violations (id, instance_id, actor_id, action, detail)
		VALUES ($1, $2, $3, $4, $5) RETURNING occurred_at`,
		v.ID, v.InstanceID, v.ActorID, v.Action, v.Detail).Scan(&v.OccurredAt)
}

// CountViolations 统计实例的违规次数，用于扣分。
func (db *DB) CountViolations(ctx context.Context, instanceID uuid.UUID) (int, error) {
	var count int
	err := db.pool.QueryRow(ctx, `SELECT count(*) FROM compliance_violations WHERE instance_id = $1`, instanceID).Scan(&count)
	return count, err
}

// ListViolations 列出实例的违规记录。
func (db *DB) ListViolations(ctx context.Context, instanceID uuid.UUID) ([]Violation, error) {
	rows, err := db.pool.Query(ctx, `SELECT id, instance_id, actor_id, action, detail, occurred_at
		FROM compliance_violations WHERE instance_id = $1 ORDER BY occurred_at`, instanceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Violation, 0, 8)
	for rows.Next() {
		var v Violation
		if err := rows.Scan(&v.ID, &v.InstanceID, &v.ActorID, &v.Action, &v.Detail, &v.OccurredAt); err != nil {
			return nil, err
		}
		items = append(items, v)
	}
	return items, rows.Err()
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
