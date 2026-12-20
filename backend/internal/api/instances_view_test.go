package api

import (
	"testing"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/auth"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

func TestInstanceViewHidesAccessURLFromReadOnlyRoles(t *testing.T) {
	owner := uuid.New()
	url := "http://127.0.0.1:20001"
	item := &store.Instance{ID: uuid.New(), OwnerID: owner, Status: store.InstanceRunning, AccessURL: &url}

	cases := []struct {
		name      string
		principal auth.Principal
		want      bool
	}{
		{"所有者", auth.Principal{UserID: owner, Role: auth.RoleTrainee}, true},
		{"演练负责人", auth.Principal{UserID: uuid.New(), Role: auth.RoleCommander}, true},
		{"靶场管理员", auth.Principal{UserID: uuid.New(), Role: auth.RoleAdmin}, true},
		{"合规审计员", auth.Principal{UserID: uuid.New(), Role: auth.RoleAuditor}, false},
		{"观察者", auth.Principal{UserID: uuid.New(), Role: auth.RoleObserver}, false},
		{"其他队员", auth.Principal{UserID: uuid.New(), Role: auth.RoleTrainee}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			view := instanceView(tc.principal, item)
			_, ok := view["accessUrl"]
			if ok != tc.want {
				t.Fatalf("accessUrl 可见性 = %v，期望 %v", ok, tc.want)
			}
			// 只读角色仍需拿到实例状态与终端路径以外的元数据。
			if view["status"] != store.InstanceRunning {
				t.Fatalf("实例状态不应丢失: %#v", view)
			}
		})
	}
}

func TestInstanceViewOmitsAccessURLWhenAbsent(t *testing.T) {
	owner := uuid.New()
	view := instanceView(auth.Principal{UserID: owner, Role: auth.RoleTrainee},
		&store.Instance{ID: uuid.New(), OwnerID: owner, Status: store.InstancePending})
	if got, ok := view["accessUrl"]; !ok || got != (*string)(nil) {
		t.Fatalf("未就绪实例应返回 nil accessUrl，实际 %#v", view["accessUrl"])
	}
}
