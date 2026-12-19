package instance

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/store"
)

func TestHintTextsDeclared(t *testing.T) {
	objective := &store.Objective{Name: "获取命令执行权限", Hints: []string{"  先看参数  ", "", "再验证回显"}}
	texts := hintTexts(objective)
	if len(texts) != 2 || texts[0] != "先看参数" || texts[1] != "再验证回显" {
		t.Fatalf("场景声明提示应被采用: %+v", texts)
	}
}

func TestHintTextsFallback(t *testing.T) {
	objective := &store.Objective{Name: "获取命令执行权限", SkillPoints: []string{"web.injection", "web.rce"}}
	texts := hintTexts(objective)
	if len(texts) != 1 || !strings.Contains(texts[0], "获取命令执行权限") || !strings.Contains(texts[0], "web.rce") {
		t.Fatalf("未声明提示时应生成包含关卡与技能点的保底提示: %+v", texts)
	}
}

func TestBuildHintState(t *testing.T) {
	objectiveID := uuid.New()
	objective := store.Objective{ID: objectiveID, Key: "flag-rce", Name: "获取命令执行权限", Hints: []string{"提示一", "提示二"}}
	usedAt := time.Now().Add(-time.Minute)
	state := buildHintState(objective, []store.HintUsage{
		{ObjectiveID: objectiveID, Index: 0, Text: "提示一", Penalty: 2, UsedAt: usedAt},
	})
	if state.Used != 1 || state.TotalPenalty != 2 {
		t.Fatalf("使用统计错误: %+v", state)
	}
	if !state.Hints[0].Used || state.Hints[0].UsedAt == nil {
		t.Fatalf("首条提示应标记已使用: %+v", state.Hints[0])
	}
	if state.Hints[1].Used {
		t.Fatalf("第二条提示不应标记已使用: %+v", state.Hints[1])
	}
	if state.Hint == nil || state.Hint.Index != 1 {
		t.Fatalf("next 应指向第一条未使用提示: %+v", state.Hint)
	}
}
