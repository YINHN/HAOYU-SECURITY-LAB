// 平台领域类型：与 docs/architecture.md 的 API 视图保持一致，供页面与 mock 适配层共用。
export type Role = "trainee" | "commander" | "auditor" | "admin" | "observer";

export type User = {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  roleLabel: string;
  status: string;
  lastLoginAt?: string;
};

export type Capability = { title: string; description: string };

export type PortalEntry = {
  key: string;
  title: string;
  description: string;
  path: string;
  permission?: string;
};

export type PortalContent = {
  brand: string;
  slogan: string;
  intro: string;
  capabilities: Capability[];
  compliance: string[];
  entries: PortalEntry[];
  domains: Record<string, string>;
  depths: Record<string, string>;
  types: Record<string, string>;
};

export type PublicScene = {
  id: string;
  title: string;
  type: string;
  typeLabel: string;
  domain: string;
  domainLabel: string;
  depth: string;
  depthLabel: string;
  summary: string;
};

export type PublicScenes = {
  total: number;
  scenes: PublicScene[];
  byDomain: Record<string, number>;
  byType: Record<string, number>;
  byDepth: Record<string, number>;
  note: string;
  desensitized: boolean;
};

export type PublicStats = {
  publishedScenes: number;
  runningInstances: number;
  activeExercises: number;
  domains?: Record<string, number>;
  generatedAt?: string;
};

export type SceneTarget = {
  key: string;
  name: string;
  image: string;
  scheme: string;
  internalPort: number;
  network: string;
  channel: string;
  healthcheck?: string;
};

export type SceneStage = {
  stage: string;
  technique: string;
  target: string;
  description: string;
};

export type SceneObjective = {
  key: string;
  name: string;
  points: number;
  skillPoints: string[];
};

export type SceneCompliance = {
  prohibitedActions: string[];
  dataPolicy: string;
  networkPolicy: string;
};

export type SceneVersion = {
  id: string;
  semver: string;
  state: string;
  grayPercent: number;
  sha256: string;
  publishedAt?: string | null;
};

export type SceneManifest = {
  key: string;
  name: string;
  type: string;
  knowledgeDomain: string;
  domainLabel: string;
  depth: string;
  depthLabel: string;
  summary: string;
  skillPoints: string[];
  targets: SceneTarget[];
  objectives: SceneObjective[];
  attackPath: SceneStage[];
  compliance: SceneCompliance;
  live?: SceneVersion | null;
  gray?: SceneVersion | null;
};

export type SceneRow = {
  key: string;
  name: string;
  type: string;
  knowledgeDomain: string;
  depth: string;
  status: string;
  summary: string;
  skillPoints: string[];
  liveSemver?: string;
  graySemver?: string;
  grayPercent?: number;
  updatedAt?: string;
  manifest?: SceneManifest;
};

export type SceneDetail = {
  scene: {
    key: string;
    name: string;
    type: string;
    knowledgeDomain: string;
    depth: string;
    summary: string;
    skillPoints: string[];
    status: string;
    currentVersion?: string | null;
    updatedAt?: string;
  };
  manifest?: SceneManifest;
  versions?: Array<{
    id: string;
    semver: string;
    state: string;
    grayPercent: number;
    sha256: string;
    size: number;
    uploadedAt: string;
    publishedAt?: string | null;
  }>;
};

export type Authorization = {
  id: string;
  code: string;
  title: string;
  targetCidrs: string[];
  windowStart: string;
  windowEnd: string;
  participants: string[];
  prohibitedActions: string[];
  status: string;
  signerName?: string;
  signerOrg?: string;
  signatureHash?: string | null;
  signedAt?: string | null;
  effective: boolean;
  createdAt?: string;
};

export type Exercise = {
  id: string;
  code: string;
  name: string;
  sceneKey?: string;
  status: string;
  startAt: string;
  endAt: string;
  authorizationId: string;
  instanceCount?: number;
  activatedAt?: string | null;
  createdAt?: string;
};

export type Participant = {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  roleLabel: string;
};

export type Instance = {
  id: string;
  exerciseId: string;
  sceneKey: string;
  targetKey: string;
  ownerId?: string;
  status: string;
  accessUrl?: string | null;
  terminalPath?: string;
  jumpboxAvailable?: boolean;
  expiresAt: string;
  createdAt: string;
  startedAt?: string | null;
  stoppedAt?: string | null;
  destroyedAt?: string | null;
  destroyReason?: string | null;
};

export type ScoreSheet = {
  id: string;
  instanceId: string;
  actorId: string;
  depth: string;
  levelScore: number;
  depthCoefficient: number;
  skillCoverage: number;
  deductions: number;
  processScore: number;
  reportScore: number;
  total: number;
  detail: {
    formula?: string;
    depth?: string;
    achievedObjectives?: string[];
    coveredSkillPoints?: string[];
    declaredSkillPoints?: string[];
    skillCoverageRatio?: number;
    processEvents?: number;
    processChannels?: string[];
    prohibitedViolations?: number;
    reportReviewed?: boolean;
    [key: string]: unknown;
  };
  sealedAt?: string | null;
  computedAt: string;
};

export type ProcessEvent = {
  id: number;
  instanceId: string;
  actorId?: string | null;
  channel: "browser_terminal" | "jumpbox";
  kind: string;
  payload: Record<string, unknown>;
  occurredAt: string;
};

export type ReportSection = {
  scope: string;
  attackPath: string;
  evidence: string;
  remediation: string;
};

export type ReportContent = ReportSection & {
  // 复盘总结为历史字段，FR-503 四段之外的内容保留展示，不再要求填写。
  retrospective?: string;
  signature?: {
    name: string;
    org: string;
    signedAt: string;
  };
};

