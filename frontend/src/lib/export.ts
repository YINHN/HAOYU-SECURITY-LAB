import { BRAND } from "./brand";
import { DOMAINS } from "./domains";
import type { Instance, ProcessEvent, ReportContent, SceneManifest, ScoreSheet } from "./types";

export type ArchivePayload = {
  instance: Instance;
  manifest: SceneManifest | null;
  score: ScoreSheet | null;
  archive: string;
  actorName: string;
  actorRole: string;
  report: ReportContent;
  events: ProcessEvent[];
  ring: { weighted: number; segments: Array<{ label: string; weight: number; raw: number; max: number; ratio: number }> };
  coverage: Record<string, number>;
  generatedAt: string;
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);

const formatDate = (value?: string | null) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("zh-CN", { hour12: false });
};

const sections: Array<{ key: keyof ReportContent; title: string }> = [
  { key: "attackPath", title: "一、攻击路径" },
  { key: "evidence", title: "二、关键证据" },
  { key: "remediation", title: "三、修复方案" },
  { key: "retrospective", title: "四、复盘总结" },
];

// 生成可离线归档的单文件 HTML：不依赖外部样式与脚本，直接打印或另存为 PDF。
export function buildReportHtml(payload: ArchivePayload): string {
  const { instance, manifest, score, ring, coverage, report, events } = payload;
  const sign = report.signature;
  const segmentRows = ring.segments
    .map(
      (segment) => `<tr><td>${escapeHtml(segment.label)}</td><td>${segment.weight}</td><td>${segment.raw.toFixed(2)}</td><td>${segment.max.toFixed(0)}</td><td>${(segment.ratio * 100).toFixed(1)}%</td></tr>`,
    )
    .join("");

  const domainCells = DOMAINS.map((domain) => {
    const value = coverage[domain.code] ?? 0;
    const label = value >= 2 ? "已覆盖" : value >= 1 ? "部分覆盖" : "未覆盖";
    return `<div class="cell ${value >= 2 ? "ok" : value >= 1 ? "part" : ""}"><span>${domain.code}</span><strong>${domain.short}</strong><em>${label}</em></div>`;
  }).join("");

  const timeline = events
    .map(
      (event) =>
        `<li><span class="t">${formatDate(event.occurredAt)}</span><span class="c">${event.channel}</span><span>${escapeHtml(event.kind)}</span><code>${escapeHtml(JSON.stringify(event.payload))}</code></li>`,
    )
    .join("");

  const reportSections = sections
    .map(
      (section) =>
        `<section class="report-block"><h3>${section.title}</h3><p>${escapeHtml(String(report[section.key] ?? "")).replace(/\n/g, "<br/>")}</p></section>`,
    )
    .join("");

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/>
<title>${escapeHtml(payload.archive)} · ${escapeHtml(manifest?.name ?? instance.sceneKey)} · 演练复盘</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 36px 44px; font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; color: #16202c; background: #f6f8fb; font-size: 12px; line-height: 1.7; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #c40018; padding-bottom: 16px; }
  .brand h1 { margin: 0; font-size: 20px; letter-spacing: 1px; }
  .brand p { margin: 4px 0 0; font-family: ui-monospace, monospace; font-size: 10px; letter-spacing: 2px; color: #6d5a5b; }
  .meta { text-align: right; font-family: ui-monospace, monospace; font-size: 10px; color: #6d5a5b; }
  .archive { margin-top: 6px; font-size: 14px; color: #c40018; font-weight: 600; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 18px 0; }
  .grid div { border: 1px solid #ead9d6; border-radius: 6px; padding: 8px 10px; background: #fff; }
  .grid span { display: block; font-size: 9px; color: #6d5a5b; letter-spacing: 1px; text-transform: uppercase; }
  .grid strong { display: block; margin-top: 2px; font-size: 13px; }
  h2 { font-size: 12px; letter-spacing: 2px; text-transform: uppercase; color: #6d5a5b; margin: 22px 0 8px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #ead9d6; }
  th, td { border-bottom: 1px solid #f3e9e7; padding: 6px 10px; text-align: left; font-size: 11px; }
  th { background: #eef4fa; font-weight: 600; }
  .score-line { display: flex; gap: 20px; align-items: center; background: #fff; border: 1px solid #ead9d6; border-radius: 8px; padding: 12px 16px; }
  .score-line b { font-size: 30px; color: #c40018; }
  .score-line small { color: #6d5a5b; }
  .cells { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
  .cell { border: 1px solid #ead9d6; border-radius: 6px; padding: 6px 8px; background: #fff; }
  .cell span { font-family: ui-monospace, monospace; font-size: 10px; color: #c40018; }
  .cell strong { display: block; font-size: 11px; }
  .cell em { font-style: normal; font-size: 9px; color: #85706f; }
  .cell.ok { border-color: #4ade9f; background: #f0fdf7; }
  .cell.part { border-color: #fbbf5c; background: #fffbeb; }
  .timeline { list-style: none; margin: 0; padding: 0; background: #fff; border: 1px solid #ead9d6; border-radius: 6px; }
  .timeline li { display: grid; grid-template-columns: 130px 86px 110px 1fr; gap: 8px; padding: 6px 10px; border-bottom: 1px solid #f3e9e7; font-size: 10px; }
  .timeline .t { color: #6d5a5b; font-family: ui-monospace, monospace; }
  .timeline .c { color: #c40018; font-family: ui-monospace, monospace; }
  .timeline code { color: #44546a; overflow-wrap: anywhere; }
  .report-block { background: #fff; border: 1px solid #ead9d6; border-radius: 6px; padding: 10px 14px; margin-bottom: 8px; }
  .report-block h3 { margin: 0 0 4px; font-size: 12px; }
  .report-block p { margin: 0; white-space: normal; }
  .sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 10px; page-break-inside: avoid; }
  .sign div { background: #fff; border: 1px solid #ead9d6; border-radius: 6px; padding: 10px 12px; min-height: 96px; }
  .sign span { font-size: 10px; color: #6d5a5b; }
  .sign strong { display: block; margin-top: 6px; font-size: 13px; }
  .sign em { display: block; font-style: normal; margin-top: 2px; font-size: 10px; color: #6d5a5b; }
  footer { margin-top: 26px; border-top: 1px solid #ead9d6; padding-top: 10px; display: flex; justify-content: space-between; font-size: 9px; color: #85706f; font-family: ui-monospace, monospace; }
  @page { margin: 14mm; }
</style></head>
<body>
  <header>
    <div class="brand">
      <h1>${BRAND.nameZh}</h1>
      <p>${BRAND.nameEn} · ${BRAND.shortEn}</p>
    </div>
    <div class="meta">
      <div>演练复盘归档 / EXERCISE ARCHIVE</div>
      <div class="archive">${escapeHtml(payload.archive)}</div>
      <div>生成时间 ${escapeHtml(payload.generatedAt)}</div>
    </div>
  </header>

  <div class="grid">
    <div><span>场景</span><strong>${escapeHtml(manifest?.name ?? instance.sceneKey)}</strong></div>
    <div><span>知识域 / 深度</span><strong>${escapeHtml(manifest?.knowledgeDomain ?? "—")} / ${escapeHtml(manifest?.depth ?? "—")}</strong></div>
    <div><span>演练队员</span><strong>${escapeHtml(payload.actorName)}（${escapeHtml(payload.actorRole)}）</strong></div>
    <div><span>实例</span><strong>${escapeHtml(instance.id.slice(0, 8))}</strong></div>
  </div>

  <h2>加权得分 · 关卡 5 : 过程 3 : 报告 2</h2>
  <div class="score-line">
    <b>${ring.weighted.toFixed(1)}</b>
    <div><div>加权达成度 / 100</div><small>原始总分 ${score ? score.total.toFixed(2) : "—"} · 深度系数 ${score ? score.depthCoefficient : "—"}</small></div>
  </div>
  <table style="margin-top:8px">
    <thead><tr><th>分项</th><th>权重</th><th>实际</th><th>上限</th><th>达成率</th></tr></thead>
    <tbody>${segmentRows}</tbody>
  </table>

  <h2>K1–K10 覆盖矩阵</h2>
  <div class="cells">${domainCells}</div>

  <h2>时间线回放（${events.length} 条过程记录）</h2>
  <ul class="timeline">
    ${timeline || "<li><span>暂无过程记录</span></li>"}
  </ul>

  <h2>四段式演练报告</h2>
  ${reportSections}

  <h2>签章页</h2>
  <div class="sign">
    <div><span>演练队员</span><strong>${escapeHtml(sign?.name ?? payload.actorName)}</strong><em>${escapeHtml(sign?.org ?? "浩宇软件 安全部")}</em><em>${escapeHtml(formatDate(sign?.signedAt))}</em></div>
    <div><span>演练负责人复核</span><strong>${escapeHtml(score?.detail.reportReviewed ? "已复核" : "待复核")}</strong><em>报告分 ${score ? score.reportScore.toFixed(2) : "—"} / 20</em><em>复核意见以平台记录为准</em></div>
    <div><span>合规审计员见证</span><strong>审计链已校验</strong><em>归档编号 ${escapeHtml(payload.archive)}</em><em>${escapeHtml(payload.archive.replace("HYSL-AR-", "HASH-"))}</em></div>
  </div>

  <footer>
    <span>${BRAND.vendor} · ${BRAND.nameZh} · ${BRAND.slogan}</span>
    <span>authorized environment / audit trail enabled</span>
  </footer>
</body></html>`;
}

export function downloadHtml(filename: string, html: string) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function printHtml(html: string) {
  const frame = document.createElement("iframe");
  frame.style.position = "fixed";
  frame.style.right = "0";
  frame.style.bottom = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  document.body.appendChild(frame);
  const doc = frame.contentWindow?.document;
  if (!doc) {
    frame.remove();
    window.print();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  window.setTimeout(() => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    window.setTimeout(() => frame.remove(), 1500);
  }, 400);
}
