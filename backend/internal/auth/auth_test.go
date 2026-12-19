package auth

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/config"
)

func TestHashAndVerifyPassword(t *testing.T) {
	hash, err := HashPassword("Str0ng-Passw0rd!")
	if err != nil {
		t.Fatalf("hash: %v", err)
	}
	if !VerifyPassword("Str0ng-Passw0rd!", hash) {
		t.Fatal("正确口令校验失败")
	}
	if VerifyPassword("wrong-password", hash) {
		t.Fatal("错误口令被接受")
	}
	if VerifyPassword("Str0ng-Passw0rd!", "$argon2id$v=19$m=65536,t=3,p=2$bad$bad") {
		t.Fatal("损坏哈希被接受")
	}
}

func TestPasswordMinLength(t *testing.T) {
	if _, err := HashPassword("short"); err == nil {
		t.Fatal("短口令应被拒绝")
	}
}

func TestTokenRoundTrip(t *testing.T) {
	svc := &Service{cfg: config.AuthConfig{Issuer: "hysl", JWTSecret: "0123456789abcdef0123456789abcdef", AccessTTL: config.Duration(15 * time.Minute)}}
	userID := uuid.New()
	token, expires, err := svc.IssueAccess(userID, "alice", "爱丽丝", RoleTrainee, 3, time.Now())
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	if !expires.After(time.Now()) {
		t.Fatal("过期时间应在未来")
	}
	principal, err := svc.ParseAccess(token)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if principal.UserID != userID || principal.Username != "alice" || principal.Role != RoleTrainee || principal.AuthVersion != 3 {
		t.Fatalf("主体信息不匹配: %+v", principal)
	}
}

func TestParseRejectsTamperedToken(t *testing.T) {
	svc := &Service{cfg: config.AuthConfig{Issuer: "hysl", JWTSecret: "0123456789abcdef0123456789abcdef", AccessTTL: config.Duration(15 * time.Minute)}}
	token, _, err := svc.IssueAccess(uuid.New(), "bob", "鲍勃", RoleAuditor, 0, time.Now())
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	if _, err := svc.ParseAccess(token + "x"); err == nil {
		t.Fatal("被篡改的令牌应校验失败")
	}
}

func TestAdminInstanceLifecycleMatrix(t *testing.T) {
	admin := Principal{Role: RoleAdmin}
	// 管理员需要完整覆盖：场景上架、开局、实例启停/销毁、终端接入与实例列表。
	required := []Permission{
		PermSceneRead, PermScenePublish,
		PermExerciseRead, PermInstanceCreate, PermInstanceAll, PermInstanceRead, PermTerminal,
	}
	for _, perm := range required {
		if !admin.Can(perm) {
			t.Fatalf("管理员缺少权限 %s", perm)
		}
	}
	// 职责分离：管理员仍不具备授权签署与演练指挥权限。
	denied := []Permission{PermAuthzCreate, PermAuthzSign, PermExerciseManage}
	for _, perm := range denied {
		if admin.Can(perm) {
			t.Fatalf("管理员不应拥有权限 %s", perm)
		}
	}
}

func TestReadOnlyInstanceRoles(t *testing.T) {
	for _, role := range []Role{RoleAuditor, RoleObserver} {
		p := Principal{Role: role}
		if !p.Can(PermInstanceRead) {
			t.Fatalf("%s 应可只读实例", role)
		}
		if p.Can(PermInstanceAll) || p.Can(PermInstanceCreate) || p.Can(PermTerminal) {
			t.Fatalf("%s 不应具备实例写权限", role)
		}
	}
}

func TestRolePermissionMatrix(t *testing.T) {
	cases := []struct {
		role Role
		perm Permission
		want bool
	}{
		{RoleTrainee, PermInstanceCreate, true},
		{RoleTrainee, PermAuthzSign, false},
		{RoleTrainee, PermAuditRead, false},
		{RoleCommander, PermAuthzSign, true},
		{RoleCommander, PermScoreAll, true},
		{RoleCommander, PermReportExport, true},
		{RoleAuditor, PermAuditRead, true},
		{RoleAuditor, PermInstanceCreate, false},
		{RoleAuditor, PermInstanceRead, true},
		{RoleAuditor, PermReportExport, true},
		{RoleAdmin, PermScenePublish, true},
		{RoleAdmin, PermInstanceCreate, true},
		{RoleAdmin, PermInstanceAll, true},
		{RoleAdmin, PermInstanceRead, true},
		{RoleAdmin, PermAuthzSign, false},
		{RoleAdmin, PermAuditRead, true},
		{RoleObserver, PermMetricsRead, true},
		{RoleObserver, PermInstanceCreate, false},
		{RoleObserver, PermInstanceRead, true},
		{RoleObserver, PermReportExport, false},
		{RoleTrainee, PermInstanceRead, false},
		{RoleCommander, PermRecordingRead, true},
		{RoleCommander, PermReportArchive, true},
		{RoleAuditor, PermRecordingRead, true},
		{RoleAuditor, PermReportArchive, true},
		{RoleAdmin, PermRecordingRead, true},
		{RoleAdmin, PermReportArchive, true},
		{RoleTrainee, PermRecordingRead, false},
		{RoleTrainee, PermReportArchive, false},
		{RoleObserver, PermRecordingRead, false},
		{RoleObserver, PermReportArchive, false},
	}
	for _, tc := range cases {
		p := Principal{Role: tc.role}
		if got := p.Can(tc.perm); got != tc.want {
			t.Errorf("role=%s perm=%s got=%v want=%v", tc.role, tc.perm, got, tc.want)
		}
	}
}
