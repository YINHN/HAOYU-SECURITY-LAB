package api

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

const maxAuthorizationWindow = 30 * 24 * time.Hour

type createAuthorizationRequest struct {
	Title             string    `json:"title"`
	TargetCidrs       []string  `json:"targetCidrs"`
	WindowStart       time.Time `json:"windowStart"`
	WindowEnd         time.Time `json:"windowEnd"`
	Participants      []string  `json:"participants"`
	ProhibitedActions []string  `json:"prohibitedActions"`
}

func (a *API) handleCreateAuthorization(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	var req createAuthorizationRequest
	if err := httpx.DecodeJSON(w, r, &req, 256<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if strings.TrimSpace(req.Title) == "" {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "授权书标题不能为空"))
		return
	}
	cidrs, err := normalizeCIDRs(req.TargetCidrs)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	now := time.Now()
	if !req.WindowEnd.After(req.WindowStart) {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "授权结束时间必须晚于开始时间"))
		return
	}
	if req.WindowEnd.Before(now) {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "授权结束时间必须晚于当前时间"))
		return
	}
	if req.WindowEnd.Sub(req.WindowStart) > maxAuthorizationWindow {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "单份授权时间窗不得超过 30 天"))
		return
	}
	if len(req.ProhibitedActions) == 0 {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "必须声明禁止行为清单"))
		return
	}

	participants := make([]uuid.UUID, 0, len(req.Participants)+1)
	seen := map[uuid.UUID]struct{}{}
	for _, username := range append(req.Participants, principal.Username) {
		user, err := a.db.UserByUsername(r.Context(), strings.TrimSpace(username))
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "参与人不存在: %s", username))
				return
			}
			httpx.WriteError(w, r, err)
			return
		}
		if _, ok := seen[user.ID]; ok {
			continue
		}
		seen[user.ID] = struct{}{}
		participants = append(participants, user.ID)
	}

	code := fmt.Sprintf("AUTHZ-%s-%s", now.Format("20060102"), strings.ToUpper(uuid.NewString()[:4]))
	item := &store.Authorization{
		ID: uuid.New(), Code: code, Title: strings.TrimSpace(req.Title),
		TargetCIDRs: cidrs, WindowStart: req.WindowStart.UTC(), WindowEnd: req.WindowEnd.UTC(),
		Participants: participants, ProhibitedActions: req.ProhibitedActions,
		Status: store.AuthzDraft, CreatedBy: principal.UserID,
	}
	if err := a.db.CreateAuthorization(r.Context(), item); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "authz.create", "authorization", item.ID.String(), "success", map[string]any{
		"code": item.Code, "cidrs": cidrs, "participants": len(participants),
		"windowStart": item.WindowStart, "windowEnd": item.WindowEnd,
	})
	httpx.Write(w, r, http.StatusCreated, map[string]any{"authorization": a.authorizationView(r, item)})
}

