// Package scene 定义场景包规范、打包校验与运行时场景注册表。
//
// 场景包 = 一个 tar.gz，根目录包含 scene.yaml，可选包含 images/、checks/、docs/。
// 平台只在内存中持有不可变快照，上架/灰度通过原子替换快照实现零停机。
package scene

import (
	"fmt"
	"regexp"
	"strings"

	"gopkg.in/yaml.v3"
)

// APIVersion 是当前支持的场景包规范版本。
const APIVersion = "hysl/v1"

// 场景类型。
const (
	TypeRepro = "REPRO" // 漏洞复现
	TypeChain = "CHAIN" // 攻击链
	TypeIR    = "IR"    // 应急响应
)

// 知识域 K1–K10。
var knowledgeDomains = map[string]string{
	"K1":  "Web 应用安全",
	"K2":  "API 与微服务安全",
	"K3":  "身份认证与访问控制",
	"K4":  "主机与操作系统",
	"K5":  "网络与流量对抗",
	"K6":  "容器与云原生",
	"K7":  "数据与凭据安全",
	"K8":  "供应链与依赖",
	"K9":  "日志与检测对抗",
	"K10": "应急响应与取证",
}

// 深度分级。
var depthLevels = map[string]string{
	"L1": "单点漏洞验证",
	"L2": "多步利用与横向",
	"L3": "完整攻击链与权限维持",
	"L4": "复杂对抗与溯源反制",
}

// KnowledgeDomains 返回知识域字典，供前端与校验复用。
func KnowledgeDomains() map[string]string {
	out := make(map[string]string, len(knowledgeDomains))
	for k, v := range knowledgeDomains {
		out[k] = v
	}
	return out
}

// DepthLevels 返回深度分级字典。
func DepthLevels() map[string]string {
	out := make(map[string]string, len(depthLevels))
	for k, v := range depthLevels {
		out[k] = v
	}
	return out
}

