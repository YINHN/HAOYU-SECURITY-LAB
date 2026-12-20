// Package report 生成可归档的演练报告：同一份数据渲染 HTML 与 PDF 双份文件。
//
// HTML 面向浏览器与打印，PDF 面向归档留存；PDF 内嵌 CJK 字体子集，
// 离线环境无需系统字体即可正确显示中文。
package report

import (
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/go-pdf/fpdf"
)

//go:embed assets/DroidSansFallbackFull.ttf
var cjkFont []byte

// Objective 是报告中的关卡完成情况。
type Objective struct {
	Key         string   `json:"key"`
	Name        string   `json:"name"`
	Points      int      `json:"points"`
	Achieved    bool     `json:"achieved"`
	SkillPoints []string `json:"skillPoints"`
}

// Process 是过程记录摘要。
type Process struct {
	Events          int        `json:"events"`
	Channels        []string   `json:"channels"`
	FirstAt         *time.Time `json:"firstAt,omitempty"`
	LastAt          *time.Time `json:"lastAt,omitempty"`
	DurationMinutes int        `json:"durationMinutes"`
}

// Violation 是禁止行为违规记录。
type Violation struct {
	Action     string    `json:"action"`
	Detail     string    `json:"detail"`
	OccurredAt time.Time `json:"occurredAt"`
}

// Score 是评分明细快照。
type Score struct {
	LevelScore       float64 `json:"levelScore"`
	DepthCoefficient float64 `json:"depthCoefficient"`
	SkillCoverage    float64 `json:"skillCoverage"`
	Deductions       float64 `json:"deductions"`
	ProcessScore     float64 `json:"processScore"`
	ReportScore      float64 `json:"reportScore"`
	Total            float64 `json:"total"`
	Sealed           bool    `json:"sealed"`
}

// Archive 是报告归档所需的完整数据快照。
type Archive struct {
	ArchiveNo         string          `json:"archiveNo"`
	GeneratedAt       time.Time       `json:"generatedAt"`
	ExerciseCode      string          `json:"exerciseCode"`
	ExerciseName      string          `json:"exerciseName"`
	SceneKey          string          `json:"sceneKey"`
	SceneName         string          `json:"sceneName"`
	SceneType         string          `json:"sceneType"`
	Depth             string          `json:"depth"`
	KnowledgeDomain   string          `json:"knowledgeDomain"`
	TargetKey         string          `json:"targetKey"`
	TargetNetwork     string          `json:"targetNetwork"`
	OwnerUsername     string          `json:"ownerUsername"`
	OwnerDisplayName  string          `json:"ownerDisplayName"`
	AuthorizationCode string          `json:"authorizationCode"`
	AuthorizationName string          `json:"authorizationName"`
	AuthorizationSign string          `json:"authorizationSigner"`
	WindowStart       time.Time       `json:"windowStart"`
	WindowEnd         time.Time       `json:"windowEnd"`
	InstanceCreatedAt time.Time       `json:"instanceCreatedAt"`
	InstanceExpiresAt time.Time       `json:"instanceExpiresAt"`
	ReportSubmittedAt time.Time       `json:"reportSubmittedAt"`
	ReviewScore       *float64        `json:"reviewScore,omitempty"`
	ReviewedAt        *time.Time      `json:"reviewedAt,omitempty"`
	ReportContent     json.RawMessage `json:"reportContent"`
	Score             *Score          `json:"score,omitempty"`
	Objectives        []Objective     `json:"objectives"`
	Process           Process         `json:"process"`
	Violations        []Violation     `json:"violations"`
	ProhibitedActions []string        `json:"prohibitedActions"`
}

// Generator 负责把归档快照写成本地文件。
type Generator struct {
	dir string
}

// NewGenerator 构造报告生成器，dir 为报告归档目录。
func NewGenerator(dir string) *Generator { return &Generator{dir: dir} }

// Render 生成 HTML 与 PDF 两份文件，返回路径。文件名由归档编号决定。
func (g *Generator) Render(a Archive) (string, string, error) {
	if strings.TrimSpace(a.ArchiveNo) == "" {
		return "", "", fmt.Errorf("归档编号不能为空")
	}
	if a.GeneratedAt.IsZero() {
		a.GeneratedAt = time.Now()
	}
	if err := os.MkdirAll(g.dir, 0o750); err != nil {
		return "", "", fmt.Errorf("创建报告目录失败: %w", err)
	}
	fingerprint := Fingerprint(a)
	base := FileBaseName(a.ArchiveNo)
	htmlPath := filepath.Join(g.dir, base+".html")
	pdfPath := filepath.Join(g.dir, base+".pdf")

	var htmlBuf bytes.Buffer
	if err := archiveTemplate.Execute(&htmlBuf, map[string]any{
		"Archive":     a,
		"Fingerprint": fingerprint,
		"Rows":        contentRows(a.ReportContent),
		"RawJSON":     prettyJSON(a.ReportContent),
		"DomainLabel": domainLabel(a.KnowledgeDomain),
		"TypeLabel":   typeLabel(a.SceneType),
	}); err != nil {
		return "", "", fmt.Errorf("渲染报告 HTML 失败: %w", err)
	}
	if err := writeFileAtomic(htmlPath, htmlBuf.Bytes()); err != nil {
		return "", "", err
	}
	if err := renderPDF(a, fingerprint, pdfPath); err != nil {
		return "", "", err
	}
	return htmlPath, pdfPath, nil
}

