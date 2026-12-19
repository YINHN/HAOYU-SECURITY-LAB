package instance

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

func preflightFixture() (*store.Exercise, *store.Authorization, *scene.Version, auth.Principal) {
	now := time.Now()
	userID := uuid.New()
	exercise := &store.Exercise{
		ID: uuid.New(), Status: store.ExerciseActive,
		StartAt: now.Add(-time.Hour), EndAt: now.Add(time.Hour),
	}
	signed := "hash"
	authz := &store.Authorization{
		Code: "AUTHZ-TEST-0001", Status: store.AuthzSigned, SignatureHash: &signed,
		WindowStart: now.Add(-2 * time.Hour), WindowEnd: now.Add(2 * time.Hour),
		Participants:      []uuid.UUID{userID},
		TargetCIDRs:       []string{"10.60.10.0/24"},
		ProhibitedActions: []string{"禁止攻击授权网段以外的资产", "禁止使用破坏性载荷"},
	}
	version := &scene.Version{
		SceneKey: "demo-web-rce",
		Manifest: &scene.Manifest{
			Key: "demo-web-rce",
			Targets: []scene.Target{
				{Key: "edge-web", Network: "10.60.10.0/24", Channel: "browser_terminal"},
				{Key: "jump-ssh", Network: "10.60.10.0/24", Channel: "jumpbox"},
			},
			Compliance: scene.Compliance{ProhibitedActions: []string{"禁止攻击授权网段以外的资产"}},
		},
	}
	return exercise, authz, version, auth.Principal{UserID: userID, Username: "trainee1", Role: auth.RoleTrainee}
}

func TestEvaluatePreflightPassed(t *testing.T) {
	exercise, authz, version, actor := preflightFixture()
	result := evaluatePreflight(time.Now(), exercise, authz, version, actor)
	if !result.Passed {
		t.Fatalf("应通过预检: %+v", result.Checks)
	}
	if len(result.Checks) != 6 {
		t.Fatalf("检查项数量 = %d, want 6", len(result.Checks))
	}
	if len(result.Targets) != 2 {
		t.Fatalf("靶标数量 = %d", len(result.Targets))
	}
}

func TestEvaluatePreflightFailures(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*store.Exercise, *store.Authorization, *scene.Version, *auth.Principal)
		key    string
	}{
		{"演练未激活", func(e *store.Exercise, a *store.Authorization, v *scene.Version, p *auth.Principal) {
			e.Status = store.ExerciseDraft
		}, "exerciseWindow"},
		{"非参与人", func(e *store.Exercise, a *store.Authorization, v *scene.Version, p *auth.Principal) {
			a.Participants = []uuid.UUID{uuid.New()}
		}, "participant"},
		{"演练绑定场景不一致", func(e *store.Exercise, a *store.Authorization, v *scene.Version, p *auth.Principal) {
			e.SceneKey = "another-scene"
		}, "exerciseScene"},
		{"网段越界", func(e *store.Exercise, a *store.Authorization, v *scene.Version, p *auth.Principal) {
			v.Manifest.Targets[0].Network = "10.60.20.0/24"
		}, "targetNetwork"},
		{"场景无靶标", func(e *store.Exercise, a *store.Authorization, v *scene.Version, p *auth.Principal) {
			v.Manifest.Targets = nil
		}, "targetNetwork"},
		{"授权未声明禁止行为", func(e *store.Exercise, a *store.Authorization, v *scene.Version, p *auth.Principal) {
			a.ProhibitedActions = nil
		}, "prohibitedActions"},
		{"授权窗口外", func(e *store.Exercise, a *store.Authorization, v *scene.Version, p *auth.Principal) {
			a.WindowEnd = time.Now().Add(-time.Minute)
		}, "authzWindow"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			exercise, authz, version, actor := preflightFixture()
			tc.mutate(exercise, authz, version, &actor)
			result := evaluatePreflight(time.Now(), exercise, authz, version, actor)
			if result.Passed {
				t.Fatal("预检应失败")
			}
			found := false
			for _, check := range result.Checks {
				if check.Key == tc.key && !check.Passed {
					found = true
				}
			}
			if !found {
				t.Fatalf("未命中预期失败项 %s: %+v", tc.key, result.Checks)
			}
		})
	}
}

// 负责人与管理员开局不受授权参与人清单限制；队员仍必须出现在清单内。
func TestParticipantRequirementByRole(t *testing.T) {
	outside := []uuid.UUID{uuid.New()}
	cases := []struct {
		role auth.Role
		want bool
	}{
		{auth.RoleTrainee, false},
		{auth.RoleCommander, true},
		{auth.RoleAdmin, true},
	}
	for _, tc := range cases {
		exercise, authz, version, actor := preflightFixture()
		authz.Participants = outside
		actor.Role = tc.role
		result := evaluatePreflight(time.Now(), exercise, authz, version, actor)
		if result.Passed != tc.want {
			t.Fatalf("role=%s 参与人校验结果 = %v, want %v（%+v）", tc.role, result.Passed, tc.want, result.Checks)
		}
		for _, check := range result.Checks {
			if check.Key != "participant" {
				continue
			}
			if !tc.want && check.Passed {
				t.Fatalf("role=%s 非参与人应被拦截", tc.role)
			}
			if tc.want && !strings.Contains(check.Detail, "不受授权参与人清单限制") {
				t.Fatalf("role=%s 应说明豁免参与人校验: %s", tc.role, check.Detail)
			}
		}
	}
}

func TestRequiresParticipant(t *testing.T) {
	if !requiresParticipant(auth.RoleTrainee) || requiresParticipant(auth.RoleCommander) || requiresParticipant(auth.RoleAdmin) {
		t.Fatal("仅队员需要参与人校验")
	}
}

// 场景模板与授权书措辞不一致时不应阻断，执行以授权书为准。
func TestProhibitedCheckToleratesWording(t *testing.T) {
	exercise, authz, version, actor := preflightFixture()
	version.Manifest.Compliance.ProhibitedActions = []string{"禁止将获取的凭据用于演练之外用途"}
	result := evaluatePreflight(time.Now(), exercise, authz, version, actor)
	if !result.Passed {
		t.Fatalf("措辞差异不应阻断: %+v", result.Checks)
	}
	for _, check := range result.Checks {
		if check.Key == "prohibitedActions" && !strings.Contains(check.Detail, "执行以授权书为准") {
			t.Fatalf("应提示以授权书为准: %s", check.Detail)
		}
	}
}

func TestNetworkCovered(t *testing.T) {
	if !networkCovered("10.60.10.0/24", []string{"10.60.0.0/16"}) {
		t.Fatal("子网应被大网段覆盖")
	}
	if networkCovered("10.60.10.0/24", []string{"10.60.10.128/25"}) {
		t.Fatal("大网段不应被小网段覆盖")
	}
	if networkCovered("not-a-cidr", []string{"10.0.0.0/8"}) {
		t.Fatal("非法网段应判定未覆盖")
	}
}

// 空靶标场景不能因为授权书覆盖任意网段就被判定通过。
func TestNetworkCheckRejectsEmptyTargets(t *testing.T) {
	passed, detail, targets := networkCheck(&scene.Manifest{}, []string{"10.0.0.0/8"})
	if passed {
		t.Fatal("场景没有靶标时应判定未通过")
	}
	if !strings.Contains(detail, "未声明靶标") {
		t.Fatalf("失败原因应说明缺少靶标: %s", detail)
	}
	if len(targets) != 0 {
		t.Fatalf("靶标列表应为空: %v", targets)
	}
}
