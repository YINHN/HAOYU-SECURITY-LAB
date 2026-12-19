package store

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
)

// 角色常量（与 users.role 约束一致）。
const (
	RoleTrainee   = "trainee"
	RoleCommander = "commander"
	RoleAuditor   = "auditor"
	RoleAdmin     = "admin"
	RoleObserver  = "observer"
)

// 授权书状态。
const (
	AuthzDraft     = "draft"
	AuthzSigned    = "signed"
	AuthzExpired   = "expired"
	AuthzRevoked   = "revoked"
	AuthzDestroyed = "destroyed"
)

// 演练状态。
const (
	ExerciseDraft     = "draft"
	ExerciseReady     = "ready"
	ExerciseActive    = "active"
	ExerciseClosed    = "closed"
	ExerciseDestroyed = "destroyed"
)

// 场景与版本状态。
const (
	SceneDraft      = "draft"
	SceneTrial      = "trial"
	SceneGray       = "gray"
	ScenePublished  = "published"
	SceneDeprecated = "deprecated"
	SceneOffline    = "offline"

	VersionUploaded   = "uploaded"
	VersionTrial      = "trial"
	VersionGray       = "gray"
	VersionPublished  = "published"
	VersionDeprecated = "deprecated"
	VersionOffline    = "offline"
)

// 实例状态。
const (
	InstancePending      = "pending"
	InstanceProvisioning = "provisioning"
	InstanceRunning      = "running"
	InstanceStopped      = "stopped"
	InstanceDestroying   = "destroying"
	InstanceDestroyed    = "destroyed"
	InstanceFailed       = "failed"
)

// User 是平台用户。
type User struct {
	ID           uuid.UUID  `json:"id"`
	Username     string     `json:"username"`
	DisplayName  string     `json:"displayName"`
	Role         string     `json:"role"`
	PasswordHash string     `json:"-"`
	Status       string     `json:"status"`
	AuthVersion  int        `json:"-"`
	CreatedAt    time.Time  `json:"createdAt"`
	UpdatedAt    time.Time  `json:"updatedAt"`
	LastLoginAt  *time.Time `json:"lastLoginAt,omitempty"`
}

// Authorization 是授权书。
type Authorization struct {
	ID                uuid.UUID   `json:"id"`
	Code              string      `json:"code"`
	Title             string      `json:"title"`
	TargetCIDRs       []string    `json:"targetCidrs"`
	WindowStart       time.Time   `json:"windowStart"`
	WindowEnd         time.Time   `json:"windowEnd"`
	Participants      []uuid.UUID `json:"participants"`
	ProhibitedActions []string    `json:"prohibitedActions"`
	Status            string      `json:"status"`
	SignerName        string      `json:"signerName"`
	SignerOrg         string      `json:"signerOrg"`
	SignatureHash     *string     `json:"signatureHash,omitempty"`
	SignedBy          *uuid.UUID  `json:"signedBy,omitempty"`
	SignedAt          *time.Time  `json:"signedAt,omitempty"`
	ClosedAt          *time.Time  `json:"closedAt,omitempty"`
	CreatedBy         uuid.UUID   `json:"createdBy"`
	CreatedAt         time.Time   `json:"createdAt"`
	UpdatedAt         time.Time   `json:"updatedAt"`
}

// Effective 判断授权书在给定时刻是否可执行演练。
func (a *Authorization) Effective(now time.Time) bool {
	return a.Status == AuthzSigned && !now.Before(a.WindowStart) && now.Before(a.WindowEnd)
}

// Scene 是场景元数据。
type Scene struct {
	ID              uuid.UUID `json:"id"`
	Key             string    `json:"key"`
	Name            string    `json:"name"`
	Type            string    `json:"type"`
	KnowledgeDomain string    `json:"knowledgeDomain"`
	Depth           string    `json:"depth"`
	Summary         string    `json:"summary"`
	SkillPoints     []string  `json:"skillPoints"`
	AttackPath      []byte    `json:"attackPath"`
	Status          string    `json:"status"`
	CurrentVersion  *string   `json:"currentVersion,omitempty"`
	CreatedAt       time.Time `json:"createdAt"`
	UpdatedAt       time.Time `json:"updatedAt"`
}

// SceneVersion 是场景的语义化版本。
type SceneVersion struct {
	ID            uuid.UUID  `json:"id"`
	SceneID       uuid.UUID  `json:"sceneId"`
	Semver        string     `json:"semver"`
	PackageSHA256 string     `json:"packageSha256"`
	PackageSize   int64      `json:"packageSize"`
	PackagePath   string     `json:"-"`
	Manifest      []byte     `json:"manifest"`
	State         string     `json:"state"`
	GrayPercent   int        `json:"grayPercent"`
	UploadedBy    *uuid.UUID `json:"uploadedBy,omitempty"`
	UploadedAt    time.Time  `json:"uploadedAt"`
	PromotedAt    *time.Time `json:"promotedAt,omitempty"`
	PublishedAt   *time.Time `json:"publishedAt,omitempty"`
}

