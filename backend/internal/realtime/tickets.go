package realtime

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
)

// 票据用途。
const (
	TicketTerminal = "terminal"
	TicketEvents   = "events"
)

// Ticket 是一次性访问票据，用于 WebSocket 握手鉴权（避免把 JWT 放进 URL）。
type Ticket struct {
	Kind       string    `json:"kind"`
	UserID     string    `json:"userId"`
	Username   string    `json:"username"`
	Role       string    `json:"role"`
	InstanceID string    `json:"instanceId,omitempty"`
	ExpiresAt  time.Time `json:"expiresAt"`
}

// Tickets 是基于 Redis 的一次性票据存储，支持短 TTL 与 GETDEL 单次消费。
type Tickets struct {
	rdb *redis.Client
	ttl time.Duration
}

// NewTickets 构造票据存储。
func NewTickets(rdb *redis.Client, ttl time.Duration) *Tickets {
	return &Tickets{rdb: rdb, ttl: ttl}
}

// Issue 签发票据。
func (t *Tickets) Issue(ctx context.Context, ticket Ticket) (string, error) {
	token, err := randomToken()
	if err != nil {
		return "", err
	}
	ticket.ExpiresAt = time.Now().Add(t.ttl)
	raw, err := json.Marshal(ticket)
	if err != nil {
		return "", err
	}
	if err := t.rdb.Set(ctx, t.key(token), raw, t.ttl).Err(); err != nil {
		return "", fmt.Errorf("保存访问票据失败: %w", err)
	}
	return token, nil
}

// Consume 原子取出并删除票据，重复使用直接失败。
func (t *Tickets) Consume(ctx context.Context, token string) (*Ticket, error) {
	if token == "" {
		return nil, httpx.New(httpx.CodeAuthTicketInvalid, nil)
	}
	raw, err := t.rdb.GetDel(ctx, t.key(token)).Bytes()
	if err != nil {
		if err == redis.Nil {
			return nil, httpx.New(httpx.CodeAuthTicketInvalid, nil)
		}
		return nil, err
	}
	var ticket Ticket
	if err := json.Unmarshal(raw, &ticket); err != nil {
		return nil, httpx.New(httpx.CodeAuthTicketInvalid, nil)
	}
	return &ticket, nil
}

func (t *Tickets) key(token string) string { return "hysl:ticket:" + token }

// Health 检查 Redis 连通性。
func (t *Tickets) Health(ctx context.Context) error {
	if t.rdb == nil {
		return fmt.Errorf("redis 未初始化")
	}
	return t.rdb.Ping(ctx).Err()
}

func randomToken() (string, error) {
	buf := make([]byte, 24)
	if _, err := cryptoRandRead(buf); err != nil {
		return "", err
	}
	return fmt.Sprintf("%x", buf), nil
}