// FileBaseName 返回归档编号对应的安全文件名。
func FileBaseName(archiveNo string) string {
	var b strings.Builder
	for _, r := range archiveNo {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_':
			b.WriteRune(r)
		}
	}
	name := b.String()
	if name == "" {
		return "report"
	}
	return name
}

// Fingerprint 计算归档内容指纹，写入 HTML/PDF 便于复核。
func Fingerprint(a Archive) string {
	// 生成时间不参与指纹，保证同一份归档内容重复导出得到相同校验值。
	a.GeneratedAt = time.Time{}
	raw, err := json.Marshal(a)
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

type contentRow struct {
	Label string
	Value string
}

// ContentSection 是 FR-503 报告正文的固定段落及其内容键，导出与提交校验共用同一份定义。
type ContentSection struct {
	Label string
	Keys  []string
}

// ContentSections 固定为 FR-503 四段，导出时按此顺序渲染，避免 JSON 键序影响阅读。
// 首段兼容旧字段 summary 与新字段 scope，其余段落沿用前端既有字段名。
var ContentSections = []ContentSection{
	{Label: "目标与授权范围", Keys: []string{"scope", "summary"}},
	{Label: "过程与攻击路径", Keys: []string{"attackPath"}},
	{Label: "证据与影响", Keys: []string{"evidence"}},
	{Label: "加固与复测建议", Keys: []string{"remediation"}},
}

var contentLabels = map[string]string{
	"scope":         "目标与授权范围",
	"summary":       "目标与授权范围",
	"attackPath":    "过程与攻击路径",
	"evidence":      "证据与影响",
	"remediation":   "加固与复测建议",
	"retrospective": "复盘总结",
	"conclusion":    "结论",
	"timeline":      "时间线",
	"impact":        "影响范围",
}

func contentRows(raw json.RawMessage) []contentRow {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return nil
	}
	var object map[string]any
	if err := json.Unmarshal(raw, &object); err != nil {
		return []contentRow{{Label: "原始内容", Value: trimmed}}
	}
	rows := make([]contentRow, 0, len(object))
	seen := make(map[string]struct{}, len(object))
	for _, section := range ContentSections {
		chosen := ""
		for _, key := range section.Keys {
			if _, ok := object[key]; ok {
				chosen = key
				break
			}
		}
		// 同一段落的新旧字段都标记为已读，避免重复渲染。
		for _, key := range section.Keys {
			seen[key] = struct{}{}
		}
		if chosen != "" {
			rows = append(rows, contentRow{Label: section.Label, Value: formatValue(object[chosen])})
		}
	}
	keys := make([]string, 0, len(object))
	for key := range object {
		if _, ok := seen[key]; ok {
			continue
		}
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		label := contentLabels[key]
		if label == "" {
			label = key
		}
		rows = append(rows, contentRow{Label: label, Value: formatValue(object[key])})
	}
	return rows
}

func formatValue(value any) string {
	switch v := value.(type) {
	case nil:
		return "—"
	case string:
		if strings.TrimSpace(v) == "" {
			return "—"
		}
		return v
	case bool:
		if v {
			return "是"
		}
		return "否"
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64)
	case []any:
		parts := make([]string, 0, len(v))
		for _, item := range v {
			parts = append(parts, formatValue(item))
		}
		return strings.Join(parts, "\n")
	default:
		raw, err := json.MarshalIndent(v, "", "  ")
		if err != nil {
			return fmt.Sprint(v)
		}
		return string(raw)
	}
}

func prettyJSON(raw json.RawMessage) string {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return "{}"
	}
	var out bytes.Buffer
	if err := json.Indent(&out, raw, "", "  "); err != nil {
		return trimmed
	}
	return out.String()
}

func domainLabel(code string) string {
	labels := map[string]string{
		"K1": "Web 应用安全", "K2": "API 与微服务安全", "K3": "身份认证与访问控制",
		"K4": "主机与操作系统", "K5": "网络与流量对抗", "K6": "容器与云原生",
		"K7": "数据与凭据安全", "K8": "供应链与依赖", "K9": "日志与检测对抗", "K10": "应急响应与取证",
	}
	if label, ok := labels[code]; ok {
		return label
	}
	return code
}

