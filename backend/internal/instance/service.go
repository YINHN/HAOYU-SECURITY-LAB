// Package instance 负责靶场实例的生命周期编排、合规校验与评分联动。
package instance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/config"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/realtime"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/report"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/runtime"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scoring"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// Service 编排实例生命周期。
type Service struct {
	db       *store.DB
	rt       runtime.Runtime
	scenes   *scene.Registry
	hub      *realtime.Hub
	reports  *report.Generator
	log      *slog.Logger
	cfg      config.RuntimeConfig
	scoreCfg config.ScoringConfig
	slots    chan struct{}

	recordingDir       string
	recordingRetention time.Duration
}

// NewService 构造实例服务。reportDir 为归档报告输出目录，recordingDir 为会话录制目录。
func NewService(db *store.DB, rt runtime.Runtime, registry *scene.Registry, hub *realtime.Hub,
	cfg config.RuntimeConfig, scoreCfg config.ScoringConfig, reportDir, recordingDir string,
	recordingRetention time.Duration, logger *slog.Logger) *Service {
	return &Service{
		db: db, rt: rt, scenes: registry, hub: hub, log: logger,
		cfg: cfg, scoreCfg: scoreCfg, reports: report.NewGenerator(reportDir),
		recordingDir: recordingDir, recordingRetention: recordingRetention,
		slots: make(chan struct{}, 8), // 并发编排上限，避免瞬时打爆单机
	}
}

func playableVersionState(state string) bool {
	return state == store.VersionPublished || state == store.VersionGray
}

// CreateRequest 是创建实例的入参。
type CreateRequest struct {
	Actor      auth.Principal
	ExerciseID uuid.UUID
	SceneKey   string
	TargetKey  string
}

// Create 执行合规校验并落库，随后异步编排容器。
func (s *Service) Create(ctx context.Context, req CreateRequest) (*store.Instance, error) {
	now := time.Now()
	exercise, err := s.db.ExerciseByID(ctx, req.ExerciseID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.New(httpx.CodeNotFound, map[string]string{"exerciseId": req.ExerciseID.String()})
		}
		return nil, err
	}
	if exercise.Status != store.ExerciseActive {
		return nil, httpx.Newf(httpx.CodeExerciseState, "演练状态为 %s，未激活不可开局", exercise.Status)
	}
	if !now.Before(exercise.EndAt) || now.Before(exercise.StartAt) {
		return nil, httpx.Newf(httpx.CodeExerciseGate, "当前时间不在演练时间窗内")
	}
	if exercise.SceneKey != "" && exercise.SceneKey != req.SceneKey {
		return nil, httpx.Newf(httpx.CodeValidation, "该演练绑定场景为 %s，不能使用 %s 开局", exercise.SceneKey, req.SceneKey)
	}

	authz, err := s.db.AuthorizationByID(ctx, exercise.AuthorizationID)
	if err != nil {
		return nil, err
	}
	switch authz.Status {
	case store.AuthzSigned:
	case store.AuthzExpired, store.AuthzDestroyed:
		return nil, httpx.New(httpx.CodeAuthzExpired, nil)
	case store.AuthzRevoked:
		return nil, httpx.New(httpx.CodeAuthzRevoked, nil)
	default:
		return nil, httpx.New(httpx.CodeAuthzMissing, nil)
	}
	if now.Before(authz.WindowStart) || !now.Before(authz.WindowEnd) {
		return nil, httpx.Newf(httpx.CodeAuthzOutOfScope, "当前时间不在授权时间窗内（%s ~ %s）",
			authz.WindowStart.Format(time.RFC3339), authz.WindowEnd.Format(time.RFC3339))
	}
	// 仅队员必须在授权参与人清单内；负责人与管理员开局属于演练执行/维护操作，不作为参与人拦截。
	if requiresParticipant(req.Actor.Role) && !containsUser(authz.Participants, req.Actor.UserID) {
		return nil, httpx.Newf(httpx.CodeAuthzOutOfScope, "当前用户不在授权参与人清单内")
	}

	version, ok := s.scenes.Snapshot().Resolve(req.SceneKey, scene.Bucket(req.Actor.UserID.String()))
	if !ok {
		return nil, httpx.Newf(httpx.CodeNotFound, "场景 %s 未上架", req.SceneKey)
	}
	// 开局只允许正式上架或灰度版本，草稿/试跑等版本必须不可开局。
	if !playableVersionState(version.State) {
		return nil, httpx.Newf(httpx.CodeSceneState, "场景版本状态为 %s，不可开局", version.State)
	}
	targetKey := req.TargetKey
	if targetKey == "" {
		targetKey = version.Manifest.PrimaryTarget().Key
	}
	target, ok := version.Manifest.TargetByKey(targetKey)
	if !ok {
		return nil, httpx.Newf(httpx.CodeValidation, "场景 %s 不存在靶标 %s", req.SceneKey, targetKey)
	}
	// 开局前统一核对授权边界（时间窗、参与人、全部靶标网段、禁止行为对齐）。
	if result := evaluatePreflight(now, exercise, authz, version, req.Actor); !result.Passed {
		return nil, preflightError(result)
	}

	// 运行时不可用时快速失败，避免写入必然失败的实例记录。
	if err := s.rt.Available(ctx); err != nil {
		return nil, httpx.Wrap(httpx.CodeRuntimeUnavail, err, nil)
	}

	active, err := s.db.CountActiveInstances(ctx)
	if err != nil {
		return nil, err
	}
	if active >= s.cfg.MaxInstances {
		return nil, httpx.Newf(httpx.CodeInstanceQuota, "单机实例配额 %d 已用尽", s.cfg.MaxInstances)
	}
	mine, err := s.db.CountActiveInstancesByOwner(ctx, req.Actor.UserID)
	if err != nil {
		return nil, err
	}
	if mine >= s.cfg.MaxPerUser {
		return nil, httpx.Newf(httpx.CodeInstanceQuota, "个人实例配额 %d 已用尽", s.cfg.MaxPerUser)
	}

	expiresAt := now.Add(s.cfg.InstanceTTL.Std())
	if exercise.EndAt.Before(expiresAt) {
		expiresAt = exercise.EndAt
	}
	if authz.WindowEnd.Before(expiresAt) {
		expiresAt = authz.WindowEnd
	}

	versionID, err := uuid.Parse(version.ID)
	if err != nil {
		return nil, err
	}
	item := &store.Instance{
		ID:             uuid.New(),
		ExerciseID:     exercise.ID,
		SceneVersionID: versionID,
		SceneKey:       version.SceneKey,
		TargetKey:      target.Key,
		TargetNetwork:  target.Network,
		OwnerID:        req.Actor.UserID,
		Status:         store.InstancePending,
		ExpiresAt:      expiresAt,
	}
	if err := s.db.CreateInstance(ctx, item); err != nil {
		return nil, err
	}
	s.hub.Broadcast("instances", "instance.created", map[string]any{
		"instanceId": item.ID, "sceneKey": item.SceneKey, "status": item.Status, "ownerId": item.OwnerID,
	})
	go s.provision(item.ID, version, target)
	return item, nil
}

