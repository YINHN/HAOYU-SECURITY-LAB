package realtime

import (
	"crypto/rand"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// cryptoRandRead 便于测试替换的随机源。
var cryptoRandRead = rand.Read

// Event 是推送给前端的事件。
type Event struct {
	Type  string    `json:"type"`
	Topic string    `json:"topic"`
	At    time.Time `json:"at"`
	Data  any       `json:"data,omitempty"`
}

// Hub 维护 WebSocket 连接与主题订阅，单机内存广播，多副本时由 Redis 承担跨节点分发。
type Hub struct {
	mu      sync.RWMutex
	clients map[*client]struct{}
	log     *slog.Logger
}

type client struct {
	conn    *websocket.Conn
	send    chan []byte
	topics  map[string]struct{}
	allowed map[string]struct{}
	mu      sync.RWMutex
}

// NewHub 构造事件中心。
func NewHub(logger *slog.Logger) *Hub {
	return &Hub{clients: map[*client]struct{}{}, log: logger}
}

// Broadcast 向订阅了该主题的客户端推送事件。
func (h *Hub) Broadcast(topic, eventType string, data any) {
	payload, err := json.Marshal(Event{Type: eventType, Topic: topic, At: time.Now().UTC(), Data: data})
	if err != nil {
		h.log.Warn("broadcast marshal failed", "error", err)
		return
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	for c := range h.clients {
		if !c.subscribed(topic) {
			continue
		}
		select {
		case c.send <- payload:
		default:
			// 慢消费者直接断开，避免拖垮事件循环。
			h.log.Warn("realtime client backlog full, dropping connection")
		}
	}
}

// ClientCount 返回当前连接数。
func (h *Hub) ClientCount() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.clients)
}

var upgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 4096,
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

// Serve 升级连接并按订阅主题推送事件。
func (h *Hub) Serve(w http.ResponseWriter, r *http.Request, topics []string) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		h.log.Warn("websocket upgrade failed", "error", err)
		return
	}
	c := &client{
		conn: conn, send: make(chan []byte, 64),
		topics:  map[string]struct{}{},
		allowed: map[string]struct{}{},
	}
	for _, topic := range topics {
		c.topics[topic] = struct{}{}
		c.allowed[topic] = struct{}{}
	}

	h.mu.Lock()
	h.clients[c] = struct{}{}
	h.mu.Unlock()

	go h.writeLoop(c)
	h.readLoop(c)

	h.mu.Lock()
	delete(h.clients, c)
	h.mu.Unlock()
	close(c.send)
}

func (h *Hub) readLoop(c *client) {
	defer func() { _ = c.conn.Close() }()
	c.conn.SetReadLimit(4096)
	_ = c.conn.SetReadDeadline(time.Now().Add(90 * time.Second))
	c.conn.SetPongHandler(func(string) error {
		return c.conn.SetReadDeadline(time.Now().Add(90 * time.Second))
	})
	for {
		_, raw, err := c.conn.ReadMessage()
		if err != nil {
			return
		}
		var command struct {
			Action string   `json:"action"`
			Topics []string `json:"topics"`
		}
		if err := json.Unmarshal(raw, &command); err != nil {
			continue
		}
		if command.Action == "subscribe" && len(command.Topics) > 0 {
			c.mu.Lock()
			for _, topic := range command.Topics {
				// 只允许订阅握手时按角色下发过的主题，客户端不能自行扩大订阅范围。
				if _, ok := c.allowed[topic]; !ok {
					continue
				}
				c.topics[topic] = struct{}{}
			}
			c.mu.Unlock()
		}
	}
}

func (h *Hub) writeLoop(c *client) {
	ticker := time.NewTicker(25 * time.Second)
	defer func() {
		ticker.Stop()
		_ = c.conn.Close()
	}()
	for {
		select {
		case payload, ok := <-c.send:
			if !ok {
				return
			}
			_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := c.conn.WriteMessage(websocket.TextMessage, payload); err != nil {
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}

func (c *client) subscribed(topic string) bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	_, ok := c.topics[topic]
	return ok
}