// Target 是场景版本中的靶标声明。
type Target struct {
	ID             uuid.UUID `json:"id"`
	SceneVersionID uuid.UUID `json:"sceneVersionId"`
	Key            string    `json:"key"`
	Name           string    `json:"name"`
	Image          string    `json:"image"`
	Scheme         string    `json:"scheme"`
	InternalPort   int       `json:"internalPort"`
	Network        string    `json:"network"`
	Channel        string    `json:"channel"`
	Healthcheck    string    `json:"healthcheck"`
}

// Objective 是关卡。
type Objective struct {
	ID             uuid.UUID `json:"id"`
	SceneVersionID uuid.UUID `json:"sceneVersionId"`
	Key            string    `json:"key"`
	Name           string    `json:"name"`
	Points         int       `json:"points"`
	SkillPoints    []string  `json:"skillPoints"`
	// Hints 仅用于提示接口，不随场景详情对外暴露，避免观察者提前看到答案线索。
	Hints    []string `json:"-"`
	FlagHash string   `json:"-"`
}

// Exercise 是演练。
type Exercise struct {
	ID              uuid.UUID  `json:"id"`
	Code            string     `json:"code"`
	Name            string     `json:"name"`
	SceneKey        string     `json:"sceneKey"`
	AuthorizationID uuid.UUID  `json:"authorizationId"`
	Status          string     `json:"status"`
	StartAt         time.Time  `json:"startAt"`
	EndAt           time.Time  `json:"endAt"`
	CreatedBy       uuid.UUID  `json:"createdBy"`
	CreatedAt       time.Time  `json:"createdAt"`
	UpdatedAt       time.Time  `json:"updatedAt"`
	ActivatedAt     *time.Time `json:"activatedAt,omitempty"`
	ClosedAt        *time.Time `json:"closedAt,omitempty"`
	DestroyedAt     *time.Time `json:"destroyedAt,omitempty"`
}

// Instance 是靶场实例。
type Instance struct {
	ID              uuid.UUID  `json:"id"`
	ExerciseID      uuid.UUID  `json:"exerciseId"`
	SceneVersionID  uuid.UUID  `json:"sceneVersionId"`
	SceneKey        string     `json:"sceneKey"`
	TargetKey       string     `json:"targetKey"`
	TargetNetwork   string     `json:"targetNetwork"`
	OwnerID         uuid.UUID  `json:"ownerId"`
	Status          string     `json:"status"`
	ContainerID     *string    `json:"-"`
	AccessURL       *string    `json:"accessUrl,omitempty"`
	JumpboxPassword *string    `json:"-"`
	ExpiresAt       time.Time  `json:"expiresAt"`
	CreatedAt       time.Time  `json:"createdAt"`
	StartedAt       *time.Time `json:"startedAt,omitempty"`
	StoppedAt       *time.Time `json:"stoppedAt,omitempty"`
	DestroyedAt     *time.Time `json:"destroyedAt,omitempty"`
	DestroyReason   *string    `json:"destroyReason,omitempty"`
}

// Submission 是关卡提交记录。
type Submission struct {
	ID          uuid.UUID `json:"id"`
	InstanceID  uuid.UUID `json:"instanceId"`
	ObjectiveID uuid.UUID `json:"objectiveId"`
	ActorID     uuid.UUID `json:"actorId"`
	ValueHash   string    `json:"-"`
	Correct     bool      `json:"correct"`
	CreatedAt   time.Time `json:"createdAt"`
}

// ProcessEvent 是过程记录。
type ProcessEvent struct {
	ID         int64           `json:"id"`
	InstanceID uuid.UUID       `json:"instanceId"`
	ActorID    *uuid.UUID      `json:"actorId,omitempty"`
	Channel    string          `json:"channel"`
	Kind       string          `json:"kind"`
	Payload    json.RawMessage `json:"payload"`
	OccurredAt time.Time       `json:"occurredAt"`
}

// Report 是演练报告。
type Report struct {
	ID          uuid.UUID  `json:"id"`
	InstanceID  uuid.UUID  `json:"instanceId"`
	ActorID     uuid.UUID  `json:"actorId"`
	Content     []byte     `json:"content"`
	SubmittedAt time.Time  `json:"submittedAt"`
	ReviewedBy  *uuid.UUID `json:"reviewedBy,omitempty"`
	ReviewScore *float64   `json:"reviewScore,omitempty"`
	ReviewedAt  *time.Time `json:"reviewedAt,omitempty"`
	ArchiveNo   *string    `json:"archiveNo,omitempty"`
	ArchivedAt  *time.Time `json:"archivedAt,omitempty"`
	HTMLPath    *string    `json:"-"`
	PDFPath     *string    `json:"-"`
	ExportedAt  *time.Time `json:"exportedAt,omitempty"`
}

// HintUsage 是关卡提示使用记录，用于过程留痕与扣分。
type HintUsage struct {
	ID          uuid.UUID `json:"id"`
	InstanceID  uuid.UUID `json:"instanceId"`
	ActorID     uuid.UUID `json:"actorId"`
	ObjectiveID uuid.UUID `json:"objectiveId"`
	Index       int       `json:"index"`
	Text        string    `json:"text"`
	Penalty     float64   `json:"penalty"`
	UsedAt      time.Time `json:"usedAt"`
}

