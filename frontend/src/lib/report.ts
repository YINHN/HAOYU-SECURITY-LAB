import type { ReportContent } from "./types";

// 报告草稿：仅在浏览器本地保存编辑中的内容。
// 正式报告与归档编号一律以服务端 /api/v1/instances/{id}/report 返回为准。

const key = (instanceId: string) => `hysl.report.${instanceId}`;

export function emptyReport(): ReportContent {
  return { attackPath: "", evidence: "", remediation: "", retrospective: "" };
}

export function loadLocalReport(instanceId: string): ReportContent | null {
  try {
    const raw = localStorage.getItem(key(instanceId));
    return raw ? (JSON.parse(raw) as ReportContent) : null;
  } catch {
    return null;
  }
}

export function saveLocalReport(instanceId: string, content: ReportContent) {
  localStorage.setItem(key(instanceId), JSON.stringify(content));
}