// provision 异步编排容器：创建 → 启动 → 解析访问地址 → 置为 running。
func (s *Service) provision(instanceID uuid.UUID, version *scene.Version, target scene.Target) {
	s.slots <- struct{}{}
	defer func() { <-s.slots }()

	ctx, cancel := context.WithTimeout(context.Background(), s.cfg.ProvisionTimout.Std())
	defer cancel()

	if err := s.db.MarkProvisioning(ctx, instanceID); err != nil {
		s.log.Warn("mark provisioning failed", "instance", instanceID, "error", err)
		return
	}
	s.hub.Broadcast("instances", "instance.provisioning", map[string]any{"instanceId": instanceID})

	// 先确认靶标镜像已导入本机运行时，避免 Docker 直接返回难以定位的 404。
	if err := s.ensureTargetImage(ctx, version, target); err != nil {
		s.fail(ctx, instanceID, err)
		return
	}

	jumpboxPassword := ""
	if target.Channel == "jumpbox" || target.Channel == "both" {
		if pwd, err := auth.NewOpaqueToken(12); err == nil {
			jumpboxPassword = pwd
		}
	}
	spec := runtime.Spec{
		Name:         "hysl-" + instanceID.String()[:8] + "-" + target.Key,
		Image:        target.Image,
		Network:      s.cfg.Network,
		Scheme:       target.Scheme,
		InternalPort: target.InternalPort,
		CPU:          s.cfg.CPULimit,
		MemoryMB:     s.cfg.MemoryLimitMB,
		Labels: map[string]string{
			"hysl.managed":   "true",
			"hysl.instance":  instanceID.String(),
			"hysl.scene":     version.SceneKey,
			"hysl.version":   version.Semver,
			"hysl.target":    target.Key,
			"hysl.createdAt": time.Now().UTC().Format(time.RFC3339),
		},
		Env: map[string]string{
			"HYSL_INSTANCE_ID":      instanceID.String(),
			"HYSL_SCENE_KEY":        version.SceneKey,
			"HYSL_TARGET_CHANNEL":   target.Channel,
			"HYSL_JUMPBOX_PASSWORD": jumpboxPassword,
		},
	}
	handle, err := s.rt.Create(ctx, spec)
	if err != nil {
		s.fail(ctx, instanceID, err)
		return
	}
	// 容器一创建就落库 container_id，保证进程异常退出后清扫器仍能定位并回收容器。
	if err := s.db.AttachContainer(ctx, instanceID, handle.ID); err != nil {
		_ = s.rt.Remove(context.Background(), handle.ID)
		s.fail(ctx, instanceID, fmt.Errorf("记录容器句柄失败: %w", err))
		return
	}
	if err := s.rt.Start(ctx, handle.ID); err != nil {
		_ = s.rt.Remove(context.Background(), handle.ID)
		s.fail(ctx, instanceID, err)
		return
	}
	address, err := s.rt.Address(ctx, handle.ID, target.Scheme, target.InternalPort)
	if err != nil {
		_ = s.rt.Remove(context.Background(), handle.ID)
		s.fail(ctx, instanceID, err)
		return
	}
	if err := s.db.MarkRunning(ctx, instanceID, handle.ID, address, jumpboxPassword); err != nil {
		_ = s.rt.Remove(context.Background(), handle.ID)
		s.fail(ctx, instanceID, err)
		return
	}
	s.log.Info("instance running", "instance", instanceID, "address", address)
	// 广播只带实例标识与场景，不带靶标入口地址：事件主题是全员可见的，
	// 入口地址只通过带鉴权的实例详情接口下发（见 api.canViewAccessURL）。
	s.hub.Broadcast("instances", "instance.running", map[string]any{
		"instanceId": instanceID, "sceneKey": version.SceneKey,
	})
}

