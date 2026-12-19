package instance

import (
	"time"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

// SnapshotInstance 输出实例的完整审计快照。
// 仅包含运行状态与资源引用，刻意排除跳板机口令与录制内容，避免凭据/会话明文进入审计。
func SnapshotInstance(item *store.Instance) map[string]any {
	if item == nil {
		return nil
	}
	snapshot := map[string]any{
		"id": item.ID, "exerciseId": item.ExerciseID, "sceneVersionId": item.SceneVersionID,
		"sceneKey": item.SceneKey, "targetKey": item.TargetKey, "targetNetwork": item.TargetNetwork,
		"ownerId": item.OwnerID, "status": item.Status, "accessUrl": item.AccessURL,
		"expiresAt": item.ExpiresAt, "createdAt": item.CreatedAt, "startedAt": item.StartedAt,
		"stoppedAt": item.StoppedAt, "destroyedAt": item.DestroyedAt, "destroyReason": item.DestroyReason,
		"containerAttached": item.ContainerID != nil, "jumpboxAvailable": item.JumpboxPassword != nil,
	}
	return snapshot
}

// SnapshotExercise 输出演练的完整审计快照，并附带授权书关键字段。
func SnapshotExercise(item *store.Exercise, authz *store.Authorization) map[string]any {
	if item == nil {
		return nil
	}
	snapshot := map[string]any{
		"id": item.ID, "code": item.Code, "name": item.Name, "sceneKey": item.SceneKey,
		"authorizationId": item.AuthorizationID, "status": item.Status,
		"startAt": item.StartAt, "endAt": item.EndAt, "createdBy": item.CreatedBy, "createdAt": item.CreatedAt,
		"updatedAt": item.UpdatedAt, "activatedAt": item.ActivatedAt, "closedAt": item.ClosedAt,
		"destroyedAt": item.DestroyedAt,
	}
	if authz != nil {
		snapshot["authorization"] = map[string]any{
			"id": authz.ID, "code": authz.Code, "title": authz.Title, "status": authz.Status,
			"windowStart": authz.WindowStart, "windowEnd": authz.WindowEnd,
			"targetCidrs": authz.TargetCIDRs, "participants": authz.Participants,
			"prohibitedActions": authz.ProhibitedActions, "signatureHash": authz.SignatureHash,
			"signedAt": authz.SignedAt, "closedAt": authz.ClosedAt,
		}
	}
	return snapshot
}

// RetainUntil 计算录制留存截止时间：以实例归档（销毁）时间为基准，
// 未销毁时用实例到期时间兜底，再叠加配置的留存周期。
func RetainUntil(item *store.Instance, retention time.Duration) time.Time {
	base := item.ExpiresAt
	if item.DestroyedAt != nil && item.DestroyedAt.After(base) {
		base = *item.DestroyedAt
	}
	if base.IsZero() {
		base = time.Now()
	}
	return base.Add(retention)
}
