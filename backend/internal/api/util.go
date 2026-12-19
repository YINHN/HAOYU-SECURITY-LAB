package api

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
)

// contextWithTimeout 在请求上下文上派生超时。
func contextWithTimeout(r *http.Request, timeout time.Duration) (context.Context, context.CancelFunc) {
	return context.WithTimeout(r.Context(), timeout)
}

// writeJSON 直接序列化信封，用于需要自定义状态码的降级响应。
func writeJSON(w http.ResponseWriter, payload any) error {
	return json.NewEncoder(w).Encode(payload)
}
