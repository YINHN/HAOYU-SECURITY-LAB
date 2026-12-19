package api

import (
	"net/http"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/realtime"
)

// realtimeTopicsFor 按角色下发可订阅主题。
func realtimeTopicsFor(role auth.Role) []string {
	topics := []string{"instances", "metrics"}
	switch role {
	case auth.RoleAuditor, auth.RoleAdmin, auth.RoleCommander:
		topics = append(topics, "audit")
	}
	return topics
}

// handleEventsWS 使用一次性票据建立事件通道，避免把访问令牌放进 URL。
func (a *API) handleEventsWS(w http.ResponseWriter, r *http.Request) {
	ticket, err := a.tickets.Consume(r.Context(), r.URL.Query().Get("ticket"))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if ticket.Kind != realtime.TicketEvents {
		httpx.WriteError(w, r, httpx.New(httpx.CodeAuthTicketInvalid, nil))
		return
	}
	a.hub.Serve(w, r, realtimeTopicsFor(auth.Role(ticket.Role)))
}
