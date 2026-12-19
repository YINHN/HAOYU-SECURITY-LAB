export function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("zh-CN", { hour12: false });
}

export function formatTime(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("zh-CN", { hour12: false });
}

export function relativeTime(value?: string | null): string {
  if (!value) return "—";
  const diff = Date.now() - new Date(value).getTime();
  if (Number.isNaN(diff)) return "—";
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

export const instanceStatusLabels: Record<string, string> = {
  pending: "待编排",
  provisioning: "编排中",
  running: "运行中",
  stopped: "已停止",
  destroying: "销毁中",
  destroyed: "已销毁",
  failed: "编排失败",
};

export const sceneStatusLabels: Record<string, string> = {
  draft: "草稿",
  trial: "试跑",
  gray: "灰度",
  published: "已上架",
  deprecated: "已下线",
  offline: "已下架",
  uploaded: "待试跑",
};

export const authorizationStatusLabels: Record<string, string> = {
  draft: "草稿",
  signed: "已签署",
  expired: "已过期",
  revoked: "已撤销",
  destroyed: "已销毁",
};

export const exerciseStatusLabels: Record<string, string> = {
  draft: "草稿",
  ready: "待开局",
  active: "进行中",
  closed: "已关闭",
  destroyed: "已销毁",
};

export function statusTone(status: string): "cyan" | "jade" | "amber" | "rose" | "neutral" {
  switch (status) {
    case "running":
    case "published":
    case "signed":
    case "active":
      return "jade";
    case "provisioning":
    case "pending":
    case "gray":
    case "trial":
      return "cyan";
    case "stopped":
    case "uploaded":
    case "draft":
      return "amber";
    case "failed":
    case "destroyed":
    case "revoked":
    case "expired":
      return "rose";
    default:
      return "neutral";
  }
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${Math.floor(seconds % 60)}s`;
}
