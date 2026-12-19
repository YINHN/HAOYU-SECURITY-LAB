// Package auth 提供角色权限模型、口令哈希、JWT 签发与 HTTP 鉴权中间件。
package auth

import (
	"context"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
)

// Role 是演练平台角色。
type Role string

// 角色定义：与需求基线的五类角色一一对应。
const (
	RoleTrainee   Role = "trainee"   // 演练队员
	RoleCommander Role = "commander" // 演练负责人
	RoleAuditor   Role = "auditor"   // 合规审计员
	RoleAdmin     Role = "admin"     // 靶场管理员
	RoleObserver  Role = "observer"  // 观察者
)

// Valid 判断角色是否合法。
func (r Role) Valid() bool {
	switch r {
	case RoleTrainee, RoleCommander, RoleAuditor, RoleAdmin, RoleObserver:
		return true
	}
	return false
}

// Label 返回角色中文名，用于审计与前端展示。
func (r Role) Label() string {
	switch r {
	case RoleTrainee:
		return "演练队员"
	case RoleCommander:
		return "演练负责人"
	case RoleAuditor:
		return "合规审计员"
	case RoleAdmin:
		return "靶场管理员"
	case RoleObserver:
		return "观察者"
	}
	return string(r)
}

// Permission 是细粒度权限点。
type Permission string

// 权限点清单。
const (
	PermSceneRead      Permission = "scene:read"
	PermScenePublish   Permission = "scene:publish"
	PermAuthzRead      Permission = "authz:read"
	PermAuthzCreate    Permission = "authz:create"
	PermAuthzSign      Permission = "authz:sign"
	PermExerciseRead   Permission = "exercise:read"
	PermExerciseManage Permission = "exercise:manage"
	PermInstanceCreate Permission = "instance:create"
	PermInstanceAll    Permission = "instance:manage:all"
	PermInstanceRead   Permission = "instance:read:all"
	PermTerminal       Permission = "terminal:attach"
	PermScoreSelf      Permission = "score:read:self"
	PermScoreAll       Permission = "score:read:all"
	PermReportSubmit   Permission = "report:submit"
	PermReportReview   Permission = "report:review"
	PermReportExport   Permission = "report:export"
	PermReportArchive  Permission = "report:archive:read"
	PermRecordingRead  Permission = "recording:read"
	PermAuditRead      Permission = "audit:read"
	PermUserManage     Permission = "user:manage"
	PermImageManage    Permission = "image:manage"
	PermMetricsRead    Permission = "metrics:read"
	PermStudioUse      Permission = "studio:use"
)

// rolePermissions 是角色 → 权限矩阵，作为唯一鉴权事实来源。
// 注意：审计日志没有任何写权限，管理员同样只读。
var rolePermissions = map[Role]map[Permission]struct{}{
	RoleTrainee: {
		PermSceneRead:      {},
		PermAuthzRead:      {},
		PermExerciseRead:   {},
		PermInstanceCreate: {},
		PermTerminal:       {},
		PermScoreSelf:      {},
		PermReportSubmit:   {},
		PermReportExport:   {},
	},
	RoleCommander: {
		PermSceneRead:      {},
		PermAuthzRead:      {},
		PermAuthzCreate:    {},
		PermAuthzSign:      {},
		PermExerciseRead:   {},
		PermExerciseManage: {},
		PermInstanceCreate: {},
		PermInstanceAll:    {},
		PermInstanceRead:   {},
		PermTerminal:       {},
		PermScoreSelf:      {},
		PermScoreAll:       {},
		PermReportSubmit:   {},
		PermReportReview:   {},
		PermReportExport:   {},
		PermReportArchive:  {},
		PermRecordingRead:  {},
		PermMetricsRead:    {},
	},
	RoleAuditor: {
		PermSceneRead:     {},
		PermAuthzRead:     {},
		PermExerciseRead:  {},
		PermInstanceRead:  {},
		PermAuditRead:     {},
		PermScoreAll:      {},
		PermReportExport:  {},
		PermReportArchive: {},
		PermRecordingRead: {},
		PermMetricsRead:   {},
	},
	RoleAdmin: {
		PermSceneRead:      {},
		PermScenePublish:   {},
		PermAuthzRead:      {},
		PermExerciseRead:   {},
		PermInstanceCreate: {},
		PermInstanceAll:    {},
		PermInstanceRead:   {},
		PermTerminal:       {},
		PermScoreAll:       {},
		PermReportExport:   {},
		PermReportArchive:  {},
		PermRecordingRead:  {},
		PermAuditRead:      {},
		PermUserManage:     {},
		PermImageManage:    {},
		PermMetricsRead:    {},
		PermStudioUse:      {},
	},
	RoleObserver: {
		PermSceneRead:    {},
		PermExerciseRead: {},
		PermInstanceRead: {},
		PermScoreAll:     {},
		PermMetricsRead:  {},
	},
}

// Principal 是已完成认证的调用主体。
type Principal struct {
	UserID      uuid.UUID `json:"userId"`
	Username    string    `json:"username"`
	DisplayName string    `json:"displayName"`
	Role        Role      `json:"role"`
	// AuthVersion 与数据库用户版本比对，角色/状态/口令变更后旧访问令牌立即失效。
	AuthVersion int `json:"-"`
}

// Can 判断主体是否拥有权限。
func (p Principal) Can(perm Permission) bool {
	perms, ok := rolePermissions[p.Role]
	if !ok {
		return false
	}
	_, ok = perms[perm]
	return ok
}

// Is 判断主体是否为指定角色。
func (p Principal) Is(role Role) bool { return p.Role == role }

// Permissions 返回该主体的全部权限点，供前端渲染。
func (p Principal) Permissions() []Permission {
	perms := rolePermissions[p.Role]
	out := make([]Permission, 0, len(perms))
	for perm := range perms {
		out = append(out, perm)
	}
	return out
}

type principalKey struct{}

// WithPrincipal 将主体写入上下文。
func WithPrincipal(ctx context.Context, p Principal) context.Context {
	return context.WithValue(ctx, principalKey{}, p)
}

// PrincipalFrom 从上下文读取主体。
func PrincipalFrom(ctx context.Context) (Principal, bool) {
	p, ok := ctx.Value(principalKey{}).(Principal)
	return p, ok
}

// MustPrincipal 读取主体，缺失时返回未认证错误。
func MustPrincipal(ctx context.Context) (Principal, error) {
	p, ok := PrincipalFrom(ctx)
	if !ok {
		return Principal{}, httpx.New(httpx.CodeAuthRequired, nil)
	}
	return p, nil
}

// bearerToken 提取 Authorization 头中的 Bearer Token。
func bearerToken(r *http.Request) string {
	raw := r.Header.Get("Authorization")
	if raw == "" {
		return ""
	}
	parts := strings.SplitN(raw, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "bearer") {
		return ""
	}
	return strings.TrimSpace(parts[1])
}
