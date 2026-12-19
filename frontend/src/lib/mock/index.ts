// 前端 mock 适配层：仅在真实后端不可用或接口尚未就绪时接管，页面代码只依赖统一 API 客户端。
// 状态保存在内存中，覆盖门户、场景、授权、演练、实例、评分、过程、报告与审计的完整只读/写入链路。
import type {
  AuditLog,
  Authorization,
  Exercise,
  Instance,
  ProcessEvent,
  Report,
  ReportContent,
  Role,
  SceneObjective,
  SceneRow,
  ScoreSheet,
  User,
} from "../types";
import { ROLE_GRANTS, ROLE_LABELS } from "../roles";
import { archiveNumber } from "../analysis";
import {
  MOCK_AUDIT,
  MOCK_AUTHORIZATIONS,
  MOCK_EXERCISES,
  MOCK_FLAGS,
  MOCK_INSTANCES,
  MOCK_JUMBBOX,
  MOCK_MANIFESTS,
  MOCK_PORTAL,
  MOCK_PROCESS_EVENTS,
  MOCK_REPORTS,
  MOCK_ROLE_ACCOUNTS,
  MOCK_SCENES,
  MOCK_SCORES,
  REVIEW_INSTANCE_ID,
} from "./fixtures";

export class MockError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = "MockError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const USER_KEY = "hysl.mock.user";
const ROLE_ORDER: Role[] = ["trainee", "commander", "auditor", "admin", "observer"];

const INSTANCE_DISPLAY_NAMES: Record<string, string> = {
  commander1: "演练负责人·林岚",
  trainee1: "演练队员·周野",
  trainee2: "演练队员·陈默",
  auditor1: "合规审计员·顾清",
  observer1: "观察者·访客",
  admin: "平台管理员·唐宁",
};

type MockUserRecord = User & { createdAt?: string };

type MockHintUsage = { objective: string; index: number; usedAt: string };

type MockState = {
  instances: Instance[];
  authorizations: Authorization[];
  exercises: Exercise[];
  scores: Record<string, ScoreSheet | undefined>;
  events: Record<string, ProcessEvent[]>;
  reports: Record<string, Report | undefined>;
  achieved: Record<string, string[]>;
  hintUsages: Record<string, MockHintUsage[]>;
  eventSeq: number;
  users: MockUserRecord[];
  passwords: Record<string, string>;
};

const initialUsers: MockUserRecord[] = MOCK_ROLE_ACCOUNTS.map((account, index) => {
  const role = account.role as Role;
  return {
    id: `user-${account.username}`,
    username: account.username,
    displayName: INSTANCE_DISPLAY_NAMES[account.username] ?? account.username,
    role,
    roleLabel: ROLE_LABELS[role],
    status: "active",
    lastLoginAt: new Date(Date.now() - (index + 1) * 3600_000).toISOString(),
    createdAt: new Date(Date.now() - (index + 12) * 86400_000).toISOString(),
  };
});

const state: MockState = {
  instances: MOCK_INSTANCES.map((item) => ({ ...item })),
  authorizations: MOCK_AUTHORIZATIONS.map((item) => ({ ...item })),
  exercises: MOCK_EXERCISES.map((item) => ({ ...item })),
  scores: { ...MOCK_SCORES },
  events: Object.fromEntries(Object.entries(MOCK_PROCESS_EVENTS).map(([key, value]) => [key, value.map((item) => ({ ...item }))])),
  reports: { ...MOCK_REPORTS },
  achieved: Object.fromEntries(
    Object.entries(MOCK_SCORES).map(([key, sheet]) => [key, [...(sheet.detail.achievedObjectives ?? [])]]),
  ),
  hintUsages: {},
  eventSeq: 500,
  users: initialUsers,
  passwords: Object.fromEntries(MOCK_ROLE_ACCOUNTS.map((account) => [account.username, account.password])),
};

// ---------------------------------------------------------------------------
// 会话
// ---------------------------------------------------------------------------

