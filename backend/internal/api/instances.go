package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/instance"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/realtime"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

type createInstanceRequest struct {
	ExerciseID uuid.UUID `json:"exerciseId"`
	SceneKey   string    `json:"sceneKey"`
	TargetKey  string    `json:"targetKey"`
}

func (a *API) handleCreateInstance(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	var req createInstanceRequest
	if err := httpx.DecodeJSON(w, r, &req, 64<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	item, err := a.instances.Create(r.Context(), instance.CreateRequest{
		Actor: principal, ExerciseID: req.ExerciseID, SceneKey: req.SceneKey, TargetKey: req.TargetKey,
	})
	if err != nil {
		a.audit(r, &principal, "instance.create", "instance", req.SceneKey, "denied", map[string]any{
			"exerciseId": req.ExerciseID, "role": principal.Role, "error": err.Error(),
		})
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "instance.create", "instance", item.ID.String(), "success", map[string]any{
		"sceneKey": item.SceneKey, "exerciseId": item.ExerciseID, "expiresAt": item.ExpiresAt,
		"role": principal.Role, "ownerId": item.OwnerID, "snapshot": instance.SnapshotInstance(item),
	})
	httpx.Write(w, r, http.StatusCreated, map[string]any{"instance": instanceView(principal, item)})
}

func (a *API) handleListInstances(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	items, err := a.instances.List(r.Context(), principal, queryUUID(r, "exerciseId"))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	views := make([]map[string]any, 0, len(items))
	for i := range items {
		views = append(views, instanceView(principal, &items[i]))
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"instances": views, "total": len(views)})
}

func (a *API) handleGetInstance(w http.ResponseWriter, r *http.Request) {
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	item, err := a.instances.Get(r.Context(), a.principal(r), id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	participants, err := a.db.InstanceParticipants(r.Context(), item.ID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"instance": instanceView(a.principal(r), item), "participants": participants, "participantTotal": len(participants),
	})
}

