// Package platform 负责装配各组件、启动 HTTP 服务与优雅退出。
package platform

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/api"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/config"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/instance"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/observability"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/realtime"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/runtime"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/targetimage"
)

// App 是平台运行实例。
type App struct {
	cfg       *config.Config
	log       *slog.Logger
	db        *store.DB
	rdb       *redis.Client
	hub       *realtime.Hub
	registry  *scene.Registry
	instances *instance.Service
	server    *http.Server
	cancel    context.CancelFunc
	version   string
}

// New 装配所有组件。任何依赖失败都会返回错误，由 main 决定退出码。
func New(ctx context.Context, cfg *config.Config, version string) (*App, error) {
	// 后台协程（sweeper / 场景快照）绑定独立可取消上下文，Close 时统一退出。
	runCtx, cancel := context.WithCancel(ctx)
	ready := false
	defer func() {
		if !ready {
			cancel()
		}
	}()

	logger := observability.NewLogger(cfg.Log)
	for _, dir := range []string{cfg.Storage.Root, cfg.Storage.PackageDir, cfg.Storage.ReportDir, cfg.Storage.RecordingDir} {
		if err := os.MkdirAll(dir, 0o750); err != nil {
			return nil, fmt.Errorf(
				"创建存储目录 %s 失败: %w；实际使用绝对路径 %s（父目录 %s），请确认运行用户对父目录有写权限、目录属主正确，或通过 storage.* / HYSL_STORAGE_* 指定可写的绝对路径",
				dir, err, dir, filepath.Dir(dir))
		}
	}

	db, err := store.Open(ctx, cfg.Postgres, logger)
	if err != nil {
		return nil, err
	}
	if err := db.Migrate(ctx); err != nil {
		db.Close()
		return nil, err
	}

	rdb := redis.NewClient(&redis.Options{
		Addr:         cfg.Redis.Addr,
		Password:     cfg.Redis.Password,
		DB:           cfg.Redis.DB,
		DialTimeout:  cfg.Redis.Timeout.Std(),
		ReadTimeout:  cfg.Redis.Timeout.Std(),
		WriteTimeout: cfg.Redis.Timeout.Std(),
	})
	pingCtx, cancelPing := context.WithTimeout(ctx, 5*time.Second)
	if err := rdb.Ping(pingCtx).Err(); err != nil {
		cancelPing()
		db.Close()
		return nil, fmt.Errorf("连接 Redis 失败（终端票据与限流依赖）: %w", err)
	}
	cancelPing()

	authService := auth.NewService(db, rdb, cfg.Auth, logger)
	bootstrapAccounts := []auth.BootstrapAccount{
		{Username: cfg.Bootstrap.AdminUsername, DisplayName: "初始化管理员", Role: string(auth.RoleAdmin), Password: cfg.Bootstrap.AdminPassword},
		{Username: cfg.Bootstrap.CommanderUsername, DisplayName: "演练负责人·初始化", Role: string(auth.RoleCommander), Password: cfg.Bootstrap.CommanderPassword},
		{Username: cfg.Bootstrap.TraineeUsername, DisplayName: "演练队员·初始化", Role: string(auth.RoleTrainee), Password: cfg.Bootstrap.TraineePassword},
		{Username: cfg.Bootstrap.AuditorUsername, DisplayName: "合规审计员·初始化", Role: string(auth.RoleAuditor), Password: cfg.Bootstrap.AuditorPassword},
		{Username: cfg.Bootstrap.ObserverUsername, DisplayName: "观察者·初始化", Role: string(auth.RoleObserver), Password: cfg.Bootstrap.ObserverPassword},
	}
	if err := authService.EnsureBootstrapAccounts(ctx, bootstrapAccounts); err != nil {
		db.Close()
		return nil, err
	}
	if cfg.Bootstrap.DevSeed {
		if err := seedDev(ctx, db, authService, logger); err != nil {
			logger.Warn("dev seed failed", "error", err)
		}
	}

	registry := scene.NewRegistry(scene.NewSource(db, logger), logger)
	if err := registry.Reload(ctx); err != nil {
		logger.Warn("initial scene registry load failed", "error", err)
	}
	registry.StartWatcher(runCtx, 30*time.Second)

	rt, err := buildRuntime(cfg, logger)
	if err != nil {
		db.Close()
		return nil, err
	}
	if dockerRuntime, ok := rt.(*runtime.Docker); ok {
		if err := dockerRuntime.EnsureNetwork(ctx); err != nil {
			logger.Warn("ensure docker network failed", "error", err)
		}
	}

	hub := realtime.NewHub(logger)
	tickets := realtime.NewTickets(rdb, cfg.Auth.TicketTTL.Std())
	publisher := scene.NewPublisher(db, registry, cfg.Storage.PackageDir, logger)
	instances := instance.NewService(db, rt, registry, hub, cfg.Runtime, cfg.Scoring,
		cfg.Storage.ReportDir, cfg.Storage.RecordingDir, cfg.Recording.Retention.Std(), logger)
	instances.StartSweeper(runCtx)

	targetImages := targetimage.New(rt, targetimage.Options{
		SourceDir:    cfg.TargetImage.SourceDir,
		BuildTimeout: cfg.TargetImage.BuildTimeout.Std(),
		LogTailLines: cfg.TargetImage.LogTailLines,
		Logger:       logger,
		Audit: func(ctx context.Context, action, resourceID, result string, detail map[string]any) {
			if _, err := db.AppendAudit(ctx, store.AuditInput{
				ActorName: "system", ActorRole: "system", Action: action,
				ResourceType: "target_image", ResourceID: resourceID, Result: result, Detail: detail,
			}); err != nil {
				logger.Error("audit write failed", "action", action, "error", err)
			}
		},
	})
	targetImages.Start(runCtx)

	handler := api.New(api.Deps{
		Config: cfg, Logger: logger, DB: db, Auth: authService, Registry: registry,
		Publisher: publisher, Instances: instances, TargetImages: targetImages,
		Hub: hub, Tickets: tickets,
		Runtime: rt, Version: version,
	}).Router()

	app := &App{
		cfg: cfg, log: logger, db: db, rdb: rdb, hub: hub, registry: registry,
		instances: instances, cancel: cancel, version: version,
		server: &http.Server{
			Addr:              cfg.HTTP.Addr,
			Handler:           handler,
			ReadHeaderTimeout: cfg.HTTP.ReadHeaderTimeout.Std(),
			ReadTimeout:       cfg.HTTP.ReadTimeout.Std(),
			WriteTimeout:      cfg.HTTP.WriteTimeout.Std(),
			IdleTimeout:       cfg.HTTP.IdleTimeout.Std(),
		},
	}
	ready = true
	return app, nil
}

