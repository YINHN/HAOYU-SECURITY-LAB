package instance

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

func TestSnapshotInstanceExcludesSecrets(t *testing.T) {
	container := "container-1"
	password := "jumpbox-secret"
	item := &store.Instance{
		ID: uuid.New(), Status: store.InstanceRunning, ContainerID: &container, JumpboxPassword: &password,
		ExpiresAt: time.Now().Add(time.Hour),
	}
	snapshot := SnapshotInstance(item)
	if _, ok := snapshot["jumpboxPassword"]; ok {
		t.Fatal("审计快照不得包含跳板机口令")
	}
	if snapshot["jumpboxAvailable"] != true || snapshot["containerAttached"] != true {
		t.Fatalf("快照运行态字段不正确: %#v", snapshot)
	}
	if snapshot["status"] != store.InstanceRunning {
		t.Fatalf("快照状态不正确: %#v", snapshot["status"])
	}
}

func TestSnapshotExerciseIncludesAuthorization(t *testing.T) {
	exercise := &store.Exercise{ID: uuid.New(), Code: "EX-1", Status: store.ExerciseActive}
	authz := &store.Authorization{ID: uuid.New(), Code: "AUTHZ-1", Status: store.AuthzSigned}
	snapshot := SnapshotExercise(exercise, authz)
	authzView, ok := snapshot["authorization"].(map[string]any)
	if !ok || authzView["code"] != "AUTHZ-1" || authzView["status"] != store.AuthzSigned {
		t.Fatalf("演练快照缺少授权书信息: %#v", snapshot["authorization"])
	}
}

func TestRetainUntilUsesArchiveTime(t *testing.T) {
	expires := time.Now().Add(time.Hour)
	destroyed := expires.Add(48 * time.Hour)
	item := &store.Instance{ExpiresAt: expires, DestroyedAt: &destroyed}
	got := RetainUntil(item, 30*24*time.Hour)
	want := destroyed.Add(30 * 24 * time.Hour)
	if !got.Equal(want) {
		t.Fatalf("留存截止时间 = %s, want %s", got, want)
	}
}