// ensureTargetImage 在创建容器前校验镜像构建产物是否已就绪。
func (s *Service) ensureTargetImage(ctx context.Context, version *scene.Version, target scene.Target) error {
	status, err := s.rt.ImageStatus(ctx, target.Image)
	if err != nil {
		return fmt.Errorf("校验靶标镜像 %s 失败（场景 %s %s，靶标 %s）: %w",
			target.Image, version.SceneKey, version.Semver, target.Key, err)
	}
	if status.Present && status.State == "ready" {
		return nil
	}
	if status.State == "unavailable" {
		return fmt.Errorf("容器运行时不可用，无法校验靶标镜像 %s（场景 %s %s，靶标 %s）: %s",
			target.Image, version.SceneKey, version.Semver, target.Key, status.Message)
	}
	return targetImageError(version, target, status)
}

// targetImageError 生成可直接定位的镜像未就绪错误，供实例失败原因与管理端展示。
func targetImageError(version *scene.Version, target scene.Target, status runtime.ImageStatus) error {
	detail := strings.TrimSpace(status.Message)
	if detail == "" {
		detail = "镜像未在本机运行时中导入"
	}
	return fmt.Errorf("靶标镜像 %s 未就绪（场景 %s %s，靶标 %s）：%s；请先执行 scenes/images/build-all.sh 构建并导入镜像，或通过离线镜像包导入",
		target.Image, version.SceneKey, version.Semver, target.Key, detail)
}

func (s *Service) fail(ctx context.Context, instanceID uuid.UUID, err error) {
	s.log.Error("instance provision failed", "instance", instanceID, "error", err)
	_ = s.db.MarkFailed(ctx, instanceID, truncate(err.Error(), 500))
	if item, loadErr := s.db.InstanceByID(ctx, instanceID); loadErr == nil {
		s.recordSystemAudit(ctx, "instance.provision_failed", "instance", instanceID.String(), map[string]any{
			"reason": truncate(err.Error(), 500), "snapshot": SnapshotInstance(item),
		})
	}
	s.hub.Broadcast("instances", "instance.failed", map[string]any{"instanceId": instanceID, "reason": truncate(err.Error(), 120)})
}

// Stop 停止实例但保留容器，便于复盘。
func (s *Service) Stop(ctx context.Context, actor auth.Principal, instanceID uuid.UUID) (*store.Instance, error) {
	item, err := s.loadManageable(ctx, actor, instanceID)
	if err != nil {
		return nil, err
	}
	if item.Status != store.InstanceRunning {
		return nil, httpx.Newf(httpx.CodeInstanceState, "实例状态为 %s，不可停止", item.Status)
	}
	if item.ContainerID == nil {
		return nil, httpx.New(httpx.CodeInstanceState, nil)
	}
	if err := s.rt.Stop(ctx, *item.ContainerID); err != nil {
		return nil, httpx.Wrap(httpx.CodeRuntimeUnavail, err, nil)
	}
	if err := s.db.MarkStopped(ctx, instanceID); err != nil {
		return nil, err
	}
	s.hub.Broadcast("instances", "instance.stopped", map[string]any{"instanceId": instanceID})
	return s.db.InstanceByID(ctx, instanceID)
}

