package api

import (
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// archiveExportRequest 是批量导出入参，字段与检索条件一致。
type archiveExportRequest struct {
	From          string   `json:"from"`
	To            string   `json:"to"`
	SceneKey      string   `json:"sceneKey"`
	ParticipantID string   `json:"participantId"`
	Participant   string   `json:"participant"`
	ArchiveNo     string   `json:"archiveNo"`
	ArchiveNos    []string `json:"archiveNos"`
}

// handleListReportArchives 分页检索报告归档。
func (a *API) handleListReportArchives(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	filter, err := archiveFilterFromQuery(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	filter.Normalize()
	rows, total, err := a.db.ListReportArchives(r.Context(), filter)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "report.archive_search", "report", "", "success", map[string]any{
		"filter": archiveFilterAudit(filter), "total": total, "page": filter.Page, "pageSize": filter.PageSize,
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"archives": rows, "total": total, "page": filter.Page, "pageSize": filter.PageSize,
	})
}

// handleExportReportArchives 按检索条件批量导出 zip（HTML/PDF + manifest.json 清单）。
func (a *API) handleExportReportArchives(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	var req archiveExportRequest
	if err := httpx.DecodeJSON(w, r, &req, 128<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	filter, err := req.filter()
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	result, err := a.instances.ExportReportArchives(r.Context(), principal, filter)
	if err != nil {
		a.audit(r, &principal, "report.archive_export", "report", "", "failure", map[string]any{
			"filter": archiveFilterAudit(filter), "error": err.Error(),
		})
		httpx.WriteError(w, r, err)
		return
	}
	defer func() { _ = os.Remove(result.Path) }()
	a.audit(r, &principal, "report.archive_export", "report", "", "success", map[string]any{
		"filter": archiveFilterAudit(filter), "count": result.Count, "filename": result.Filename,
	})
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="`+result.Filename+`"`)
	http.ServeFile(w, r, result.Path)
}

// archiveFilterFromQuery 从查询串构造检索条件。
func archiveFilterFromQuery(r *http.Request) (store.ReportArchiveFilter, error) {
	from, to, err := parseTimeRange(r)
	if err != nil {
		return store.ReportArchiveFilter{}, err
	}
	participantID, err := parseParticipantQuery(r.URL.Query().Get("participantId"))
	if err != nil {
		return store.ReportArchiveFilter{}, err
	}
	page := queryInt(r, "page", 1)
	if page < 1 {
		page = 1
	}
	pageSize := queryInt(r, "pageSize", 20)
	if pageSize < 1 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}
	return store.ReportArchiveFilter{
		From: from, To: to, SceneKey: strings.TrimSpace(r.URL.Query().Get("sceneKey")),
		ParticipantID: participantID, Participant: strings.TrimSpace(r.URL.Query().Get("participant")),
		ArchiveNo: strings.TrimSpace(r.URL.Query().Get("archiveNo")),
		Page:      page, PageSize: pageSize,
	}, nil
}

func (req archiveExportRequest) filter() (store.ReportArchiveFilter, error) {
	filter := store.ReportArchiveFilter{
		SceneKey: strings.TrimSpace(req.SceneKey), ArchiveNo: strings.TrimSpace(req.ArchiveNo),
		Participant: strings.TrimSpace(req.Participant),
	}
	for _, raw := range req.ArchiveNos {
		if value := strings.TrimSpace(raw); value != "" {
			filter.ArchiveNos = append(filter.ArchiveNos, value)
		}
	}
	if len(filter.ArchiveNos) > 500 {
		return filter, httpx.Newf(httpx.CodeValidation, "单次最多导出 500 份归档")
	}
	var err error
	if filter.From, err = parseOptionalTime("from", req.From); err != nil {
		return filter, err
	}
	if filter.To, err = parseOptionalTime("to", req.To); err != nil {
		return filter, err
	}
	if filter.From != nil && filter.To != nil && filter.To.Before(*filter.From) {
		return filter, httpx.Newf(httpx.CodeValidation, "to 必须晚于 from")
	}
	if filter.ParticipantID, err = parseParticipantQuery(req.ParticipantID); err != nil {
		return filter, err
	}
	return filter, nil
}

func parseOptionalTime(field, raw string) (*time.Time, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	parsed, err := time.Parse(time.RFC3339, raw)
	if err != nil {
		return nil, httpx.Newf(httpx.CodeValidation, "%s 不是合法的 RFC3339 时间", field)
	}
	return &parsed, nil
}

func parseParticipantQuery(raw string) (*uuid.UUID, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return nil, httpx.Newf(httpx.CodeValidation, "participantId 不是合法 UUID")
	}
	return &id, nil
}

func archiveFilterAudit(filter store.ReportArchiveFilter) map[string]any {
	view := map[string]any{}
	if filter.From != nil {
		view["from"] = filter.From.Format(time.RFC3339)
	}
	if filter.To != nil {
		view["to"] = filter.To.Format(time.RFC3339)
	}
	if filter.SceneKey != "" {
		view["sceneKey"] = filter.SceneKey
	}
	if filter.ParticipantID != nil {
		view["participantId"] = filter.ParticipantID.String()
	}
	if filter.ArchiveNo != "" {
		view["archiveNo"] = filter.ArchiveNo
	}
	return view
}
