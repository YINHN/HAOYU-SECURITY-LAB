package api

import (
	"net/http"
	"sort"
	"time"

	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/httpx"
	"github.com/YINHN/HAOYU-SECURITY-LAB/backend/internal/scene"
)

// portalContent 是门户公开内容：品牌、能力、合规声明。
// 走配置常量而非数据库，保证公开入口在故障时仍可访问（降级为静态宣传页）。
type portalContent struct {
	Brand        string              `json:"brand"`
	Slogan       string              `json:"slogan"`
	Intro        string              `json:"intro"`
	Capabilities []capability        `json:"capabilities"`
	Compliance   []string            `json:"compliance"`
	Entries      []portalEntry       `json:"entries"`
	Domains      map[string]string   `json:"domains"`
	Depths       map[string]string   `json:"depths"`
	Types        map[string]string   `json:"types"`
}

type capability struct {
	Title       string `json:"title"`
	Description string `json:"description"`
}

type portalEntry struct {
	Key         string `json:"key"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Path        string `json:"path"`
}

func (a *API) handlePortal(w http.ResponseWriter, r *http.Request) {
	content := portalContent{
		Brand:  "浩宇攻防实验室",
		Slogan: "在授权边界内，把真实的攻防练成肌肉记忆",
		Intro:  "面向企业内部安全团队的日常练兵靶场：以主流业务漏洞与主流漏洞复现为素材，覆盖漏洞复现、攻击链与应急响应三类场景，全流程留痕、可审计、可复盘。",
		Capabilities: []capability{
			{Title: "真实攻防演练", Description: "浏览器终端与跳板机双通道，攻击过程贴近真实作业方式。"},
			{Title: "授权即边界", Description: "授权书绑定目标网段、时间窗、参与人与禁止行为，未签署不可开局，到期强制销毁。"},
			{Title: "场景工程化", Description: "scene.yaml + hysl 工具链，版本化、可灰度、上架零停机。"},
			{Title: "可解释评分", Description: "关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分，产出完整评分明细。"},
			{Title: "全程留痕", Description: "审计日志哈希链只追加，管理员同样只读，支持完整性校验。"},
		},
		Compliance: []string{
			"所有靶标仅部署在授权书声明的目标网段与时间窗内，超范围操作一律拒绝。",
			"授权到期后平台自动销毁全部实例与容器，授权不可续期，需重新签署。",
			"演练数据与过程记录仅用于内部复盘与合规审计，不对外提供。",
			"审计日志仅追加写入，任何角色（含靶场管理员）均无修改与删除权限。",
		},
		Entries: []portalEntry{
			{Key: "range", Title: "进入靶场", Description: "登录后进入演练控制台，开局、进终端、提交关卡。", Path: "/console"},
			{Key: "login", Title: "登录", Description: "使用平台账号登录，按角色获得对应权限。", Path: "/login"},
			{Key: "screen", Title: "态势大屏", Description: "实时查看实例、场景覆盖与评分排行。", Path: "/screen"},
			{Key: "studio", Title: "场景工作室", Description: "上传场景包、灰度与上架，管理版本生命周期。", Path: "/studio"},
		},
		Domains: scene.KnowledgeDomains(),
		Depths:  scene.DepthLevels(),
		Types:   map[string]string{"REPRO": "漏洞复现", "CHAIN": "攻击链", "IR": "应急响应"},
	}
	httpx.Write(w, r, http.StatusOK, content)
}

// publicScene 是脱敏后的公开场景条目：不暴露 key、靶标与攻击路径。
type publicScene struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Type        string `json:"type"`
	TypeLabel   string `json:"typeLabel"`
	Domain      string `json:"domain"`
	DomainLabel string `json:"domainLabel"`
	Depth       string `json:"depth"`
	DepthLabel  string `json:"depthLabel"`
	Summary     string `json:"summary"`
}

func (a *API) handlePublicScenes(w http.ResponseWriter, r *http.Request) {
	snapshot := a.registry.Snapshot()
	typeLabels := map[string]string{"REPRO": "漏洞复现", "CHAIN": "攻击链", "IR": "应急响应"}
	domains := scene.KnowledgeDomains()
	depths := scene.DepthLevels()

	entries := snapshot.Entries()
	sort.Slice(entries, func(i, j int) bool { return entries[i].SceneKey < entries[j].SceneKey })

	list := make([]publicScene, 0, len(entries))
	domainCount := map[string]int{}
	typeCount := map[string]int{}
	depthCount := map[string]int{}
	for index, entry := range entries {
		version := entry.Live
		if version == nil {
			version = entry.Gray
		}
		if version == nil || version.Manifest == nil {
			continue
		}
		manifest := version.Manifest
		list = append(list, publicScene{
			ID:          "SCN-" + pad(index+1),
			Title:       domains[manifest.KnowledgeDomain] + " · " + typeLabels[manifest.Type],
			Type:        manifest.Type,
			TypeLabel:   typeLabels[manifest.Type],
			Domain:      manifest.KnowledgeDomain,
			DomainLabel: domains[manifest.KnowledgeDomain],
			Depth:       manifest.Depth,
			DepthLabel:  depths[manifest.Depth],
			Summary:     manifest.Summary,
		})
		domainCount[manifest.KnowledgeDomain]++
		typeCount[manifest.Type]++
		depthCount[manifest.Depth]++
	}

	httpx.Write(w, r, http.StatusOK, map[string]any{
		"total":       len(list),
		"scenes":      list,
		"byDomain":    domainCount,
		"byType":      typeCount,
		"byDepth":     depthCount,
		"domains":     domains,
		"depths":      depths,
		"types":       typeLabels,
		"desensitized": true,
		"note":        "公开目录仅展示知识域与难度分布，不暴露靶标、镜像与攻击路径。",
	})
}

func (a *API) handlePublicStats(w http.ResponseWriter, r *http.Request) {
	overview, err := a.db.BuildOverview(r.Context())
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.Write(w, r, http.StatusOK, map[string]any{
		"publishedScenes": overview.PublishedScenes,
		"runningInstances": overview.RunningInstances,
		"activeExercises": overview.ActiveExercises,
		"domains":         overview.DomainScenes,
		"generatedAt":     overview.GeneratedAt.Format(time.RFC3339),
	})
}

func pad(value int) string {
	if value < 10 {
		return "00" + string(rune('0'+value))
	}
	if value < 100 {
		return "0" + string(rune('0'+value/10)) + string(rune('0'+value%10))
	}
	return "100+"
}