export type Report = {
  id: string;
  instanceId: string;
  actorId: string;
  content: ReportContent | Record<string, unknown>;
  submittedAt: string;
  reviewScore?: number | null;
  reviewedAt?: string | null;
  archiveNo?: string | null;
  archivedAt?: string | null;
  exportedAt?: string | null;
};

export type AuditLog = {
  seq: number;
  occurredAt: string;
  actorName: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  result: "success" | "failure" | "denied";
  clientIp: string;
  requestId: string;
  userAgent?: string;
  detail?: Record<string, unknown>;
  prevHash: string;
  hash: string;
};

export type OverviewPayload = {
  overview: {
    runningInstances: number;
    activeInstances: number;
    activeExercises: number;
    publishedScenes: number;
    domainScenes: Record<string, number>;
    instanceStatuses: Record<string, number>;
    auditEventsLast24h: number;
    submissionsLast24h: number;
    scoreTop: Array<{ actorName: string; sceneKey: string; depth: string; total: number; computedAt: string }>;
    generatedAt: string;
  };
  registry: { scenes: number; reloadTotal: number; loadedAt: string };
  realtime: { clients: number };
  runtime: { driver: string };
};

export type JumpboxCredentials = {
  host: string;
  port: string;
  username: string;
  password: string;
  channel: string;
  expiresAt: string;
};

// ---------------------------------------------------------------------------
// V1.1 会话录制回放、归档检索、实例参与人与镜像状态
// 字段与后端 internal/api 的响应保持一致。
// ---------------------------------------------------------------------------

// GET /api/v1/instances/{id}/replay → { instanceId, recordings, events, total }
export type RecordingEvent = {
  recordingId: string;
  channel: string;
  seq: number;
  at: string;
  dir: "in" | "out" | "control" | string;
  // 原始字节的 base64；终端回放时按 UTF-8 解码。
  data?: string;
  note?: string;
};

export type RecordingSession = {
  id: string;
  instanceId: string;
  channel: string;
  actorId?: string;
  actorName: string;
  startedAt: string;
  endedAt?: string;
  bytes: number;
  events: number;
  sha256?: string;
  sealed: boolean;
  retainUntil?: string;
  createdAt: string;
};

export type InstanceReplay = {
  instanceId: string;
  recordings: RecordingSession[];
  events: RecordingEvent[];
  total: number;
};

// GET /api/v1/instances/{id} 的 participants 字段
export type InstanceParticipant = {
  userId: string;
  username: string;
  displayName: string;
  role: Role;
  isOwner: boolean;
  firstSeenAt?: string;
  lastSeenAt?: string;
  processEvents?: number;
  submissions?: number;
  correctSubmissions?: number;
  hintsUsed?: number;
  hasReport?: boolean;
};

// GET /api/v1/reports/archives?from&to&sceneKey&participant&archiveNo&page&pageSize
export type ArchiveEntry = {
  reportId: string;
  archiveNo: string;
  submittedAt: string;
  archivedAt?: string;
  exportedAt?: string;
  reviewScore?: number;
  reviewedAt?: string;
  instanceId: string;
  exerciseId: string;
  exerciseCode: string;
  exerciseName: string;
  sceneKey: string;
  targetKey: string;
  ownerId: string;
  ownerUsername: string;
  ownerDisplayName: string;
};

export type ArchivePage = {
  archives: ArchiveEntry[];
  total: number;
  page: number;
  pageSize: number;
};

// GET /api/v1/scenes/versions/{versionID}/images
export type SceneImageStatus = {
  ref: string;
  state: string;
  message: string;
  checkedAt: string;
};

export type SceneImageRow = {
  targetKey: string;
  targetName: string;
  channel: string;
  image: string;
  status: SceneImageStatus;
};

export type SceneImages = {
  versionId: string;
  semver: string;
  state: string;
  driver: string;
  images: SceneImageRow[];
  ready: number;
  missing: number;
  issues: number;
};

// POST /api/v1/scenes/packages/validate（multipart）→ { valid, stored, package, manifest }
export type ScenePackagePreview = {
  valid: boolean;
  stored: boolean;
  package: {
    key: string;
    name: string;
    semver: string;
    sha256: string;
    size: number;
    files: number;
    targets: number;
    objectives: number;
  };
  manifest?: unknown;
};

// ---------------------------------------------------------------------------
// 靶标镜像管理（V1.1.1）：GET /target-images、POST /target-images/build
// POST /target-images/import、GET /target-images/jobs/{id}
// 后端接口就绪前由 mock 适配层按同一契约提供。
// ---------------------------------------------------------------------------

export type TargetImageStatus = "ready" | "missing" | "building" | "failed";

export type TargetImage = {
  id: string;
  sceneKey: string;
  sceneName: string;
  sceneVersion: string;
  targetKey: string;
  targetName: string;
  image: string;
  tag: string;
  reference: string;
  status: TargetImageStatus;
  sizeBytes: number;
  imageId: string;
  updatedAt: string;
  message?: string;
};

export type TargetImageSummary = {
  ready: number;
  missing: number;
  building: number;
  failed: number;
};

export type TargetImageList = {
  images: TargetImage[];
  total: number;
  summary: TargetImageSummary;
};

export type TargetImageBuildJob = {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed";
  progress: number;
  sceneKeys: string[];
  imageIds: string[];
  submittedAt: string;
  startedAt?: string;
  finishedAt?: string;
  elapsedMs: number;
  logs: string[];
  message?: string;
};

export type TargetImageImport = {
  filename: string;
  sha256: string;
  sizeBytes: number;
  imported: number;
  skipped: number;
  images: string[];
  message: string;
};