func (a *API) handleSignAuthorization(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var req struct {
		SignerName string `json:"signerName"`
		SignerOrg  string `json:"signerOrg"`
		Confirmed  bool   `json:"confirmed"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 64<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if !req.Confirmed {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "必须确认已获得授权方书面授权"))
		return
	}
	if strings.TrimSpace(req.SignerName) == "" || strings.TrimSpace(req.SignerOrg) == "" {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "签署人姓名与所属单位不能为空"))
		return
	}
	item, err := a.db.AuthorizationByID(r.Context(), id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	digest := authorizationDigest(item, req.SignerName, req.SignerOrg)
	if err := a.db.SignAuthorization(r.Context(), id, principal.UserID, req.SignerName, req.SignerOrg, digest, time.Now()); err != nil {
		if errors.Is(err, store.ErrConflict) {
			httpx.WriteError(w, r, httpx.Newf(httpx.CodeAuthzExpired, "仅草稿状态且未过时间窗的授权书可签署"))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "authz.sign", "authorization", id.String(), "success", map[string]any{
		"code": item.Code, "signatureHash": digest, "signerName": req.SignerName, "signerOrg": req.SignerOrg,
		"before": map[string]any{"status": item.Status},
		"after":  map[string]any{"status": store.AuthzSigned, "signerName": req.SignerName, "signerOrg": req.SignerOrg},
	})
	updated, err := a.db.AuthorizationByID(r.Context(), id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"authorization": a.authorizationView(r, updated)})
}

func (a *API) handleRevokeAuthorization(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var req struct {
		Reason string `json:"reason"`
	}
	_ = httpx.DecodeJSON(w, r, &req, 64<<10)
	before, _ := a.db.AuthorizationByID(r.Context(), id)
	if err := a.db.RevokeAuthorization(r.Context(), id); err != nil {
		if errors.Is(err, store.ErrConflict) {
			httpx.WriteError(w, r, httpx.Newf(httpx.CodeAuthzRevoked, "仅草稿或已签署授权书可撤销"))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	destroyed, cleanupErr := a.instances.DestroyByAuthorization(r.Context(), id, "授权撤销强制销毁")
	cleanupPending := cleanupErr != nil
	if cleanupPending {
		a.log.Warn("authorization instances cleanup pending", "authorization", id, "error", cleanupErr)
	} else if err := a.db.MarkAuthorizationDestroyed(r.Context(), id); err != nil {
		a.log.Warn("mark authorization cleanup done failed", "authorization", id, "error", err)
	}
	detail := map[string]any{
		"reason": req.Reason, "destroyedInstances": destroyed, "cleanupPending": cleanupPending,
		"after": map[string]any{"status": store.AuthzRevoked},
	}
	if before != nil {
		detail["before"] = map[string]any{"status": before.Status}
	}
	a.audit(r, &principal, "authz.revoke", "authorization", id.String(), "success", detail)
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"authorizationId": id, "status": store.AuthzRevoked,
		"destroyedInstances": destroyed, "cleanupPending": cleanupPending,
	})
}

func (a *API) handleListAuthorizations(w http.ResponseWriter, r *http.Request) {
	items, err := a.db.ListAuthorizations(r.Context(), queryInt(r, "limit", 100))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	views := make([]map[string]any, 0, len(items))
	for i := range items {
		views = append(views, a.authorizationView(r, &items[i]))
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"authorizations": views, "total": len(views)})
}

func (a *API) handleGetAuthorization(w http.ResponseWriter, r *http.Request) {
	raw := pathParam(r, "id")
	if id, parseErr := uuid.Parse(raw); parseErr == nil {
		item, err := a.db.AuthorizationByID(r.Context(), id)
		if err == nil {
			httpx.Write(w, r, http.StatusOK, map[string]any{"authorization": a.authorizationView(r, item)})
			return
		}
		if !errors.Is(err, store.ErrNotFound) {
			httpx.WriteError(w, r, err)
			return
		}
	}
	if byCode, err := a.db.AuthorizationByCode(r.Context(), raw); err == nil {
		httpx.Write(w, r, http.StatusOK, map[string]any{"authorization": a.authorizationView(r, byCode)})
		return
	}
	httpx.WriteError(w, r, httpx.New(httpx.CodeNotFound, map[string]string{"authorization": raw}))
}

// authorizationView 附上参与人用户名，便于前端展示与核对。
func (a *API) authorizationView(r *http.Request, item *store.Authorization) map[string]any {
	participants, err := a.db.UsersByIDs(r.Context(), item.Participants)
	names := make([]string, 0, len(participants))
	if err == nil {
		for i := range participants {
			names = append(names, participants[i].Username)
		}
	}
	return map[string]any{
		"id": item.ID, "code": item.Code, "title": item.Title,
		"targetCidrs": item.TargetCIDRs, "windowStart": item.WindowStart, "windowEnd": item.WindowEnd,
		"participants": names, "participantIds": item.Participants,
		"prohibitedActions": item.ProhibitedActions, "status": item.Status,
		"signerName": item.SignerName, "signerOrg": item.SignerOrg,
		"signatureHash": item.SignatureHash, "signedAt": item.SignedAt,
		"effective": item.Effective(time.Now()), "createdAt": item.CreatedAt,
	}
}

// normalizeCIDRs 校验并规范化目标网段。
func normalizeCIDRs(raw []string) ([]string, error) {
	if len(raw) == 0 {
		return nil, httpx.Newf(httpx.CodeValidation, "至少声明一个目标网段")
	}
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		prefix, err := netip.ParsePrefix(strings.TrimSpace(item))
		if err != nil {
			return nil, httpx.Newf(httpx.CodeValidation, "非法网段: %s", item)
		}
		if prefix.Bits() == 0 {
			return nil, httpx.Newf(httpx.CodeValidation, "禁止使用 0.0.0.0/0 作为授权网段")
		}
		out = append(out, prefix.Masked().String())
	}
	return out, nil
}

// authorizationDigest 计算授权书内容哈希，签署后不可篡改。
func authorizationDigest(item *store.Authorization, signerName, signerOrg string) string {
	parts := []string{
		item.Code, item.Title,
		strings.Join(item.TargetCIDRs, ","),
		item.WindowStart.UTC().Format(time.RFC3339),
		item.WindowEnd.UTC().Format(time.RFC3339),
		strings.Join(item.ProhibitedActions, "|"),
		signerName, signerOrg,
	}
	for _, participant := range item.Participants {
		parts = append(parts, participant.String())
	}
	sum := sha256.Sum256([]byte(strings.Join(parts, "\x1f")))
	return hex.EncodeToString(sum[:])
}