// Start 启动已停止的实例容器（停止后保留容器，便于复盘时恢复作业）。
func (s *Service) Start(ctx context.Context, actor auth.Principal, instanceID uuid.UUID) (*store.Instance, error) {
	item, err := s.loadManageable(ctx, actor, instanceID)
	if err != nil {
		return nil, err
	}
	if item.Status != store.InstanceStopped {
		return nil, httpx.Newf(httpx.CodeInstanceState, "实例状态为 %s，不可启动", item.Status)
	}
	if item.ContainerID == nil || item.AccessURL == nil {
		return nil, httpx.New(httpx.CodeInstanceState, map[string]string{"hint": "容器已被回收，请重新创建实例"})
	}
	if err := s.rt.Start(ctx, *item.ContainerID); err != nil {
		return nil, httpx.Wrap(httpx.CodeRuntimeUnavail, err, nil)
	}
	jumpboxPassword := ""
	if item.JumpboxPassword != nil {
		jumpboxPassword = *item.JumpboxPassword
	}
	if err := s.db.MarkRunning(ctx, instanceID, *item.ContainerID, *item.AccessURL, jumpboxPassword); err != nil {
		return nil, err
	}
	s.hub.Broadcast("instances", "instance.started", map[string]any{"instanceId": instanceID})
	return s.db.InstanceByID(ctx, instanceID)
}

// Destroy 销毁实例并删除容器，授权到期时由系统强制调用。
func (s *Service) Destroy(ctx context.Context, actor auth.Principal, instanceID uuid.UUID, reason string) (*store.Instance, error) {
	item, err := s.loadManageable(ctx, actor, instanceID)
	if err != nil {
		return nil, err
	}
	return s.destroy(ctx, item, reason)
}

// DestroyByAuthorization 销毁授权书关联演练下的全部实例，返回成功销毁数量。
func (s *Service) DestroyByAuthorization(ctx context.Context, authorizationID uuid.UUID, reason string) (int, error) {
	items, err := s.db.InstancesByAuthorization(ctx, authorizationID)
	if err != nil {
		return 0, err
	}
	destroyed := 0
	var firstErr error
	for i := range items {
		if _, err := s.destroy(ctx, &items[i], reason); err != nil {
			if firstErr == nil {
				firstErr = err
			}
			s.log.Warn("destroy authorization instance failed", "instance", items[i].ID, "error", err)
			continue
		}
		destroyed++
	}
	return destroyed, firstErr
}

// destroy 执行容器回收与状态落库；容器删除失败时保留 destroying 状态等待清扫器重试。
func (s *Service) destroy(ctx context.Context, item *store.Instance, reason string) (*store.Instance, error) {
	if item.Status == store.InstanceDestroyed {
		return item, nil
	}
	if err := s.db.MarkDestroying(ctx, item.ID); err != nil && !errors.Is(err, store.ErrConflict) {
		return nil, err
	}
	if item.ContainerID != nil {
		if err := s.rt.Remove(ctx, *item.ContainerID); err != nil {
			s.log.Warn("remove container failed, keep destroying for retry", "instance", item.ID, "error", err)
			return nil, httpx.Wrap(httpx.CodeRuntimeUnavail, err, nil)
		}
	}
	if err := s.db.MarkDestroyed(ctx, item.ID, reason); err != nil && !errors.Is(err, store.ErrConflict) {
		return nil, err
	}
	s.log.Info("instance destroyed", "instance", item.ID, "reason", reason)
	s.hub.Broadcast("instances", "instance.destroyed", map[string]any{"instanceId": item.ID, "reason": reason})
	return s.db.InstanceByID(ctx, item.ID)
}

// loadManageable 校验实例写权限：本人或具备全局实例管理权限。
func (s *Service) loadManageable(ctx context.Context, actor auth.Principal, instanceID uuid.UUID) (*store.Instance, error) {
	item, err := s.db.InstanceByID(ctx, instanceID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.New(httpx.CodeNotFound, nil)
		}
		return nil, err
	}
	if item.OwnerID != actor.UserID && !actor.Can(auth.PermInstanceAll) {
		return nil, httpx.New(httpx.CodeAuthForbidden, nil)
	}
	return item, nil
}

// loadReadable 校验实例读权限：本人、全局管理或只读观察权限。
func (s *Service) loadReadable(ctx context.Context, actor auth.Principal, instanceID uuid.UUID) (*store.Instance, error) {
	item, err := s.db.InstanceByID(ctx, instanceID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.New(httpx.CodeNotFound, nil)
		}
		return nil, err
	}
	if item.OwnerID != actor.UserID && !actor.Can(auth.PermInstanceAll) && !actor.Can(auth.PermInstanceRead) {
		return nil, httpx.New(httpx.CodeAuthForbidden, nil)
	}
	return item, nil
}

// List 按角色返回可见实例：普通队员只看自己，审计员/观察者可读全部。
func (s *Service) List(ctx context.Context, actor auth.Principal, exerciseID *uuid.UUID) ([]store.Instance, error) {
	filter := store.InstanceFilter{ExerciseID: exerciseID, Limit: 200}
	if !actor.Can(auth.PermInstanceAll) && !actor.Can(auth.PermInstanceRead) {
		filter.OwnerID = &actor.UserID
	}
	return s.db.ListInstances(ctx, filter)
}

// Get 返回单个实例详情（只读，审计员与观察者可用）。
func (s *Service) Get(ctx context.Context, actor auth.Principal, instanceID uuid.UUID) (*store.Instance, error) {
	return s.loadReadable(ctx, actor, instanceID)
}

