package instance

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

func TestValidateReportContentRequiresFourSections(t *testing.T) {
	valid := `{"scope":"对 10.60.10.0/24 授权范围内完成演练","attackPath":"侦察后利用命令注入","evidence":"命令回显与关卡 flag","remediation":"修复注入并复测"}`
	if err := validateReportContent(json.RawMessage(valid)); err != nil {
		t.Fatalf("四段齐全应通过: %v", err)
	}
	// 首段兼容旧字段 summary。
	legacy := `{"summary":"目标与授权范围","attackPath":"路径","evidence":"证据","remediation":"加固"}`
	if err := validateReportContent(json.RawMessage(legacy)); err != nil {
		t.Fatalf("summary 作为首段别名应通过: %v", err)
	}
}

func TestValidateReportContentRejectsMissingSections(t *testing.T) {
	cases := map[string]string{
		"缺少目标与授权范围": `{"attackPath":"路径","evidence":"证据","remediation":"加固"}`,
		"缺少过程与攻击路径": `{"scope":"范围","evidence":"证据","remediation":"加固"}`,
		"证据为空白":     `{"scope":"范围","attackPath":"路径","evidence":"   ","remediation":"加固"}`,
		"完全为空对象":    `{}`,
	}
	for name, raw := range cases {
		t.Run(name, func(t *testing.T) {
			err := validateReportContent(json.RawMessage(raw))
			if err == nil {
				t.Fatal("缺段应返回错误")
			}
			platform, ok := err.(*httpx.Error)
			if !ok || platform.Code != httpx.CodeValidation {
				t.Fatalf("应为参数校验错误: %v", err)
			}
		})
	}
}

func TestValidateReportContentRejectsNonObject(t *testing.T) {
	if err := validateReportContent(json.RawMessage(`["攻击路径"]`)); err == nil {
		t.Fatal("非 JSON 对象应被拒绝")
	}
}

func TestValidateReportContentMissingDetail(t *testing.T) {
	err := validateReportContent(json.RawMessage(`{"scope":"范围"}`))
	platform, ok := err.(*httpx.Error)
	if !ok {
		t.Fatalf("应为平台错误: %v", err)
	}
	details, ok := platform.Details.(map[string]any)
	if !ok {
		t.Fatalf("应返回缺失段落明细: %#v", platform.Details)
	}
	missing, _ := details["missing"].([]string)
	if len(missing) != 3 || !strings.Contains(strings.Join(missing, "、"), "证据与影响") {
		t.Fatalf("缺失段落明细不正确: %#v", missing)
	}
}

// 负责人代提交时报告仍归档到实例 owner，读取/复核/导出才能命中同一条记录。
func TestNewReportRecordBelongsToOwner(t *testing.T) {
	ownerID := uuid.New()
	item := &store.Instance{ID: uuid.New(), OwnerID: ownerID}
	record := newReportRecord(item, json.RawMessage(`{"scope":"范围","attackPath":"路径","evidence":"证据","remediation":"加固"}`))
	if record.ActorID != ownerID {
		t.Fatalf("报告归属 = %s, want owner %s", record.ActorID, ownerID)
	}
	if record.InstanceID != item.ID {
		t.Fatalf("报告实例 = %s, want %s", record.InstanceID, item.ID)
	}
}
