package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// TestTerminalWebSocketUpgradeThroughMiddleware 回归终端 WS 握手：
// 访问日志等中间件包装 ResponseWriter 后仍必须透传 http.Hijacker。
func TestTerminalWebSocketUpgradeThroughMiddleware(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	handler := httpx.RequestID(httpx.Recoverer(logger)(httpx.AccessLog(logger)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := terminalUpgrader.Upgrade(w, r, nil)
		if err != nil {
			t.Errorf("websocket upgrade failed: %v", err)
			return
		}
		defer func() { _ = conn.Close() }()
		_ = conn.WriteMessage(websocket.TextMessage, []byte("ready"))
	}))))

	server := httptest.NewServer(handler)
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/ws/v1/terminal/regression"
	conn, resp, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		status := 0
		if resp != nil {
			status = resp.StatusCode
		}
		t.Fatalf("WebSocket 握手失败（status=%d）: %v", status, err)
	}
	defer func() { _ = conn.Close() }()

	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	messageType, payload, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("读取握手消息失败: %v", err)
	}
	if messageType != websocket.TextMessage || string(payload) != "ready" {
		t.Fatalf("握手消息异常: type=%d payload=%q", messageType, payload)
	}
}

func TestInstanceViewExposesFailureReason(t *testing.T) {
	reason := "靶标镜像 hysl/target-web:1.0.0 未就绪（场景 demo，靶标 web）"
	view := instanceView(auth.Principal{Role: auth.RoleAdmin}, &store.Instance{Status: store.InstanceFailed, DestroyReason: &reason})
	if view["failureReason"] != reason {
		t.Fatalf("失败实例应返回 failureReason，实际 %#v", view)
	}
}
