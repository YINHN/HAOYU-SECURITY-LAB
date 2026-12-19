package api

import (
	"net/http"
	"strconv"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
)

func (a *API) handleOverview(w http.ResponseWriter, r *http.Request) {
	overview, err := a.db.BuildOverview(r.Context())
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	registry := a.registry.Stats()
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"overview": overview,
		"registry": registry,
		"realtime": map[string]any{"clients": a.hub.ClientCount()},
		"runtime":  map[string]any{"driver": a.rt.Name()},
		"builder":  a.version,
	})
}

func parseInt64(raw string) (int64, error) {
	return strconv.ParseInt(raw, 10, 64)
}
