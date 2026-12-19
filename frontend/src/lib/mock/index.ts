// 前端 mock 适配层：仅在真实后端不可用或接口尚未就绪时接管，页面代码只依赖统一 API 客户端。
// 状态保存在内存中，覆盖门户、场景、授权、演练、实例、评分、过程、报告与审计的完整只读/写入链路。
import type {
  ArchiveEntry,
  AuditLog,
  Authorization,
  Exercise,
  Instance,
  InstanceParticipant,
  InstanceReplay,
  ProcessEvent,
  RecordingEvent,
  RecordingSession,
  Report,
  ReportContent,
  Role,
  SceneImages,
  SceneObjective,
  SceneRow,
  ScoreSheet,
  TargetImage,
  TargetImageBuildJob,
  User,
} from "../types";
import { ROLE_GRANTS, ROLE_LABELS } from "../roles";
import { archiveNumber } from "../analysis";
import { archiveHtml, archivePdf, base64Of, dataUrl, utf8, zipStore, type ArchiveDoc } from "./export";
import {
  MOCK_ARCHIVES,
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
  targetImages: TargetImage[];
  targetJobs: Record<string, TargetImageBuildJob>;
  targetJobSeq: number;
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
  targetImages: initialTargetImages(),
  targetJobs: {},
  targetJobSeq: 0,
};

// 靶标镜像初始状态：已上架场景就绪，灰度仅首个靶标就绪，草稿缺失；保留一个失败样本用于联调。
function initialTargetImages(): TargetImage[] {
  return MOCK_SCENES.flatMap((scene) => {
    const manifest = MOCK_MANIFESTS[scene.key];
    if (!manifest) return [];
    const version = scene.liveSemver ?? scene.graySemver ?? "0.1.0";
    return manifest.targets.map((target, index) => {
      const id = `${scene.key}:${target.key}`;
      const hash = mockSha256(id);
      const status: TargetImage["status"] =
        scene.key === "demo-web-rce" && index === 1
          ? "failed"
          : scene.status === "published"
            ? "ready"
            : scene.status === "gray" && index === 0
              ? "ready"
              : "missing";
      return {
        id,
        sceneKey: scene.key,
        sceneName: scene.name,
        sceneVersion: version,
        targetKey: target.key,
        targetName: target.name,
        image: target.image,
        tag: `${version}-hysl`,
        reference: `${target.image}:${version}-hysl`,
        status,
        sizeBytes: status === "ready" ? ((parseInt(hash.slice(0, 6), 16) % 320) + 96) * 1024 * 1024 : 0,
        imageId: status === "ready" ? `sha256:${hash}` : "",
        updatedAt: new Date(Date.now() - (index + 1) * 3600_000).toISOString(),
        message:
          status === "ready"
            ? "镜像已就绪"
            : status === "failed"
              ? "构建失败：基础层拉取超时，请重新构建"
              : "本地运行时未找到镜像，等待构建或导入",
      };
    });
  });
}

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
// 录制回放、归档检索与靶标构建（V1.1 契约的 mock 实现）
// ---------------------------------------------------------------------------

