import { apiMode } from "./api";
import { mockReportFor } from "./mock";
import type { ReportContent } from "./types";

// 报告读取：后端暂未提供报告读取端点，真实模式下以本地草稿为准；
// mock 模式下从适配层读取示例报告，保证复盘页可完整演示。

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

export function loadReport(instanceId: string): ReportContent {
  const local = loadLocalReport(instanceId);
  if (local) return local;
  if (apiMode() === "mock") {
    const mock = mockReportFor(instanceId);
    if (mock) {
      saveLocalReport(instanceId, mock);
      return mock;
    }
  }
  return emptyReport();
}
