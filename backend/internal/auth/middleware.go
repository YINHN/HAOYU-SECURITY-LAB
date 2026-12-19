package auth

import (
	"net/http"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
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
		next.ServeHTTP(w, r.WithContext(WithPrincipal(r.Context(), principal)))
	})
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