// GET /api/v1/instances/{id}/replay → 合并录制会话与原始事件流
function mockReplay(instanceId: string): InstanceReplay {
  if (!can("recording:read")) throw new MockError("HYSL-AUTH-2004", "当前角色无权查看操作回放", 403);
  const instance = state.instances.find((item) => item.id === instanceId);
  if (!instance) throw new MockError("HYSL-INST-5001", "实例不存在", 404);

  const source = (state.events[instanceId] ?? []).slice().sort((a, b) => a.id - b.id);
  const events: RecordingEvent[] = [];
  const control = (event: ProcessEvent, note: string) => {
    events.push({
      recordingId: `rec-${event.channel}-${instanceId}`,
      channel: event.channel,
      seq: 0,
      at: event.occurredAt,
      dir: "control",
      note,
    });
  };

  source.forEach((event) => {
    switch (event.kind) {
      case "terminal.open":
        control(event, `session attached · ${event.channel}`);
        break;
      case "jumpbox.open":
        control(
          event,
          `ssh ${String(event.payload.username ?? "hysl")}@${String(event.payload.host ?? "")}:${String(event.payload.port ?? "22")}`,
        );
        break;
      case "command": {
        const channel = event.channel;
        const recordingId = `rec-${channel}-${instanceId}`;
        events.push({
          recordingId,
          channel,
          seq: 0,
          at: event.occurredAt,
          dir: "in",
          data: base64Of(`${String(event.payload.command ?? "")}\n`),
        });
        if (typeof event.payload.output === "string" && event.payload.output) {
          events.push({
            recordingId,
            channel,
            seq: 0,
            at: event.occurredAt,
            dir: "out",
            data: base64Of(`${event.payload.output}\n`),
          });
        } else if (typeof event.payload.summary === "string" && event.payload.summary) {
          control(event, event.payload.summary);
        }
        break;
      }
      case "flag.submit":
        control(
          event,
          `flag ${String(event.payload.objective ?? "")} ${event.payload.correct ? "accepted" : "rejected"}`,
        );
        break;
      case "hint":
        control(event, `hint · ${String(event.payload.hint ?? "")}`);
        break;
      case "report.submit":
        control(event, `report submitted · ${String(event.payload.sections ?? 0)} sections`);
        break;
      case "report.review":
        control(event, `report reviewed · score ${String(event.payload.score ?? "-")}`);
        break;
      case "terminal.close":
        control(event, "session closed");
        break;
      default:
        control(event, event.kind);
    }
  });

  events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  events.forEach((event, index) => {
    event.seq = index + 1;
  });

  const channels = [...new Set(events.map((event) => event.channel))];
  const owner = instance.ownerId ? state.users.find((item) => item.id === instance.ownerId) : undefined;
  const recordings: RecordingSession[] = channels.map((channel) => {
    const scoped = events.filter((event) => event.channel === channel);
    return {
      id: `rec-${channel}-${instanceId}`,
      instanceId,
      channel,
      actorId: owner?.id,
      actorName: owner?.displayName ?? owner?.username ?? instance.ownerId ?? "—",
      startedAt: scoped[0]?.at ?? instance.startedAt ?? instance.createdAt,
      endedAt: scoped[scoped.length - 1]?.at,
      bytes: scoped.reduce((sum, event) => sum + (event.data ? event.data.length : 0), 0),
      events: scoped.length,
      sha256: mockSha256(`${instanceId}:${channel}`),
      sealed: Boolean(instance.stoppedAt),
      createdAt: instance.startedAt ?? instance.createdAt,
    };
  });

  return { instanceId, recordings, events, total: events.length };
}

function participantOf(username: string, isOwner: boolean): InstanceParticipant | null {
  const record = state.users.find((item) => item.username === username);
  if (!record) {
    if (!INSTANCE_DISPLAY_NAMES[username]) return null;
    return {
      userId: `user-${username}`,
      username,
      displayName: INSTANCE_DISPLAY_NAMES[username],
      role: "trainee",
      isOwner,
    };
  }
  return {
    userId: record.id,
    username: record.username,
    displayName: record.displayName,
    role: record.role,
    isOwner,
  };
}

function instanceParticipants(instance: Instance): InstanceParticipant[] {
  const exercise = state.exercises.find((item) => item.id === instance.exerciseId);
  const authz = exercise ? state.authorizations.find((item) => item.id === exercise.authorizationId) : undefined;
  const owner = instance.ownerId ? state.users.find((item) => item.id === instance.ownerId)?.username : undefined;
  const usernames = [owner, ...(authz?.participants ?? [])].filter(
    (value, index, list): value is string => Boolean(value) && list.indexOf(value) === index,
  );
  return usernames
    .map((username) => participantOf(username, username === owner))
    .filter((item): item is InstanceParticipant => Boolean(item))
    .map((item) => {
      const scoped = (state.events[instance.id] ?? []).filter((event) => event.actorId === item.userId);
      return {
        ...item,
        processEvents: scoped.length,
        submissions: scoped.filter((event) => event.kind === "flag.submit").length,
        correctSubmissions: scoped.filter((event) => event.kind === "flag.submit" && event.payload.correct === true).length,
        hintsUsed: scoped.filter((event) => event.kind === "hint").length,
        hasReport: Boolean(state.reports[instance.id]),
      };
    });
}

