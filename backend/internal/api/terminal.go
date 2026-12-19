package api

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/realtime"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/recording"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/runtime"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

var terminalUpgrader = websocket.Upgrader{
	ReadBufferSize:  8192,
	WriteBufferSize: 8192,
	CheckOrigin: func(r *http.Request) bool {
		origin := r.Header.Get("Origin")
		if origin == "" {
			return true
		}
		parsed, err := url.Parse(origin)
		if err != nil {
			return false
		}
		return strings.EqualFold(parsed.Host, r.Host)
	},
}

// handleTerminalWS 将浏览器终端与容器 TTY 双向桥接。
func (a *API) handleTerminalWS(w http.ResponseWriter, r *http.Request) {
	ticket, err := a.tickets.Consume(r.Context(), r.URL.Query().Get("ticket"))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if ticket.Kind != realtime.TicketTerminal {
		httpx.WriteError(w, r, httpx.New(httpx.CodeAuthTicketInvalid, nil))
		return
	}
	instanceID, err := uuid.Parse(pathParam(r, "instanceID"))
	if err != nil || ticket.InstanceID != instanceID.String() {
		httpx.WriteError(w, r, httpx.New(httpx.CodeAuthTicketInvalid, nil))
		return
	}
	userID, err := uuid.Parse(ticket.UserID)
	if err != nil {
		httpx.WriteError(w, r, httpx.New(httpx.CodeAuthTicketInvalid, nil))
		return
	}
	principal := auth.Principal{UserID: userID, Username: ticket.Username, Role: auth.Role(ticket.Role)}

	item, err := a.instances.GetManageable(r.Context(), principal, instanceID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if item.Status != store.InstanceRunning || item.ContainerID == nil {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeInstanceState, "实例状态为 %s，终端不可用", item.Status))
		return
	}

	conn, err := terminalUpgrader.Upgrade(w, r, nil)
	if err != nil {
		a.log.Warn("terminal upgrade failed", "error", err)
		return
	}
	defer func() { _ = conn.Close() }()
	conn.SetReadLimit(1 << 20)
	_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(90 * time.Second))
	})
	// 终端输出与错误消息共用一条写通道，避免并发写坏帧。
	var writeMu sync.Mutex
	write := func(messageType int, payload []byte) error {
		writeMu.Lock()
		defer writeMu.Unlock()
		_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
		return conn.WriteMessage(messageType, payload)
	}
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		ticker := time.NewTicker(25 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				_ = conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(10*time.Second))
			}
		}
	}()

	// 注入终端类型与提示符：TERM/COLORTERM 让应用输出 ANSI 颜色，
	// PROMPT_COMMAND 在每次显示提示符前重置 PS1，避免被镜像内 .bashrc 覆盖。
	prompt := terminalPrompt(item.TargetKey)
	session, err := a.rt.Exec(r.Context(), *item.ContainerID, runtime.ExecOptions{
		Env: []string{
			"TERM=xterm-256color",
			"COLORTERM=truecolor",
			"PS1=" + prompt,
			"PROMPT_COMMAND=PS1='" + prompt + "'",
		},
		Cols: 120,
		Rows: 32,
	})
	if err != nil {
		_ = conn.WriteMessage(websocket.TextMessage, mustJSONBytes(map[string]any{
			"type": "error", "code": httpx.CodeRuntimeUnavail, "message": "终端不可用: " + err.Error(),
		}))
		return
	}
	defer func() { _ = session.Close() }()

	// 录制先于业务字节流转建立：录制不可用时拒绝终端，避免出现无留痕会话。
	rec, recErr := a.startRecording(r.Context(), principal, item, recording.ChannelBrowserTerminal)
	if recErr != nil {
		a.log.Error("start terminal recording failed", "instance", item.ID, "error", recErr)
		_ = conn.WriteMessage(websocket.TextMessage, mustJSONBytes(map[string]any{
			"type": "error", "code": httpx.CodeInternal, "message": "终端录制不可用，已拒绝建立会话",
		}))
		return
	}
	defer a.finishRecording(r.Context(), rec)

	openedAt := time.Now()
	a.recordTerminal(r, principal, item.ID, "terminal.open", map[string]any{"channel": "browser_terminal"})
	defer func() {
		a.recordTerminal(r, principal, item.ID, "terminal.close", map[string]any{
			"channel": "browser_terminal", "durationSec": int(time.Since(openedAt).Seconds()),
		})
	}()
	a.hub.Broadcast("instances", "terminal.opened", map[string]any{"instanceId": item.ID, "user": principal.Username})

	done := make(chan struct{}, 2)

	// 浏览器 → 容器
	go func() {
		defer func() { done <- struct{}{} }()
		for {
			messageType, payload, err := conn.ReadMessage()
			if err != nil {
				return
			}
			_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
			if messageType == websocket.TextMessage && len(payload) > 0 && payload[0] == '{' {
				var command struct {
					Type string `json:"type"`
					Cols uint16 `json:"cols"`
					Rows uint16 `json:"rows"`
				}
				if json.Unmarshal(payload, &command) == nil {
					if command.Type == "resize" && command.Cols > 0 && command.Rows > 0 {
						_ = session.Resize(r.Context(), command.Cols, command.Rows)
						continue
					}
					if command.Type == "ping" {
						// 回 pong 供前端计算往返延迟；控制帧不进入录制。
						_ = write(websocket.TextMessage, mustJSONBytes(map[string]any{
							"type": "pong", "at": time.Now().UnixMilli(),
						}))
						continue
					}
				}
			}
			if _, err := session.Write(payload); err != nil {
				return
			}
			_ = rec.session.Record(recording.DirIn, payload, "")
		}
	}()

	// 容器 → 浏览器
	go func() {
		defer func() { done <- struct{}{} }()
		buffer := make([]byte, 8192)
		for {
			n, err := session.Read(buffer)
			if n > 0 {
				_ = rec.session.Record(recording.DirOut, buffer[:n], "")
				if writeErr := write(websocket.BinaryMessage, buffer[:n]); writeErr != nil {
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()

	<-done
	a.hub.Broadcast("instances", "terminal.closed", map[string]any{"instanceId": item.ID, "user": principal.Username})
}

func (a *API) recordTerminal(r *http.Request, principal auth.Principal, instanceID uuid.UUID, kind string, payload map[string]any) {
	if err := a.db.AppendProcessEvent(r.Context(), &store.ProcessEvent{
		InstanceID: instanceID, ActorID: &principal.UserID, Channel: "browser_terminal",
		Kind: kind, Payload: mustJSONBytes(payload),
	}); err != nil {
		a.log.Warn("record terminal event failed", "error", err)
	}
}

// terminalPrompt 返回容器内 PS1：用户@靶标:路径$，并启用 ANSI 颜色。
// 靶标名来自实例登记的 targetKey，只保留安全字符，避免注入到 shell 命令。
func terminalPrompt(targetKey string) string {
	host := sanitizePromptHost(targetKey)
	return `\[\e[1;32m\]\u@` + host + `\[\e[0m\]:\[\e[1;36m\]\w\[\e[0m\]\$ `
}

func sanitizePromptHost(value string) string {
	var builder strings.Builder
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '.' || r == '_' {
			builder.WriteRune(r)
		} else {
			builder.WriteByte('-')
		}
	}
	host := strings.Trim(builder.String(), "-")
	for strings.Contains(host, "--") {
		host = strings.ReplaceAll(host, "--", "-")
	}
	if host == "" {
		return `\h`
	}
	return host
}

func mustJSONBytes(value any) json.RawMessage {
	raw, err := json.Marshal(value)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return raw
}