// GetManageable 返回可执行终端/变更操作的实例；审计员与观察者不可用。
func (s *Service) GetManageable(ctx context.Context, actor auth.Principal, instanceID uuid.UUID) (*store.Instance, error) {
	return s.loadManageable(ctx, actor, instanceID)
}

// SubmitResult 是关卡提交结果。
type SubmitResult struct {
	Correct     bool    `json:"correct"`
	ObjectiveID string  `json:"objectiveId"`
	Points      int     `json:"points"`
	Repeated    bool    `json:"repeated"`
	Total       float64 `json:"total"`
}

// SubmitFlag 校验关卡答案并触发评分重算。
func (s *Service) SubmitFlag(ctx context.Context, actor auth.Principal, instanceID uuid.UUID, objectiveKey, value string) (*SubmitResult, error) {
	item, err := s.loadManageable(ctx, actor, instanceID)
	if err != nil {
		return nil, err
	}
	if item.Status != store.InstanceRunning {
		return nil, httpx.Newf(httpx.CodeInstanceState, "实例状态为 %s，无法提交关卡", item.Status)
	}
	if err := s.ensureNotSealed(ctx, item.ID, actor.UserID); err != nil {
		return nil, err
	}
	objective, err := s.db.ObjectiveByKey(ctx, item.SceneVersionID, objectiveKey)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.Newf(httpx.CodeNotFound, "关卡 %s 不存在", objectiveKey)
		}
		return nil, err
	}
	correct := auth.HashFlag(objective.Key, strings.TrimSpace(value)) == objective.FlagHash
	created, newlyCorrect, finalCorrect, err := s.db.InsertSubmission(ctx, &store.Submission{
		InstanceID: instanceID, ObjectiveID: objective.ID, ActorID: actor.UserID,
		ValueHash: auth.HashFlag(objective.Key, value), Correct: correct,
	})
	if err != nil {
		return nil, err
	}
	_ = s.db.AppendProcessEvent(ctx, &store.ProcessEvent{
		InstanceID: instanceID, ActorID: &actor.UserID, Channel: "browser_terminal", Kind: "flag.submit",
		Payload: mustJSON(map[string]any{"objective": objectiveKey, "correct": correct, "achieved": finalCorrect}),
	})
	result := &SubmitResult{
		Correct: finalCorrect, ObjectiveID: objective.Key, Points: objective.Points,
		Repeated: !created && !newlyCorrect,
	}
	sheet, scoreErr := s.ComputeScore(ctx, actor, instanceID)
	if scoreErr == nil && sheet != nil {
		result.Total = sheet.Total
	}
	s.hub.Broadcast("instances", "instance.flag_submitted", map[string]any{
		"instanceId": instanceID, "objective": objective.Key, "correct": finalCorrect, "newlyCorrect": newlyCorrect,
	})
	return result, nil
}

// RecordViolation 记录禁止行为违规并触发扣分重算（由演练负责人复核裁定）。
func (s *Service) RecordViolation(ctx context.Context, actor auth.Principal, instanceID uuid.UUID, action, detail string) (*store.Violation, error) {
	if strings.TrimSpace(action) == "" {
		return nil, httpx.Newf(httpx.CodeValidation, "违规行为不能为空")
	}
	item, err := s.db.InstanceByID(ctx, instanceID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.New(httpx.CodeNotFound, nil)
		}
		return nil, err
	}
	if err := s.ensureNotSealed(ctx, item.ID, item.OwnerID); err != nil {
		return nil, err
	}
	violation := &store.Violation{
		InstanceID: instanceID, ActorID: actor.UserID,
		Action: strings.TrimSpace(action), Detail: strings.TrimSpace(detail),
	}
	if err := s.db.InsertViolation(ctx, violation); err != nil {
		return nil, err
	}
	if _, err := s.computeFor(ctx, item, item.OwnerID); err != nil {
		s.log.Warn("recompute score after violation failed", "instance", instanceID, "error", err)
	}
	s.hub.Broadcast("instances", "instance.violation_recorded", map[string]any{
		"instanceId": instanceID, "action": violation.Action,
	})
	return violation, nil
}

// ListViolations 返回实例的违规记录，供复盘与申诉核对。
func (s *Service) ListViolations(ctx context.Context, actor auth.Principal, instanceID uuid.UUID) ([]store.Violation, error) {
	item, err := s.db.InstanceByID(ctx, instanceID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.New(httpx.CodeNotFound, nil)
		}
		return nil, err
	}
	if item.OwnerID != actor.UserID && !actor.Can(auth.PermInstanceAll) && !actor.Can(auth.PermScoreAll) {
		return nil, httpx.New(httpx.CodeAuthForbidden, nil)
	}
	return s.db.ListViolations(ctx, instanceID)
}

