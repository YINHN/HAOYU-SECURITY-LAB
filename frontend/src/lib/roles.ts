import type { Role } from "./types";

export const ROLE_LABELS: Record<Role, string> = {
  trainee: "演练队员",
  commander: "演练负责人",
  auditor: "合规审计员",
  admin: "靶场管理员",
  observer: "观察者",
};

export const ROLE_ORDER: Role[] = ["trainee", "commander", "auditor", "admin", "observer"];

// 与后端 internal/auth/role.go 的权限矩阵一致；在线时以 /auth/me 返回的 grants 为准。
// V1.1 新增权限点与后端一致：
//   recording:read — 操作回放，负责人/审计员/管理员；队员与观察者不授予。
//   report:archive:read — 归档检索，负责人/审计员/管理员；队员与观察者不授予。
export const ROLE_GRANTS: Record<Role, string[]> = {
  trainee: ["scene:read", "authz:read", "exercise:read", "instance:create", "terminal:attach", "score:read:self", "report:submit", "report:export"],
  commander: [
    "scene:read",
    "authz:read",
    "authz:create",
    "authz:sign",
    "exercise:read",
    "exercise:manage",
    "instance:create",
    "instance:manage:all",
    "instance:read:all",
    "terminal:attach",
    "score:read:self",
    "score:read:all",
    "report:submit",
    "report:review",
    "report:export",
    "recording:read",
    "report:archive:read",
    "metrics:read",
  ],
  auditor: [
    "scene:read",
    "authz:read",
    "exercise:read",
    "instance:read:all",
    "audit:read",
    "score:read:all",
    "report:export",
    "recording:read",
    "report:archive:read",
    "metrics:read",
  ],
  admin: [
    "scene:read",
    "scene:publish",
    "authz:read",
    "exercise:read",
    "instance:create",
    "instance:manage:all",
    "instance:read:all",
    "terminal:attach",
    "score:read:all",
    "report:export",
    "report:archive:read",
    "recording:read",
    "audit:read",
    "user:manage",
    "metrics:read",
    "studio:use",
  ],
  observer: ["scene:read", "exercise:read", "instance:read:all", "score:read:all", "metrics:read"],
};

export const ROLE_LANDING: Record<Role, string> = {
  trainee: "/console",
  commander: "/console",
  auditor: "/audit",
  admin: "/studio",
  observer: "/screen",
};

export const ROLE_DUTIES: Record<Role, string> = {
  trainee: "开局、作业、提交关卡与报告；仅能访问自己的实例与评分。",
  commander: "创建与签署授权书、开局指挥、复核报告与封存评分。",
  auditor: "只读审计日志、实例与评分明细，校验哈希链完整性。",
  admin: "场景包上传、灰度与上架，平台运行维护；可在管理端直接开局、停止与销毁实例，不参与授权与指挥。",
  observer: "只读查看态势大屏、实例、公开目录与聚合指标。",
};

// 关键权限点的中文说明，用于登录页与权限提示。
export const PERMISSION_LABELS: Record<string, string> = {
  "scene:read": "场景阅读",
  "scene:publish": "场景上架",
  "authz:read": "授权书查看",
  "authz:create": "授权书创建",
  "authz:sign": "授权书签署",
  "exercise:read": "演练查看",
  "exercise:manage": "演练指挥",
  "instance:create": "实例开局",
  "instance:manage:all": "全量实例管理",
  "instance:read:all": "全量实例只读",
  "terminal:attach": "终端接入",
  "score:read:self": "本人评分",
  "score:read:all": "全量评分",
  "report:submit": "报告提交",
  "report:export": "报告归档导出",
  "report:review": "报告复核",
  "recording:read": "操作回放",
  "report:archive:read": "归档检索",
  "audit:read": "审计查询",
  "user:manage": "用户管理",
  "metrics:read": "指标查看",
  "studio:use": "工作室",
};