// 归档索引：state 中已归档的报告优先，其余为 mock 固定样本。
function allArchives(): ArchiveEntry[] {
  const dynamic = Object.values(state.reports)
    .filter((item): item is Report => Boolean(item?.archiveNo))
    .map((report) => {
      const instance = state.instances.find((item) => item.id === report.instanceId);
      const exercise = instance ? state.exercises.find((item) => item.id === instance.exerciseId) : undefined;
      const owner = instance?.ownerId ? state.users.find((item) => item.id === instance.ownerId) : undefined;
      return {
        reportId: report.instanceId,
        archiveNo: report.archiveNo as string,
        submittedAt: report.submittedAt,
        archivedAt: report.archivedAt ?? report.submittedAt,
        exportedAt: report.exportedAt ?? undefined,
        reviewScore: report.reviewScore ?? undefined,
        reviewedAt: report.archivedAt ?? report.submittedAt,
        instanceId: report.instanceId,
        exerciseId: exercise?.id ?? "—",
        exerciseCode: exercise?.code ?? "—",
        exerciseName: exercise?.name ?? "—",
        sceneKey: instance?.sceneKey ?? "unknown",
        targetKey: instance?.targetKey ?? MOCK_MANIFESTS[instance?.sceneKey ?? ""]?.targets[0]?.key ?? "—",
        ownerId: owner?.id ?? instance?.ownerId ?? "—",
        ownerUsername: owner?.username ?? "—",
        ownerDisplayName: owner?.displayName ?? INSTANCE_DISPLAY_NAMES[owner?.username ?? ""] ?? "—",
      } satisfies ArchiveEntry;
    });

  const merged = new Map<string, ArchiveEntry>();
  [...MOCK_ARCHIVES, ...dynamic].forEach((entry) => merged.set(entry.archiveNo, entry));
  return [...merged.values()].sort(
    (a, b) => new Date(b.archivedAt ?? b.submittedAt).getTime() - new Date(a.archivedAt ?? a.submittedAt).getTime(),
  );
}

// 归档文件内容：有真实报告时用报告正文，mock 样本按场景清单生成说明性归档。
function archiveDoc(entry: ArchiveEntry): ArchiveDoc {
  const report = state.reports[entry.instanceId];
  const manifest = MOCK_MANIFESTS[entry.sceneKey];
  const scene = MOCK_SCENES.find((item) => item.key === entry.sceneKey);
  const content = (report?.content ?? {}) as Record<string, unknown>;
  const scope =
    (content.scope as string) ||
    `依据授权书在 ${entry.exerciseCode} 演练时间窗内完成 ${scene?.name ?? entry.sceneKey} 的授权验证，所属人 ${entry.ownerDisplayName}。`;
  const attackPath =
    (content.attackPath as string) ||
    (manifest?.attackPath ?? []).map((stage) => `${stage.stage}：${stage.technique}（${stage.description}）`).join("\n");
  const evidence =
    (content.evidence as string) || `过程事件与关卡提交均写入审计链；复核分 ${entry.reviewScore ?? "—"}。`;
  const remediation =
    (content.remediation as string) || "按场景声明的加固建议复测，复核访问控制、最小权限与出站审计配置。";
  return {
    archiveNo: entry.archiveNo,
    sceneName: scene?.name ?? entry.sceneKey,
    sceneKey: entry.sceneKey,
    exerciseCode: entry.exerciseCode,
    exerciseName: entry.exerciseName,
    ownerName: entry.ownerDisplayName,
    ownerUsername: entry.ownerUsername,
    submittedAt: entry.submittedAt,
    archivedAt: entry.archivedAt,
    reviewScore: entry.reviewScore,
    content: { scope, attackPath, evidence, remediation },
  };
}

function nextSemver(scene: SceneRow | undefined): string {
  const current = scene?.liveSemver ?? scene?.graySemver;
  return current ? shiftSemver(current, 1) : "0.1.0";
}

