// Package api 提供 HTTP / WebSocket 接口层，路由与权限在此集中声明。
package api

import (
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/config"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/instance"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/realtime"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/runtime"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/targetimage"
)

// Deps 是接口层依赖集合。
type Deps struct {
	Config       *config.Config
	Logger       *slog.Logger
	DB           *store.DB
	Auth         *auth.Service
	Registry     *scene.Registry
	Publisher    *scene.Publisher
	Instances    *instance.Service
	TargetImages *targetimage.Service
	Hub          *realtime.Hub
	Tickets      *realtime.Tickets
	Runtime      runtime.Runtime
	Version      string
}

// API 聚合所有处理器。
type API struct {
	cfg          *config.Config
	log          *slog.Logger
	db           *store.DB
	auth         *auth.Service
	registry     *scene.Registry
	publisher    *scene.Publisher
	instances    *instance.Service
	targetImages *targetimage.Service
	hub          *realtime.Hub
	tickets      *realtime.Tickets
	rt           runtime.Runtime
	version      string
	startedAt    time.Time
}

// New 构造接口层。
func New(deps Deps) *API {
	return &API{
		cfg: deps.Config, log: deps.Logger, db: deps.DB, auth: deps.Auth,
		registry: deps.Registry, publisher: deps.Publisher, instances: deps.Instances,
		targetImages: deps.TargetImages,
		hub:          deps.Hub, tickets: deps.Tickets, rt: deps.Runtime, version: deps.Version,
		startedAt: time.Now(),
	}
}