func typeLabel(code string) string {
	switch code {
	case "REPRO":
		return "漏洞复现"
	case "CHAIN":
		return "攻击链"
	case "IR":
		return "应急响应"
	}
	return code
}

func writeFileAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".report-*")
	if err != nil {
		return fmt.Errorf("创建报告临时文件失败: %w", err)
	}
	defer func() {
		_ = tmp.Close()
		_ = os.Remove(tmp.Name())
	}()
	if _, err := tmp.Write(data); err != nil {
		return fmt.Errorf("写入报告失败: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		return fmt.Errorf("刷新报告失败: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmp.Name(), 0o640); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

func renderPDF(a Archive, fingerprint, path string) error {
	// 先写临时文件再原子改名：并发导出/下载同一份报告时，不会读到只写了一半的 PDF。
	tmp, err := os.CreateTemp(filepath.Dir(path), ".report-*.pdf")
	if err != nil {
		return fmt.Errorf("创建报告 PDF 临时文件失败: %w", err)
	}
	tmpPath := tmp.Name()
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	committed := false
	defer func() {
		if !committed {
			_ = os.Remove(tmpPath)
		}
	}()

	pdf := fpdf.New("P", "mm", "A4", "")
	pdf.SetMargins(15, 16, 15)
	pdf.SetAutoPageBreak(true, 20)
	pdf.AddUTF8FontFromBytes("cjk", "", cjkFont)
	if err := pdf.Error(); err != nil {
		return fmt.Errorf("加载报告字体失败: %w", err)
	}
	pdf.SetTitle("演练报告 "+a.ArchiveNo, true)
	pdf.SetAuthor("浩宇攻防实验室", true)
	pdf.SetSubject("演练报告归档", true)
	pdf.SetCreator("hysl-server", true)
	pdf.SetHeaderFunc(func() {
		pdf.SetFont("cjk", "", 8)
		pdf.SetTextColor(120, 132, 150)
		pdf.CellFormat(0, 6, "浩宇攻防实验室 · 演练报告归档", "", 0, "L", false, 0, "")
		pdf.SetY(22)
	})
	pdf.SetFooterFunc(func() {
		pdf.SetY(-16)
		pdf.SetFont("cjk", "", 8)
		pdf.SetTextColor(120, 132, 150)
		pdf.CellFormat(0, 5, fmt.Sprintf("%s · 第 %d 页", a.ArchiveNo, pdf.PageNo()), "", 0, "C", false, 0, "")
	})
	pdf.AddPage()
	pdf.SetTextColor(15, 23, 42)

	pdf.SetFont("cjk", "", 18)
	pdf.CellFormat(0, 10, "演练报告", "", 1, "L", false, 0, "")
	pdf.SetFont("cjk", "", 9)
	pdf.SetTextColor(100, 116, 139)
	pdf.CellFormat(0, 6, "归档编号 "+a.ArchiveNo+" · 生成时间 "+a.GeneratedAt.Format("2006-01-02 15:04:05"), "", 1, "L", false, 0, "")
	pdf.Ln(3)

	section(pdf, "演练信息")
	kv(pdf, "演练编号", a.ExerciseCode+" · "+a.ExerciseName)
	kv(pdf, "场景", a.SceneKey+" · "+a.SceneName)
	kv(pdf, "类型 / 知识域 / 深度", fmt.Sprintf("%s / %s / %s", typeLabel(a.SceneType), domainLabel(a.KnowledgeDomain), a.Depth))
	kv(pdf, "靶标 / 网段", a.TargetKey+" · "+a.TargetNetwork)
	kv(pdf, "演练队员", displayOwner(a))
	kv(pdf, "授权书", a.AuthorizationCode+" · "+a.AuthorizationName)
	kv(pdf, "授权签署", a.AuthorizationSign)
	kv(pdf, "授权时间窗", a.WindowStart.Format("2006-01-02 15:04")+" ~ "+a.WindowEnd.Format("2006-01-02 15:04"))
	kv(pdf, "实例时间", a.InstanceCreatedAt.Format("2006-01-02 15:04")+" ~ "+a.InstanceExpiresAt.Format("2006-01-02 15:04"))

	section(pdf, "评分明细")
	if a.Score != nil {
		kv(pdf, "关卡分 × 深度系数", fmt.Sprintf("%.2f × %.2f", a.Score.LevelScore, a.Score.DepthCoefficient))
		kv(pdf, "技能点覆盖 / 扣分", fmt.Sprintf("%.2f / -%.2f", a.Score.SkillCoverage, a.Score.Deductions))
		kv(pdf, "过程分 / 报告分", fmt.Sprintf("%.2f / %.2f", a.Score.ProcessScore, a.Score.ReportScore))
		kv(pdf, "报告复核分", reviewText(a.ReviewScore))
		kv(pdf, "总分", fmt.Sprintf("%.2f", a.Score.Total))
		if a.Score.Sealed {
			kv(pdf, "评分状态", "已封存（不可改写）")
		}
	} else {
		kv(pdf, "评分", "尚未生成评分明细")
	}

	section(pdf, "关卡完成情况")
	if len(a.Objectives) == 0 {
		kv(pdf, "关卡", "场景未声明关卡")
	}
	for _, objective := range a.Objectives {
		status := "未完成"
		if objective.Achieved {
			status = "已完成"
		}
		line := fmt.Sprintf("[%s] %s（%d 分）", status, objective.Name, objective.Points)
		if len(objective.SkillPoints) > 0 {
			line += " · 技能点 " + strings.Join(objective.SkillPoints, ", ")
		}
		kv(pdf, objective.Key, line)
	}

	section(pdf, "过程与合规")
	kv(pdf, "过程记录", fmt.Sprintf("%d 条 · 通道 %s · 用时 %d 分钟",
		a.Process.Events, emptyFallback(strings.Join(a.Process.Channels, ", "), "—"), a.Process.DurationMinutes))
	if len(a.Violations) == 0 {
		kv(pdf, "禁止行为", "未记录违规")
	} else {
		for i, violation := range a.Violations {
			kv(pdf, fmt.Sprintf("违规 %d", i+1), violation.OccurredAt.Format("2006-01-02 15:04")+" · "+violation.Action+emptySuffix(violation.Detail))
		}
	}

	section(pdf, "报告正文")
	rows := contentRows(a.ReportContent)
	if len(rows) == 0 {
		kv(pdf, "内容", "报告正文为空")
	}
	for _, row := range rows {
		kv(pdf, row.Label, row.Value)
	}

	section(pdf, "合规声明")
	if len(a.ProhibitedActions) == 0 {
		kv(pdf, "禁止行为清单", "授权书未声明")
	}
	for i, action := range a.ProhibitedActions {
		kv(pdf, fmt.Sprintf("禁止行为 %d", i+1), action)
	}
	pdf.Ln(4)
	pdf.SetFont("cjk", "", 8)
	pdf.SetTextColor(100, 116, 139)
	pdf.MultiCell(0, 5, "归档指纹 SHA-256: "+fingerprint+"\n本报告由浩宇攻防实验室自动生成，内容与评分明细取自平台数据库，导出后请勿手工修改。", "", "L", false)

	if err := pdf.Error(); err != nil {
		return fmt.Errorf("生成报告 PDF 失败: %w", err)
	}
	if err := pdf.OutputFileAndClose(tmpPath); err != nil {
		return fmt.Errorf("写出报告 PDF 失败: %w", err)
	}
	if err := os.Chmod(tmpPath, 0o640); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return fmt.Errorf("写出报告 PDF 失败: %w", err)
	}
	committed = true
	return nil
}

