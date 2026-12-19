package api

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

type createExerciseRequest struct {
	Code            string    `json:"code"`
	Name            string    `json:"name"`
	AuthorizationID uuid.UUID `json:"authorizationId"`
	StartAt         time.Time `json:"startAt"`
	EndAt           time.Time `json:"endAt"`
}

func (a *API) handleCreateExercise(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	var req createExerciseRequest
	if err := httpx.DecodeJSON(w, r, &req, 128<<10); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	req.Code = strings.TrimSpace(req.Code)
	req.Name = strings.TrimSpace(req.Name)
	if req.Code == "" || req.Name == "" {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "演练编号与名称不能为空"))
		return
	}
	if !req.EndAt.After(req.StartAt) {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "演练结束时间必须晚于开始时间"))
		return
	}
	authz, err := a.db.AuthorizationByID(r.Context(), req.AuthorizationID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "授权书不存在"))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	if authz.Status != store.AuthzSigned {
		httpx.WriteError(w, r, httpx.New(httpx.CodeAuthzMissing, map[string]string{"status": authz.Status}))
		return
	}
	if req.StartAt.Before(authz.WindowStart) || req.EndAt.After(authz.WindowEnd) {
		httpx.WriteError(w, r, httpx.New(httpx.CodeAuthzOutOfScope, map[string]any{
			"authorizedWindow": []string{authz.WindowStart.Format(time.RFC3339), authz.WindowEnd.Format(time.RFC3339)},
		}))
		return
	}

	item := &store.Exercise{
		ID: uuid.New(), Code: req.Code, Name: req.Name, AuthorizationID: authz.ID,
		Status: store.ExerciseDraft, StartAt: req.StartAt.UTC(), EndAt: req.EndAt.UTC(), CreatedBy: principal.UserID,
	}
	if err := a.db.CreateExercise(r.Context(), item); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "exercise.create", "exercise", item.ID.String(), "success", map[string]any{
		"code": item.Code, "authorization": authz.Code,
	})
	httpx.Write(w, r, http.StatusCreated, map[string]any{"exercise": item})
}

func (a *API) handleActivateExercise(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	item, err := a.db.ExerciseByID(r.Context(), id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	authz, err := a.db.AuthorizationByID(r.Context(), item.AuthorizationID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if authz.Status != store.AuthzSigned {
		httpx.WriteError(w, r, httpx.New(httpx.CodeAuthzMissing, map[string]string{"status": authz.Status}))
		return
	}
	if time.Now().Before(authz.WindowStart) || !time.Now().Before(authz.WindowEnd) {
		httpx.WriteError(w, r, httpx.New(httpx.CodeAuthzOutOfScope, nil))
		return
	}
	if err := a.db.ActivateExercise(r.Context(), id, time.Now()); err != nil {
		if errors.Is(err, store.ErrConflict) {
			httpx.WriteError(w, r, httpx.New(httpx.CodeExerciseGate, map[string]any{
				"hint": "需处于 draft/ready 状态且当前时间落在演练时间窗内", "status": item.Status,
			}))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "exercise.activate", "exercise", id.String(), "success", map[string]any{"code": item.Code})
	a.hub.Broadcast("instances", "exercise.activated", map[string]any{"exerciseId": id, "code": item.Code})
	updated, err := a.db.ExerciseByID(r.Context(), id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"exercise": updated})
}

func (a *API) handleCloseExercise(w http.ResponseWriter, r *http.Request) {
	a.mutateExercise(w, r, "exercise.close", func(id uuid.UUID) error {
		return a.db.CloseExercise(r.Context(), id)
	})
}

func (a *API) handleDestroyExercise(w http.ResponseWriter, r *http.Request) {
	a.mutateExercise(w, r, "exercise.destroy", func(id uuid.UUID) error {
		return a.db.DestroyExercise(r.Context(), id)
	})
}

func (a *API) mutateExercise(w http.ResponseWriter, r *http.Request, action string, mutate func(uuid.UUID) error) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := mutate(id); err != nil {
		if errors.Is(err, store.ErrConflict) {
			httpx.WriteError(w, r, httpx.New(httpx.CodeExerciseState, nil))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, action, "exercise", id.String(), "success", nil)
	updated, err := a.db.ExerciseByID(r.Context(), id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"exercise": updated})
}

func (a *API) handleListExercises(w http.ResponseWriter, r *http.Request) {
	items, err := a.db.ListExercises(r.Context(), queryInt(r, "limit", 100))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"exercises": items, "total": len(items)})
}

func (a *API) handleGetExercise(w http.ResponseWriter, r *http.Request) {
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	item, err := a.db.ExerciseByID(r.Context(), id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	authz, authzErr := a.db.AuthorizationByID(r.Context(), item.AuthorizationID)
	response := map[string]any{"exercise": item}
	if authzErr == nil {
		response["authorization"] = a.authorizationView(r, authz)
	}
	httpx.Write(w, r, http.StatusOK, response)
}

// handlePreflight 开局前核对演练状态、授权时间窗、参与人、目标网段与禁止行为。
func (a *API) handlePreflight(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	sceneKey := strings.TrimSpace(r.URL.Query().Get("sceneKey"))
	if sceneKey == "" {
		httpx.WriteError(w, r, httpx.Newf(httpx.CodeValidation, "缺少 sceneKey 查询参数"))
		return
	}
	result, err := a.instances.Preflight(r.Context(), principal, id, sceneKey)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"preflight": result})
}

// handleSealScores 封存评分，封存后任何角色不可改写。
func (a *API) handleSealScores(w http.ResponseWriter, r *http.Request) {
	principal := a.principal(r)
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	sealed, err := a.db.SealScores(r.Context(), id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	a.audit(r, &principal, "score.seal", "exercise", id.String(), "success", map[string]any{"sealed": sealed})
	httpx.Write(w, r, http.StatusOK, map[string]any{"exerciseId": id, "sealed": sealed})
}

func (a *API) handleExerciseScores(w http.ResponseWriter, r *http.Request) {
	id, err := parseUUIDParam(r, "id")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	sheets, err := a.db.ListScoreSheets(r.Context(), id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{"scores": sheets, "total": len(sheets)})
}
