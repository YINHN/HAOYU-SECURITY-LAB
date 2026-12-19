// mock 适配层的归档导出工具：生成可直接下载的 HTML / PDF / ZIP。
// 真实环境由服务端生成归档文件，页面只消费 downloadUrl，不依赖本文件。

export type ArchiveDoc = {
  archiveNo: string;
  sceneKey: string;
  sceneName: string;
  exerciseCode: string;
  exerciseName: string;
  ownerName: string;
  ownerUsername: string;
  submittedAt: string;
  archivedAt?: string;
  reviewScore?: number;
  content: {
    scope?: unknown;
    attackPath?: unknown;
    evidence?: unknown;
    remediation?: unknown;
  };
};

const SECTION_TITLES: Array<{ key: keyof ArchiveDoc["content"]; title: string; titleEn: string }> = [
  { key: "scope", title: "一、目标与授权范围", titleEn: "1. Scope and Authorization" },
  { key: "attackPath", title: "二、过程与攻击路径", titleEn: "2. Attack Path" },
  { key: "evidence", title: "三、证据与影响", titleEn: "3. Evidence and Impact" },
  { key: "remediation", title: "四、加固与复测建议", titleEn: "4. Remediation" },
];

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);

const text = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("\n");
  if (value == null) return "";
  return JSON.stringify(value, null, 2);
};

export function archiveHtml(doc: ArchiveDoc): string {
  return [
    "<!doctype html>",
    '<html lang="zh-CN"><head><meta charset="utf-8">',
    `<title>${escapeHtml(doc.archiveNo)} · 演练复盘归档</title>`,
    '<style>body{font-family:"Noto Sans SC",sans-serif;margin:0;padding:40px;background:#0b0b0d;color:#e8e6e3}',
    "h1{font-size:22px;margin:0 0 6px}h2{font-size:15px;margin:26px 0 8px;color:#d98a94}",
    ".meta{font-family:monospace;font-size:12px;line-height:1.9;color:#9a9a9f}",
    "pre{white-space:pre-wrap;word-break:break-word;background:#131316;border:1px solid #2a2a2f;padding:12px;font-size:13px;line-height:1.8}",
    "footer{margin-top:32px;font-family:monospace;font-size:11px;color:#6c6c72}</style></head><body>",
    "<h1>浩宇攻防实验室 · 演练复盘归档</h1>",
    `<div class="meta">归档编号 ${escapeHtml(doc.archiveNo)}<br>场景 ${escapeHtml(doc.sceneName)}（${escapeHtml(doc.sceneKey)}）<br>`,
    `演练 ${escapeHtml(doc.exerciseCode)} · ${escapeHtml(doc.exerciseName)}<br>`,
    `所属人 ${escapeHtml(doc.ownerName)}（@${escapeHtml(doc.ownerUsername)}）<br>`,
    `复核分 ${doc.reviewScore ?? "—"}<br>`,
    `提交 ${escapeHtml(doc.submittedAt)} · 归档 ${escapeHtml(doc.archivedAt ?? "—")}</div>`,
    ...SECTION_TITLES.map((section) => `<h2>${section.title}</h2><pre>${escapeHtml(text(doc.content[section.key]))}</pre>`),
    "<footer>归档由平台服务端生成；本文件仅用于内部复盘与合规审计。</footer>",
    "</body></html>",
  ].join("");
}

const pdfEscape = (value: string) => value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

// 极简 PDF：ASCII 文本，单页；中文内容以 HTML 归档为准。
export function archivePdf(doc: ArchiveDoc): Uint8Array {
  const lines = [
    "HAOYU SECURITY LAB / AFTER ACTION ARCHIVE",
    "",
    `Archive No : ${doc.archiveNo}`,
    `Scene      : ${doc.sceneKey}`,
    `Exercise   : ${doc.exerciseCode}`,
    `Owner      : ${doc.ownerUsername}`,
    `Submitted  : ${doc.submittedAt}`,
    `Archived   : ${doc.archivedAt ?? "-"}`,
    `Review     : ${doc.reviewScore ?? "-"}`,
    "",
    ...SECTION_TITLES.map((section) => section.titleEn),
    "",
    "Chinese full text is available in the HTML archive.",
  ];
  const stream = ["BT", "/F1 11 Tf", "48 796 Td", "16 TL", ...lines.map((line) => `(${pdfEscape(line)}) Tj T*`), "ET"].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${utf8(stream).length} >>\nstream\n${stream}\nendstream`,
  ];
  const encoder = new TextEncoder();
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(encoder.encode(body).length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = encoder.encode(body).length;
  const pad = (value: number) => String(value).padStart(10, "0");
  const xref = ["xref", `0 ${objects.length + 1}`, "0000000000 65535 f ", ...offsets.map((offset) => `${pad(offset)} 00000 n `)];
  const trailer = ["trailer", `<< /Size ${objects.length + 1} /Root 1 0 R >>`, "startxref", String(xrefOffset), "%%EOF"];
  return encoder.encode(`${body}${xref.join("\n")}\n${trailer.join("\n")}\n`);
}

export function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

// 录制事件以 base64 保存原始字节，mock 需要把文本编码成同样形态。
export function base64Of(value: string): string {
  const bytes = utf8(value);
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let current = index;
    for (let bit = 0; bit < 8; bit += 1) {
      current = current & 1 ? 0xedb88320 ^ (current >>> 1) : current >>> 1;
    }
    table[index] = current >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let current = 0xffffffff;
  for (const byte of data) {
    current = CRC_TABLE[(current ^ byte) & 0xff] ^ (current >>> 8);
  }
  return (current ^ 0xffffffff) >>> 0;
}

// ZIP（store 方式，不压缩）：仅用于 mock 批量导出，避免引入额外依赖。
export function zipStore(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const chunks: number[] = [];
  const central: number[] = [];
  const push16 = (target: number[], value: number) => target.push(value & 0xff, (value >>> 8) & 0xff);
  const push32 = (target: number[], value: number) =>
    target.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
  // 固定时间戳：2026-01-01 00:00:00
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  files.forEach((file) => {
    const name = utf8(file.name);
    const crc = crc32(file.data);
    const offset = chunks.length;
    push32(chunks, 0x04034b50);
    push16(chunks, 20);
    push16(chunks, 0x0800);
    push16(chunks, 0);
    push16(chunks, dosTime);
    push16(chunks, dosDate);
    push32(chunks, crc);
    push32(chunks, file.data.length);
    push32(chunks, file.data.length);
    push16(chunks, name.length);
    push16(chunks, 0);
    chunks.push(...name);
    chunks.push(...file.data);

    push32(central, 0x02014b50);
    push16(central, 20);
    push16(central, 20);
    push16(central, 0x0800);
    push16(central, 0);
    push16(central, dosTime);
    push16(central, dosDate);
    push32(central, crc);
    push32(central, file.data.length);
    push32(central, file.data.length);
    push16(central, name.length);
    push16(central, 0);
    push16(central, 0);
    push16(central, 0);
    push16(central, 0);
    push32(central, 0);
    push32(central, offset);
    central.push(...name);
  });

  const centralOffset = chunks.length;
  chunks.push(...central);
  push32(chunks, 0x06054b50);
  push16(chunks, 0);
  push16(chunks, 0);
  push16(chunks, files.length);
  push16(chunks, files.length);
  push32(chunks, central.length);
  push32(chunks, centralOffset);
  push16(chunks, 0);
  return new Uint8Array(chunks);
}

export function dataUrl(mime: string, data: Uint8Array | string): string {
  const bytes = typeof data === "string" ? utf8(data) : data;
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}