// ComputeScore 按统一口径重算并保存评分明细（复盘只读角色也可触发）。
func (s *Service) ComputeScore(ctx context.Context, actor auth.Principal, instanceID uuid.UUID) (*store.ScoreSheet, error) {
	item, err := s.loadReadable(ctx, actor, instanceID)
	if err != nil {
		return nil, err
	}
	return s.computeFor(ctx, item, actor.UserID)
}

// ensureNotSealed 阻止封存后的任何成绩变更，保证评分不可改写。
func (s *Service) ensureNotSealed(ctx context.Context, instanceID, actorID uuid.UUID) error {
	sheet, err := s.db.ScoreSheetByInstanceActor(ctx, instanceID, actorID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		return err
	}
	if sheet.SealedAt != nil {
		return httpx.New(httpx.CodeScoringLocked, nil)
	}
	return nil
}

// computeFor 为指定用户重算评分（复核报告后由负责人触发时，主体是实例所有者）。
func (s *Service) computeFor(ctx context.Context, item *store.Instance, subjectID uuid.UUID) (*store.ScoreSheet, error) {
	version, err := s.db.SceneVersionByID(ctx, item.SceneVersionID)
	if err != nil {
		return nil, err
	}
	objectives, err := s.db.ObjectivesByVersion(ctx, item.SceneVersionID)
	if err != nil {
		return nil, err
	}
	submissions, err := s.db.ListSubmissions(ctx, item.ID, subjectID)
	if err != nil {
		return nil, err
	}
	correct := map[uuid.UUID]struct{}{}
	for _, submission := range submissions {
		if submission.Correct {
			correct[submission.ObjectiveID] = struct{}{}
		}
	}

	manifest := &scene.Manifest{}
	if err := json.Unmarshal(version.Manifest, manifest); err != nil {
		return nil, fmt.Errorf("解析场景清单失败: %w", err)
	}
	results := make([]scoring.ObjectiveResult, 0, len(objectives))
	for _, objective := range objectives {
		_, achieved := correct[objective.ID]
		results = append(results, scoring.ObjectiveResult{
			Key: objective.Key, Name: objective.Name, Points: objective.Points,
			Achieved: achieved, SkillPoints: objective.SkillPoints,
		})
	}

	violations, err := s.db.CountViolations(ctx, item.ID)
	if err != nil {
		return nil, err
	}

	hintUsages, hintPenalty, err := s.db.HintStatsFor(ctx, item.ID, subjectID)
	if err != nil {
		return nil, err
	}

	stats, err := s.db.ProcessStatsFor(ctx, item.ID, subjectID)
	if err != nil {
		return nil, err
	}
	processInput := scoring.ProcessInput{Events: stats.Events, Channels: stats.Channels}
	if stats.FirstAt != nil && stats.LastAt != nil {
		processInput.Elapsed = stats.LastAt.Sub(*stats.FirstAt)
	} else if item.StartedAt != nil {
		processInput.Elapsed = time.Since(*item.StartedAt)
	}

	var reportScore *float64
	if report, err := s.db.ReportByInstanceActor(ctx, item.ID, subjectID); err == nil && report.ReviewScore != nil {
		reportScore = report.ReviewScore
	}

	output := scoring.Compute(scoring.Config{
		SkillCoverageWeight: s.scoreCfg.SkillCoverageWeight,
		ProcessMax:          s.scoreCfg.ProcessMax,
		ReportMax:           s.scoreCfg.ReportMax,
		ProhibitedPenalty:   s.scoreCfg.ProhibitedPenalty,
		DepthCoefficients:   s.scoreCfg.DepthCoefficients,
	}, scoring.Input{
		Depth:                manifest.Depth,
		Objectives:           results,
		DeclaredSkillPoints:  manifest.SkillPoints,
		ProhibitedViolations: violations,
		HintUsages:           hintUsages,
		HintPenalty:          hintPenalty,
		Process:              processInput,
		ReportScore:          reportScore,
	})

	detail, err := json.Marshal(output.Detail)
	if err != nil {
		return nil, err
	}
	sheet := &store.ScoreSheet{
		ExerciseID: item.ExerciseID, InstanceID: item.ID, ActorID: subjectID,
		Depth: manifest.Depth, LevelScore: output.LevelScore, DepthCoefficient: output.DepthCoefficient,
		SkillCoverage: output.SkillCoverage, Deductions: output.Deductions, ProcessScore: output.ProcessScore,
		ReportScore: output.ReportScore, Total: output.Total, Detail: detail,
	}
	if err := s.db.UpsertScoreSheet(ctx, sheet); err != nil {
		if errors.Is(err, store.ErrSealed) {
			return nil, httpx.New(httpx.CodeScoringLocked, nil)
		}
		return nil, err
	}
	return s.db.ScoreSheetByInstanceActor(ctx, item.ID, subjectID)
}

