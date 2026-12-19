package api

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// audit 写入审计日志；失败只记录系统错误，不改变业务结果（由告警链路兜底）。
func (a *API) audit(r *http.Request, principal *auth.Principal, action, resourceType, resourceID, result string, detail any) {
	input := store.AuditInput{
		Action:       action,
		ResourceType: resourceType,
		ResourceID:   resourceID,
		Result:       result,
		RequestID:    httpx.RequestIDFrom(r.Context()),
		ClientIP:     httpx.ClientIP(r, a.cfg.HTTP.TrustedProxyHeader),
		UserAgent:    r.UserAgent(),
		Detail:       detail,
	}
	if principal != nil {
		userID := principal.UserID
		input.ActorID = &userID
		input.ActorName = principal.Username
		input.ActorRole = string(principal.Role)
	}
	if _, err := a.db.AppendAudit(r.Context(), input); err != nil {
		a.log.Error("audit write failed", "action", action, "error", err, "request_id", input.RequestID)
	}
}

// auditCtx 供后台协程写入审计。
func (a *API) auditCtx(ctx context.Context, action, resourceType, resourceID, result string, detail any) {
	if _, err := a.db.AppendAudit(ctx, store.AuditInput{
		ActorName: "system", ActorRole: "system", Action: action,
		ResourceType: resourceType, ResourceID: resourceID, Result: result, Detail: detail,
	}); err != nil {
		a.log.Error("audit write failed", "action", action, "error", err)
	}
}

// principal 返回当前主体，路由中间件已保证存在。
func (a *API) principal(r *http.Request) auth.Principal {
	principal, _ := auth.PrincipalFrom(r.Context())
	return principal
}

func pathParam(r *http.Request, name string) string { return chi.URLParam(r, name) }

func parseUUIDParam(r *http.Request, name string) (uuid.UUID, error) {
	raw := pathParam(r, name)
	id, err := uuid.Parse(raw)
	if err != nil {
		return uuid.Nil, httpx.Newf(httpx.CodeValidation, "路径参数 %s 不是合法 UUID", name)
	}
	return id, nil
}

func queryInt(r *http.Request, name string, fallback int) int {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return fallback
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	return value
}

func queryUUID(r *http.Request, name string) *uuid.UUID {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return nil
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return nil
	}
	return &id
}

func queryTime(r *http.Request, name string) *time.Time {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return nil
	}
	parsed, err := time.Parse(time.RFC3339, raw)
	if err != nil {
		return nil
	}
	return &parsed
}

// 角色中文名，供前端直接展示。
func roleLabels() map[string]string {
	out := map[string]string{}
	for _, role := range []auth.Role{auth.RoleTrainee, auth.RoleCommander, auth.RoleAuditor, auth.RoleAdmin, auth.RoleObserver} {
		out[string(role)] = role.Label()
	}
	return out
}

// sceneSummary 是场景列表项。
type sceneSummary struct {
	Key             string           `json:"key"`
	Name            string           `json:"name"`
	Type            string           `json:"type"`
	KnowledgeDomain string           `json:"knowledgeDomain"`
	DomainLabel     string           `json:"domainLabel"`
	Depth           string           `json:"depth"`
	DepthLabel      string           `json:"depthLabel"`
	Summary         string           `json:"summary"`
	SkillPoints     []string         `json:"skillPoints"`
	Targets         []scene.Target   `json:"targets"`
	Objectives      []objectiveView  `json:"objectives"`
	AttackPath      []scene.Stage    `json:"attackPath"`
	Compliance      scene.Compliance `json:"compliance"`
	Live            *versionView     `json:"live,omitempty"`
	Gray            *versionView     `json:"gray,omitempty"`
}

type versionView struct {
	ID          string     `json:"id"`
	Semver      string     `json:"semver"`
	State       string     `json:"state"`
	GrayPercent int        `json:"grayPercent"`
	SHA256      string     `json:"sha256"`
	PublishedAt *time.Time `json:"publishedAt,omitempty"`
}

type objectiveView struct {
	Key         string   `json:"key"`
	Name        string   `json:"name"`
	Points      int      `json:"points"`
	SkillPoints []string `json:"skillPoints"`
}

func buildSceneSummary(entry *scene.Entry) sceneSummary {
	version := entry.Live
	if version == nil {
		version = entry.Gray
	}
	if version == nil || version.Manifest == nil {
		return sceneSummary{Key: entry.SceneKey}
	}
	summary := buildManifestSummary(entry.SceneKey, version.Manifest)
	summary.Live = toVersionView(entry.Live)
	summary.Gray = toVersionView(entry.Gray)
	return summary
}

// buildManifestSummary 从 manifest 构建详情；草稿/试跑版本没有注册表条目时直接回退到最新版本快照。
func buildManifestSummary(key string, manifest *scene.Manifest) sceneSummary {
	summary := sceneSummary{Key: key}
	if manifest == nil {
		return summary
	}
	domains := scene.KnowledgeDomains()
	depths := scene.DepthLevels()
	summary.Name = manifest.Name
	summary.Type = manifest.Type
	summary.KnowledgeDomain = manifest.KnowledgeDomain
	summary.DomainLabel = domains[manifest.KnowledgeDomain]
	summary.Depth = manifest.Depth
	summary.DepthLabel = depths[manifest.Depth]
	summary.Summary = manifest.Summary
	summary.SkillPoints = manifest.SkillPoints
	summary.Targets = manifest.Targets
	summary.AttackPath = manifest.AttackPath
	summary.Compliance = manifest.Compliance
	objectives := make([]objectiveView, 0, len(manifest.Objectives))
	for _, objective := range manifest.Objectives {
		objectives = append(objectives, objectiveView{
			Key: objective.Key, Name: objective.Name, Points: objective.Points, SkillPoints: objective.SkillPoints,
		})
	}
	summary.Objectives = objectives
	return summary
}

func toVersionView(version *scene.Version) *versionView {
	if version == nil {
		return nil
	}
	view := &versionView{
		ID: version.ID, Semver: version.Semver, State: version.State,
		GrayPercent: version.GrayPercent, SHA256: version.SHA256,
	}
	if !version.PublishedAt.IsZero() {
		publishedAt := version.PublishedAt
		view.PublishedAt = &publishedAt
	}
	return view
}
