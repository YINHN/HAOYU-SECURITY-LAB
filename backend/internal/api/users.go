package api

import (
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

type updateUserRoleRequest struct {
	Role string `json:"role"`
}

type updateUserStatusRequest struct {
	Status   string `json:"status"`
	Disabled *bool  `json:"disabled"`
}

type resetUserPasswordRequest struct {
	Password string `json:"password"`
}

// handleParticipantDirectory 返回全部启用账户，供负责人配置演练/授权参与人。
// 支持按用户名或姓名搜索；无匹配时返回空数组而不是错误。
func (a *API) handleParticipantDirectory(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	search := strings.TrimSpace(query.Get("search"))
	if search == "" {
		search = strings.TrimSpace(query.Get("q"))
	}
	if utf8.RuneCountInString(search) > 64 {
		httpx.WriteError(w, r, httpx.New(httpx.CodeValidation, map[string]string{
			"field": "search", "hint": "搜索词不能超过 64 个字符",
		}))
		return
	}
	users, err := a.db.ListParticipants(r.Context(), search)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	items := make([]map[string]any, 0, len(users))
	for i := range users {
		view := userView(&users[i])
		items = append(items, map[string]any{
			"id": view["id"], "username": view["username"], "displayName": view["displayName"],
			"role": view["role"], "roleLabel": view["roleLabel"],
		})
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"users": items, "total": len(items)})
}

// handleListUsers 管理员分页查询用户，支持用户名/姓名搜索与角色筛选。
func (a *API) handleListUsers(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	query := r.URL.Query()
	search := strings.TrimSpace(query.Get("search"))
	if search == "" {
		search = strings.TrimSpace(query.Get("q"))
	}
	if utf8.RuneCountInString(search) > 64 {
		httpx.WriteError(w, r, httpx.New(httpx.CodeValidation, map[string]string{
			"field": "search", "hint": "搜索词不能超过 64 个字符",
		}))
		return
	}
	role := strings.TrimSpace(query.Get("role"))
	if role != "" && !auth.Role(role).Valid() {
		httpx.WriteError(w, r, httpx.New(httpx.CodeValidation, map[string]string{
			"field": "role", "hint": "角色仅支持 trainee / commander / auditor / observer / admin",
		}))
		return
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

	users, total, err := a.db.ListUsersPage(r.Context(), store.UserFilter{
		Search: search, Role: role, Page: page, PageSize: pageSize,
	})
	if err != nil {
		a.audit(r, &principal, "user.list", "user", "", "failure", map[string]any{"error": err.Error()})
		httpx.WriteError(w, r, err)
		return
	}
	items := make([]map[string]any, 0, len(users))
	for i := range users {
		items = append(items, userView(&users[i]))
	}
	totalPages := 0
	if total > 0 {
		totalPages = (total + pageSize - 1) / pageSize
	}
	a.audit(r, &principal, "user.list", "user", "", "success", map[string]any{
		"search": search, "role": role, "page": page, "pageSize": pageSize, "total": total,
	})
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"users": items, "total": total, "page": page, "pageSize": pageSize,
		"totalPages": totalPages, "roleLabels": roleLabels(),
	})
}

// handleUpdateUserRole 修改指定账户角色；不允许修改自己，且至少保留一名启用管理员。
func (a *API) handleUpdateUserRole(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var req updateUserRoleRequest
	if err := httpx.DecodeJSON(w, r, &req, 16<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	req.Role = strings.TrimSpace(req.Role)
	if !auth.Role(req.Role).Valid() {
		a.audit(r, &principal, "user.role_update", "user", id.String(), "failure", map[string]any{"reason": "invalid role"})
		httpx.WriteError(w, r, httpx.New(httpx.CodeValidation, map[string]string{
			"field": "role", "hint": "角色仅支持 trainee / commander / auditor / observer / admin",
		}))
		return
	}
	if id == principal.UserID {
		a.audit(r, &principal, "user.role_update", "user", id.String(), "failure", map[string]any{"reason": "self role change"})
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeAuthForbidden, "不能修改自己的角色"))
		return
	}
	previous, _ := a.db.UserByID(r.Context(), id)
	user, err := a.db.UpdateUserRole(r.Context(), id, req.Role)
	if err != nil {
		a.audit(r, &principal, "user.role_update", "user", id.String(), "failure", map[string]any{"error": err.Error()})
		writeUserMutationError(w, r, err)
		return
	}
	detail := map[string]any{
		"username": user.Username,
		"role":     user.Role,
		"after":    map[string]any{"role": user.Role},
	}
	if previous != nil {
		detail["before"] = map[string]any{"role": previous.Role}
	}
	a.audit(r, &principal, "user.role_update", "user", id.String(), "success", detail)
	httpx.Write(w, r, http.StatusOK, map[string]any{"user": userView(user)})
}