export function saveMockUser(user: User) {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function loadMockUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export function clearMockUser() {
  localStorage.removeItem(USER_KEY);
}

export function mockLogin(username: string, password: string): { token: Record<string, unknown>; user: User; grants: string[] } {
  const record = state.users.find((item) => item.username === username.trim());
  if (!record || state.passwords[record.username] !== password) {
    throw new MockError("HYSL-AUTH-2001", "用户名或口令不正确（mock 适配层）", 401);
  }
  if (record.status !== "active") {
    throw new MockError("HYSL-AUTH-2003", "账号已被禁用，请联系靶场管理员", 403);
  }
  const user: User = {
    id: record.id,
    username: record.username,
    displayName: record.displayName,
    role: record.role,
    roleLabel: record.roleLabel,
    status: record.status,
    lastLoginAt: new Date().toISOString(),
  };
  record.lastLoginAt = user.lastLoginAt;
  saveMockUser(user);
  return {
    token: {
      accessToken: `mock-access.${record.username}.${Date.now()}`,
      refreshToken: `mock-refresh.${record.username}.${Date.now()}`,
      expiresIn: 1800,
    },
    user,
    grants: ROLE_GRANTS[record.role],
  };
}

function currentUser(): User {
  const user = loadMockUser();
  if (!user) throw new MockError("HYSL-AUTH-2001", "登录状态已失效（mock 适配层）", 401);
  return user;
}

function can(permission: string): boolean {
  const user = loadMockUser();
  return user ? ROLE_GRANTS[user.role].includes(permission) : false;
}

function requireUserManage() {
  if (!can("user:manage")) throw new MockError("HYSL-AUTH-2004", "当前角色无用户管理权限", 403);
}

function activeAdminCount(excludeId?: string): number {
  return state.users.filter((item) => item.role === "admin" && item.status === "active" && item.id !== excludeId).length;
}

// ---------------------------------------------------------------------------
// 评分重算（与 architecture.md 的口径一致）
// ---------------------------------------------------------------------------

const DEPTH_COEFF: Record<string, number> = { L1: 1, L2: 1.2, L3: 1.5, L4: 2 };
const round2 = (value: number) => Math.round(value * 100) / 100;
// 与后端 instance.HintPenaltyPerUse 一致：每条提示扣 2 分。
const HINT_PENALTY_PER_USE = 2;

function recomputeScore(instanceId: string): ScoreSheet | undefined {
  const instance = state.instances.find((item) => item.id === instanceId);
  const manifest = instance ? MOCK_MANIFESTS[instance.sceneKey] : undefined;
  if (!instance || !manifest) return undefined;

  const achieved = new Set(state.achieved[instanceId] ?? []);
  const objectives = manifest.objectives.map((item) => ({ ...item, achieved: achieved.has(item.key) }));
  const levelScore = objectives.filter((item) => item.achieved).reduce((sum, item) => sum + item.points, 0);
  const coefficient = DEPTH_COEFF[manifest.depth] ?? 1;
  const achievedSkills = new Set<string>();
  objectives.filter((item) => item.achieved).forEach((item) => item.skillPoints.forEach((skill) => achievedSkills.add(skill)));
  const declared = new Set(manifest.skillPoints);
  const hit = [...achievedSkills].filter((skill) => declared.has(skill)).length;
  const ratio = declared.size ? hit / declared.size : 0;
  const skillCoverage = round2(ratio * 20);

  const events = state.events[instanceId] ?? [];
  const channels = new Set(events.map((item) => item.channel));
  const density = Math.min(1, events.length / 40);
  const channelScore = channels.size === 0 ? 0 : channels.size === 1 ? 0.5 : 1;
  const startedAt = instance.startedAt ? new Date(instance.startedAt).getTime() : Date.now();
  const elapsed = Math.max(0, Date.now() - startedAt);
  const timeliness = elapsed <= 90 * 60_000 ? 1 : elapsed <= 4 * 3600_000 ? 0.5 : 0;
  const computedProcess = round2(10 * (density * 0.5 + channelScore * 0.3 + timeliness * 0.2));
  const previous = state.scores[instanceId];
  // 过程分在演练结束时固化；后续提交关卡或复核报告不应改写。
  const processScore = previous?.processScore ?? computedProcess;

  const report = state.reports[instanceId];
  const reviewScore = report?.reviewScore;
  const reportScore = reviewScore == null ? 0 : round2((Math.min(100, Math.max(0, reviewScore)) / 100) * 20);
  // 扣分由违规与提示两部分组成，均按服务端口径重算，避免重复扣减。
  const prohibitedViolations = previous?.detail?.prohibitedViolations ?? 0;
  const hintUsages = state.hintUsages[instanceId] ?? [];
  const hintPenalty = round2(hintUsages.length * HINT_PENALTY_PER_USE);
  const deductions = round2(prohibitedViolations * 2 + hintPenalty);

  const total = round2(Math.max(0, levelScore * coefficient + skillCoverage - deductions + processScore + reportScore));
  const sheet: ScoreSheet = {
    id: previous?.id ?? `score-${instanceId}`,
    instanceId,
    actorId: instance.ownerId ?? "user-trainee1",
    depth: manifest.depth,
    levelScore,
    depthCoefficient: coefficient,
    skillCoverage,
    deductions,
    processScore,
    reportScore,
    total,
    detail: {
      formula: "关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分",
      depth: manifest.depth,
      achievedObjectives: objectives.filter((item) => item.achieved).map((item) => item.key),
      coveredSkillPoints: [...achievedSkills].sort(),
      declaredSkillPoints: manifest.skillPoints,
      skillCoverageRatio: Math.round(ratio * 10000) / 10000,
      processEvents: events.length,
      processChannels: [...channels],
      prohibitedViolations: previous?.detail?.prohibitedViolations ?? 0,
      hintUsages: hintUsages.length,
      hintPenalty,
      reportReviewed: reviewScore != null,
    },
    sealedAt: previous?.sealedAt ?? null,
    computedAt: new Date().toISOString(),
  };
  state.scores[instanceId] = sheet;
  return sheet;
}

// ---------------------------------------------------------------------------
// 实时事件（mock）
// ---------------------------------------------------------------------------

export type MockEvent = { type: string; topic: string; at: string; data?: Record<string, unknown> };

const listeners = new Set<(event: MockEvent) => void>();
const recentEvents: MockEvent[] = [
  { type: "instance.running", topic: "instances", at: new Date(Date.now() - 32 * 60_000).toISOString(), data: { sceneKey: "demo-web-rce" } },
  { type: "terminal.opened", topic: "terminal", at: new Date(Date.now() - 30 * 60_000).toISOString(), data: { channel: "browser_terminal" } },
  { type: "instance.flag_submitted", topic: "instances", at: new Date(Date.now() - 20 * 60_000).toISOString(), data: { objective: "flag-rce", correct: true } },
  { type: "jumpbox.opened", topic: "terminal", at: new Date(Date.now() - 16 * 60_000).toISOString(), data: { channel: "jumpbox" } },
];

export function recentMockEvents(): MockEvent[] {
  return [...recentEvents];
}

export function emitMockEvent(event: MockEvent) {
  recentEvents.unshift(event);
  if (recentEvents.length > 40) recentEvents.length = 40;
  listeners.forEach((listener) => listener(event));
}

export function subscribeMockEvents(listener: (event: MockEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function appendEvent(instanceId: string, channel: ProcessEvent["channel"], kind: string, payload: Record<string, unknown>) {
  const list = state.events[instanceId] ?? [];
  state.eventSeq += 1;
  list.push({
    id: state.eventSeq,
    instanceId,
    actorId: loadMockUser()?.id ?? "user-trainee1",
    channel,
    kind,
    payload,
    occurredAt: new Date().toISOString(),
  });
  state.events[instanceId] = list;
}

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

type Body = Record<string, unknown> | undefined;
type Ctx = { method: string; path: string; query: URLSearchParams; body: Body };
type Handler = (ctx: Ctx) => unknown;
type Route = { method: string; pattern: RegExp; handler: Handler };

const routes: Route[] = [];

function route(method: string, pattern: RegExp, handler: Handler) {
  routes.push({ method, pattern, handler });
}

const publicSceneList = () => {
  const published = MOCK_SCENES.filter((item) => item.status === "published" || item.status === "gray");
  const domains = MOCK_PORTAL.domains;
  const types = MOCK_PORTAL.types;
  const depths = MOCK_PORTAL.depths;
  const byDomain: Record<string, number> = {};
  const byType: Record<string, number> = {};
  const byDepth: Record<string, number> = {};
  const scenes = published.map((item, index) => {
    byDomain[item.knowledgeDomain] = (byDomain[item.knowledgeDomain] ?? 0) + 1;
    byType[item.type] = (byType[item.type] ?? 0) + 1;
    byDepth[item.depth] = (byDepth[item.depth] ?? 0) + 1;
    return {
      id: `SCN-${String(index + 1).padStart(3, "0")}`,
      title: `${domains[item.knowledgeDomain] ?? item.knowledgeDomain} · ${types[item.type] ?? item.type}`,
      type: item.type,
      typeLabel: types[item.type] ?? item.type,
      domain: item.knowledgeDomain,
      domainLabel: domains[item.knowledgeDomain] ?? item.knowledgeDomain,
      depth: item.depth,
      depthLabel: depths[item.depth] ?? item.depth,
      summary: item.summary,
    };
  });
  return {
    total: scenes.length,
    scenes,
    byDomain,
    byType,
    byDepth,
    domains,
    depths,
    types,
    desensitized: true,
    note: "公开目录仅展示知识域与难度分布，不暴露靶标、镜像与攻击路径。",
  };
};

route("GET", /^\/api\/v1\/public\/portal$/, () => MOCK_PORTAL);

// 版本记录：按场景当前状态推导 live / deprecated / 待上架三条记录，供靶场管理与工作室演示生命周期。
function shiftSemver(semver: string, delta: number): string {
  const [major, minor, patch] = semver.split(".").map((part) => Number(part) || 0);
  if (delta === 0) return `${major}.${minor}.${patch}`;
  if (delta > 0) return `${major}.${minor}.${patch + delta}`;
  if (patch > 0) return `${major}.${minor}.${patch - 1}`;
  if (minor > 0) return `${major}.${minor - 1}.0`;
  return `${Math.max(0, major - 1)}.0.0`;
}

function mockVersions(scene: SceneRow) {
  const current = scene.liveSemver ?? scene.graySemver ?? "1.0.0";
  const uploadedAt = new Date(Date.now() - 8 * 24 * 3600_000).toISOString();
  const list: Array<{
    id: string;
    semver: string;
    state: string;
    grayPercent: number;
    sha256: string;
    size: number;
    uploadedAt: string;
    publishedAt?: string | null;
  }> = [];

  if (scene.liveSemver) {
    list.push({
      id: `${scene.key}-${scene.liveSemver}`,
      semver: scene.liveSemver,
      state: "published",
      grayPercent: 0,
      sha256: "9f2c5ab41d7a8e6c0b31fe94a5d2c7b8e6f01a3d5c9b2e4f7a8d0c1b3e5f7a9d",
      size: 184_320,
      uploadedAt,
      publishedAt: new Date(Date.now() - 5 * 24 * 3600_000).toISOString(),
    });
    list.push({
      id: `${scene.key}-${shiftSemver(scene.liveSemver, -1)}`,
      semver: shiftSemver(scene.liveSemver, -1),
      state: "deprecated",
      grayPercent: 0,
      sha256: "4a1c9e7b3d5f0a2c8e6b4d7f9a1c3e5b7d9f1a3c5e7b9d1f3a5c7e9b0d2f4a6c",
      size: 176_128,
      uploadedAt: new Date(Date.now() - 30 * 24 * 3600_000).toISOString(),
      publishedAt: new Date(Date.now() - 26 * 24 * 3600_000).toISOString(),
    });
  }

  if (scene.graySemver) {
    list.unshift({
      id: `${scene.key}-${scene.graySemver}-gray`,
      semver: scene.graySemver,
      state: "gray",
      grayPercent: scene.grayPercent ?? 20,
      sha256: "3b7d1f0a9c2e4b6d8f0a1c3e5b7d9f1a2c4e6b8d0f2a4c6e8b0d1f3a5c7e9b0d",
      size: 188_416,
      uploadedAt: new Date(Date.now() - 2 * 24 * 3600_000).toISOString(),
    });
  }

  list.push({
    id: `${scene.key}-${shiftSemver(current, 1)}`,
    semver: shiftSemver(current, 1),
    state: "uploaded",
    grayPercent: 0,
    sha256: "7c4a2e8b1d3f5a9c0e6b4d2f8a1c3e5b7d9f1a3c5e7b9d0f2a4c6e8b1d3f5a9d",
    size: 192_512,
    uploadedAt: new Date(Date.now() - 6 * 3600_000).toISOString(),
  });

  return list;
}

route("GET", /^\/api\/v1\/public\/scenes$/, () => publicSceneList());
route("GET", /^\/api\/v1\/public\/stats$/, () => ({
  publishedScenes: MOCK_SCENES.filter((item) => item.status === "published").length,
  runningInstances: state.instances.filter((item) => item.status === "running").length,
  activeExercises: state.exercises.filter((item) => item.status === "active").length,
  generatedAt: new Date().toISOString(),
}));

route("POST", /^\/api\/v1\/auth\/login$/, ({ body }) => {
  const username = String(body?.username ?? "");
  const password = String(body?.password ?? "");
  return mockLogin(username, password);
});

route("POST", /^\/api\/v1\/auth\/refresh$/, () => {
  const user = currentUser();
  return {
    token: {
      accessToken: `mock-access.${user.username}.${Date.now()}`,
      refreshToken: `mock-refresh.${user.username}.${Date.now()}`,
      expiresIn: 1800,
    },
  };
});

route("POST", /^\/api\/v1\/auth\/logout$/, () => {
  clearMockUser();
  return { message: "已退出登录" };
});

route("GET", /^\/api\/v1\/auth\/me$/, () => {
  const user = currentUser();
  return { user, grants: ROLE_GRANTS[user.role] };
});

route("GET", /^\/api\/v1\/dict\/scenes$/, () => ({
  domains: MOCK_PORTAL.domains,
  depths: MOCK_PORTAL.depths,
  types: MOCK_PORTAL.types,
  roleLabels: Object.fromEntries(ROLE_ORDER.map((role) => [role, ROLE_LABELS[role]])),
}));

route("GET", /^\/api\/v1\/dict\/participants$/, () => {
  if (!can("exercise:manage")) throw new MockError("HYSL-AUTH-2004", "当前角色无演练管理权限", 403);
  const users = state.users
    .filter((user) => user.status === "active" && ["trainee", "commander", "observer"].includes(user.role))
    .map((user) => ({
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      roleLabel: ROLE_LABELS[user.role],
    }));
  return { users, total: users.length };
});

route("GET", /^\/api\/v1\/users$/, () => {
  requireUserManage();
  return {
    users: state.users.map((item) => ({ ...item })),
    total: state.users.length,
    roleLabels: Object.fromEntries(ROLE_ORDER.map((role) => [role, ROLE_LABELS[role]])),
  };
});

route("POST", /^\/api\/v1\/users$/, ({ body }) => {
  requireUserManage();
  const username = String(body?.username ?? "").trim().toLowerCase();
  const displayName = String(body?.displayName ?? "").trim();
  const role = String(body?.role ?? "") as Role;
  const password = String(body?.password ?? "");
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    throw new MockError("HYSL-VAL-1002", "用户名需为 3–32 位小写字母、数字或 . _ -，且以字母数字开头", 400);
  }
  if (!displayName) throw new MockError("HYSL-VAL-1002", "请填写姓名", 400);
  if (!ROLE_ORDER.includes(role)) throw new MockError("HYSL-VAL-1002", "角色不合法", 400);
  if (password.length < 10) throw new MockError("HYSL-VAL-1002", "初始口令至少 10 位", 400);
  if (state.users.some((item) => item.username === username)) {
    throw new MockError("HYSL-USER-4002", `用户名 ${username} 已存在`, 409);
  }
  const record: MockUserRecord = {
    id: `user-${username}`,
    username,
    displayName,
    role,
    roleLabel: ROLE_LABELS[role],
    status: "active",
    createdAt: new Date().toISOString(),
  };
  state.users.push(record);
  state.passwords[username] = password;
  // 与后端一致：创建成功直接返回扁平用户视图，仅自动生成口令时附带 password。
  return { ...record, generated: false };
});

route("PATCH", /^\/api\/v1\/users\/([^/]+)\/role$/, ({ path, body }) => {
  requireUserManage();
  const id = path.split("/")[4];
  const record = state.users.find((item) => item.id === id);
  if (!record) throw new MockError("HYSL-USER-4001", "用户不存在", 404);
  const role = String(body?.role ?? "") as Role;
  if (!ROLE_ORDER.includes(role)) throw new MockError("HYSL-VAL-1002", "角色不合法", 400);
  if (record.username === loadMockUser()?.username && role !== record.role) {
    throw new MockError("HYSL-USER-4003", "不能修改当前登录账号的角色", 409);
  }
  if (record.role === "admin" && role !== "admin" && activeAdminCount(record.id) === 0) {
    throw new MockError("HYSL-USER-4004", "至少需要保留一个启用中的管理员", 409);
  }
  record.role = role;
  record.roleLabel = ROLE_LABELS[role];
  return { user: { ...record } };
});

route("POST", /^\/api\/v1\/users\/([^/]+)\/password$/, ({ path, body }) => {
  requireUserManage();
  const id = path.split("/")[4];
  const record = state.users.find((item) => item.id === id);
  if (!record) throw new MockError("HYSL-USER-4001", "用户不存在", 404);
  const password = String(body?.password ?? "");
  if (password.length < 10) throw new MockError("HYSL-VAL-1002", "新口令至少 10 位", 400);
  state.passwords[record.username] = password;
  return { user: { ...record } };
});

route("PATCH", /^\/api\/v1\/users\/([^/]+)\/status$/, ({ path, body }) => {
  requireUserManage();
  const id = path.split("/")[4];
  const record = state.users.find((item) => item.id === id);
  if (!record) throw new MockError("HYSL-USER-4001", "用户不存在", 404);
  const status = String(body?.status ?? "");
  if (status !== "active" && status !== "disabled") {
    throw new MockError("HYSL-VAL-1002", "状态仅支持 active / disabled", 400);
  }
  if (record.username === loadMockUser()?.username && status === "disabled") {
    throw new MockError("HYSL-USER-4003", "不能禁用当前登录账号", 409);
  }
  if (record.role === "admin" && status === "disabled" && activeAdminCount(record.id) === 0) {
    throw new MockError("HYSL-USER-4004", "至少需要保留一个启用中的管理员", 409);
  }
  record.status = status;
  return { user: { ...record } };
});

route("GET", /^\/api\/v1\/scenes$/, () => ({
  scenes: MOCK_SCENES,
  total: MOCK_SCENES.length,
  registryLoadedAt: new Date(Date.now() - 60_000).toISOString(),
}));

route("POST", /^\/api\/v1\/scenes\/packages$/, () => ({
  sceneKey: "demo-web-rce",
  versionId: `demo-web-rce-${Date.now()}`,
  semver: "1.0.1",
  sha256: "9f2c5ab41d7a8e6c0b31fe94a5d2c7b8e6f01a3d5c9b2e4f7a8d0c1b3e5f7a9d",
  size: 184_320,
  state: "uploaded",
  objectives: 2,
  targets: 2,
}));

route("POST", /^\/api\/v1\/scenes\/versions\/([^/]+)\/(trial|gray|publish|deprecate)$/, ({ path }) => {
  const segments = path.split("/");
  const versionId = segments[5];
  const action = segments[6];
  const stateMap: Record<string, string> = { trial: "trial", gray: "gray", publish: "published", deprecate: "deprecated", rollback: "published" };
  return { versionId, state: stateMap[action] ?? "uploaded", grayPercent: action === "gray" ? 20 : 0, registryScenes: MOCK_SCENES.length };
});

route("POST", /^\/api\/v1\/scenes\/([^/]+)\/offline$/, ({ path }) => ({
  sceneKey: decodeURIComponent(path.split("/")[4] ?? ""),
  status: "offline",
}));

route("GET", /^\/api\/v1\/scenes\/([^/]+)$/, ({ path }) => {
  const key = decodeURIComponent(path.split("/").pop() ?? "");
  const scene = MOCK_SCENES.find((item) => item.key === key);
  if (!scene) throw new MockError("HYSL-SCENE-4001", `场景 ${key} 不存在`, 404);
  return {
    scene: {
      key: scene.key,
      name: scene.name,
      type: scene.type,
      knowledgeDomain: scene.knowledgeDomain,
      depth: scene.depth,
      summary: scene.summary,
      skillPoints: scene.skillPoints,
      status: scene.status,
      currentVersion: scene.liveSemver ?? scene.graySemver ?? null,
      updatedAt: scene.updatedAt,
    },
    manifest: scene.manifest,
    versions: mockVersions(scene),
  };
});

route("GET", /^\/api\/v1\/authorizations$/, () => ({
  authorizations: state.authorizations,
  total: state.authorizations.length,
}));

route("GET", /^\/api\/v1\/authorizations\/([^/]+)$/, ({ path }) => {
  const id = path.split("/").pop();
  const item = state.authorizations.find((entry) => entry.id === id || entry.code === id);
  if (!item) throw new MockError("HYSL-AUTHZ-3001", "授权书不存在", 404);
  return { authorization: item };
});

route("POST", /^\/api\/v1\/authorizations$/, ({ body }) => {
  if (!can("authz:create")) throw new MockError("HYSL-AUTH-2004", "当前角色无授权书创建权限", 403);
  const creator = currentUser();
  const participants = (body?.participants as string[]) ?? [];
  if (creator?.username && !participants.includes(creator.username)) participants.push(creator.username);
  const item: Authorization = {
    id: `authz-${Date.now()}`,
    code: `AUTHZ-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${String(state.authorizations.length + 1).padStart(4, "0")}`,
    title: String(body?.title ?? "演练授权书"),
    targetCidrs: (body?.targetCidrs as string[]) ?? [],
    windowStart: String(body?.windowStart ?? new Date().toISOString()),
    windowEnd: String(body?.windowEnd ?? new Date().toISOString()),
    participants,
    prohibitedActions: (body?.prohibitedActions as string[]) ?? [],
    status: "draft",
    effective: false,
    createdAt: new Date().toISOString(),
  };
  state.authorizations.unshift(item);
  return { authorization: item };
});

route("POST", /^\/api\/v1\/authorizations\/([^/]+)\/sign$/, ({ path, body }) => {
  if (!can("authz:sign")) throw new MockError("HYSL-AUTH-2004", "当前角色无授权签署权限", 403);
  const id = path.split("/")[4];
  const item = state.authorizations.find((entry) => entry.id === id);
  if (!item) throw new MockError("HYSL-AUTHZ-3001", "授权书不存在", 404);
  if (!body?.confirmed) throw new MockError("HYSL-VAL-1002", "必须确认已获得授权方书面授权");
  item.status = "signed";
  item.signerName = String(body?.signerName ?? "");
  item.signerOrg = String(body?.signerOrg ?? "");
  item.signatureHash = `mock-${Date.now().toString(16)}`;
  item.signedAt = new Date().toISOString();
  item.effective = new Date(item.windowStart) <= new Date() && new Date() < new Date(item.windowEnd);
  return { authorization: item };
});

route("POST", /^\/api\/v1\/authorizations\/([^/]+)\/revoke$/, ({ path }) => {
  if (!can("authz:sign")) throw new MockError("HYSL-AUTH-2004", "当前角色无授权签署权限", 403);
  const id = path.split("/")[4];
  const item = state.authorizations.find((entry) => entry.id === id);
  if (!item) throw new MockError("HYSL-AUTHZ-3001", "授权书不存在", 404);
  item.status = "revoked";
  item.effective = false;
  return { authorizationId: item.id, status: "revoked" };
});

route("GET", /^\/api\/v1\/exercises$/, () => ({
  exercises: state.exercises.map((item) => ({
    ...item,
    instanceCount: state.instances.filter((instance) => instance.exerciseId === item.id).length,
  })),
  total: state.exercises.length,
}));

route("GET", /^\/api\/v1\/exercises\/([^/]+)$/, ({ path }) => {
  const id = path.split("/").pop();
  const item = state.exercises.find((entry) => entry.id === id);
  if (!item) throw new MockError("HYSL-EXER-6001", "演练不存在", 404);
  return {
    exercise: {
      ...item,
      instanceCount: state.instances.filter((instance) => instance.exerciseId === item.id).length,
    },
    authorization: state.authorizations.find((entry) => entry.id === item.authorizationId),
  };
});

route("POST", /^\/api\/v1\/exercises$/, ({ body }) => {
  if (!can("exercise:manage")) throw new MockError("HYSL-AUTH-2004", "当前角色无演练管理权限", 403);
  const sceneKey = String(body?.sceneKey ?? "");
  if (!sceneKey || !MOCK_MANIFESTS[sceneKey]) {
    throw new MockError("HYSL-VAL-1002", "必须选择一个已上架场景", 400);
  }
  const authorizationId = String(body?.authorizationId ?? "");
  const authz = state.authorizations.find((entry) => entry.id === authorizationId);
  if (!authz || authz.status !== "signed") {
    throw new MockError("HYSL-AUTHZ-3001", "授权书未签署，无法创建演练", 403);
  }
  const startAt = String(body?.startAt ?? "");
  const endAt = String(body?.endAt ?? "");
  if (new Date(startAt) < new Date(authz.windowStart) || new Date(endAt) > new Date(authz.windowEnd)) {
    throw new MockError("HYSL-AUTHZ-3002", "演练时间窗必须落在授权时间窗内", 400);
  }
  const item: Exercise = {
    id: `exercise-${Date.now()}`,
    code: String(body?.code ?? "EX-NEW"),
    name: String(body?.name ?? "新建演练"),
    sceneKey,
    status: "draft",
    startAt,
    endAt,
    authorizationId,
    instanceCount: 0,
  };
  state.exercises.unshift(item);
  return { exercise: item };
});

route("POST", /^\/api\/v1\/exercises\/([^/]+)\/activate$/, ({ path }) => {
  if (!can("exercise:manage")) throw new MockError("HYSL-AUTH-2004", "当前角色无演练管理权限", 403);
  const id = path.split("/")[4];
  const item = state.exercises.find((entry) => entry.id === id);
  if (!item) throw new MockError("HYSL-EXER-6001", "演练不存在", 404);
  item.status = "active";
  item.activatedAt = new Date().toISOString();
  emitMockEvent({ type: "exercise.activated", topic: "instances", at: new Date().toISOString(), data: { code: item.code } });
  return { exercise: item };
});

route("POST", /^\/api\/v1\/exercises\/([^/]+)\/close$/, ({ path }) => {
  const id = path.split("/")[4];
  const item = state.exercises.find((entry) => entry.id === id);
  if (!item) throw new MockError("HYSL-EXER-6001", "演练不存在", 404);
  item.status = "closed";
  return { exercise: item };
});

route("POST", /^\/api\/v1\/exercises\/([^/]+)\/scores\/seal$/, ({ path }) => {
  const id = path.split("/")[4];
  let sealed = 0;
  Object.values(state.scores).forEach((sheet) => {
    if (sheet && sheet.instanceId) {
      const instance = state.instances.find((item) => item.id === sheet.instanceId);
      if (instance?.exerciseId === id && !sheet.sealedAt) {
        sheet.sealedAt = new Date().toISOString();
        sealed += 1;
      }
    }
  });
  return { exerciseId: id, sealed };
});

route("GET", /^\/api\/v1\/instances$/, ({ query }) => {
  const exerciseId = query.get("exerciseId");
  const items = state.instances.filter((item) => (exerciseId ? item.exerciseId === exerciseId : true));
  return { instances: items, total: items.length };
});

route("POST", /^\/api\/v1\/instances$/, ({ body }) => {
  if (!can("instance:create")) throw new MockError("HYSL-AUTH-2004", "当前角色无实例创建权限", 403);
  const exercise = state.exercises.find((entry) => entry.id === String(body?.exerciseId ?? ""));
  if (!exercise) throw new MockError("HYSL-EXER-6001", "演练不存在", 404);
  if (exercise.status !== "active") throw new MockError("HYSL-EXER-6003", "演练未激活，无法开局", 409);
  const authz = state.authorizations.find((entry) => entry.id === exercise.authorizationId);
  if (!authz || authz.status !== "signed" || !authz.effective) {
    throw new MockError("HYSL-AUTHZ-3001", "授权书未签署或不在有效时间窗内", 403);
  }
  const sceneKey = String(body?.sceneKey ?? "");
  const manifest = MOCK_MANIFESTS[sceneKey];
  if (!manifest) throw new MockError("HYSL-VAL-1002", `场景 ${sceneKey} 未上架`, 400);

  const user = currentUser();
  const id = `inst-${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 6)}`;
  const instance: Instance = {
    id,
    exerciseId: exercise.id,
    sceneKey,
    targetKey: manifest.targets[0]?.key ?? "edge-web",
    ownerId: user.id,
    status: "running",
    accessUrl: `http://${manifest.targets[0]?.network.split("/")[0] ?? "10.60.10.0"}:18080`,
    terminalPath: `/ws/v1/terminal/${id}`,
    expiresAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
    createdAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
  };
  state.instances.unshift(instance);
  state.achieved[id] = [];
  appendEvent(id, "browser_terminal", "terminal.open", { cols: 120, rows: 32 });
  emitMockEvent({ type: "instance.running", topic: "instances", at: new Date().toISOString(), data: { instanceId: id, sceneKey } });
  return { instance };
});

route("GET", /^\/api\/v1\/instances\/([^/]+)$/, ({ path }) => {
  const id = path.split("/")[4];
  const item = state.instances.find((entry) => entry.id === id);
  if (!item) throw new MockError("HYSL-INST-5001", "实例不存在", 404);
  return { instance: item };
});

route("POST", /^\/api\/v1\/instances\/([^/]+)\/stop$/, ({ path }) => {
  const id = path.split("/")[4];
  const item = state.instances.find((entry) => entry.id === id);
  if (!item) throw new MockError("HYSL-INST-5001", "实例不存在", 404);
  item.status = "stopped";
  item.stoppedAt = new Date().toISOString();
  appendEvent(id, "browser_terminal", "terminal.close", { reason: "队员停止实例" });
  emitMockEvent({ type: "instance.stopped", topic: "instances", at: new Date().toISOString(), data: { instanceId: id } });
  return { instance: item };
});

route("POST", /^\/api\/v1\/instances\/([^/]+)\/destroy$/, ({ path }) => {
  const id = path.split("/")[4];
  const item = state.instances.find((entry) => entry.id === id);
  if (!item) throw new MockError("HYSL-INST-5001", "实例不存在", 404);
  item.status = "destroyed";
  item.destroyedAt = new Date().toISOString();
  appendEvent(id, "browser_terminal", "instance.destroy", { reason: "队员主动销毁" });
  emitMockEvent({ type: "instance.destroyed", topic: "instances", at: new Date().toISOString(), data: { instanceId: id } });
  return { instance: item };
});

route("POST", /^\/api\/v1\/instances\/([^/]+)\/flags$/, ({ path, body }) => {
  if (!can("instance:create") && !can("instance:manage:all")) throw new MockError("HYSL-AUTH-2004", "当前角色无关卡提交权限", 403);
  const id = path.split("/")[4];
  const instance = state.instances.find((entry) => entry.id === id);
  if (!instance) throw new MockError("HYSL-INST-5001", "实例不存在", 404);
  if (instance.status !== "running") throw new MockError("HYSL-INST-5002", "实例未运行，无法提交关卡", 409);
  const objectiveKey = String(body?.objective ?? "");
  const manifest = MOCK_MANIFESTS[instance.sceneKey];
  const objective = manifest?.objectives.find((entry) => entry.key === objectiveKey);
  if (!objective) throw new MockError("HYSL-INST-5001", `关卡 ${objectiveKey} 不存在`, 404);
  const expected = MOCK_FLAGS[instance.sceneKey]?.[objectiveKey];
  const correct = String(body?.value ?? "").trim() === expected;
  const achieved = state.achieved[id] ?? [];
  const repeated = achieved.includes(objectiveKey);
  if (correct && !repeated) {
    achieved.push(objectiveKey);
    state.achieved[id] = achieved;
  }
  appendEvent(id, "browser_terminal", "flag.submit", { objective: objectiveKey, correct });
  emitMockEvent({
    type: "instance.flag_submitted",
    topic: "instances",
    at: new Date().toISOString(),
    data: { instanceId: id, objective: objectiveKey, correct },
  });
  const sheet = recomputeScore(id);
  return {
    correct,
    objectiveId: objective.key,
    points: objective.points,
    repeated,
    total: sheet?.total ?? 0,
  };
});

route("GET", /^\/api\/v1\/instances\/([^/]+)\/score$/, ({ path }) => {
  const id = path.split("/")[4];
  const sheet = state.scores[id];
  return sheet ? { score: sheet } : { score: null, hint: "尚无评分，提交关卡或报告后自动生成" };
});

route("GET", /^\/api\/v1\/instances\/([^/]+)\/process$/, ({ path }) => {
  const id = path.split("/")[4];
  const events = (state.events[id] ?? []).slice().sort((a, b) => a.id - b.id);
  return { events, total: events.length };
});

route("GET", /^\/api\/v1\/exercises\/([^/]+)\/preflight$/, ({ path, query }) => {
  const id = path.split("/")[4];
  const exercise = state.exercises.find((entry) => entry.id === id);
  if (!exercise) throw new MockError("HYSL-EXER-6001", "演练不存在", 404);
  const sceneKey = query.get("sceneKey") ?? "";
  const scene = MOCK_SCENES.find((entry) => entry.key === sceneKey);
  const manifest = MOCK_MANIFESTS[sceneKey];
  const authz = state.authorizations.find((entry) => entry.id === exercise.authorizationId);
  const checks = [
    { key: "exercise", label: "演练状态", passed: exercise.status === "active", detail: exercise.status === "active" ? `${exercise.code} 已激活` : "演练未激活" },
    { key: "authz", label: "授权书", passed: Boolean(authz?.status === "signed" && authz.effective), detail: authz ? `${authz.code} · ${authz.status}` : "未绑定授权书" },
    { key: "scene", label: "场景状态", passed: scene?.status === "published", detail: scene ? `${scene.name} · ${scene.status}` : "场景未上架" },
    { key: "targets", label: "目标网段", passed: Boolean(manifest?.targets.length), detail: manifest?.targets.map((item) => item.network).join("、") || "未声明目标网段" },
  ];
  return {
    preflight: {
      exerciseId: id,
      sceneKey,
      passed: checks.every((item) => item.passed),
      checks,
      targets: manifest?.targets.map((item) => item.network) ?? [],
    },
  };
});

route("POST", /^\/api\/v1\/instances\/([^/]+)\/start$/, ({ path }) => {
  const id = path.split("/")[4];
  const item = state.instances.find((entry) => entry.id === id);
  if (!item) throw new MockError("HYSL-INST-5001", "实例不存在", 404);
  item.status = "running";
  item.startedAt = new Date().toISOString();
  item.stoppedAt = null;
  appendEvent(id, "browser_terminal", "terminal.open", { reason: "实例重新启动" });
  emitMockEvent({ type: "instance.running", topic: "instances", at: new Date().toISOString(), data: { instanceId: id } });
  return { instance: item };
});

function mockHintTexts(objective: SceneObjective): string[] {
  const skills = objective.skillPoints.join("、");
  if (skills) {
    return [`提示：本关「${objective.name}」考察 ${skills}。先确认授权靶标入口与可利用输入点，结合回显逐步验证，操作不要越出授权网段。`];
  }
  return [`提示：本关「${objective.name}」。先确认授权靶标入口与可利用输入点，结合回显逐步验证，操作不要越出授权网段。`];
}

function mockHintState(instanceId: string, objective: SceneObjective) {
  const usages = (state.hintUsages[instanceId] ?? []).filter((item) => item.objective === objective.key);
  const hints = mockHintTexts(objective).map((text, index) => {
    const usage = usages.find((item) => item.index === index);
    return {
      index,
      level: index + 1,
      title: `提示 ${index + 1}`,
      text,
      penalty: HINT_PENALTY_PER_USE,
      used: Boolean(usage),
      usedAt: usage?.usedAt ?? null,
    };
  });
  const used = hints.filter((item) => item.used).length;
  return {
    objective: objective.key,
    objectiveName: objective.name,
    hints,
    hint: hints.find((item) => !item.used) ?? null,
    used,
    totalPenalty: round2(used * HINT_PENALTY_PER_USE),
  };
}

route("GET", /^\/api\/v1\/instances\/([^/]+)\/hints$/, ({ path }) => {
  const id = path.split("/")[4];
  const instance = state.instances.find((item) => item.id === id);
  if (!instance) throw new MockError("HYSL-INST-5001", "实例不存在", 404);
  const viewer = currentUser();
  if (instance.ownerId !== viewer.id && !can("instance:manage:all")) {
    throw new MockError("HYSL-AUTH-2004", "当前角色无权查看该实例提示", 403);
  }
  if (instance.status !== "running") {
    throw new MockError("HYSL-INST-5002", `实例状态为 ${instance.status}，提示不可用`, 409);
  }
  const objectives = MOCK_MANIFESTS[instance.sceneKey]?.objectives ?? [];
  const states = objectives.map((objective) => mockHintState(id, objective));
  return { objectives: states, total: states.length };
});

route("POST", /^\/api\/v1\/instances\/([^/]+)\/hints$/, ({ path, body }) => {
  const id = path.split("/")[4];
  const instance = state.instances.find((item) => item.id === id);
  if (!instance) throw new MockError("HYSL-INST-5001", "实例不存在", 404);
  const viewer = currentUser();
  if (instance.ownerId !== viewer.id) {
    throw new MockError("HYSL-AUTH-2004", "仅实例所有者可使用提示", 403);
  }
  if (instance.status !== "running") {
    throw new MockError("HYSL-INST-5002", `实例状态为 ${instance.status}，提示不可用`, 409);
  }
  const objectiveKey = String(body?.objective ?? "").trim();
  const objective = (MOCK_MANIFESTS[instance.sceneKey]?.objectives ?? []).find((item) => item.key === objectiveKey);
  if (!objective) throw new MockError("HYSL-INST-5001", `关卡 ${objectiveKey} 不存在`, 404);
  const texts = mockHintTexts(objective);
  const existing = (state.hintUsages[id] ?? []).filter((item) => item.objective === objectiveKey);
  const rawIndex = body?.index ?? body?.hintIndex;
  let chosen = typeof rawIndex === "number" ? rawIndex : texts.findIndex((_, index) => !existing.some((item) => item.index === index));
  if (chosen < 0) throw new MockError("HYSL-VAL-1002", `关卡 ${objectiveKey} 的提示已全部使用`, 400);
  if (chosen >= texts.length) throw new MockError("HYSL-VAL-1002", `提示序号必须在 0-${texts.length - 1} 之间`, 400);

  let created = false;
  if (!existing.some((item) => item.index === chosen)) {
    const usage = { objective: objectiveKey, index: chosen, usedAt: new Date().toISOString() };
    state.hintUsages[id] = [...(state.hintUsages[id] ?? []), usage];
    created = true;
    appendEvent(id, "browser_terminal", "hint", {
      objective: objectiveKey, hint: texts[chosen], index: chosen, penalty: HINT_PENALTY_PER_USE,
    });
    emitMockEvent({
      type: "instance.hint_used", topic: "instances", at: usage.usedAt,
      data: { instanceId: id, objective: objectiveKey, index: chosen },
    });
  }
  const view = mockHintState(id, objective);
  const score = recomputeScore(id) ?? null;
  return {
    ...view,
    hint: view.hints[chosen],
    next: view.hint,
    penalty: HINT_PENALTY_PER_USE,
    created,
    score,
  };
});

route("POST", /^\/api\/v1\/instances\/([^/]+)\/violations$/, ({ path }) => {
  if (!can("exercise:manage")) throw new MockError("HYSL-AUTH-2004", "当前角色无违规记录权限", 403);
  const id = path.split("/")[4];
  const sheet = state.scores[id] ?? recomputeScore(id);
  if (!sheet) throw new MockError("HYSL-INST-5001", "实例评分不存在", 404);
  sheet.detail.prohibitedViolations = (sheet.detail.prohibitedViolations ?? 0) + 1;
  const next = recomputeScore(id) ?? sheet;
  appendEvent(id, "browser_terminal", "violation.record", { penalty: 2 });
  return { instanceId: id, deductions: next.deductions, total: next.total };
});

route("POST", /^\/api\/v1\/instances\/([^/]+)\/report$/, ({ path, body }) => {
  if (!can("report:submit")) throw new MockError("HYSL-AUTH-2004", "当前角色无报告提交权限", 403);
  const id = path.split("/")[4];
  const instance = state.instances.find((entry) => entry.id === id);
  if (!instance) throw new MockError("HYSL-INST-5001", "实例不存在", 404);
  const content = (body?.content ?? {}) as ReportContent;
  const submittedAt = new Date().toISOString();
  const previous = state.reports[id];
  const report: Report = {
    id: previous?.id ?? `report-${id}`,
    instanceId: id,
    actorId: loadMockUser()?.id ?? "user-trainee1",
    content,
    submittedAt,
    reviewScore: null,
    reviewedAt: null,
    // 与后端一致：首次提交即分配归档编号，重新提交保留原编号。
    archiveNo: previous?.archiveNo ?? archiveNumber(id, submittedAt),
    archivedAt: previous?.archivedAt ?? submittedAt,
  };
  state.reports[id] = report;
  appendEvent(id, "browser_terminal", "report.submit", { sections: 4 });
  emitMockEvent({ type: "report.submitted", topic: "instances", at: new Date().toISOString(), data: { instanceId: id } });
  recomputeScore(id);
  return { report };
});

route("GET", /^\/api\/v1\/instances\/([^/]+)\/report$/, ({ path }) => {
  const id = path.split("/")[4];
  const report = state.reports[id];
  if (!report) throw new MockError("HYSL-INST-5001", "报告尚未提交", 404);
  return { report };
});

route("POST", /^\/api\/v1\/instances\/([^/]+)\/report\/export$/, ({ path }) => {
  const id = path.split("/")[4];
  const report = state.reports[id];
  if (!report) throw new MockError("HYSL-INST-5001", "报告尚未提交", 404);
  const archivedAt = report.archivedAt ?? new Date().toISOString();
  const archiveNo = report.archiveNo ?? archiveNumber(id, archivedAt);
  report.archiveNo = archiveNo;
  report.archivedAt = archivedAt;
  report.exportedAt = new Date().toISOString();
  const content = report.content as Record<string, unknown>;
  const html = [
    "<!doctype html><html lang=\"zh-CN\"><meta charset=\"utf-8\">",
    `<title>${archiveNo}</title>`,
    "<body style=\"font-family:sans-serif;padding:32px;line-height:1.8\">",
    "<h1>浩宇攻防实验室 · 演练复盘归档</h1>",
    `<p>归档编号：${archiveNo}</p>`,
    ...["summary", "attackPath", "evidence", "remediation"].map(
      (key) => `<h2>${key}</h2><pre style="white-space:pre-wrap">${String(content[key] ?? "")}</pre>`,
    ),
    "</body></html>",
  ].join("");
  return {
    export: {
      archiveNo,
      htmlUrl: `data:text/html;charset=utf-8,${encodeURIComponent(html)}`,
      pdfUrl: "",
    },
  };
});

route("POST", /^\/api\/v1\/instances\/([^/]+)\/report\/review$/, ({ path, body }) => {
  if (!can("report:review")) throw new MockError("HYSL-AUTH-2004", "当前角色无报告复核权限", 403);
  const id = path.split("/")[4];
  const report = state.reports[id];
  if (!report) throw new MockError("HYSL-INST-5001", "报告不存在", 404);
  const score = Number(body?.score ?? 0);
  report.reviewScore = score;
  report.reviewedAt = new Date().toISOString();
  appendEvent(id, "browser_terminal", "report.review", { score });
  emitMockEvent({ type: "report.reviewed", topic: "instances", at: new Date().toISOString(), data: { instanceId: id, score } });
  recomputeScore(id);
  return { report };
});

route("POST", /^\/api\/v1\/instances\/([^/]+)\/terminal-ticket$/, ({ path }) => {
  const id = path.split("/")[4];
  const instance = state.instances.find((entry) => entry.id === id);
  if (!instance) throw new MockError("HYSL-INST-5001", "实例不存在", 404);
  appendEvent(id, "browser_terminal", "terminal.open", { cols: 120, rows: 32 });
  return { ticket: `mock-ticket-${id}`, expiresIn: 45, wsPath: `/ws/v1/terminal/${id}` };
});

route("GET", /^\/api\/v1\/instances\/([^/]+)\/jumpbox$/, ({ path }) => {
  const id = path.split("/")[4];
  appendEvent(id, "jumpbox", "jumpbox.open", { host: MOCK_JUMBBOX.host, port: MOCK_JUMBBOX.port });
  return { ...MOCK_JUMBBOX };
});

route("POST", /^\/api\/v1\/realtime\/ticket$/, () => ({
  ticket: `mock-events-${Date.now()}`,
  expiresIn: 45,
  wsPath: "/ws/v1/events",
  topics: ["instances", "terminal", "audit"],
}));

route("GET", /^\/api\/v1\/audit\/verify$/, () => ({
  verify: {
    checked: MOCK_AUDIT.length,
    valid: true,
    headHash: MOCK_AUDIT[MOCK_AUDIT.length - 1]?.hash ?? "",
    verifiedAt: new Date().toISOString(),
  },
}));

route("GET", /^\/api\/v1\/audit$/, ({ query }) => {
  const page = Number(query.get("page") ?? "1");
  const pageSize = Number(query.get("pageSize") ?? "20");
  const action = query.get("action") ?? "";
  const result = query.get("result") ?? "";
  const filtered = MOCK_AUDIT.filter(
    (item) => (action ? item.action.includes(action) : true) && (result ? item.result === result : true),
  );
  const start = (page - 1) * pageSize;
  return { logs: filtered.slice(start, start + pageSize), total: filtered.length };
});

route("GET", /^\/api\/v1\/metrics\/overview$/, () => {
  const byDomain: Record<string, number> = {};
  MOCK_SCENES.filter((item) => item.status === "published" || item.status === "gray").forEach((item) => {
    byDomain[item.knowledgeDomain] = (byDomain[item.knowledgeDomain] ?? 0) + 1;
  });
  const statuses: Record<string, number> = {};
  state.instances.forEach((item) => {
    statuses[item.status] = (statuses[item.status] ?? 0) + 1;
  });
  const scoreTop = Object.values(state.scores)
    .filter((item): item is ScoreSheet => Boolean(item))
    .sort((a, b) => b.total - a.total)
    .slice(0, 8)
    .map((item) => {
      const instance = state.instances.find((entry) => entry.id === item.instanceId);
      return {
        actorName: INSTANCE_DISPLAY_NAMES.trainee1,
        sceneKey: instance?.sceneKey ?? "demo-web-rce",
        depth: item.depth,
        total: item.total,
        computedAt: item.computedAt,
      };
    });
  return {
    overview: {
      runningInstances: statuses.running ?? 0,
      activeInstances: (statuses.running ?? 0) + (statuses.pending ?? 0) + (statuses.provisioning ?? 0) + (statuses.stopped ?? 0),
      activeExercises: state.exercises.filter((item) => item.status === "active").length,
      publishedScenes: MOCK_SCENES.filter((item) => item.status === "published").length,
      domainScenes: byDomain,
      instanceStatuses: statuses,
      auditEventsLast24h: MOCK_AUDIT.length,
      submissionsLast24h: 4,
      scoreTop,
      generatedAt: new Date().toISOString(),
    },
    registry: { scenes: MOCK_SCENES.length, reloadTotal: 6, loadedAt: new Date(Date.now() - 60_000).toISOString() },
    realtime: { clients: 1 },
    runtime: { driver: "mock" },
  };
});

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

export type MockResult = { data: unknown };

export function hasMockRoute(method: string, rawPath: string): boolean {
  const url = new URL(rawPath, "http://mock.local");
  return routes.some((item) => item.method === method && item.pattern.test(url.pathname));
}

export function resolveMock(method: string, rawPath: string, body: unknown): MockResult | null {
  const url = new URL(rawPath, "http://mock.local");
  for (const item of routes) {
    if (item.method !== method) continue;
    if (!item.pattern.test(url.pathname)) continue;
    let payload: Body;
    if (body && typeof body === "object" && !(body instanceof FormData)) payload = body as Body;
    const data = item.handler({ method, path: url.pathname, query: url.searchParams, body: payload });
    return { data };
  }
  return null;
}

export function mockSceneByKey(key: string): SceneRow | undefined {
  return MOCK_SCENES.find((item) => item.key === key);
}

export { REVIEW_INSTANCE_ID };