// SubmitReport 提交/更新演练报告；报告统一归档到实例 owner，负责人代提交不改变归属。
func (s *Service) SubmitReport(ctx context.Context, actor auth.Principal, instanceID uuid.UUID, content json.RawMessage) (*store.Report, error) {
	item, err := s.loadManageable(ctx, actor, instanceID)
	if err != nil {
		return nil, err
	}
	if len(content) == 0 || !json.Valid(content) {
		return nil, httpx.Newf(httpx.CodeValidation, "报告内容必须是合法 JSON")
	}
	if err := validateReportContent(content); err != nil {
		return nil, err
	}
	if err := s.ensureNotSealed(ctx, item.ID, item.OwnerID); err != nil {
		return nil, err
	}
	if err := s.db.UpsertReport(ctx, newReportRecord(item, content)); err != nil {
		return nil, err
	}
	// 首次提交即分配归档编号，后续重提交保留原编号。
	return s.db.AssignReportArchive(ctx, item.ID, item.OwnerID)
}

// ReviewReport 复核报告并回写报告分。
func (s *Service) ReviewReport(ctx context.Context, actor auth.Principal, instanceID uuid.UUID, score float64) (*store.Report, error) {
	item, err := s.db.InstanceByID(ctx, instanceID)
	if err != nil {
		return nil, err
	}
	if score < 0 || score > 100 {
		return nil, httpx.Newf(httpx.CodeValidation, "报告分必须在 0-100 之间")
	}
	if err := s.ensureNotSealed(ctx, item.ID, item.OwnerID); err != nil {
		return nil, err
	}
	report, err := s.db.ReportByInstanceActor(ctx, item.ID, item.OwnerID)
	if err != nil {
		return nil, err
	}
	if err := s.db.ReviewReport(ctx, report.ID, actor.UserID, score); err != nil {
		return nil, err
	}
	if _, err := s.computeFor(ctx, item, item.OwnerID); err != nil {
		s.log.Warn("recompute score after review failed", "instance", item.ID, "error", err)
	}
	return s.db.ReportByInstanceActor(ctx, item.ID, item.OwnerID)
}

// StartSweeper 周期性执行授权到期强制销毁、实例过期回收，满足「到期强制销毁且不可续期」。
func (s *Service) StartSweeper(ctx context.Context) {
	interval := s.cfg.SweepInterval.Std()
	if interval <= 0 {
		interval = 20 * time.Second
	}
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.sweep(ctx)
			}
		}
	}()
}

func (s *Service) sweep(ctx context.Context) {
	now := time.Now()
	s.sweepRecordings(ctx, now)

	// 先回收长时间停留在编排中状态的实例，避免占满配额；至少保留 10 分钟编排窗口。
	staleGrace := 3 * s.cfg.ProvisionTimout.Std()
	if staleGrace < 10*time.Minute {
		staleGrace = 10 * time.Minute
	}
	if stale, err := s.db.FailStaleProvisioning(ctx, now.Add(-staleGrace)); err != nil {
		s.log.Warn("fail stale provisioning failed", "error", err)
	} else if stale > 0 {
		s.log.Warn("stale provisioning marked failed", "count", stale)
	}
	s.reapFailedContainers(ctx)

	// 授权到期先置 expired，再销毁其全部实例，最后标记 destroyed（不可续期）。
	if _, err := s.db.ExpireAuthorizations(ctx, now); err != nil {
		s.log.Warn("expire authorizations failed", "error", err)
	}
	pending, err := s.db.AuthorizationsPendingDestroy(ctx)
	if err != nil {
		s.log.Warn("sweep authorizations failed", "error", err)
	}
	for _, authz := range pending {
		instances, err := s.db.InstancesByAuthorization(ctx, authz.ID)
		if err != nil {
			s.log.Warn("load authorization instances failed", "authz", authz.Code, "error", err)
			continue
		}
		failed := false
		for i := range instances {
			destroyed, err := s.destroy(ctx, &instances[i], "授权失效强制销毁")
			if err != nil {
				failed = true
				s.log.Warn("force destroy failed", "instance", instances[i].ID, "error", err)
				continue
			}
			s.recordSystemAudit(ctx, "instance.destroyed", "instance", destroyed.ID.String(), map[string]any{
				"reason": "授权失效强制销毁", "authorization": authz.Code, "snapshot": SnapshotInstance(destroyed),
			})
		}
		if failed {
			// 保留 closed_at 为空，下个周期继续重试。
			continue
		}
		if err := s.db.MarkAuthorizationDestroyed(ctx, authz.ID); err != nil {
			s.log.Warn("mark authorization destroyed failed", "authz", authz.Code, "error", err)
			continue
		}
		action := "authz.expired_destroyed"
		if authz.Status == store.AuthzRevoked {
			action = "authz.revoked_destroyed"
		}
		s.recordSystemAudit(ctx, action, "authorization", authz.ID.String(), map[string]any{
			"code": authz.Code, "destroyedInstances": len(instances), "status": authz.Status, "windowEnd": authz.WindowEnd,
		})
	}

	exercises, err := s.db.ExpiredActiveExercises(ctx, now)
	if err != nil {
		s.log.Warn("sweep exercises failed", "error", err)
	}
	for _, exercise := range exercises {
		if err := s.db.CloseExercise(ctx, exercise.ID); err != nil {
			s.log.Warn("close exercise failed", "exercise", exercise.Code, "error", err)
			continue
		}
		items, err := s.db.InstancesByExercise(ctx, exercise.ID)
		if err != nil {
			s.log.Warn("load exercise instances failed", "exercise", exercise.Code, "error", err)
			continue
		}
		for i := range items {
			destroyed, err := s.destroy(ctx, &items[i], "演练时间窗结束")
			if err != nil {
				s.log.Warn("destroy after exercise failed", "instance", items[i].ID, "error", err)
				continue
			}
			s.recordSystemAudit(ctx, "instance.destroyed", "instance", destroyed.ID.String(), map[string]any{
				"reason": "演练时间窗结束", "exercise": exercise.Code, "snapshot": SnapshotInstance(destroyed),
			})
		}
		detail := map[string]any{"code": exercise.Code}
		if closed, err := s.db.ExerciseByID(ctx, exercise.ID); err == nil {
			detail["snapshot"] = SnapshotExercise(closed, nil)
		}
		s.recordSystemAudit(ctx, "exercise.closed", "exercise", exercise.ID.String(), detail)
	}

	items, err := s.db.ExpiredInstances(ctx, now, 200)
	if err != nil {
		s.log.Warn("sweep instances failed", "error", err)
		return
	}
	for i := range items {
		destroyed, err := s.destroy(ctx, &items[i], "实例到期回收")
		if err != nil {
			s.log.Warn("destroy expired instance failed", "instance", items[i].ID, "error", err)
			continue
		}
		s.recordSystemAudit(ctx, "instance.destroyed", "instance", destroyed.ID.String(), map[string]any{
			"reason": "实例到期回收", "snapshot": SnapshotInstance(destroyed),
		})
	}
}

