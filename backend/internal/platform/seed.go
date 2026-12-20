package platform

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/config"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// devPassword 仅用于本地开发种子账号，生产环境必须关闭 dev_seed。
const devPassword = "Hysl@Dev2026"

// seedDev 创建覆盖全部角色的演示账号，便于本地联调。
func seedDev(ctx context.Context, db *store.DB, authService *auth.Service, logger *slog.Logger) error {
	accounts := []struct {
		username    string
		displayName string
		role        string
	}{
		{"commander1", "演练负责人·林岚", store.RoleCommander},
		{"trainee1", "演练队员·周野", store.RoleTrainee},
		{"trainee2", "演练队员·陈默", store.RoleTrainee},
		{"auditor1", "合规审计员·顾清", store.RoleAuditor},
		{"observer1", "观察者·访客", store.RoleObserver},
	}
	for _, account := range accounts {
		if _, err := db.UserByUsername(ctx, account.username); err == nil {
			continue
		} else if !errors.Is(err, store.ErrNotFound) {
			return err
		}
		hash, err := auth.HashPassword(devPassword)
		if err != nil {
			return err
		}
		if err := db.CreateUser(ctx, &store.User{
			ID: uuid.New(), Username: account.username, DisplayName: account.displayName,
			Role: account.role, PasswordHash: hash, Status: "active",
		}); err != nil {
			return err
		}
		logger.Info("dev account created", "username", account.username, "role", account.role)
	}
	logger.Warn("dev seed 已启用，演示账号统一口令请仅用于本地环境", "password", devPassword)
	return nil
}

// SeedDemo 导入示例场景并生成一份已签署授权书与进行中的演练，供端到端演示。
// 幂等：场景已上架或演练已存在时跳过。
func SeedDemo(ctx context.Context, cfg *config.Config, logger *slog.Logger) error {
	db, err := store.Open(ctx, cfg.Postgres, logger)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := db.Migrate(ctx); err != nil {
		return err
	}

	admin, err := db.UserByUsername(ctx, cfg.Bootstrap.AdminUsername)
	if err != nil {
		return fmt.Errorf("引导管理员不存在，请先启动一次服务: %w", err)
	}
	commander, err := db.UserByUsername(ctx, "commander1")
	if err != nil {
		logger.Warn("commander1 不存在，将使用管理员作为演练负责人")
		commander = admin
	}

	sceneDir := filepath.Join(WorkspaceRoot(), "scenes", "demo-web-rce")
	if _, err := os.Stat(filepath.Join(sceneDir, scene.ManifestFileName)); err != nil {
		return fmt.Errorf("示例场景不存在: %s", sceneDir)
	}
	outDir := filepath.Join(cfg.Storage.PackageDir, "_build")
	pkgPath := filepath.Join(outDir, "demo-web-rce.hyslpkg")
	if _, err := scene.Pack(sceneDir, pkgPath); err != nil {
		return err
	}

	registry := scene.NewRegistry(scene.NewSource(db, logger), logger)
	if err := registry.Reload(ctx); err != nil {
		return err
	}
	publisher := scene.NewPublisher(db, registry, cfg.Storage.PackageDir, logger)

	published := false
	if entry, ok := registry.Snapshot().Get("demo-web-rce"); ok && entry.Live != nil {
		logger.Info("示例场景已上架，跳过导入", "semver", entry.Live.Semver)
		published = true
	}
	if !published {
		file, err := os.Open(pkgPath)
		if err != nil {
			return err
		}
		upload, err := publisher.Upload(ctx, file, 64<<20, scene.DefaultLimits(), admin.ID)
		_ = file.Close()
		if err != nil {
			return err
		}
		if err := publisher.Publish(ctx, upload.Version.ID); err != nil {
			return err
		}
		logger.Info("示例场景已上架", "scene", upload.Scene.Key, "semver", upload.Version.Semver)
	}

	participants := []uuid.UUID{commander.ID, admin.ID}
	for _, username := range []string{"trainee1", "trainee2"} {
		if user, err := db.UserByUsername(ctx, username); err == nil {
			participants = append(participants, user.ID)
		}
	}

	now := time.Now()
	authzCode := "AUTHZ-DEMO-0001"
	authz, err := db.AuthorizationByCode(ctx, authzCode)
	if err != nil {
		if !errors.Is(err, store.ErrNotFound) {
			return err
		}
		authz = &store.Authorization{
			ID: uuid.New(), Code: authzCode, Title: "示例演练授权书（仅本地演示）",
			TargetCIDRs: []string{"10.60.10.0/24"},
			WindowStart: now.Add(-1 * time.Hour), WindowEnd: now.Add(24 * time.Hour),
			Participants: participants,
			ProhibitedActions: []string{
				"禁止攻击授权网段以外的任何资产",
				"禁止使用破坏性 payload 影响宿主机或其他实例",
				"禁止将获取的凭据用于非演练用途",
			},
			Status: store.AuthzDraft, SignerName: "林岚", SignerOrg: "浩宇软件 安全部",
			CreatedBy: commander.ID,
		}
		if err := db.CreateAuthorization(ctx, authz); err != nil {
			return err
		}
		if err := db.SignAuthorization(ctx, authz.ID, commander.ID, "林岚", "浩宇软件 安全部", "demo-signature", now); err != nil {
			return err
		}
		logger.Info("示例授权书已签署", "code", authz.Code)
	}

	exerciseCode := "EX-DEMO-001"
	exists := false
	if _, err := db.ListExercises(ctx, 100); err == nil {
		exercises, _ := db.ListExercises(ctx, 100)
		for _, item := range exercises {
			if item.Code == exerciseCode {
				exists = true
				break
			}
		}
	}
	if !exists {
		exercise := &store.Exercise{
			ID: uuid.New(), Code: exerciseCode, Name: "示例：Web 入口命令执行演练",
			AuthorizationID: authz.ID, Status: store.ExerciseDraft,
			StartAt: now, EndAt: now.Add(8 * time.Hour), CreatedBy: commander.ID,
		}
		if err := db.CreateExercise(ctx, exercise); err != nil {
			return err
		}
		if err := db.ActivateExercise(ctx, exercise.ID, now); err != nil {
			return err
		}
		logger.Info("示例演练已开局", "code", exercise.Code)
	}
	return nil
}
