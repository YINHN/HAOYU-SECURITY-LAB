package api

import (
	"net/http"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

func (a *API) handleListAudit(w http.ResponseWriter, r *http.Request) {
	filter := store.AuditFilter{
		ActorID:      queryUUID(r, "actorId"),
		Action:       r.URL.Query().Get("action"),
		ResourceType: r.URL.Query().Get("resourceType"),
		ResourceID:   r.URL.Query().Get("resourceId"),
		Result:       r.URL.Query().Get("result"),
		From:         queryTime(r, "from"),
		To:           queryTime(r, "to"),
		Limit:        queryInt(r, "pageSize", 50),
		Offset:       (queryInt(r, "page", 1) - 1) * queryInt(r, "pageSize", 50),
	}
	if filter.Offset < 0 {
		filter.Offset = 0
	}
	items, total, err := a.db.ListAudit(r.Context(), filter)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"logs": items, "total": total, "page": queryInt(r, "page", 1), "pageSize": filter.Limit,
		"note": "审计日志仅追加，任何角色（含管理员）均只读",
	})
}

func (a *API) handleGetAudit(w http.ResponseWriter, r *http.Request) {
	seq := int64(queryInt(r, "seq", 0))
	if raw := pathParam(r, "seq"); raw != "" {
		parsed, err := parseInt64(raw)
		if err != nil {
			httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "seq 必须是整数"))
			return
		}
		seq = parsed
	}
	entry, err := a.db.AuditBySeq(r.Context(), seq)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"log": entry})
}

func (a *API) handleVerifyAudit(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	result, err := a.db.VerifyAuditChain(r.Context(), queryInt(r, "limit", 200_000))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "audit.verify", "audit_log", "chain", resultOf(result.Valid), map[string]any{
		"checked": result.Checked, "brokenSeq": result.BrokenSeq, "headHash": result.HeadHash,
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{"verify": result})
}

func resultOf(valid bool) string {
	if valid {
		return "success"
	}
	return "failure"
}