// Router 构造完整路由表。
func (a *API) Router() http.Handler {
	router := chi.NewRouter()
	router.Use(httpx.RequestID, httpx.Recoverer(a.log), httpx.AccessLog(a.log))

	// 健康检查与公开门户入口
	router.Get("/healthz", a.handleHealth)
	router.Get("/readyz", a.handleReady)
	router.Get("/api/v1/public/portal", a.handlePortal)
	router.Get("/api/v1/public/scenes", a.handlePublicScenes)
	router.Get("/api/v1/public/stats", a.handlePublicStats)

	// 登录与令牌
	router.Post("/api/v1/auth/login", a.handleLogin)
	router.Post("/api/v1/auth/refresh", a.handleRefresh)

	// 实时通道使用一次性票据握手，令牌不进入 URL
	router.Get("/ws/v1/events", a.handleEventsWS)
	router.Get("/ws/v1/terminal/{instanceID}", a.handleTerminalWS)

	router.Group(func(r chi.Router) {
		r.Use(a.auth.Authenticate)

		r.Post("/api/v1/auth/logout", a.handleLogout)
		r.Post("/api/v1/auth/password", a.handleChangePassword)
		r.Get("/api/v1/auth/me", a.handleMe)
		r.Get("/api/v1/dict/scenes", a.handleSceneDict)
		r.With(auth.Require(auth.PermExerciseManage)).Get("/api/v1/dict/participants", a.handleParticipantDirectory)

		// 场景阅读与管理
		r.With(auth.Require(auth.PermSceneRead)).Get("/api/v1/scenes", a.handleListScenes)
		r.With(auth.Require(auth.PermSceneRead)).Get("/api/v1/scenes/{key}", a.handleGetScene)
		r.With(auth.Require(auth.PermScenePublish)).Post("/api/v1/scenes/packages", a.handleUploadScene)
		r.With(auth.Require(auth.PermScenePublish)).Post("/api/v1/scenes/packages/validate", a.handleValidateScenePackage)
		r.With(auth.Require(auth.PermSceneRead)).Get("/api/v1/scenes/versions/{versionID}/images", a.handleSceneImageStatus)
		r.With(auth.Require(auth.PermScenePublish)).Post("/api/v1/scenes/versions/{versionID}/trial", a.handleTrialScene)
		r.With(auth.Require(auth.PermScenePublish)).Post("/api/v1/scenes/versions/{versionID}/gray", a.handleGrayScene)
		r.With(auth.Require(auth.PermScenePublish)).Post("/api/v1/scenes/versions/{versionID}/publish", a.handlePublishScene)
		r.With(auth.Require(auth.PermScenePublish)).Post("/api/v1/scenes/versions/{versionID}/deprecate", a.handleDeprecateScene)
		r.With(auth.Require(auth.PermScenePublish)).Post("/api/v1/scenes/versions/{versionID}/rollback", a.handleRollbackScene)
		r.With(auth.Require(auth.PermScenePublish)).Post("/api/v1/scenes/{key}/offline", a.handleOfflineScene)

		// 授权书
		r.With(auth.Require(auth.PermAuthzRead)).Get("/api/v1/authorizations", a.handleListAuthorizations)
		r.With(auth.Require(auth.PermAuthzRead)).Get("/api/v1/authorizations/{id}", a.handleGetAuthorization)
		r.With(auth.Require(auth.PermAuthzCreate)).Post("/api/v1/authorizations", a.handleCreateAuthorization)
		r.With(auth.Require(auth.PermAuthzSign)).Post("/api/v1/authorizations/{id}/sign", a.handleSignAuthorization)
		r.With(auth.Require(auth.PermAuthzSign)).Post("/api/v1/authorizations/{id}/revoke", a.handleRevokeAuthorization)

		// 演练
		r.With(auth.Require(auth.PermExerciseRead)).Get("/api/v1/exercises", a.handleListExercises)
		r.With(auth.Require(auth.PermExerciseRead)).Get("/api/v1/exercises/{id}", a.handleGetExercise)
		r.With(auth.Require(auth.PermExerciseManage)).Post("/api/v1/exercises", a.handleCreateExercise)
		r.With(auth.Require(auth.PermExerciseManage)).Post("/api/v1/exercises/{id}/activate", a.handleActivateExercise)
		r.With(auth.Require(auth.PermExerciseManage)).Post("/api/v1/exercises/{id}/close", a.handleCloseExercise)
		r.With(auth.Require(auth.PermExerciseManage)).Post("/api/v1/exercises/{id}/destroy", a.handleDestroyExercise)
		r.With(auth.Require(auth.PermExerciseManage)).Post("/api/v1/exercises/{id}/scores/seal", a.handleSealScores)
		r.With(auth.Require(auth.PermScoreAll)).Get("/api/v1/exercises/{id}/scores", a.handleExerciseScores)
		r.With(auth.Require(auth.PermExerciseRead)).Get("/api/v1/exercises/{id}/preflight", a.handlePreflight)

		// 实例
		r.With(auth.Require(auth.PermExerciseRead)).Get("/api/v1/instances", a.handleListInstances)
		r.With(auth.Require(auth.PermInstanceCreate)).Post("/api/v1/instances", a.handleCreateInstance)
		r.With(auth.Require(auth.PermSceneRead)).Get("/api/v1/instances/{id}", a.handleGetInstance)
		r.With(auth.Require(auth.PermSceneRead)).Post("/api/v1/instances/{id}/stop", a.handleStopInstance)
		r.With(auth.Require(auth.PermSceneRead)).Post("/api/v1/instances/{id}/start", a.handleStartInstance)
		r.With(auth.Require(auth.PermSceneRead)).Post("/api/v1/instances/{id}/destroy", a.handleDestroyInstance)
		r.With(auth.Require(auth.PermInstanceCreate)).Post("/api/v1/instances/{id}/flags", a.handleSubmitFlag)
		r.With(auth.Require(auth.PermInstanceCreate)).Get("/api/v1/instances/{id}/hints", a.handleListHints)
		r.With(auth.Require(auth.PermInstanceCreate)).Post("/api/v1/instances/{id}/hints", a.handleUseHint)
		r.With(auth.Require(auth.PermReportSubmit)).Post("/api/v1/instances/{id}/report", a.handleSubmitReport)
		r.With(auth.Require(auth.PermReportExport)).Get("/api/v1/instances/{id}/report", a.handleGetReport)
		r.With(auth.Require(auth.PermReportExport)).Post("/api/v1/instances/{id}/report/export", a.handleExportReport)
		r.With(auth.Require(auth.PermReportExport)).Get("/api/v1/instances/{id}/report/export/{format}", a.handleDownloadReport)
		r.With(auth.Require(auth.PermReportReview)).Post("/api/v1/instances/{id}/report/review", a.handleReviewReport)
		r.With(auth.Require(auth.PermExerciseManage)).Post("/api/v1/instances/{id}/violations", a.handleRecordViolation)
		r.With(auth.Require(auth.PermExerciseRead)).Get("/api/v1/instances/{id}/violations", a.handleListViolations)
		r.With(auth.RequireAny(auth.PermScoreSelf, auth.PermScoreAll)).Get("/api/v1/instances/{id}/score", a.handleGetScore)
		r.With(auth.RequireAny(auth.PermScoreSelf, auth.PermScoreAll)).Get("/api/v1/instances/{id}/process", a.handleProcessEvents)
		r.With(auth.Require(auth.PermTerminal)).Post("/api/v1/instances/{id}/terminal-ticket", a.handleTerminalTicket)
		r.With(auth.Require(auth.PermTerminal)).Get("/api/v1/instances/{id}/jumpbox", a.handleJumpboxCredentials)

		// 会话录制与回放（负责人/审计员/管理员）
		r.With(auth.Require(auth.PermRecordingRead)).Get("/api/v1/instances/{id}/recordings", a.handleListRecordings)
		r.With(auth.Require(auth.PermRecordingRead)).Get("/api/v1/instances/{id}/recordings/{recordingID}/events", a.handleRecordingEvents)
		r.With(auth.Require(auth.PermRecordingRead)).Get("/api/v1/instances/{id}/replay", a.handleInstanceReplay)

		// 报告归档检索与批量导出（负责人/审计员/管理员）
		r.With(auth.Require(auth.PermReportArchive)).Get("/api/v1/reports/archives", a.handleListReportArchives)
		r.With(auth.Require(auth.PermReportArchive)).Post("/api/v1/reports/archives/export", a.handleExportReportArchives)

		// 靶标镜像管理（仅管理员）
		r.With(auth.Require(auth.PermImageManage)).Get("/api/v1/target-images", a.handleListTargetImages)
		r.With(auth.Require(auth.PermImageManage)).Post("/api/v1/target-images/build", a.handleBuildTargetImages)
		r.With(auth.Require(auth.PermImageManage)).Post("/api/v1/target-images/import", a.handleImportTargetImages)
		r.With(auth.Require(auth.PermImageManage)).Get("/api/v1/target-images/jobs/{id}", a.handleTargetImageJob)

		// 实时事件票据：事件主题已按角色在服务端收窄，凡是能进入工作台的角色都应拿到票据。
		// 仅用 metrics:read 拦截会把演练队员挡在外面，导致工作台实例状态无法实时刷新。
		r.With(auth.RequireAny(auth.PermMetricsRead, auth.PermInstanceCreate, auth.PermExerciseRead)).
			Post("/api/v1/realtime/ticket", a.handleRealtimeTicket)

		// 审计（所有角色只读）
		r.With(auth.Require(auth.PermAuditRead)).Get("/api/v1/audit", a.handleListAudit)
		r.With(auth.Require(auth.PermAuditRead)).Get("/api/v1/audit/verify", a.handleVerifyAudit)
		r.With(auth.Require(auth.PermAuditRead)).Get("/api/v1/audit/{seq}", a.handleGetAudit)

		// 指标与用户管理
		r.With(auth.Require(auth.PermMetricsRead)).Get("/api/v1/metrics/overview", a.handleOverview)
		r.With(auth.Require(auth.PermUserManage)).Get("/api/v1/users", a.handleListUsers)
		r.With(auth.Require(auth.PermUserManage)).Post("/api/v1/users", a.handleCreateUser)
		r.With(auth.Require(auth.PermUserManage)).Patch("/api/v1/users/{id}/role", a.handleUpdateUserRole)
		r.With(auth.Require(auth.PermUserManage)).Post("/api/v1/users/{id}/password", a.handleResetUserPassword)
		r.With(auth.Require(auth.PermUserManage)).Patch("/api/v1/users/{id}/status", a.handleUpdateUserStatus)
	})

	return router
}
