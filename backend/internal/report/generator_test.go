package report

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func sampleArchive(t *testing.T) Archive {
	t.Helper()
	score := 86.5
	reviewedAt := time.Now().Add(-time.Hour)
	return Archive{
		ArchiveNo:         "HYSL-RPT-20261219-00001",
		GeneratedAt:       time.Now(),
		ExerciseCode:      "EX-DEMO-001",
		ExerciseName:      "示例：Web 入口命令执行演练",
		SceneKey:          "demo-web-rce",
		SceneName:         "示例：Web 入口命令执行",
		SceneType:         "REPRO",
		Depth:             "L2",
		KnowledgeDomain:   "K1",
		TargetKey:         "edge-web",
		TargetNetwork:     "10.60.10.0/24",
		OwnerUsername:     "trainee1",
		OwnerDisplayName:  "演练队员·周野",
		AuthorizationCode: "AUTHZ-DEMO-0001",
		AuthorizationName: "示例演练授权书",
		AuthorizationSign: "林岚 / 浩宇软件 安全部",
		WindowStart:       time.Now().Add(-2 * time.Hour),
		WindowEnd:         time.Now().Add(6 * time.Hour),
		InstanceCreatedAt: time.Now().Add(-time.Hour),
		InstanceExpiresAt: time.Now().Add(3 * time.Hour),
		ReportSubmittedAt: time.Now().Add(-30 * time.Minute),
		ReviewScore:       &score,
		ReviewedAt:        &reviewedAt,
		ReportContent:     json.RawMessage(`{"summary":"通过参数拼接注入获取命令执行","evidence":["uid=0(root)","HYSL{host_identity_recovered}"]}`),
		Score: &Score{
			LevelScore: 160, DepthCoefficient: 1.2, SkillCoverage: 13.33,
			Deductions: 0, ProcessScore: 9, ReportScore: 17.3, Total: 231.63,
		},
		Objectives: []Objective{
			{Key: "flag-rce", Name: "获取命令执行权限", Points: 100, Achieved: true, SkillPoints: []string{"web.injection", "web.rce"}},
			{Key: "flag-host", Name: "读取主机标识", Points: 60, Achieved: true, SkillPoints: []string{"linux.recon"}},
		},
		Process: Process{Events: 24, Channels: []string{"browser_terminal", "jumpbox"}, DurationMinutes: 42},
		Violations: []Violation{
			{Action: "尝试访问授权网段外资产", Detail: "目标 10.60.20.5", OccurredAt: time.Now().Add(-50 * time.Minute)},
		},
		ProhibitedActions: []string{"禁止攻击授权网段以外的资产"},
	}
}

func TestRenderHTMLAndPDF(t *testing.T) {
	dir := t.TempDir()
	generator := NewGenerator(dir)
	archive := sampleArchive(t)

	htmlPath, pdfPath, err := generator.Render(archive)
	if err != nil {
		t.Fatalf("render: %v", err)
	}
	if filepath.Base(htmlPath) != archive.ArchiveNo+".html" {
		t.Fatalf("HTML 文件名不符: %s", htmlPath)
	}
	htmlRaw, err := os.ReadFile(htmlPath)
	if err != nil {
		t.Fatalf("read html: %v", err)
	}
	for _, want := range []string{archive.ArchiveNo, "获取命令执行权限", "演练队员·周野", Fingerprint(archive)} {
		if !bytes.Contains(htmlRaw, []byte(want)) {
			t.Fatalf("HTML 缺少关键内容 %q", want)
		}
	}

	pdfRaw, err := os.ReadFile(pdfPath)
	if err != nil {
		t.Fatalf("read pdf: %v", err)
	}
	if !bytes.HasPrefix(pdfRaw, []byte("%PDF-")) {
		t.Fatalf("PDF 文件头非法: %q", pdfRaw[:8])
	}
	if len(pdfRaw) < 2000 {
		t.Fatalf("PDF 内容过小: %d bytes", len(pdfRaw))
	}
}

func TestFileBaseName(t *testing.T) {
	if got := FileBaseName("HYSL-RPT-20261219-00001"); got != "HYSL-RPT-20261219-00001" {
		t.Fatalf("got %q", got)
	}
	if got := FileBaseName("../../etc/passwd"); strings.ContainsAny(got, "/.") {
		t.Fatalf("路径穿越未被清理: %q", got)
	}
	if got := FileBaseName("中文"); got != "report" {
		t.Fatalf("空安全名应回退 report，得到 %q", got)
	}
}

func TestContentRows(t *testing.T) {
	rows := contentRows(json.RawMessage(`{"remediation":"复测通过","summary":"旧字段不重复","scope":"授权范围内","nested":{"a":1},"evidence":"回显","attackPath":["侦察","利用"]}`))
	if len(rows) != 5 {
		t.Fatalf("rows = %d", len(rows))
	}
	want := []string{"目标与授权范围", "过程与攻击路径", "证据与影响", "加固与复测建议", "nested"}
	for i, label := range want {
		if rows[i].Label != label {
			t.Fatalf("第 %d 段标签 = %q，期望 %q: %+v", i, rows[i].Label, label, rows)
		}
	}
	if rows[0].Value != "授权范围内" {
		t.Fatalf("四段应按 scope 优先渲染: %+v", rows[0])
	}
}
