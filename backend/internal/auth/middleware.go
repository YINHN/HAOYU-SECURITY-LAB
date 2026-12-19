package auth

import (
	"errors"
	"net/http"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// Authenticate 校验 Bearer 访问令牌，并把主体写入上下文。
func (s *Service) Authenticate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token := bearerToken(r)
		if token == "" {
			httpx.WriteError(w, r, httpx.New(httpx.CodeAuthRequired, nil))
			return
		}
		principal, err := s.ParseAccess(token)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		// 每个请求都以数据库为准校验账户状态、最新角色与凭证版本，
		// 确保禁用、改角色、重置口令后已签发的访问令牌立即失效。
		user, err := s.db.UserByID(r.Context(), principal.UserID)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				httpx.WriteError(w, r, httpx.New(httpx.CodeAuthExpired, nil))
				return
			}
			httpx.WriteError(w, r, err)
			return
		}
		if user.Status != "active" {
			httpx.WriteError(w, r, httpx.New(httpx.CodeAuthUserDisabled, nil))
			return
		}
		if user.AuthVersion != principal.AuthVersion {
			httpx.WriteError(w, r, httpx.Newf(httpx.CodeAuthExpired, "登录凭证已失效，请重新登录"))
			return
		}
		principal = Principal{
			UserID: user.ID, Username: user.Username, DisplayName: user.DisplayName,
			Role: Role(user.Role), AuthVersion: user.AuthVersion,
		}
		next.ServeHTTP(w, r.WithContext(WithPrincipal(r.Context(), principal)))
	})
}

// RequireAny 要求主体拥有任一指定权限，否则 403。
func RequireAny(perms ...Permission) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			principal, err := MustPrincipal(r.Context())
			if err != nil {
				httpx.WriteError(w, r, err)
				return
			}
			for _, perm := range perms {
				if principal.Can(perm) {
					next.ServeHTTP(w, r)
					return
				}
			}
			httpx.WriteError(w, r, httpx.Newf(httpx.CodeAuthForbidden, "缺少权限 %s", perms))
		})
	}
}

// Require 要求主体拥有全部指定权限，否则 403。
func Require(perms ...Permission) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			principal, err := MustPrincipal(r.Context())
			if err != nil {
				httpx.WriteError(w, r, err)
				return
			}
			for _, perm := range perms {
				if !principal.Can(perm) {
					httpx.WriteError(w, r, httpx.Newf(httpx.CodeAuthForbidden, "缺少权限 %s", perm))
					return
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}