func section(pdf *fpdf.Fpdf, title string) {
	pdf.Ln(3)
	pdf.SetFont("cjk", "", 13)
	pdf.SetTextColor(13, 148, 136)
	pdf.CellFormat(0, 8, title, "", 1, "L", false, 0, "")
	pdf.SetDrawColor(226, 232, 240)
	y := pdf.GetY()
	pdf.Line(15, y, 195, y)
	pdf.Ln(2)
	pdf.SetTextColor(15, 23, 42)
	pdf.SetFont("cjk", "", 10)
}

func kv(pdf *fpdf.Fpdf, label, value string) {
	pdf.SetFont("cjk", "", 9)
	pdf.SetTextColor(100, 116, 139)
	pdf.CellFormat(42, 5.5, label, "", 0, "L", false, 0, "")
	pdf.SetFont("cjk", "", 10)
	pdf.SetTextColor(15, 23, 42)
	pdf.MultiCell(0, 5.5, emptyFallback(value, "—"), "", "L", false)
}

func displayOwner(a Archive) string {
	if strings.TrimSpace(a.OwnerDisplayName) == "" {
		return a.OwnerUsername
	}
	return a.OwnerDisplayName + "（" + a.OwnerUsername + "）"
}

func reviewText(score *float64) string {
	if score == nil {
		return "未复核"
	}
	return fmt.Sprintf("%.2f / 100", *score)
}

func emptyFallback(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}

func emptySuffix(detail string) string {
	if strings.TrimSpace(detail) == "" {
		return ""
	}
	return " · " + detail
}
