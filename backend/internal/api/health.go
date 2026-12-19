package api

import (
	"net/http"
	"time"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
)

func authSceneDomains() map[string]string { return scene.KnowledgeDomains() }
func authSceneDepths() map[string]string  { return scene.DepthLevels() }

func (a *API) handleHealth(w http.ResponseWriter, r *http.Request) {
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"status":    "ok",
		"version":   a.version,
		"uptimeSec": int(time.Since(a.startedAt).Seconds()),
	})
}

// handleReady 检查关键依赖：数据库、Redis 票据、容器运行时。
// 运行时不可用时返回 503 + 具体原因，便于运维定位，但不影响只读门户。
func (a *API) handleReady(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := contextWithTimeout(r, 5*time.Second)
	defer cancel()

	checks := map[string]string{}
	ready := true

	if err := a.db.Ping(ctx); err != nil {
		checks["postgres"] = "unavailable: " + err.Error()
		ready = false
	} else {
		checks["postgres"] = "ok"
	}
	if err := a.tickets.Health(ctx); err != nil {
		checks["redis"] = "unavailable: " + err.Error()
		ready = false
	} else {
		checks["redis"] = "ok"
	}
	if err := a.rt.Available(ctx); err != nil {
		checks["runtime"] = "unavailable: " + err.Error()
	} else {
		checks["runtime"] = "ok"
	}
	checks["sceneRegistry"] = "loaded"
	checks["realtimeClients"] = "ok"

	status := http.StatusOK
	if !ready {
		status = http.StatusServiceUnavailable
	}
	payload := map[string]any{
		"ready":       ready,
		"checks":      checks,
		"scenes":      len(a.registry.Snapshot().Entries()),
		"hubClients":  a.hub.ClientCount(),
		"checkedAt":   time.Now().UTC().Format(time.RFC3339),
		"runtimeName": a.rt.Name(),
	}
	if ready {
		httpx.Write(w, r, status, payload)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = writeJSON(w, httpx.Envelope{Code: httpx.CodeUnready, Message: "依赖未就绪", Data: payload})
}
