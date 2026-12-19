package store

import (
	"context"
	"strings"
	"time"

	"github.com/google/uuid"
)

// ReportArchiveFilter 是报告归档检索条件。
type ReportArchiveFilter struct {
	From          *time.Time
	To            *time.Time
	SceneKey      string
	ParticipantID *uuid.UUID
	// Participant 按所属人用户名或姓名模糊匹配，便于审计员直接检索。
	Participant string
	ArchiveNo   string
	// ArchiveNos 为空时按筛选条件导出；非空时仅导出勾选的归档编号。
	ArchiveNos []string
	Page       int
	PageSize   int
}

// Normalize 补齐分页默认值并限制单页上限。
func (f *ReportArchiveFilter) Normalize() {
	if f.Page <= 0 {
		f.Page = 1
	}
	if f.PageSize <= 0 {
		f.PageSize = 20
	}
	if f.PageSize > 100 {
		f.PageSize = 100
	}
}

// ReportArchiveRow 是报告归档检索结果行。
type ReportArchiveRow struct {
	ReportID         uuid.UUID  `json:"reportId"`
	ArchiveNo        string     `json:"archiveNo"`
	SubmittedAt      time.Time  `json:"submittedAt"`
	ArchivedAt       *time.Time `json:"archivedAt,omitempty"`
	ExportedAt       *time.Time `json:"exportedAt,omitempty"`
	ReviewScore      *float64   `json:"reviewScore,omitempty"`
	ReviewedAt       *time.Time `json:"reviewedAt,omitempty"`
	InstanceID       uuid.UUID  `json:"instanceId"`
	ExerciseID       uuid.UUID  `json:"exerciseId"`
	ExerciseCode     string     `json:"exerciseCode"`
	ExerciseName     string     `json:"exerciseName"`
	SceneKey         string     `json:"sceneKey"`
	TargetKey        string     `json:"targetKey"`
	OwnerID          uuid.UUID  `json:"ownerId"`
	OwnerUsername    string     `json:"ownerUsername"`
	OwnerDisplayName string     `json:"ownerDisplayName"`
}

const reportArchiveSelect = `SELECT r.id, r.archive_no, r.submitted_at, r.archived_at, r.exported_at,
		r.review_score, r.reviewed_at, i.id, e.id, e.code, e.name, i.scene_key, i.target_key,
		u.id, u.username, u.display_name
	FROM reports r
	JOIN instances i ON i.id = r.instance_id
	JOIN exercises e ON e.id = i.exercise_id
	JOIN users u ON u.id = r.actor_id
	WHERE r.archive_no IS NOT NULL`

func reportArchiveWhere(filter ReportArchiveFilter, args *[]any) string {
	where := ""
	if filter.From != nil {
		*args = append(*args, *filter.From)
		where += ` AND COALESCE(r.archived_at, r.submitted_at) >= $` + itoa(len(*args))
	}
	if filter.To != nil {
		*args = append(*args, *filter.To)
		where += ` AND COALESCE(r.archived_at, r.submitted_at) <= $` + itoa(len(*args))
	}
	if filter.SceneKey != "" {
		*args = append(*args, filter.SceneKey)
		where += ` AND i.scene_key = $` + itoa(len(*args))
	}
	if filter.ParticipantID != nil {
		*args = append(*args, *filter.ParticipantID)
		where += ` AND r.actor_id = $` + itoa(len(*args))
	}
	if filter.Participant != "" {
		*args = append(*args, "%"+escapeLike(filter.Participant)+"%")
		where += ` AND (u.username ILIKE $` + itoa(len(*args)) + ` ESCAPE '\' OR u.display_name ILIKE $` + itoa(len(*args)) + ` ESCAPE '\')`
	}
	if filter.ArchiveNo != "" {
		*args = append(*args, escapeLike(filter.ArchiveNo)+"%")
		where += ` AND r.archive_no LIKE $` + itoa(len(*args)) + ` ESCAPE '\'`
	}
	if len(filter.ArchiveNos) > 0 {
		*args = append(*args, filter.ArchiveNos)
		where += ` AND r.archive_no = ANY($` + itoa(len(*args)) + `)`
	}
	return where
}

// escapeLike 转义 LIKE 通配符，避免用户输入改变匹配语义。
func escapeLike(value string) string {
	replacer := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return replacer.Replace(value)
}

// ListReportArchives 分页检索报告归档，返回当页结果与总数。
func (db *DB) ListReportArchives(ctx context.Context, filter ReportArchiveFilter) ([]ReportArchiveRow, int, error) {
	filter.Normalize()
	args := make([]any, 0, 8)
	where := reportArchiveWhere(filter, &args)

	var total int
	if err := db.pool.QueryRow(ctx, `SELECT count(*) FROM reports r
		JOIN instances i ON i.id = r.instance_id
		JOIN exercises e ON e.id = i.exercise_id
		JOIN users u ON u.id = r.actor_id
		WHERE r.archive_no IS NOT NULL`+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	listArgs := append(append([]any{}, args...), filter.PageSize, (filter.Page-1)*filter.PageSize)
	query := reportArchiveSelect + where +
		` ORDER BY COALESCE(r.archived_at, r.submitted_at) DESC, r.id
		LIMIT $` + itoa(len(listArgs)-1) + ` OFFSET $` + itoa(len(listArgs))
	rows, err := db.pool.Query(ctx, query, listArgs...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := make([]ReportArchiveRow, 0, filter.PageSize)
	for rows.Next() {
		var row ReportArchiveRow
		if err := rows.Scan(&row.ReportID, &row.ArchiveNo, &row.SubmittedAt, &row.ArchivedAt, &row.ExportedAt,
			&row.ReviewScore, &row.ReviewedAt, &row.InstanceID, &row.ExerciseID, &row.ExerciseCode, &row.ExerciseName,
			&row.SceneKey, &row.TargetKey, &row.OwnerID, &row.OwnerUsername, &row.OwnerDisplayName); err != nil {
			return nil, 0, err
		}
		items = append(items, row)
	}
	return items, total, rows.Err()
}

// ReportArchiveExportRows 返回批量导出所需的归档行（最多 limit 条，按归档时间正序）。
func (db *DB) ReportArchiveExportRows(ctx context.Context, filter ReportArchiveFilter, limit int) ([]ReportArchiveRow, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	args := make([]any, 0, 8)
	where := reportArchiveWhere(filter, &args)
	args = append(args, limit)
	query := reportArchiveSelect + where +
		` ORDER BY COALESCE(r.archived_at, r.submitted_at), r.id LIMIT $` + itoa(len(args))
	rows, err := db.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]ReportArchiveRow, 0, limit)
	for rows.Next() {
		var row ReportArchiveRow
		if err := rows.Scan(&row.ReportID, &row.ArchiveNo, &row.SubmittedAt, &row.ArchivedAt, &row.ExportedAt,
			&row.ReviewScore, &row.ReviewedAt, &row.InstanceID, &row.ExerciseID, &row.ExerciseCode, &row.ExerciseName,
			&row.SceneKey, &row.TargetKey, &row.OwnerID, &row.OwnerUsername, &row.OwnerDisplayName); err != nil {
			return nil, err
		}
		items = append(items, row)
	}
	return items, rows.Err()
}
