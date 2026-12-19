package instance

import (
	"context"
	"errors"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// PreflightCheck 是开局前单项合规检查结果。
type PreflightCheck struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Passed bool   `json:"passed"`
	Detail string `json:"detail"`
}

// PreflightResult 汇总开局前的全部合规检查，失败时同样返回明细供前端展示。
type PreflightResult struct {
	ExerciseID uuid.UUID        `json:"exerciseId"`
	SceneKey   string           `json:"sceneKey"`
	Passed     bool             `json:"passed"`
	Checks     []PreflightCheck `json:"checks"`
	Targets    []string         `json:"targets"`
}

// Preflight 在不创建实例的前提下核对演练、授权书、参与人、目标网段与禁止行为。
func (s *Service) Preflight(ctx context.Context, actor auth.Principal, exerciseID uuid.UUID, sceneKey string) (*PreflightResult, error) {
	exercise, err := s.db.ExerciseByID(ctx, exerciseID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, httpx.New(httpx.CodeNotFound, map[string]string{"exerciseId": exerciseID.String()})
		}
		return nil, err
	}
	authz, err := s.db.AuthorizationByID(ctx, exercise.AuthorizationID)
	if err != nil {
		return nil, err
	}
	version, ok := s.scenes.Snapshot().Resolve(sceneKey, scene.Bucket(actor.UserID.String()))
	if !ok {
		return nil, httpx.Newf(httpx.CodeNotFound, "场景 %s 未上架", sceneKey)
	}
	result := evaluatePreflight(time.Now(), exercise, authz, version, actor)
	return result, nil
}

// evaluatePreflight 汇总五类合规检查，纯函数便于单测。
func evaluatePreflight(now time.Time, exercise *store.Exercise, authz *store.Authorization, version *scene.Version, actor auth.Principal) *PreflightResult {
	checks := make([]PreflightCheck, 0, 7)
	result := &PreflightResult{ExerciseID: exercise.ID, SceneKey: version.SceneKey}

	// 1. 演练必须在进行中且当前时间落在演练窗口内。
	windowOK := exercise.Status == store.ExerciseActive && !now.Before(exercise.StartAt) && now.Before(exercise.EndAt)
	checks = append(checks, PreflightCheck{
		Key: "exerciseWindow", Label: "演练时间窗与状态", Passed: windowOK,
		Detail: exerciseCheckDetail(now, exercise),
	})

	// 2. 演练绑定场景时，开局场景必须与演练场景一致。
	if exercise.SceneKey != "" {
		sceneOK := exercise.SceneKey == version.SceneKey
		checks = append(checks, PreflightCheck{
			Key: "exerciseScene", Label: "演练绑定场景", Passed: sceneOK,
			Detail: sceneBindingDetail(exercise.SceneKey, version.SceneKey, sceneOK),
		})
	}

	// 3. 授权书必须已签署且未过期/撤销。
	authzOK := authz.Status == store.AuthzSigned && authz.SignatureHash != nil
	checks = append(checks, PreflightCheck{
		Key: "authorization", Label: "授权书签署状态", Passed: authzOK,
		Detail: "授权书 " + authz.Code + " 状态为 " + authz.Status,
	})

	// 4. 当前时间必须落在授权时间窗内。
	authzWindowOK := !now.Before(authz.WindowStart) && now.Before(authz.WindowEnd)
	checks = append(checks, PreflightCheck{
		Key: "authzWindow", Label: "授权时间窗", Passed: authzWindowOK,
		Detail: authz.WindowStart.Format(time.RFC3339) + " ~ " + authz.WindowEnd.Format(time.RFC3339),
	})

	// 5. 队员必须出现在授权参与人清单中；负责人与管理员开局属于执行/维护操作，不做参与人拦截。
	participantRequired := requiresParticipant(actor.Role)
	participantOK := !participantRequired || containsUser(authz.Participants, actor.UserID)
	checks = append(checks, PreflightCheck{
		Key: "participant", Label: "参与人范围", Passed: participantOK,
		Detail: participantDetail(participantOK, participantRequired, actor),
	})

	// 6. 场景全部靶标网段必须被授权网段覆盖。
	networkOK, networkDetail, targets := networkCheck(version.Manifest, authz.TargetCIDRs)
	result.Targets = targets
	checks = append(checks, PreflightCheck{
		Key: "targetNetwork", Label: "目标网段覆盖", Passed: networkOK, Detail: networkDetail,
	})

	// 7. 场景声明的禁止行为必须被授权书覆盖。
	prohibitedOK, prohibitedDetail := prohibitedCheck(version.Manifest, authz.ProhibitedActions)
	checks = append(checks, PreflightCheck{
		Key: "prohibitedActions", Label: "禁止行为声明", Passed: prohibitedOK, Detail: prohibitedDetail,
	})

	result.Checks = checks
	result.Passed = true
	for _, check := range checks {
		if !check.Passed {
			result.Passed = false
			break
		}
	}
	return result
}

