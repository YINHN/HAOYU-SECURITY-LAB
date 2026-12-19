package scoring

import (
	"math"
	"testing"
	"time"
)

func testConfig() Config {
	return Config{
		SkillCoverageWeight: 20,
		ProcessMax:          10,
		ReportMax:           20,
		ProhibitedPenalty:   5,
		DepthCoefficients:   map[string]float64{"L1": 1.0, "L2": 1.2, "L3": 1.5, "L4": 2.0},
	}
}

func TestComputeFullCoverage(t *testing.T) {
	report := 90.0
	out := Compute(testConfig(), Input{
		Depth: "L2",
		Objectives: []ObjectiveResult{
			{Key: "web-rce", Points: 100, Achieved: true, SkillPoints: []string{"web.rce"}},
			{Key: "privesc", Points: 80, Achieved: true, SkillPoints: []string{"linux.privesc"}},
			{Key: "flag-db", Points: 50, Achieved: false, SkillPoints: []string{"data.leak"}},
		},
		DeclaredSkillPoints: []string{"web.rce", "linux.privesc", "data.leak"},
		Process:             ProcessInput{Events: 60, Channels: []string{"browser_terminal", "jumpbox"}, Elapsed: 30 * time.Minute},
		ReportScore:         &report,
	})

	if out.LevelScore != 180 {
		t.Fatalf("关卡分 = %v, want 180", out.LevelScore)
	}
	if out.DepthCoefficient != 1.2 {
		t.Fatalf("深度系数 = %v, want 1.2", out.DepthCoefficient)
	}
	if out.SkillCoverage != 13.33 {
		t.Fatalf("技能点覆盖 = %v, want 13.33", out.SkillCoverage)
	}
	if out.ProcessScore != 10 {
		t.Fatalf("过程分 = %v, want 10（满）", out.ProcessScore)
	}
	if out.ReportScore != 18 {
		t.Fatalf("报告分 = %v, want 18", out.ReportScore)
	}
	wantTotal := 180*1.2 + 13.33 + 10 + 18
	if math.Abs(out.Total-wantTotal) > 0.02 {
		t.Fatalf("总分 = %v, want %v", out.Total, wantTotal)
	}
}

func TestComputeDeductionsAndFloor(t *testing.T) {
	out := Compute(testConfig(), Input{
		Depth:                "L3",
		Objectives:           []ObjectiveResult{{Key: "a", Points: 10, Achieved: true}},
		DeclaredSkillPoints:  []string{"x", "y"},
		ProhibitedViolations: 3,
		Process:              ProcessInput{Events: 0},
	})
	if out.Deductions != 15 {
		t.Fatalf("扣分 = %v, want 15", out.Deductions)
	}
	if out.Total < 0 {
		t.Fatalf("总分不应为负: %v", out.Total)
	}
}

func TestHintPenaltyIncludedInDeductions(t *testing.T) {
	out := Compute(testConfig(), Input{
		Depth:                "L1",
		ProhibitedViolations: 1,
		HintUsages:           2,
		HintPenalty:          4,
	})
	if out.Deductions != 9 {
		t.Fatalf("扣分 = %v, want 9（违规 5 + 提示 4）", out.Deductions)
	}
	if out.Detail["hintUsages"] != 2 || out.Detail["hintPenalty"] != 4.0 {
		t.Fatalf("扣分明细缺少提示口径: %+v", out.Detail)
	}
}

func TestComputeUnknownDepthFallsBack(t *testing.T) {
	out := Compute(testConfig(), Input{Depth: "L9", Objectives: []ObjectiveResult{{Points: 10, Achieved: true}}})
	if out.DepthCoefficient != 1 {
		t.Fatalf("未知深度系数应回退为 1，得到 %v", out.DepthCoefficient)
	}
}

func TestProcessScoreCap(t *testing.T) {
	out := Compute(testConfig(), Input{Depth: "L1", Process: ProcessInput{Events: 1000, Channels: []string{"a", "b"}, Elapsed: time.Minute}})
	if out.ProcessScore > 10 {
		t.Fatalf("过程分超上限: %v", out.ProcessScore)
	}
}
