package report

import (
	"html/template"
	"strconv"
	"strings"
	"time"
)

var archiveTemplate = template.Must(template.New("archive").Funcs(template.FuncMap{
	"fmtTime": func(t time.Time) string {
		if t.IsZero() {
			return "—"
		}
		return t.Format("2006-01-02 15:04:05")
	},
	"fmtTimePtr": func(t *time.Time) string {
		if t == nil || t.IsZero() {
			return "—"
		}
		return t.Format("2006-01-02 15:04:05")
	},
	"join": strings.Join,
	"scorePtr": func(v *float64) string {
		if v == nil {
			return "—"
		}
		return strconv.FormatFloat(*v, 'f', 2, 64)
	},
}).Parse(archiveHTML))

const archiveHTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>演练报告 {{.Archive.ArchiveNo}}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f4f6f9; color: #0f172a; font-family: "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; }
  .page { max-width: 880px; margin: 0 auto; background: #fff; padding: 40px 48px 32px; box-shadow: 0 1px 4px rgba(15,23,42,.08); }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; border-bottom: 2px solid #0f766e; padding-bottom: 16px; }
  .brand { font-size: 12px; letter-spacing: .22em; text-transform: uppercase; color: #0f766e; font-weight: 600; }
  h1 { margin: 6px 0 0; font-size: 26px; font-weight: 700; letter-spacing: .02em; }
  .meta { text-align: right; font-size: 11px; line-height: 1.8; color: #64748b; }
  .meta code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #0f172a; font-size: 12px; }
  h2 { margin: 28px 0 10px; font-size: 14px; letter-spacing: .08em; color: #0f766e; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 28px; }
  .item { display: flex; gap: 12px; font-size: 12.5px; line-height: 1.7; }
  .item dt { flex: 0 0 110px; color: #64748b; }
  .item dd { margin: 0; color: #0f172a; word-break: break-word; }
  .cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
  .card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #f8fafc; }
  .card span { display: block; font-size: 10.5px; color: #64748b; }
  .card strong { display: block; margin-top: 4px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 18px; }
  .total { grid-column: span 4; border-color: #99f6e4; background: #f0fdfa; }
  .total strong { color: #0f766e; font-size: 24px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  th { color: #64748b; font-weight: 500; background: #f8fafc; }
  .pass { color: #047857; font-weight: 600; }
  .miss { color: #b91c1c; font-weight: 600; }
  .row { display: flex; gap: 14px; font-size: 12.5px; line-height: 1.8; padding: 6px 0; border-bottom: 1px dashed #e2e8f0; }
  .row:last-child { border-bottom: 0; }
  .row .label { flex: 0 0 120px; color: #64748b; }
  .row .value { flex: 1; white-space: pre-wrap; word-break: break-word; }
  ul.plain { margin: 0; padding-left: 18px; font-size: 12.5px; line-height: 1.9; }
  pre { margin: 8px 0 0; padding: 12px; border-radius: 8px; background: #0f172a; color: #cbd5e1; font-size: 11px; line-height: 1.6; overflow-x: auto; white-space: pre-wrap; word-break: break-word; }
  details { margin-top: 10px; }
  summary { cursor: pointer; font-size: 12px; color: #64748b; }
  footer { margin-top: 28px; border-top: 1px solid #e2e8f0; padding-top: 14px; font-size: 10.5px; line-height: 1.8; color: #94a3b8; word-break: break-all; }
  @media print {
    body { background: #fff; }
    .page { box-shadow: none; max-width: none; padding: 0; }
    details[open] summary { display: none; }
    h2 { break-after: avoid; }
    .card, tr { break-inside: avoid; }
  }
</style>
</head>
<body>
<div class="page">
  <header class="top">
    <div>
      <div class="brand">Haoyu Security Lab · Report Archive</div>
      <h1>演练报告</h1>
    </div>
    <div class="meta">
      归档编号<br /><code>{{.Archive.ArchiveNo}}</code><br />
      生成时间 {{fmtTime .Archive.GeneratedAt}}
    </div>
  </header>

  <h2>演练信息</h2>
  <dl class="grid">
    <div class="item"><dt>演练编号</dt><dd>{{.Archive.ExerciseCode}} · {{.Archive.ExerciseName}}</dd></div>
    <div class="item"><dt>演练队员</dt><dd>{{if .Archive.OwnerDisplayName}}{{.Archive.OwnerDisplayName}}（{{.Archive.OwnerUsername}}）{{else}}{{.Archive.OwnerUsername}}{{end}}</dd></div>
    <div class="item"><dt>场景</dt><dd>{{.Archive.SceneKey}} · {{.Archive.SceneName}}</dd></div>
    <div class="item"><dt>类型 / 深度</dt><dd>{{.TypeLabel}} / {{.Archive.Depth}}</dd></div>
    <div class="item"><dt>知识域</dt><dd>{{.DomainLabel}}（{{.Archive.KnowledgeDomain}}）</dd></div>
    <div class="item"><dt>靶标 / 网段</dt><dd>{{.Archive.TargetKey}} · {{.Archive.TargetNetwork}}</dd></div>
    <div class="item"><dt>授权书</dt><dd>{{.Archive.AuthorizationCode}} · {{.Archive.AuthorizationName}}</dd></div>
    <div class="item"><dt>授权签署</dt><dd>{{.Archive.AuthorizationSign}}</dd></div>
    <div class="item"><dt>授权时间窗</dt><dd>{{fmtTime .Archive.WindowStart}} ~ {{fmtTime .Archive.WindowEnd}}</dd></div>
    <div class="item"><dt>实例时间</dt><dd>{{fmtTime .Archive.InstanceCreatedAt}} ~ {{fmtTime .Archive.InstanceExpiresAt}}</dd></div>
    <div class="item"><dt>报告提交</dt><dd>{{fmtTime .Archive.ReportSubmittedAt}}</dd></div>
    <div class="item"><dt>报告复核</dt><dd>{{fmtTimePtr .Archive.ReviewedAt}}{{if .Archive.ReviewScore}} · {{scorePtr .Archive.ReviewScore}} / 100{{end}}</dd></div>
  </dl>

  <h2>评分明细</h2>
  {{if .Archive.Score}}
  <div class="cards">
    <div class="card"><span>关卡分 × 深度系数</span><strong>{{printf "%.2f" .Archive.Score.LevelScore}} × {{printf "%.2f" .Archive.Score.DepthCoefficient}}</strong></div>
    <div class="card"><span>技能点覆盖</span><strong>{{printf "%.2f" .Archive.Score.SkillCoverage}}</strong></div>
    <div class="card"><span>扣分</span><strong>-{{printf "%.2f" .Archive.Score.Deductions}}</strong></div>
    <div class="card"><span>过程分 / 报告分</span><strong>{{printf "%.2f" .Archive.Score.ProcessScore}} / {{printf "%.2f" .Archive.Score.ReportScore}}</strong></div>
    <div class="card total"><span>总分{{if .Archive.Score.Sealed}}（评分已封存）{{end}}</span><strong>{{printf "%.2f" .Archive.Score.Total}}</strong></div>
  </div>
  {{else}}
  <p class="row"><span class="label">评分</span><span class="value">尚未生成评分明细</span></p>
  {{end}}

  <h2>关卡完成情况</h2>
  <table>
    <thead><tr><th style="width:22%">关卡</th><th style="width:34%">名称</th><th style="width:12%">分值</th><th style="width:12%">状态</th><th>技能点</th></tr></thead>
    <tbody>
      {{range .Archive.Objectives}}
      <tr>
        <td><code>{{.Key}}</code></td>
        <td>{{.Name}}</td>
        <td>{{.Points}}</td>
        <td>{{if .Achieved}}<span class="pass">已完成</span>{{else}}<span class="miss">未完成</span>{{end}}</td>
        <td>{{join .SkillPoints ", "}}</td>
      </tr>
      {{else}}
      <tr><td colspan="5">场景未声明关卡</td></tr>
      {{end}}
    </tbody>
  </table>

  <h2>过程与合规</h2>
  <div class="row"><span class="label">过程记录</span><span class="value">{{.Archive.Process.Events}} 条 · 通道 {{if .Archive.Process.Channels}}{{join .Archive.Process.Channels ", "}}{{else}}—{{end}} · 用时 {{.Archive.Process.DurationMinutes}} 分钟</span></div>
  {{if .Archive.Violations}}
    {{range .Archive.Violations}}
    <div class="row"><span class="label">违规记录</span><span class="value">{{fmtTime .OccurredAt}} · {{.Action}}{{if .Detail}} · {{.Detail}}{{end}}</span></div>
    {{end}}
  {{else}}
  <div class="row"><span class="label">禁止行为</span><span class="value">未记录违规</span></div>
  {{end}}

  <h2>报告正文</h2>
  {{if .Rows}}
    {{range .Rows}}
    <div class="row"><span class="label">{{.Label}}</span><span class="value">{{.Value}}</span></div>
    {{end}}
  {{else}}
  <p class="row"><span class="label">内容</span><span class="value">报告正文为空</span></p>
  {{end}}
  <details>
    <summary>查看原始 JSON</summary>
    <pre>{{.RawJSON}}</pre>
  </details>

  <h2>合规声明</h2>
  {{if .Archive.ProhibitedActions}}
  <ul class="plain">
    {{range .Archive.ProhibitedActions}}<li>{{.}}</li>{{end}}
  </ul>
  {{else}}
  <p class="row"><span class="label">禁止行为清单</span><span class="value">授权书未声明</span></p>
  {{end}}

  <footer>
    归档指纹 SHA-256：{{.Fingerprint}}<br />
    本报告由浩宇攻防实验室自动生成，内容与评分明细取自平台数据库，导出后请勿手工修改。
  </footer>
</div>
</body>
</html>
`