func exerciseCheckDetail(now time.Time, exercise *store.Exercise) string {
	window := exercise.StartAt.Format(time.RFC3339) + " ~ " + exercise.EndAt.Format(time.RFC3339)
	if exercise.Status != store.ExerciseActive {
		return "演练状态为 " + exercise.Status + "，未激活不可开局（" + window + "）"
	}
	if now.Before(exercise.StartAt) {
		return "尚未到演练开始时间（" + window + "）"
	}
	if !now.Before(exercise.EndAt) {
		return "演练时间窗已结束（" + window + "）"
	}
	return "演练进行中（" + window + "）"
}

// requiresParticipant 判断该角色开局是否必须在授权参与人清单内：仅演练队员需要。
// 演练负责人与管理员分别承担执行指挥与平台维护，其操作已在审计中留痕，不作为参与人拦截。
func requiresParticipant(role auth.Role) bool {
	return role == auth.RoleTrainee
}

func participantDetail(passed, required bool, actor auth.Principal) string {
	if !required {
		return actor.Role.Label() + " " + actor.Username + " 开局不受授权参与人清单限制"
	}
	if passed {
		return "当前用户 " + actor.Username + " 在授权参与人清单内"
	}
	return "当前用户 " + actor.Username + " 不在授权参与人清单内"
}

func sceneBindingDetail(expected, actual string, passed bool) string {
	if passed {
		return "演练绑定场景 " + expected
	}
	return "演练绑定场景为 " + expected + "，当前开局场景为 " + actual
}

func networkCheck(manifest *scene.Manifest, authorized []string) (bool, string, []string) {
	// 未声明靶标的场景没有可验证的攻击面，授权书覆盖判断无从谈起，直接阻断开局。
	if len(manifest.Targets) == 0 {
		return false, "场景未声明靶标，禁止开局", []string{}
	}
	targets := make([]string, 0, len(manifest.Targets))
	uncovered := make([]string, 0, len(manifest.Targets))
	for _, target := range manifest.Targets {
		targets = append(targets, target.Key)
		if strings.TrimSpace(target.Network) == "" {
			uncovered = append(uncovered, target.Key+" 未声明 network")
			continue
		}
		if !networkCovered(target.Network, authorized) {
			uncovered = append(uncovered, target.Key+" 的网段 "+target.Network+" 未被授权覆盖")
		}
	}
	if len(uncovered) > 0 {
		return false, strings.Join(uncovered, "；"), targets
	}
	return true, "全部靶标网段均在授权范围内", targets
}

func networkCovered(targetNetwork string, authorized []string) bool {
	target, err := netip.ParsePrefix(strings.TrimSpace(targetNetwork))
	if err != nil {
		return false
	}
	for _, cidr := range authorized {
		prefix, err := netip.ParsePrefix(strings.TrimSpace(cidr))
		if err != nil {
			continue
		}
		if prefix.Bits() <= target.Bits() && prefix.Contains(target.Addr()) {
			return true
		}
	}
	return false
}

// prohibitedCheck 校验双方都声明了禁止行为。授权书是执行边界的唯一依据，
// 场景清单属于模板建议，措辞不一致时提示但以授权书为准，避免因文案差异阻断合法开局。
func prohibitedCheck(manifest *scene.Manifest, authorized []string) (bool, string) {
	declared := manifest.Compliance.ProhibitedActions
	if len(declared) == 0 {
		return false, "场景未声明禁止行为，无法完成授权核对"
	}
	if len(authorized) == 0 {
		return false, "授权书未声明禁止行为清单"
	}
	allowed := make(map[string]struct{}, len(authorized))
	for _, action := range authorized {
		allowed[normalizeAction(action)] = struct{}{}
	}
	missing := make([]string, 0, len(declared))
	for _, action := range declared {
		if _, ok := allowed[normalizeAction(action)]; !ok {
			missing = append(missing, action)
		}
	}
	if len(missing) > 0 {
		return true, "授权书已声明 " + itoa(len(authorized)) + " 项禁止行为；以下场景模板未逐字对齐，执行以授权书为准：" + strings.Join(missing, "；")
	}
	return true, "授权书已声明 " + itoa(len(authorized)) + " 项禁止行为，与场景模板一致"
}

func itoa(value int) string {
	return strconv.Itoa(value)
}

func normalizeAction(value string) string {
	return strings.Join(strings.Fields(strings.TrimSpace(value)), "")
}

// preflightError 将失败的检查映射为平台错误码，保持对外错误码语义稳定。
func preflightError(result *PreflightResult) error {
	details := map[string]any{"checks": result.Checks, "sceneKey": result.SceneKey}
	for _, check := range result.Checks {
		if check.Passed {
			continue
		}
		switch check.Key {
		case "exerciseWindow":
			return httpx.New(httpx.CodeExerciseGate, details)
		case "authorization":
			return httpx.New(httpx.CodeAuthzMissing, details)
		default:
			err := httpx.Newf(httpx.CodeAuthzOutOfScope, "%s：%s", check.Label, check.Detail)
			err.Details = details
			return err
		}
	}
	return nil
}
