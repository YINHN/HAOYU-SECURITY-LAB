// Package observability 提供结构化日志与请求上下文。
package observability

import (
	"log/slog"
	"os"
	"strings"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/config"
)

// NewLogger 按配置构建 slog.Logger，统一 JSON 结构，便于日志采集。
func NewLogger(cfg config.LogConfig) *slog.Logger {
	level := slog.LevelInfo
	switch strings.ToLower(cfg.Level) {
	case "debug":
		level = slog.LevelDebug
	case "warn":
		level = slog.LevelWarn
	case "error":
		level = slog.LevelError
	}
	opts := &slog.HandlerOptions{Level: level}
	var handler slog.Handler
	if strings.EqualFold(cfg.Format, "text") {
		handler = slog.NewTextHandler(os.Stdout, opts)
	} else {
		handler = slog.NewJSONHandler(os.Stdout, opts)
	}
	return slog.New(handler)
}