// reapFailedContainers 回收编排失败实例残留的容器，避免失败实例长期占用内存与宿主端口。
func (s *Service) reapFailedContainers(ctx context.Context) {
	items, err := s.db.FailedInstancesWithContainer(ctx, 200)
	if err != nil {
		s.log.Warn("load failed instances with container failed", "error", err)
		return
	}
	for i := range items {
		containerID := items[i].ContainerID
		if containerID == nil {
			continue
		}
		if err := s.rt.Remove(ctx, *containerID); err != nil {
			s.log.Warn("remove failed instance container failed", "instance", items[i].ID, "error", err)
			continue
		}
		if err := s.db.ReleaseContainer(ctx, items[i].ID); err != nil {
			s.log.Warn("release failed instance container failed", "instance", items[i].ID, "error", err)
		}
	}
}

// sweepRecordings 封存异常中断的录制，并删除超过留存截止时间的录制文件与索引。
func (s *Service) sweepRecordings(ctx context.Context, now time.Time) {
	retention := s.recordingRetention
	if retention <= 0 {
		retention = 720 * time.Hour
	}
	if sealed, err := s.db.SealStaleSessionRecordings(ctx, now.Add(-24*time.Hour), now.Add(retention)); err != nil {
		s.log.Warn("seal stale recordings failed", "error", err)
	} else if sealed > 0 {
		s.log.Warn("stale recordings sealed", "count", sealed)
	}
	expired, err := s.db.ExpiredSessionRecordings(ctx, now, 200)
	if err != nil {
		s.log.Warn("load expired recordings failed", "error", err)
		return
	}
	removed := 0
	for i := range expired {
		if err := os.Remove(expired[i].StoragePath); err != nil && !errors.Is(err, fs.ErrNotExist) {
			s.log.Warn("remove recording file failed", "recording", expired[i].ID, "error", err)
			continue
		}
		if err := s.db.DeleteSessionRecording(ctx, expired[i].ID); err != nil {
			s.log.Warn("delete recording index failed", "recording", expired[i].ID, "error", err)
			continue
		}
		removed++
	}
	if removed > 0 {
		s.log.Info("expired recordings removed", "count", removed)
	}
}

func (s *Service) recordSystemAudit(ctx context.Context, action, resourceType, resourceID string, detail any) {
	if _, err := s.db.AppendAudit(ctx, store.AuditInput{
		ActorName: "system", ActorRole: "system", Action: action,
		ResourceType: resourceType, ResourceID: resourceID, Result: "success", Detail: detail,
	}); err != nil {
		s.log.Warn("system audit failed", "action", action, "error", err)
	}
}

func containsUser(ids []uuid.UUID, target uuid.UUID) bool {
	for _, id := range ids {
		if id == target {
			return true
		}
	}
	return false
}

func truncate(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	return value[:limit]
}

func mustJSON(value any) json.RawMessage {
	raw, err := json.Marshal(value)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return raw
}
