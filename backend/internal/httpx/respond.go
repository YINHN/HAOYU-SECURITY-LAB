package httpx

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strings"
)

// Envelope 是所有 JSON 接口的统一响应结构。
type Envelope struct {
	Code      Code   `json:"code"`
	Message   string `json:"message"`
	Data      any    `json:"data,omitempty"`
	Details   any    `json:"details,omitempty"`
	RequestID string `json:"requestId,omitempty"`
}

// Write 输出成功响应。
func Write(w http.ResponseWriter, r *http.Request, status int, data any) {
	if status == 0 {
		status = http.StatusOK
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	payload := Envelope{Code: CodeOK, Message: "ok", Data: data, RequestID: RequestIDFrom(r.Context())}
	if err := json.NewEncoder(w).Encode(payload); err != nil {
		slog.Error("write response failed", "error", err)
	}
}

// WriteError 输出错误响应，内部错误只记录日志、不向调用方泄露细节。
func WriteError(w http.ResponseWriter, r *http.Request, err error) {
	platformErr := As(err)
	if platformErr.Code == CodeInternal {
		slog.Error("request failed", "error", err, "path", r.URL.Path, "request_id", RequestIDFrom(r.Context()))
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(platformErr.Status())
	payload := Envelope{
		Code:      platformErr.Code,
		Message:   platformErr.Message,
		Details:   platformErr.Details,
		RequestID: RequestIDFrom(r.Context()),
	}
	if encErr := json.NewEncoder(w).Encode(payload); encErr != nil {
		slog.Error("write error response failed", "error", encErr)
	}
}

// DecodeJSON 解析请求体并做大小限制。
func DecodeJSON(w http.ResponseWriter, r *http.Request, dst any, maxBytes int64) error {
	if ct := r.Header.Get("Content-Type"); ct != "" && !strings.HasPrefix(ct, "application/json") {
		return New(CodeUnsupportedMedia, map[string]string{"contentType": ct})
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return New(CodePayloadTooLarge, nil)
		}
		if errors.Is(err, io.EOF) {
			return Newf(CodeValidation, "请求体不能为空")
		}
		return Newf(CodeValidation, "请求体解析失败: %v", err)
	}
	return nil
}

// ClientIP 解析真实客户端地址，仅在配置了可信反代且直连对端是同机/同容器网络时使用转发头。
func ClientIP(r *http.Request, trustedHeader string) string {
	peer := r.RemoteAddr
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		peer = host
	}
	if trustedHeader != "" && trustedPeer(peer) {
		if raw := r.Header.Get(trustedHeader); raw != "" {
			parts := strings.Split(raw, ",")
			if ip := strings.TrimSpace(parts[0]); ip != "" {
				return ip
			}
		}
	}
	return peer
}

// trustedPeer 判断直连对端是否可信（回环或私有网段，如反代容器 172.16/12）。
// 公网直连客户端即使伪造 X-Forwarded-For 也不会被采信，避免绕过登录限流或污染审计 ClientIP。
func trustedPeer(peer string) bool {
	addr, err := netip.ParseAddr(strings.TrimSpace(peer))
	if err != nil {
		return false
	}
	return addr.IsLoopback() || addr.IsPrivate()
}