func (a *API) handleStopInstance(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	before, _ := a.instances.Get(r.Context(), principal, id)
	item, err := a.instances.Stop(r.Context(), principal, id)
	if err != nil {
		a.audit(r, &principal, "instance.stop", "instance", id.String(), "failure", map[string]any{"error": err.Error()})
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "instance.stop", "instance", id.String(), "success", map[string]any{
		"before": instance.SnapshotInstance(before), "after": instance.SnapshotInstance(item),
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{"instance": instanceView(principal, item)})
}

func (a *API) handleStartInstance(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	before, _ := a.instances.Get(r.Context(), principal, id)
	item, err := a.instances.Start(r.Context(), principal, id)
	if err != nil {
		a.audit(r, &principal, "instance.start", "instance", id.String(), "failure", map[string]any{"error": err.Error()})
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "instance.start", "instance", id.String(), "success", map[string]any{
		"before": instance.SnapshotInstance(before), "after": instance.SnapshotInstance(item),
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{"instance": instanceView(principal, item)})
}

func (a *API) handleDestroyInstance(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var req struct {
		Reason string `json:"reason"`
	}
	_ = httpx.DecodeJSON(w, r, &req, 32<<10)
	reason := req.Reason
	if reason == "" {
		reason = "队员主动销毁"
	}
	before, _ := a.instances.Get(r.Context(), principal, id)
	item, err := a.instances.Destroy(r.Context(), principal, id, reason)
	if err != nil {
		a.audit(r, &principal, "instance.destroy", "instance", id.String(), "failure", map[string]any{"error": err.Error(), "reason": reason})
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "instance.destroy", "instance", id.String(), "success", map[string]any{
		"reason": reason, "before": instance.SnapshotInstance(before), "after": instance.SnapshotInstance(item),
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{"instance": instanceView(principal, item)})
}

func (a *API) handleSubmitFlag(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var req struct {
		Objective string `json:"objective"`
		Value     string `json:"value"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 16<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	result, err := a.instances.SubmitFlag(r.Context(), principal, id, req.Objective, req.Value)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "instance.flag_submit", "instance", id.String(), "success", map[string]any{
		"objective": req.Objective, "correct": result.Correct,
	})
	httpx.Write(w, r, http.StatusOK, result)
}

func (a *API) handleSubmitReport(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var req struct {
		Content json.RawMessage `json:"content"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 1<<20); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	report, err := a.instances.SubmitReport(r.Context(), principal, id, req.Content)
	if err != nil {
		a.audit(r, &principal, "instance.report_submit", "instance", id.String(), "denied", map[string]any{"error": err.Error()})
		httpx.WriteError(w, r, err)
		return
	}
	// 报告统一归档到实例 owner；负责人/管理员代提交时记录实际提交人，保证审计可追溯。
	a.audit(r, &principal, "instance.report_submit", "instance", id.String(), "success", map[string]any{
		"ownerId": report.ActorID, "onBehalf": report.ActorID != principal.UserID,
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{"report": report})
}

func (a *API) handleReviewReport(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var req struct {
		Score float64 `json:"score"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 16<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	report, err := a.instances.ReviewReport(r.Context(), principal, id, req.Score)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "instance.report_review", "instance", id.String(), "success", map[string]any{"score": req.Score})
	httpx.Write(w, r, http.StatusOK, map[string]any{"report": report})
}

func (a *API) handleGetScore(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	item, err := a.instances.Get(r.Context(), principal, id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	subjectID := principal.UserID
	if item.OwnerID != principal.UserID {
		subjectID = item.OwnerID
	}
	sheet, err := a.db.ScoreSheetByInstanceActor(r.Context(), id, subjectID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			httpx.Write(w, r, http.StatusOK, map[string]any{
				"score": nil, "hint": "尚无评分，提交关卡或报告后自动生成",
			})
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"score": scoreView(sheet)})
}

func (a *API) handleProcessEvents(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if _, err := a.instances.Get(r.Context(), principal, id); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	events, err := a.db.ListProcessEvents(r.Context(), id, int64(queryInt(r, "afterId", 0)), queryInt(r, "limit", 200))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"events": events, "total": len(events)})
}

// handleTerminalTicket 签发票据，浏览器随后用票据建立终端 WebSocket。
func (a *API) handleTerminalTicket(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	item, err := a.instances.GetManageable(r.Context(), principal, id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if item.Status != store.InstanceRunning {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeInstanceState, "实例状态为 %s，终端不可用", item.Status))
		return
	}
	token, err := a.tickets.Issue(r.Context(), realtime.Ticket{
		Kind: realtime.TicketTerminal, UserID: principal.UserID.String(),
		Username: principal.Username, Role: string(principal.Role), InstanceID: item.ID.String(),
	})
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "terminal.ticket_issue", "instance", id.String(), "success", nil)
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"ticket":    token,
		"expiresIn": int(a.cfg.Auth.TicketTTL.Std().Seconds()),
		"wsPath":    "/ws/v1/terminal/" + item.ID.String(),
	})
}

func (a *API) handleRealtimeTicket(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	token, err := a.tickets.Issue(r.Context(), realtime.Ticket{
		Kind: realtime.TicketEvents, UserID: principal.UserID.String(),
		Username: principal.Username, Role: string(principal.Role),
	})
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"ticket":    token,
		"expiresIn": int(a.cfg.Auth.TicketTTL.Std().Seconds()),
		"wsPath":    "/ws/v1/events",
		"topics":    realtimeTopicsFor(auth.Role(principal.Role)),
	})
}

// handleJumpboxCredentials 下发跳板机凭证（第二作业通道），并记录审计。
func (a *API) handleJumpboxCredentials(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	item, err := a.instances.GetManageable(r.Context(), principal, id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if item.Status != store.InstanceRunning {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeInstanceState, "实例状态为 %s，跳板机凭证不可用", item.Status))
		return
	}
	target, err := a.db.TargetByVersionAndKey(r.Context(), item.SceneVersionID, item.TargetKey)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if target.Channel != "jumpbox" && target.Channel != "both" {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeInstanceState, "该靶标未开放跳板机通道"))
		return
	}
	if item.JumpboxPassword == nil || item.AccessURL == nil {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeInstanceState, "跳板机凭证尚未下发"))
		return
	}
	parsed, err := url.Parse(*item.AccessURL)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	host, port := parsed.Hostname(), parsed.Port()
	if port == "" {
		port = "22"
	}
	command := "ssh hysl@" + host + " -p " + port
	recordingID, recErr := a.recordJumpboxIssuance(r.Context(), principal, item, map[string]any{
		"event": "credentials.issued", "host": host, "port": port, "username": "hysl",
	})
	if recErr != nil {
		a.log.Error("record jumpbox session failed", "instance", item.ID, "error", recErr)
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeInternal, "跳板机会话录制不可用，已拒绝下发凭证"))
		return
	}
	if err := a.db.AppendProcessEvent(r.Context(), &store.ProcessEvent{
		InstanceID: item.ID, ActorID: &principal.UserID, Channel: "jumpbox", Kind: "jumpbox.credentials",
		Payload: mustJSONBytes(map[string]any{"host": host, "port": port, "username": "hysl", "recordingId": recordingID}),
	}); err != nil {
		a.log.Warn("record jumpbox event failed", "error", err)
	}
	a.audit(r, &principal, "jumpbox.credentials_issued", "instance", id.String(), "success", map[string]any{
		"host": host, "port": port, "recordingId": recordingID,
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"host": host, "port": port, "username": "hysl",
		"password":   *item.JumpboxPassword,
		"channel":    "jumpbox",
		"sshCommand": command,
		"expiresAt":  item.ExpiresAt,
	})
}

func instanceView(principal auth.Principal, item *store.Instance) map[string]any {
	view := map[string]any{
		"id": item.ID, "exerciseId": item.ExerciseID, "sceneKey": item.SceneKey,
		"targetKey": item.TargetKey, "ownerId": item.OwnerID, "status": item.Status,
		"expiresAt": item.ExpiresAt, "createdAt": item.CreatedAt,
		"startedAt": item.StartedAt, "stoppedAt": item.StoppedAt, "destroyedAt": item.DestroyedAt,
		"destroyReason": item.DestroyReason, "jumpboxAvailable": item.JumpboxPassword != nil,
	}
	// 靶标入口地址等价于绕过平台终端直连靶标的能力，只下发给实例所有者与实例管理角色；
	// 审计员/观察者等只读角色不下发，避免规避终端录制与过程留痕。
	if canViewAccessURL(principal, item) {
		view["accessUrl"] = item.AccessURL
	}
	if item.Status == store.InstanceRunning {
		view["terminalPath"] = "/ws/v1/terminal/" + item.ID.String()
	}
	if item.Status == store.InstanceFailed && item.DestroyReason != nil {
		view["failureReason"] = *item.DestroyReason
	}
	return view
}

// canViewAccessURL 判断调用方是否可以拿到靶标入口地址：实例所有者、具备全局实例管理权限（负责人/管理员）。
func canViewAccessURL(principal auth.Principal, item *store.Instance) bool {
	return item.OwnerID == principal.UserID || principal.Can(auth.PermInstanceAll)
}

func scoreView(sheet *store.ScoreSheet) map[string]any {
	return map[string]any{
		"id": sheet.ID, "instanceId": sheet.InstanceID, "actorId": sheet.ActorID,
		"depth": sheet.Depth, "levelScore": sheet.LevelScore, "depthCoefficient": sheet.DepthCoefficient,
		"skillCoverage": sheet.SkillCoverage, "deductions": sheet.Deductions,
		"processScore": sheet.ProcessScore, "reportScore": sheet.ReportScore, "total": sheet.Total,
		"detail": rawJSON(sheet.Detail, []byte("{}")), "sealedAt": sheet.SealedAt, "computedAt": sheet.ComputedAt,
	}
}