// Run 启动 HTTP 服务并阻塞到 ctx 结束，随后优雅关闭。
func (a *App) Run(ctx context.Context) error {
	errCh := make(chan error, 1)
	go func() {
		a.log.Info("hysl-server listening", "addr", a.cfg.HTTP.Addr, "env", a.cfg.Env, "version", a.version, "runtime", a.cfg.Runtime.Driver)
		if err := a.server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case err := <-errCh:
		a.Close()
		return err
	case <-ctx.Done():
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), a.cfg.HTTP.ShutdownTimeout.Std())
	defer cancel()
	a.log.Info("shutting down http server")
	if err := a.server.Shutdown(shutdownCtx); err != nil {
		a.log.Warn("graceful shutdown failed", "error", err)
	}
	a.Close()
	return nil
}

// Close 释放资源。
func (a *App) Close() {
	a.cancel()
	if a.rdb != nil {
		_ = a.rdb.Close()
	}
	if a.db != nil {
		a.db.Close()
	}
}

// BuildRuntime 根据配置构建容器运行时，供 serve 与自检命令复用。
func buildRuntime(cfg *config.Config, logger *slog.Logger) (runtime.Runtime, error) {
	switch cfg.Runtime.Driver {
	case "disabled":
		logger.Warn("runtime disabled: 实例无法真正编排，仅用于控制面联调")
		return runtime.Disabled{}, nil
	case "docker":
		return runtime.NewDocker(cfg.Runtime.DockerHost, cfg.Runtime.PublicHost, cfg.Runtime.BindHost, cfg.Runtime.Network, logger,
			runtime.WithPortRange(cfg.Runtime.PortRangeStart, cfg.Runtime.PortRangeEnd))
	default:
		return nil, fmt.Errorf("不支持的 runtime.driver: %s", cfg.Runtime.Driver)
	}
}

// WorkspaceRoot 返回仓库根目录（用于定位 scenes/ 示例场景）。
func WorkspaceRoot() string {
	if root := os.Getenv("HYSL_WORKSPACE_ROOT"); root != "" {
		return root
	}
	wd, err := os.Getwd()
	if err != nil {
		return "."
	}
	if _, err := os.Stat(filepath.Join(wd, "scenes")); err == nil {
		return wd
	}
	if _, err := os.Stat(filepath.Join(wd, "..", "scenes")); err == nil {
		return filepath.Clean(filepath.Join(wd, ".."))
	}
	return wd
}