// 64 位十六进制摘要：mock 用于展示包校验和字段，真实值由后端 sha256 计算。
function mockSha256(seed: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  let out = "";
  for (let round = 0; round < 4; round += 1) {
    for (let index = 0; index < seed.length; index += 1) {
      a = (a ^ seed.charCodeAt(index)) >>> 0;
      a = (a * 0x01000193) >>> 0;
      b = (b + seed.charCodeAt(index) * (round + 1)) >>> 0;
      b = (b ^ (b >>> 13)) >>> 0;
    }
    out += a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
  }
  return out.slice(0, 64);
}

function sceneKeyFromFilename(filename: string): string {
  return filename
    .replace(/\.(hyslpkg|tar\.gz|tgz)$/i, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-");
}

function targetImageSummary(images: TargetImage[]) {
  return {
    ready: images.filter((item) => item.status === "ready").length,
    missing: images.filter((item) => item.status === "missing").length,
    building: images.filter((item) => item.status === "building").length,
    failed: images.filter((item) => item.status === "failed").length,
  };
}

// 构建任务按提交时间推进进度；完成时把对应镜像写回就绪状态。
// 每次推进返回新对象并回写 state，保证前端 setJob 能触发重渲染（同引用会被 React 跳过）。
function advanceTargetJob(job: TargetImageBuildJob): TargetImageBuildJob {
  if (job.status === "succeeded" || job.status === "failed") return job;
  const next: TargetImageBuildJob = { ...job, logs: [...job.logs] };
  const submitted = new Date(job.submittedAt).getTime();
  if (next.status === "queued") {
    next.status = "running";
    next.startedAt = new Date(submitted + 400).toISOString();
  }
  const elapsed = Date.now() - submitted;
  const progress = Math.min(100, Math.floor((elapsed / 7000) * 100));
  const stages: Array<[number, string]> = [
    [0, "任务已排队，等待构建节点"],
    [12, "分配构建节点 hysl-build-01"],
    [28, "拉取基础镜像层"],
    [46, "复制靶标运行时与依赖"],
    [64, "执行场景冒烟脚本"],
    [84, "推送镜像到本地仓库"],
    [100, "镜像构建完成，已写入运行时"],
  ];
  next.logs = stages
    .filter(([threshold]) => progress >= threshold)
    .map(([threshold, line]) => `[${Math.round((threshold / 100) * 7)}s] ${line}`);
  next.progress = progress;
  next.elapsedMs = elapsed;
  if (progress >= 100) {
    next.status = "succeeded";
    next.finishedAt = new Date().toISOString();
    next.message = `已完成 ${next.imageIds.length} 个靶标镜像构建`;
    state.targetImages = state.targetImages.map((image) => {
      if (!next.imageIds.includes(image.id)) return image;
      const hash = mockSha256(`${image.id}:${next.finishedAt}`);
      return {
        ...image,
        status: "ready",
        sizeBytes: ((parseInt(hash.slice(0, 6), 16) % 320) + 96) * 1024 * 1024,
        imageId: `sha256:${hash}`,
        updatedAt: new Date().toISOString(),
        message: "镜像已通过构建任务就绪",
      };
    });
  }
  state.targetJobs[next.id] = next;
  return next;
}


// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

type Body = Record<string, unknown> | undefined;
type Ctx = { method: string; path: string; query: URLSearchParams; body: Body; form?: FormData };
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

// POST /api/v1/scenes/packages/validate（multipart）→ 只校验并返回预览，不写入注册表。
route("POST", /^\/api\/v1\/scenes\/packages\/validate$/, ({ form }) => {
  if (!can("scene:publish")) throw new MockError("HYSL-AUTH-2004", "当前角色无场景上架权限", 403);
  const file = form?.get("package");
  if (!(file instanceof File)) throw new MockError("HYSL-VAL-1002", "缺少场景包文件（multipart 字段 package）", 400);
  if (file.size === 0) throw new MockError("HYSL-SCENE-4002", "场景包为空，无法校验", 400);

  const sceneKey = sceneKeyFromFilename(file.name);
  const scene = MOCK_SCENES.find((item) => item.key === sceneKey);
  const manifest = MOCK_MANIFESTS[sceneKey];
  if (!manifest) {
    throw new MockError(
      "HYSL-SCENE-4001",
      "场景包校验失败：mock 适配层按文件名推导场景 key，未找到可解析的 scene.yaml",
      422,
    );
  }
  const sha256 = mockSha256(`${file.name}:${file.size}`);
  return {
    valid: true,
    stored: false,
    package: {
      key: sceneKey,
      name: scene?.name ?? manifest.name,
      semver: nextSemver(scene),
      sha256,
      size: file.size,
      files: 4,
      targets: manifest.targets.length,
      objectives: manifest.objectives.length,
    },
    manifest: {
      key: sceneKey,
      name: scene?.name ?? manifest.name,
      type: manifest.type,
      depth: manifest.depth,
      skillPoints: manifest.skillPoints?.length ?? 0,
    },
  };
});

route("POST", /^\/api\/v1\/scenes\/packages$/, ({ form }) => {
  const file = form?.get("package");
  const filename = file instanceof File ? file.name : "";
  const sceneKey = sceneKeyFromFilename(filename) || "demo-web-rce";
  const scene = MOCK_SCENES.find((item) => item.key === sceneKey);
  const manifest = MOCK_MANIFESTS[sceneKey];
  const sha256 = mockSha256(`${filename}:${file instanceof File ? file.size : 0}`);
  return {
    sceneKey,
    versionId: `${sceneKey}-${Date.now()}`,
    semver: nextSemver(scene),
    sha256,
    size: file instanceof File ? file.size : 0,
    state: "uploaded",
    objectives: manifest?.objectives.length ?? 0,
    targets: manifest?.targets.length ?? 0,
  };
});

route("POST", /^\/api\/v1\/scenes\/versions\/([^/]+)\/(trial|gray|publish|deprecate|rollback)$/, ({ path }) => {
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

// GET /api/v1/scenes/versions/{versionID}/images → 靶标镜像构建状态
route("GET", /^\/api\/v1\/scenes\/versions\/([^/]+)\/images$/, ({ path }) => {
  if (!can("scene:read")) throw new MockError("HYSL-AUTH-2004", "当前角色无场景阅读权限", 403);
  const versionId = decodeURIComponent(path.split("/")[5] ?? "");
  const scene = MOCK_SCENES.find((item) => mockVersions(item).some((version) => version.id === versionId));
  if (!scene) throw new MockError("HYSL-SCENE-4001", `版本 ${versionId} 不存在`, 404);
  const version = mockVersions(scene).find((item) => item.id === versionId);
  const manifest = MOCK_MANIFESTS[scene.key];
  const checkedAt = new Date().toISOString();
  let ready = 0;
  let missing = 0;
  let issues = 0;
  const images = (manifest?.targets ?? []).map((target, index) => {
    let imageState = "missing";
    let message = "本地运行时未找到镜像，等待构建或拉取";
    if (scene.status === "published") {
      imageState = "ready";
      message = "镜像已就绪";
    } else if (scene.status === "gray" && index === 0) {
      imageState = "ready";
      message = "灰度镜像已就绪";
    } else if (version?.state === "trial") {
      imageState = "missing";
      message = "试跑版本镜像尚未构建";
    }
    if (imageState === "ready") ready += 1;
    else if (imageState === "missing") missing += 1;
    else issues += 1;
    return {
      targetKey: target.key,
      targetName: target.name,
      channel: target.channel,
      image: target.image,
      status: { ref: target.image, state: imageState, message, checkedAt },
    };
  });
  return {
    versionId,
    semver: version?.semver ?? "0.0.0",
    state: version?.state ?? "unknown",
    driver: "mock",
    images,
    ready,
    missing,
    issues,
  } satisfies SceneImages;
});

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
  const participants = instanceParticipants(item);
  return { instance: item, participants, participantTotal: participants.length };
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

// GET /api/v1/instances/{id}/replay → 合并录制会话与原始事件流
route("GET", /^\/api\/v1\/instances\/([^/]+)\/replay$/, ({ path }) => {
  const id = path.split("/")[4];
  return mockReplay(id);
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
    ...["scope", "attackPath", "evidence", "remediation"].map(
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

// ---------------------------------------------------------------------------
// 靶标镜像管理
// GET /api/v1/target-images、POST /api/v1/target-images/build
// POST /api/v1/target-images/import、GET /api/v1/target-images/jobs/{id}
// ---------------------------------------------------------------------------

route("GET", /^\/api\/v1\/target-images$/, ({ query }) => {
  if (!can("scene:publish")) throw new MockError("HYSL-AUTH-2004", "仅靶场管理员可查看靶标镜像", 403);
  const sceneKey = (query.get("sceneKey") ?? "").trim();
  const status = (query.get("status") ?? "").trim();
  const images = state.targetImages
    .filter((image) => (sceneKey ? image.sceneKey === sceneKey : true))
    .filter((image) => (status ? image.status === status : true))
    .sort((left, right) => left.sceneName.localeCompare(right.sceneName, "zh-CN") || left.targetKey.localeCompare(right.targetKey));
  return { images, total: images.length, summary: targetImageSummary(images) };
});

route("POST", /^\/api\/v1\/target-images\/build$/, ({ body }) => {
  if (!can("scene:publish")) throw new MockError("HYSL-AUTH-2004", "仅靶场管理员可提交镜像构建", 403);
  const sceneKeys = Array.isArray(body?.sceneKeys) ? (body?.sceneKeys as unknown[]).map(String) : [];
  const imageIds = Array.isArray(body?.imageIds) ? (body?.imageIds as unknown[]).map(String) : [];
  if (sceneKeys.length === 0 && imageIds.length === 0) {
    throw new MockError("HYSL-VAL-1002", "请至少选择一个场景或镜像", 400);
  }
  const active = Object.values(state.targetJobs).find((job) => job.status === "queued" || job.status === "running");
  if (active) throw new MockError("HYSL-IMG-4090", "已有构建任务进行中，请等待完成", 409);

  const targets = state.targetImages.filter(
    (image) =>
      (sceneKeys.includes(image.sceneKey) || imageIds.includes(image.id)) &&
      (image.status === "missing" || image.status === "failed"),
  );
  if (targets.length === 0) throw new MockError("HYSL-IMG-4091", "所选范围没有缺失或失败的镜像", 400);

  const id = `job-${(state.targetJobSeq += 1)}`;
  const submittedAt = new Date().toISOString();
  const job: TargetImageBuildJob = {
    id,
    status: "queued",
    progress: 0,
    sceneKeys: [...new Set(targets.map((image) => image.sceneKey))],
    imageIds: targets.map((image) => image.id),
    submittedAt,
    elapsedMs: 0,
    logs: ["[0s] 任务已排队，等待构建节点"],
  };
  state.targetJobs[id] = job;
  state.targetImages = state.targetImages.map((image) =>
    job.imageIds.includes(image.id)
      ? { ...image, status: "building", message: "构建任务已提交，等待构建节点", updatedAt: submittedAt }
      : image,
  );
  return { job };
});

route("GET", /^\/api\/v1\/target-images\/jobs\/([^/]+)$/, ({ path }) => {
  if (!can("scene:publish")) throw new MockError("HYSL-AUTH-2004", "仅靶场管理员可查看构建任务", 403);
  const id = decodeURIComponent(path.split("/")[5] ?? "");
  const job = state.targetJobs[id];
  if (!job) throw new MockError("HYSL-IMG-4040", `构建任务 ${id} 不存在`, 404);
  return { job: advanceTargetJob(job) };
});

route("POST", /^\/api\/v1\/target-images\/import$/, ({ form }) => {
  if (!can("scene:publish")) throw new MockError("HYSL-AUTH-2004", "仅靶场管理员可导入镜像", 403);
  const file = form?.get("package");
  if (!(file instanceof File)) throw new MockError("HYSL-VAL-1002", "缺少镜像文件（multipart 字段 package）", 400);
  if (file.size === 0) throw new MockError("HYSL-VAL-1002", "镜像文件为空", 400);
  const extension = /\.(tar\.gz|tgz|tar)$/i;
  if (!extension.test(file.name)) throw new MockError("HYSL-VAL-1003", "镜像包需为 .tar、.tar.gz 或 .tgz", 400);

  const base = file.name.replace(extension, "").toLowerCase();
  const matched = state.targetImages.filter(
    (image) =>
      base === image.sceneKey ||
      base === `${image.sceneKey}-${image.targetKey}` ||
      base === image.targetKey ||
      base === image.id.toLowerCase(),
  );
  if (matched.length === 0) {
    throw new MockError(
      "HYSL-IMG-4041",
      "镜像包未匹配到注册靶标：mock 适配层按文件名推导，命名需为 <sceneKey>.tar.gz 或 <sceneKey>-<targetKey>.tar.gz",
      400,
    );
  }
  const importedAt = new Date().toISOString();
  const ids = new Set(matched.map((image) => image.id));
  const hash = mockSha256(`${file.name}:${file.size}`);
  state.targetImages = state.targetImages.map((image) => {
    if (!ids.has(image.id)) return image;
    return {
      ...image,
      status: "ready",
      sizeBytes: file.size,
      imageId: `sha256:${hash}`,
      updatedAt: importedAt,
      message: "镜像通过离线包导入",
    };
  });
  return {
    import: {
      filename: file.name,
      sha256: hash,
      sizeBytes: file.size,
      imported: matched.length,
      skipped: 0,
      images: matched.map((image) => image.reference),
      message: `已导入 ${matched.length} 个镜像并刷新运行时`,
    },
  };
});

// ---------------------------------------------------------------------------
// 归档检索
// GET /api/v1/reports/archives?from&to&sceneKey&participant&archiveNo&page&pageSize
// ---------------------------------------------------------------------------

route("GET", /^\/api\/v1\/reports\/archives$/, ({ query }) => {
  if (!can("report:archive:read")) throw new MockError("HYSL-AUTH-2004", "当前角色无归档检索权限", 403);
  const from = (query.get("from") ?? "").trim();
  const to = (query.get("to") ?? "").trim();
  const sceneKey = (query.get("sceneKey") ?? "").trim();
  const participant = (query.get("participant") ?? "").trim().toLowerCase();
  const archiveNo = (query.get("archiveNo") ?? "").trim().toUpperCase();
  const page = Math.max(1, Number(query.get("page") ?? "1") || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.get("pageSize") ?? "10") || 10));

  const filtered = allArchives().filter((entry) => {
    const archivedAt = new Date(entry.archivedAt ?? entry.submittedAt).getTime();
    if (from && archivedAt < new Date(from).getTime()) return false;
    if (to && archivedAt > new Date(to).getTime()) return false;
    if (sceneKey && entry.sceneKey !== sceneKey) return false;
    if (archiveNo && !entry.archiveNo.toUpperCase().startsWith(archiveNo)) return false;
    if (participant) {
      const hit =
        entry.ownerUsername.toLowerCase().includes(participant) ||
        entry.ownerDisplayName.toLowerCase().includes(participant);
      if (!hit) return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, totalPages);
  const start = (current - 1) * pageSize;
  return {
    archives: filtered.slice(start, start + pageSize),
    total,
    page: current,
    pageSize,
  };
});

// GET /api/v1/instances/{id}/report/export/{format} → mock 返回可直接下载的数据 URL
route("GET", /^\/api\/v1\/instances\/([^/]+)\/report\/export\/(html|pdf)$/, ({ path }) => {
  const segments = path.split("/");
  const id = segments[4];
  const format = segments[7];
  const entry = allArchives().find((item) => item.instanceId === id);
  if (!entry) throw new MockError("HYSL-ARCH-7001", "归档尚未生成", 404);
  const doc = archiveDoc(entry);
  return {
    downloadUrl:
      format === "pdf" ? dataUrl("application/pdf", archivePdf(doc)) : dataUrl("text/html;charset=utf-8", archiveHtml(doc)),
    filename: `${entry.archiveNo}.${format}`,
  };
});

// POST /api/v1/reports/archives/export { archiveNos?, from?, to?, sceneKey?, participant?, archiveNo? }
// 后端返回 zip 二进制；mock 返回同构的下载地址由 API 客户端消费。
route("POST", /^\/api\/v1\/reports\/archives\/export$/, ({ body }) => {
  if (!can("report:archive:read")) throw new MockError("HYSL-AUTH-2004", "当前角色无归档导出权限", 403);
  const raw = Array.isArray(body?.archiveNos) ? (body?.archiveNos as unknown[]) : [];
  const archiveNos = [...new Set(raw.map((item) => String(item).trim()).filter(Boolean))];
  if (archiveNos.length > 500) throw new MockError("HYSL-VAL-1002", "单次最多导出 500 份归档", 400);

  const all = allArchives();
  const from = String(body?.from ?? "").trim();
  const to = String(body?.to ?? "").trim();
  const sceneKey = String(body?.sceneKey ?? "").trim();
  const participant = String(body?.participant ?? "").trim().toLowerCase();
  const archiveNo = String(body?.archiveNo ?? "").trim().toUpperCase();

  const selected =
    archiveNos.length > 0
      ? all.filter((entry) => archiveNos.includes(entry.archiveNo))
      : all.filter((entry) => {
          const archivedAt = new Date(entry.archivedAt ?? entry.submittedAt).getTime();
          if (from && archivedAt < new Date(from).getTime()) return false;
          if (to && archivedAt > new Date(to).getTime()) return false;
          if (sceneKey && entry.sceneKey !== sceneKey) return false;
          if (archiveNo && !entry.archiveNo.toUpperCase().startsWith(archiveNo)) return false;
          if (participant) {
            const hit =
              entry.ownerUsername.toLowerCase().includes(participant) ||
              entry.ownerDisplayName.toLowerCase().includes(participant);
            if (!hit) return false;
          }
          return true;
        });

  if (selected.length === 0) throw new MockError("HYSL-ARCH-7001", "没有匹配的归档报告", 404);
  if (archiveNos.length > 0 && selected.length !== archiveNos.length) {
    const found = new Set(selected.map((item) => item.archiveNo));
    throw new MockError("HYSL-ARCH-7001", `归档不存在：${archiveNos.filter((no) => !found.has(no)).join("、")}`, 404);
  }

  const files: Array<{ name: string; data: Uint8Array }> = [];
  const manifest = {
    generatedAt: new Date().toISOString(),
    count: selected.length,
    reports: selected.map((entry) => ({ archiveNo: entry.archiveNo, sceneKey: entry.sceneKey, owner: entry.ownerUsername })),
  };
  selected.forEach((entry) => {
    const doc = archiveDoc(entry);
    files.push({ name: `reports/${entry.archiveNo}/${entry.archiveNo}.html`, data: utf8(archiveHtml(doc)) });
    files.push({ name: `reports/${entry.archiveNo}/${entry.archiveNo}.pdf`, data: archivePdf(doc) });
  });
  files.push({ name: "manifest.json", data: utf8(JSON.stringify(manifest, null, 2)) });

  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return {
    filename: `HYSL-ARCHIVES-${stamp}-${selected.length}.zip`,
    count: selected.length,
    downloadUrl: dataUrl("application/zip", zipStore(files)),
  };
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

export function resolveMock(method: string, rawPath: string, body: unknown, form?: FormData): MockResult | null {
  const url = new URL(rawPath, "http://mock.local");
  for (const item of routes) {
    if (item.method !== method) continue;
    if (!item.pattern.test(url.pathname)) continue;
    let payload: Body;
    if (body && typeof body === "object" && !(body instanceof FormData)) payload = body as Body;
    const data = item.handler({ method, path: url.pathname, query: url.searchParams, body: payload, form });
    return { data };
  }
  return null;
}

export function mockSceneByKey(key: string): SceneRow | undefined {
  return MOCK_SCENES.find((item) => item.key === key);
}

export { REVIEW_INSTANCE_ID };