// Violation 是禁止行为违规记录，由演练负责人复核裁定。
type Violation struct {
	ID         uuid.UUID `json:"id"`
	InstanceID uuid.UUID `json:"instanceId"`
	ActorID    uuid.UUID `json:"actorId"`
	Action     string    `json:"action"`
	Detail     string    `json:"detail"`
	OccurredAt time.Time `json:"occurredAt"`
}

// ScoreSheet 是评分明细。
type ScoreSheet struct {
	ID               uuid.UUID  `json:"id"`
	ExerciseID       uuid.UUID  `json:"exerciseId"`
	InstanceID       uuid.UUID  `json:"instanceId"`
	ActorID          uuid.UUID  `json:"actorId"`
	Depth            string     `json:"depth"`
	LevelScore       float64    `json:"levelScore"`
	DepthCoefficient float64    `json:"depthCoefficient"`
	SkillCoverage    float64    `json:"skillCoverage"`
	Deductions       float64    `json:"deductions"`
	ProcessScore     float64    `json:"processScore"`
	ReportScore      float64    `json:"reportScore"`
	Total            float64    `json:"total"`
	Detail           []byte     `json:"detail"`
	SealedAt         *time.Time `json:"sealedAt,omitempty"`
	ComputedAt       time.Time  `json:"computedAt"`
}

// SessionRecording 是终端/跳板机会话录制索引。
// 原始输入/输出字节按实例落盘，数据库只保留索引、字节数、事件数与文件校验值。
type SessionRecording struct {
	ID          uuid.UUID  `json:"id"`
	InstanceID  uuid.UUID  `json:"instanceId"`
	Channel     string     `json:"channel"`
	ActorID     *uuid.UUID `json:"actorId,omitempty"`
	ActorName   string     `json:"actorName"`
	StoragePath string     `json:"-"`
	StartedAt   time.Time  `json:"startedAt"`
	EndedAt     *time.Time `json:"endedAt,omitempty"`
	Bytes       int64      `json:"bytes"`
	Events      int64      `json:"events"`
	SHA256      *string    `json:"sha256,omitempty"`
	Sealed      bool       `json:"sealed"`
	RetainUntil *time.Time `json:"retainUntil,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
}

// InstanceParticipant 是实例参与人明细，用于详情页复盘与合规核对。
type InstanceParticipant struct {
	UserID             uuid.UUID  `json:"userId"`
	Username           string     `json:"username"`
	DisplayName        string     `json:"displayName"`
	Role               string     `json:"role"`
	IsOwner            bool       `json:"isOwner"`
	FirstSeenAt        *time.Time `json:"firstSeenAt,omitempty"`
	LastSeenAt         *time.Time `json:"lastSeenAt,omitempty"`
	ProcessEvents      int        `json:"processEvents"`
	Submissions        int        `json:"submissions"`
	CorrectSubmissions int        `json:"correctSubmissions"`
	HintsUsed          int        `json:"hintsUsed"`
	HasReport          bool       `json:"hasReport"`
	ReportSubmittedAt  *time.Time `json:"reportSubmittedAt,omitempty"`
	ArchiveNo          *string    `json:"archiveNo,omitempty"`
}

// AuditEntry 是审计日志条目。
type AuditEntry struct {
	Seq          int64           `json:"seq"`
	ID           uuid.UUID       `json:"id"`
	OccurredAt   time.Time       `json:"occurredAt"`
	ActorID      *uuid.UUID      `json:"actorId,omitempty"`
	ActorName    string          `json:"actorName"`
	ActorRole    string          `json:"actorRole"`
	Action       string          `json:"action"`
	ResourceType string          `json:"resourceType"`
	ResourceID   string          `json:"resourceId"`
	Result       string          `json:"result"`
	RequestID    string          `json:"requestId"`
	ClientIP     string          `json:"clientIp"`
	UserAgent    string          `json:"userAgent"`
	Detail       json.RawMessage `json:"detail"`
	PrevHash     string          `json:"prevHash"`
	Hash         string          `json:"hash"`
}

// AuditInput 是写入审计日志的入参。
type AuditInput struct {
	ActorID      *uuid.UUID
	ActorName    string
	ActorRole    string
	Action       string
	ResourceType string
	ResourceID   string
	Result       string
	RequestID    string
	ClientIP     string
	UserAgent    string
	Detail       any
}

// Validate 校验审计入参必备字段。
func (i AuditInput) Validate() error {
	switch {
	case i.Action == "":
		return fmt.Errorf("audit action 不能为空")
	case i.ResourceType == "":
		return fmt.Errorf("audit resource_type 不能为空")
	case i.Result != "success" && i.Result != "failure" && i.Result != "denied":
		return fmt.Errorf("audit result 非法: %s", i.Result)
	}
	return nil
}

// 审计与评分相关错误。
var (
	ErrSealed    = fmt.Errorf("store: score sealed")
	ErrAuditGone = fmt.Errorf("store: audit entry missing")
)
