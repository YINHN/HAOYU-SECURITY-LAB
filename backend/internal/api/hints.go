package api

import (
	"net/http"
	"strings"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
)

// handleListHints 获取某关卡提示及使用状态；不传 objective 时返回全部关卡。
func (a *API) handleListHints(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	objectiveKey := strings.TrimSpace(r.URL.Query().Get("objective"))
	states, err := a.instances.ListHints(r.Context(), principal, id, objectiveKey)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if objectiveKey != "" {
		state := states[0]
		httpx.Write(w, r, http.StatusOK, map[string]any{
			"objective": state.Objective, "objectiveName": state.ObjectiveName,
			"hints": state.Hints, "hint": state.Hint,
			"used": state.Used, "totalPenalty": state.TotalPenalty,
		})
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"objectives": states, "total": len(states)})
}

// handleUseHint 记录提示使用，写入过程记录并返回最新扣分。
func (a *API) handleUseHint(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var req struct {
		Objective string `json:"objective"`
		Index     *int   `json:"index"`
		HintIndex *int   `json:"hintIndex"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 8<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	objectiveKey := strings.TrimSpace(req.Objective)
	if objectiveKey == "" {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "缺少 objective 参数"))
		return
	}
	index := req.Index
	if index == nil {
		index = req.HintIndex
	}
	result, err := a.instances.UseHint(r.Context(), principal, id, objectiveKey, index)
	if err != nil {
		a.audit(r, &principal, "hint.use", "instance", id.String(), "failure", map[string]any{
			"objective": objectiveKey, "error": err.Error(),
		})
		httpx.WriteError(w, r, err)
		return
	}
	if result.Created {
		a.audit(r, &principal, "hint.use", "instance", id.String(), "success", map[string]any{
			"objective": objectiveKey, "index": result.Hint.Index, "penalty": result.Hint.Penalty,
		})
	}
	payload := map[string]any{
		"objective": result.Objective, "objectiveName": result.ObjectiveName,
		"hint": result.Hint, "hints": result.Hints, "next": result.Next,
		"used": result.Used, "totalPenalty": result.TotalPenalty,
		"penalty": result.Hint.Penalty, "created": result.Created, "score": nil,
	}
	if result.Score != nil {
		payload["score"] = scoreView(result.Score)
	}
	httpx.Write(w, r, http.StatusOK, payload)
}
