package api

import (
	"net/http"
	"path/filepath"
	"strings"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// handleGetReport 读取实例报告与归档状态。
func (a *API) handleGetReport(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	report, err := a.instances.GetReport(r.Context(), principal, id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"report": reportView(report, id.String())})
}

// handleExportReport 生成 HTML/PDF 双份归档文件。
func (a *API) handleExportReport(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	result, err := a.instances.ExportReport(r.Context(), principal, id)
	if err != nil {
		a.audit(r, &principal, "report.export", "instance", id.String(), "failure", map[string]any{"error": err.Error()})
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "report.export", "instance", id.String(), "success", map[string]any{
		"archiveNo": result.ArchiveNo, "fingerprint": result.Fingerprint,
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{"export": result})
}

// handleDownloadReport 下载归档的 HTML 或 PDF 文件。
func (a *API) handleDownloadReport(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	format := strings.ToLower(pathParam(r, "format"))
	path, filename, err := a.instances.ReportFile(r.Context(), principal, id, format)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if format == "pdf" {
		w.Header().Set("Content-Type", "application/pdf")
	} else {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
	}
	w.Header().Set("Content-Disposition", `attachment; filename="`+filepath.Base(filename)+`"`)
	a.audit(r, &principal, "report.download", "instance", id.String(), "success", map[string]any{"format": format})
	http.ServeFile(w, r, path)
}

// reportView 输出报告内容与归档编号，隐藏服务器磁盘路径。
func reportView(report *store.Report, instanceID string) map[string]any {
	view := map[string]any{
		"id": report.ID, "instanceId": report.InstanceID, "actorId": report.ActorID,
		"content": rawJSON(report.Content, []byte("{}")), "submittedAt": report.SubmittedAt,
		"reviewedBy": report.ReviewedBy, "reviewScore": report.ReviewScore, "reviewedAt": report.ReviewedAt,
		"archiveNo": report.ArchiveNo, "archivedAt": report.ArchivedAt, "exportedAt": report.ExportedAt,
	}
	if report.ArchiveNo != nil {
		view["htmlUrl"] = "/api/v1/instances/" + instanceID + "/report/export/html"
		view["pdfUrl"] = "/api/v1/instances/" + instanceID + "/report/export/pdf"
	}
	return view
}

// handleRecordViolation 记录禁止行为违规，参与扣分重算。
func (a *API) handleRecordViolation(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var req struct {
		Action string `json:"action"`
		Detail string `json:"detail"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 32<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	violation, err := a.instances.RecordViolation(r.Context(), principal, id, req.Action, req.Detail)
	if err != nil {
		a.audit(r, &principal, "compliance.violation_record", "instance", id.String(), "failure", map[string]any{"error": err.Error()})
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "compliance.violation_record", "instance", id.String(), "success", map[string]any{
		"action": violation.Action, "detail": violation.Detail,
	})
	httpx.Write(w, r, http.StatusCreated, map[string]any{"violation": violation})
}

// handleListViolations 列出实例违规记录。
func (a *API) handleListViolations(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	violations, err := a.instances.ListViolations(r.Context(), principal, id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"violations": violations, "total": len(violations)})
}