// handleUpdateUserStatus 禁用/启用账户；不允许禁用自己，且至少保留一名启用管理员。
func (a *API) handleUpdateUserStatus(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var req updateUserStatusRequest
	if err := httpx.DecodeJSON(w, r, &req, 16<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	status := strings.TrimSpace(req.Status)
	if status == "" && req.Disabled != nil {
		if *req.Disabled {
			status = "disabled"
		} else {
			status = "active"
		}
	}
	if status != "active" && status != "disabled" {
		a.audit(r, &principal, "user.status_update", "user", id.String(), "failure", map[string]any{"reason": "invalid status"})
		httpx.WriteError(w, r, httpx.New(httpx.CodeValidation, map[string]string{
			"field": "status", "hint": "状态仅支持 active 或 disabled",
		}))
		return
	}
	if id == principal.UserID && status == "disabled" {
		a.audit(r, &principal, "user.status_update", "user", id.String(), "failure", map[string]any{"reason": "self disable"})
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeAuthForbidden, "不能禁用自己的账户"))
		return
	}
	previous, _ := a.db.UserByID(r.Context(), id)
	user, err := a.db.UpdateUserStatus(r.Context(), id, status)
	if err != nil {
		a.audit(r, &principal, "user.status_update", "user", id.String(), "failure", map[string]any{"error": err.Error()})
		writeUserMutationError(w, r, err)
		return
	}
	detail := map[string]any{
		"username": user.Username,
		"status":   user.Status,
		"after":    map[string]any{"status": user.Status},
	}
	if previous != nil {
		detail["before"] = map[string]any{"status": previous.Status}
	}
	a.audit(r, &principal, "user.status_update", "user", id.String(), "success", detail)
	httpx.Write(w, r, http.StatusOK, map[string]any{"user": userView(user)})
}

// handleResetUserPassword 管理员重置他人或自己的口令；为空时随机生成并仅返回一次。
func (a *API) handleResetUserPassword(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var req resetUserPasswordRequest
	if err := httpx.DecodeJSON(w, r, &req, 16<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	target, err := a.db.UserByID(r.Context(), id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			httpx.WriteError(w, r, httpx.New(httpx.CodeNotFound, nil))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}

	generated := strings.TrimSpace(req.Password) == ""
	password := req.Password
	if generated {
		password, err = auth.NewOpaqueToken(12)
		if err != nil {
			httpx.WriteError(w, r, httpx.Wrap(httpx.CodeInternal, err, nil))
			return
		}
	} else if len(password) > 128 {
		httpx.WriteError(w, r, httpx.New(httpx.CodeValidation, map[string]string{
			"field": "password", "hint": "口令不能超过 128 个字符",
		}))
		return
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		a.audit(r, &principal, "user.password_reset", "user", id.String(), "failure", map[string]any{"error": err.Error()})
		httpx.WriteError(w, r, httpx.Wrap(httpx.CodeValidation, err, map[string]string{"field": "password"}))
		return
	}
	if err := a.db.UpdatePassword(r.Context(), id, hash); err != nil {
		a.audit(r, &principal, "user.password_reset", "user", id.String(), "failure", map[string]any{"error": err.Error()})
		if errors.Is(err, store.ErrNotFound) {
			httpx.WriteError(w, r, httpx.New(httpx.CodeNotFound, nil))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	if err := a.db.RevokeUserRefreshTokens(r.Context(), id); err != nil {
		a.log.Error("revoke user refresh tokens failed", "user", target.Username, "error", err)
	}
	updated, err := a.db.UserByID(r.Context(), id)
	if err != nil {
		updated = target
	}
	a.audit(r, &principal, "user.password_reset", "user", id.String(), "success", map[string]any{
		"username": target.Username, "generated": generated,
	})
	response := map[string]any{"user": userView(updated), "generated": generated}
	if generated {
		response["password"] = password
	}
	httpx.Write(w, r, http.StatusOK, response)
}

// writeUserMutationError 归一化用户角色/状态变更错误。
func writeUserMutationError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		httpx.WriteError(w, r, httpx.New(httpx.CodeNotFound, nil))
	case errors.Is(err, store.ErrConflict):
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeConflict, "至少保留一名启用状态的靶场管理员"))
	default:
		httpx.WriteError(w, r, err)
	}
}
