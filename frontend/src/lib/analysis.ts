import type { SceneManifest, SceneStage, ScoreSheet } from "./types";

// 工作台与复盘共用的计算：计时、阶段点亮、提示扣分与加权得分环。

export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}

export function elapsedSeconds(startAt?: string | null, endAt?: string | null): number {
  if (!startAt) return 0;
  const start = new Date(startAt).getTime();
  if (Number.isNaN(start)) return 0;
  const end = endAt ? new Date(endAt).getTime() : Date.now();
  return Math.max(0, Math.floor((end - start) / 1000));
}

export type StageState = "done" | "active" | "idle";

// 阶段点亮：关卡达成进度按比例映射到攻击路径阶段，未达成的下一阶段高亮为进行中。
export function stageStates(stages: SceneStage[], objectiveCount: number, achievedCount: number): StageState[] {
  if (stages.length === 0) return [];
  const progress = objectiveCount > 0 ? Math.min(1, achievedCount / objectiveCount) : 0;
  return stages.map((_, index) => {
    const threshold = (index + 1) / stages.length;
    if (progress >= threshold) return "done";
    if (progress >= index / stages.length) return "active";
    return "idle";
  });
}

// 提示扣分：每次提示固定扣分，计入复盘扣分明细（由负责人复核确认）。
export const HINT_COST = 2;

export type HintRecord = {
  at: string;
  text: string;
  penalty: number;
};

const hintKey = (instanceId: string) => `hysl.hints.${instanceId}`;

export function loadHints(instanceId: string): HintRecord[] {
  try {
    const raw = localStorage.getItem(hintKey(instanceId));
    return raw ? (JSON.parse(raw) as HintRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveHints(instanceId: string, hints: HintRecord[]) {
  localStorage.setItem(hintKey(instanceId), JSON.stringify(hints));
}

export function hintPenalty(hints: HintRecord[]): number {
  return hints.reduce((sum, item) => sum + item.penalty, 0);
}

export type RingSegment = {
  key: string;
  label: string;
  weight: number;
  ratio: number;
  points: number;
  max: number;
  raw: number;
};

export type RingSummary = {
  weighted: number;
  segments: RingSegment[];
  hintPenalty: number;
  levelRaw: number;
  levelMax: number;
};

// 加权得分环：关卡 5 : 过程 3 : 报告 2，按各项达成率折算为 0–100 的可比口径。
export function ringSummary(sheet: ScoreSheet | null, manifest: SceneManifest | null, penalty: number): RingSummary {
  const objectiveMax = (manifest?.objectives ?? []).reduce((sum, item) => sum + item.points, 0);
  if (!sheet) {
    return {
      weighted: 0,
      segments: [
        { key: "level", label: "关卡", weight: 5, ratio: 0, points: 0, max: objectiveMax, raw: 0 },
        { key: "process", label: "过程", weight: 3, ratio: 0, points: 0, max: 10, raw: 0 },
        { key: "report", label: "报告", weight: 2, ratio: 0, points: 0, max: 20, raw: 0 },
      ],
      hintPenalty: penalty,
      levelRaw: 0,
      levelMax: objectiveMax,
    };
  }

  const coefficient = sheet.depthCoefficient || 1;
  const levelMax = objectiveMax * coefficient + 20;
  const levelRaw = Math.max(0, sheet.levelScore * coefficient + sheet.skillCoverage - sheet.deductions - penalty);
  const levelRatio = levelMax > 0 ? Math.min(1, levelRaw / levelMax) : 0;
  const processRatio = Math.min(1, Math.max(0, sheet.processScore / 10));
  const reportRatio = Math.min(1, Math.max(0, sheet.reportScore / 20));

  const segments: RingSegment[] = [
    { key: "level", label: "关卡", weight: 5, ratio: levelRatio, points: sheet.levelScore * coefficient + sheet.skillCoverage - sheet.deductions, max: levelMax, raw: levelRaw },
    { key: "process", label: "过程", weight: 3, ratio: processRatio, points: sheet.processScore, max: 10, raw: sheet.processScore },
    { key: "report", label: "报告", weight: 2, ratio: reportRatio, points: sheet.reportScore, max: 20, raw: sheet.reportScore },
  ];

  const weighted = Math.round((levelRatio * 0.5 + processRatio * 0.3 + reportRatio * 0.2) * 1000) / 10;
  return { weighted, segments, hintPenalty: penalty, levelRaw, levelMax };
}

// 归档编号：HYSL-AR-YYYYMMDD-NNN，日期取归档日，序号由实例 ID 稳定推导。
export function archiveNumber(instanceId: string, archiveDate?: string | null): string {
  const date = archiveDate ? new Date(archiveDate) : new Date();
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const day = [
    safeDate.getFullYear(),
    String(safeDate.getMonth() + 1).padStart(2, "0"),
    String(safeDate.getDate()).padStart(2, "0"),
  ].join("");
  let hash = 0;
  for (let index = 0; index < instanceId.length; index += 1) {
    hash = (hash * 31 + instanceId.charCodeAt(index)) >>> 0;
  }
  return `HYSL-AR-${day}-${String((hash % 999) + 1).padStart(3, "0")}`;
}

export function processKindLabel(kind: string): string {
  const labels: Record<string, string> = {
    "terminal.open": "终端接入",
    "terminal.close": "终端断开",
    command: "命令执行",
    "jumpbox.open": "跳板机接入",
    "flag.submit": "关卡提交",
    "report.submit": "报告提交",
    "report.review": "报告复核",
    hint: "使用提示",
    "instance.destroy": "实例销毁",
  };
  return labels[kind] ?? kind;
}

export function realtimeLabel(type: string): string {
  const labels: Record<string, string> = {
    "instance.running": "实例就绪",
    "instance.stopped": "实例停止",
    "instance.destroyed": "实例销毁",
    "instance.flag_submitted": "关卡提交",
    "terminal.opened": "终端接入",
    "terminal.closed": "终端断开",
    "jumpbox.opened": "跳板机接入",
    "exercise.activated": "演练激活",
    "report.submitted": "报告提交",
    "report.reviewed": "报告复核",
  };
  return labels[type] ?? type;
}
