package api

import (
	"errors"
	"net/http"
	"strings"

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

type createUserRequest struct {
	Username    string `json:"username"`
	DisplayName string `json:"displayName"`
	Role        string `json:"role"`
	Password    string `json:"password"`
}

type changePasswordRequest struct {
	OldPassword string `json:"oldPassword"`
	NewPassword string `json:"newPassword"`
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
		"createdAt":   user.CreatedAt,
		"updatedAt":   user.UpdatedAt,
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

// validUsername 限制用户名为字母、数字、点、下划线与短横线，长度 3~32，与数据库约束一致。
func validUsername(username string) bool {
	if len(username) < 3 || len(username) > 32 {
		return false
	}
	for _, ch := range username {
		switch {
		case ch >= 'a' && ch <= 'z', ch >= 'A' && ch <= 'Z', ch >= '0' && ch <= '9':
		case ch == '.', ch == '_', ch == '-':
		default:
			return false
		}
	}
	return true
}

// handleCreateUser 由靶场管理员创建账号（演练队员、演练负责人、审计员、观察者等）。
func (a *API) handleCreateUser(w http.ResponseWriter, r *http.Request) {
	var req createUserRequest
	if err := httpx.DecodeJSON(w, r, &req, 64<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	req.DisplayName = strings.TrimSpace(req.DisplayName)
	if !validUsername(req.Username) {
		httpx.WriteError(w, r, httpx.New(httpx.CodeValidation, map[string]string{
			"field": "username", "hint": "用户名需为 3~32 位字母、数字、点、下划线或短横线",
		}))
		return
	}
	role := auth.Role(req.Role)
	if !role.Valid() {
		httpx.WriteError(w, r, httpx.New(httpx.CodeValidation, map[string]string{
			"field": "role", "hint": "角色仅支持 trainee / commander / auditor / observer / admin",
		}))
		return
	}
	if req.DisplayName == "" {
		req.DisplayName = req.Username
	}
	if len(req.DisplayName) > 64 {
		httpx.WriteError(w, r, httpx.New(httpx.CodeValidation, map[string]string{"field": "displayName"}))
		return
	}
	// 未提供初始口令时随机生成，仅在创建响应中返回一次；管理员也可显式指定口令。
	generated := strings.TrimSpace(req.Password) == ""
	password := req.Password
	var err error
	if generated {
		password, err = auth.NewOpaqueToken(12)
		if err != nil {
			httpx.WriteError(w, r, httpx.Wrap(httpx.CodeInternal, err, nil))
			return
		}
	} else if len(password) > 128 {
		httpx.WriteError(w, r, httpx.New(httpx.CodeValidation, map[string]string{"field": "password"}))
		return
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		httpx.WriteError(w, r, httpx.Wrap(httpx.CodeValidation, err, map[string]string{"field": "password"}))
		return
	}
	if _, err := a.db.UserByUsername(r.Context(), req.Username); err == nil {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeConflict, "用户名 %s 已存在", req.Username))
		return
	} else if !errors.Is(err, store.ErrNotFound) {
		httpx.WriteError(w, r, err)
		return
	}
	user := &store.User{
		Username:     req.Username,
		DisplayName:  req.DisplayName,
		Role:         string(role),
		PasswordHash: hash,
		Status:       "active",
	}
	if err := a.db.CreateUser(r.Context(), user); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	principal := a.principal(r)
	a.audit(r, &principal, "user.create", "user", user.ID.String(), "success", map[string]any{
		"username": user.Username, "role": user.Role, "generated": generated,
	})
	response := userView(user)
	response["generated"] = generated
	if generated {
		response["password"] = password
	}
	httpx.Write(w, r, http.StatusCreated, response)
}

// handleChangePassword 当前登录用户修改自己的口令；改密后撤销其它刷新令牌。
func (a *API) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	var req changePasswordRequest
	if err := httpx.DecodeJSON(w, r, &req, 64<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	principal := a.principal(r)
	user, err := a.db.UserByID(r.Context(), principal.UserID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if !auth.VerifyPassword(req.OldPassword, user.PasswordHash) {
		a.audit(r, &principal, "auth.password.change", "user", user.ID.String(), "failure",
			map[string]any{"reason": "old password mismatch"})
		httpx.WriteError(w, r, httpx.New(httpx.CodeAuthInvalid, map[string]string{"field": "oldPassword"}))
		return
	}
	hash, err := auth.HashPassword(req.NewPassword)
	if err != nil {
		httpx.WriteError(w, r, httpx.Wrap(httpx.CodeValidation, err, map[string]string{"field": "newPassword"}))
		return
	}
	if err := a.db.UpdatePassword(r.Context(), user.ID, hash); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := a.db.RevokeUserRefreshTokens(r.Context(), user.ID); err != nil {
		a.log.Error("revoke refresh tokens failed", "user", user.Username, "error", err)
	}
	a.audit(r, &principal, "auth.password.change", "user", user.ID.String(), "success", nil)
	httpx.Write(w, r, http.StatusOK, map[string]any{"message": "口令已更新，请重新登录"})
}

func (a *API) handleSceneDict(w http.ResponseWriter, r *http.Request) {
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"domains":        authSceneDomains(),
		"depths":         authSceneDepths(),
		"types":          map[string]string{"REPRO": "漏洞复现", "CHAIN": "攻击链", "IR": "应急响应"},
		"roleLabels":     roleLabels(),
		"authorizations": map[string]string{"draft": "草稿", "signed": "已签署", "expired": "已过期", "revoked": "已撤销", "destroyed": "已销毁"},
		"exerciseStates": map[string]string{"draft": "草稿", "ready": "待开局", "active": "进行中", "closed": "已关闭", "destroyed": "已销毁"},
	})
}