var (
	keyPattern    = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{2,63}$`)
	semverPattern = regexp.MustCompile(`^([0-9]+)\.([0-9]+)\.([0-9]+)(-[0-9A-Za-z.-]+)?$`)
)

// Manifest 对应 scene.yaml。
type Manifest struct {
	APIVersion      string      `yaml:"apiVersion" json:"apiVersion"`
	Key             string      `yaml:"key" json:"key"`
	Name            string      `yaml:"name" json:"name"`
	Type            string      `yaml:"type" json:"type"`
	KnowledgeDomain string      `yaml:"knowledgeDomain" json:"knowledgeDomain"`
	Depth           string      `yaml:"depth" json:"depth"`
	Semver          string      `yaml:"semver" json:"semver"`
	Summary         string      `yaml:"summary" json:"summary"`
	SkillPoints     []string    `yaml:"skillPoints" json:"skillPoints"`
	References      []Reference `yaml:"references" json:"references"`
	AttackPath      []Stage     `yaml:"attackPath" json:"attackPath"`
	Targets         []Target    `yaml:"targets" json:"targets"`
	Objectives      []Objective `yaml:"objectives" json:"objectives"`
	Compliance      Compliance  `yaml:"compliance" json:"compliance"`
	SelfTest        []SelfCheck `yaml:"selfTest" json:"selfTest"`
}

// Reference 是漏洞或攻击手法的公开参考。
type Reference struct {
	Title string `yaml:"title" json:"title"`
	URL   string `yaml:"url" json:"url"`
}

// Stage 是参考攻击路径中的一个阶段。
type Stage struct {
	Stage       string `yaml:"stage" json:"stage"`
	Technique   string `yaml:"technique" json:"technique"`
	Target      string `yaml:"target" json:"target"`
	Description string `yaml:"description" json:"description"`
}

// Target 是靶标声明。
type Target struct {
	Key          string `yaml:"key" json:"key"`
	Name         string `yaml:"name" json:"name"`
	Image        string `yaml:"image" json:"image"`
	Scheme       string `yaml:"scheme" json:"scheme"`
	InternalPort int    `yaml:"internalPort" json:"internalPort"`
	Network      string `yaml:"network" json:"network"`
	Channel      string `yaml:"channel" json:"channel"`
	Healthcheck  string `yaml:"healthcheck" json:"healthcheck"`
}

// Objective 是关卡声明，flag 为明文答案，平台只保存哈希。
type Objective struct {
	Key         string   `yaml:"key" json:"key"`
	Name        string   `yaml:"name" json:"name"`
	Points      int      `yaml:"points" json:"points"`
	SkillPoints []string `yaml:"skillPoints" json:"skillPoints"`
	// Hints 为该关卡可逐步揭示的提示，随场景版本落库，不写入 manifest 快照。
	Hints []string `yaml:"hints" json:"-"`
	Flag  string   `yaml:"flag" json:"-"`
}

// Compliance 是场景侧合规声明。
type Compliance struct {
	ProhibitedActions []string `yaml:"prohibitedActions" json:"prohibitedActions"`
	DataPolicy        string   `yaml:"dataPolicy" json:"dataPolicy"`
	NetworkPolicy     string   `yaml:"networkPolicy" json:"networkPolicy"`
}

// SelfCheck 是场景自测项。
type SelfCheck struct {
	Name   string `yaml:"name" json:"name"`
	Expect string `yaml:"expect" json:"expect"`
}

// ParseManifest 解析并校验 scene.yaml。
func ParseManifest(raw []byte) (*Manifest, error) {
	var m Manifest
	decoder := yaml.NewDecoder(strings.NewReader(string(raw)))
	decoder.KnownFields(true)
	if err := decoder.Decode(&m); err != nil {
		return nil, fmt.Errorf("scene.yaml 解析失败: %w", err)
	}
	m.applyDefaults()
	if err := m.Validate(); err != nil {
		return nil, err
	}
	return &m, nil
}

func (m *Manifest) applyDefaults() {
	if m.APIVersion == "" {
		m.APIVersion = APIVersion
	}
	for i := range m.Targets {
		if m.Targets[i].Scheme == "" {
			m.Targets[i].Scheme = "http"
		}
		if m.Targets[i].Channel == "" {
			m.Targets[i].Channel = "both"
		}
	}
}

// ValidationError 汇总所有不合规项，便于 hysl validate 一次性输出。
type ValidationError struct {
	Issues []string
}

// Error 实现 error。
func (e *ValidationError) Error() string {
	return "场景包校验失败:\n  - " + strings.Join(e.Issues, "\n  - ")
}

// Validate 校验场景元数据完整性。
func (m *Manifest) Validate() error {
	var issues []string
	add := func(format string, args ...any) { issues = append(issues, fmt.Sprintf(format, args...)) }

	if m.APIVersion != APIVersion {
		add("apiVersion 必须为 %s，当前 %q", APIVersion, m.APIVersion)
	}
	if !keyPattern.MatchString(m.Key) {
		add("key 必须匹配 %s，当前 %q", keyPattern.String(), m.Key)
	}
	if strings.TrimSpace(m.Name) == "" {
		add("name 不能为空")
	}
	switch m.Type {
	case TypeRepro, TypeChain, TypeIR:
	default:
		add("type 必须是 REPRO / CHAIN / IR，当前 %q", m.Type)
	}
	if _, ok := knowledgeDomains[m.KnowledgeDomain]; !ok {
		add("knowledgeDomain 必须是 K1–K10，当前 %q", m.KnowledgeDomain)
	}
	if _, ok := depthLevels[m.Depth]; !ok {
		add("depth 必须是 L1–L4，当前 %q", m.Depth)
	}
	if !semverPattern.MatchString(m.Semver) {
		add("semver 必须形如 1.2.3，当前 %q", m.Semver)
	}
	if len(m.SkillPoints) == 0 {
		add("skillPoints 至少声明 1 个技能点")
	}
	if m.Type == TypeChain && len(m.AttackPath) < 2 {
		add("CHAIN 类型至少声明 2 个攻击阶段")
	}
	if m.Type == TypeRepro && len(m.AttackPath) == 0 {
		add("REPRO 类型必须声明参考攻击路径")
	}
	if m.Type == TypeIR && len(m.AttackPath) == 0 {
		add("IR 类型必须声明处置与取证路径")
	}

	if len(m.Targets) == 0 {
		add("targets 至少声明 1 个靶标")
	}
	seenTargets := map[string]bool{}
	for i, t := range m.Targets {
		prefix := fmt.Sprintf("targets[%d]", i)
		if !keyPattern.MatchString(t.Key) {
			add("%s.key 非法: %q", prefix, t.Key)
		}
		if seenTargets[t.Key] {
			add("%s.key 重复: %q", prefix, t.Key)
		}
		seenTargets[t.Key] = true
		if strings.TrimSpace(t.Image) == "" {
			add("%s.image 不能为空（离线镜像必须已导入本地运行时）", prefix)
		}
		if t.InternalPort <= 0 || t.InternalPort > 65535 {
			add("%s.internalPort 必须为 1-65535", prefix)
		}
		switch t.Scheme {
		case "http", "https", "ssh", "tcp":
		default:
			add("%s.scheme 非法: %q", prefix, t.Scheme)
		}
		switch t.Channel {
		case "browser_terminal", "jumpbox", "both":
		default:
			add("%s.channel 非法: %q", prefix, t.Channel)
		}
	}

	if len(m.Objectives) == 0 {
		add("objectives 至少声明 1 个关卡")
	}
	seenObjectives := map[string]bool{}
	for i, o := range m.Objectives {
		prefix := fmt.Sprintf("objectives[%d]", i)
		if !keyPattern.MatchString(o.Key) {
			add("%s.key 非法: %q", prefix, o.Key)
		}
		if seenObjectives[o.Key] {
			add("%s.key 重复: %q", prefix, o.Key)
		}
		seenObjectives[o.Key] = true
		if o.Points <= 0 {
			add("%s.points 必须大于 0", prefix)
		}
		if len(o.SkillPoints) == 0 {
			add("%s.skillPoints 不能为空", prefix)
		}
		for j, hint := range o.Hints {
			if strings.TrimSpace(hint) == "" {
				add("%s.hints[%d] 不能为空", prefix, j)
			}
		}
		if len(o.Flag) < 8 {
			add("%s.flag 长度不足（≥8），且需唯一", prefix)
		}
	}

	for _, stage := range m.AttackPath {
		if stage.Stage == "" || stage.Technique == "" {
			add("attackPath 每项必须包含 stage 与 technique")
			break
		}
		if stage.Target != "" && !seenTargets[stage.Target] {
			add("attackPath 引用了不存在的 target: %q", stage.Target)
		}
	}

	if len(m.Compliance.ProhibitedActions) == 0 {
		add("compliance.prohibitedActions 不能为空（对齐授权书禁止行为）")
	}
	if len(m.SelfTest) == 0 {
		add("selfTest 至少声明 1 项自测")
	}

	if len(issues) > 0 {
		return &ValidationError{Issues: issues}
	}
	return nil
}

// TargetByKey 按 key 查找靶标。
func (m *Manifest) TargetByKey(key string) (Target, bool) {
	for _, t := range m.Targets {
		if t.Key == key {
			return t, true
		}
	}
	return Target{}, false
}

// PrimaryTarget 返回首个靶标，创建实例时作为默认入口。
func (m *Manifest) PrimaryTarget() Target { return m.Targets[0] }
