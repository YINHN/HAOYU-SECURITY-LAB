package api

import (
	"net/http"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type tokenRequest struct {
	RefreshToken string `json:"refreshToken"`
}

func userView(user *store.User) map[string]any {
	return map[string]any{
		"id":          user.ID,
		"username":    user.Username,
		"displayName": user.DisplayName,
		"role":        user.Role,
		"roleLabel":   auth.Role(user.Role).Label(),
		"status":      user.Status,
		"lastLoginAt": user.LastLoginAt,
	}
}

func (a *API) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	if err := httpx.DecodeJSON(w, r, &req, 64<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	clientIP := httpx.ClientIP(r, a.cfg.HTTP.TrustedProxyHeader)
	pair, user, err := a.auth.Login(r.Context(), req.Username, req.Password, r.UserAgent(), clientIP)
	if err != nil {
		a.audit(r, nil, "auth.login", "user", req.Username, "failure", map[string]any{"reason": err.Error()})
		httpx.WriteError(w, r, err)
		return
	}
	principal := auth.Principal{UserID: user.ID, Username: user.Username, DisplayName: user.DisplayName, Role: auth.Role(user.Role)}
	a.audit(r, &principal, "auth.login", "user", user.ID.String(), "success", map[string]any{"role": user.Role})
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"token":  pair,
		"user":   userView(user),
		"grants": principal.Permissions(),
	})
}

func (a *API) handleRefresh(w http.ResponseWriter, r *http.Request) {
	var req tokenRequest
	if err := httpx.DecodeJSON(w, r, &req, 64<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	pair, err := a.auth.Refresh(r.Context(), req.RefreshToken, r.UserAgent(), httpx.ClientIP(r, a.cfg.HTTP.TrustedProxyHeader))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"token": pair})
}

func (a *API) handleLogout(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	var req tokenRequest
	if err := httpx.DecodeJSON(w, r, &req, 64<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := a.auth.Logout(r.Context(), req.RefreshToken); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "auth.logout", "user", principal.UserID.String(), "success", nil)
	httpx.Write(w, r, http.StatusOK, map[string]any{"message": "已退出登录"})
}

func (a *API) handleMe(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	user, err := a.db.UserByID(r.Context(), principal.UserID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"user":   userView(user),
		"grants": principal.Permissions(),
	})
}

func (a *API) handleListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := a.db.ListUsers(r.Context())
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	items := make([]map[string]any, 0, len(users))
	for i := range users {
		items = append(items, userView(&users[i]))
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"users": items, "total": len(items), "roleLabels": roleLabels()})
}

func (a *API) handleSceneDict(w http.ResponseWriter, r *http.Request) {
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"domains":      authSceneDomains(),
		"depths":       authSceneDepths(),
		"types":        map[string]string{"REPRO": "漏洞复现", "CHAIN": "攻击链", "IR": "应急响应"},
		"roleLabels":   roleLabels(),
		"authorizations": map[string]string{"draft": "草稿", "signed": "已签署", "expired": "已过期", "revoked": "已撤销", "destroyed": "已销毁"},
		"exerciseStates": map[string]string{"draft": "草稿", "ready": "待开局", "active": "进行中", "closed": "已关闭", "destroyed": "已销毁"},
	})
}
