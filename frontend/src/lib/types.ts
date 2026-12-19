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
// V1.1 录制回放、归档检索与实例参与人
// 契约以 mock 适配层与页面共用，后端就绪后按同一字段对齐。
// ---------------------------------------------------------------------------

export type RecordingEvent = {
  seq: number;
  at: string;
  offsetMs: number;
  channel: ProcessEvent["channel"];
  kind: string;
  payload: Record<string, unknown>;
  objective?: string | null;
};

export type RecordingMarker = {
  seq: number;
  at: string;
  offsetMs: number;
  objective: string;
  name: string;
};

// GET /api/v1/instances/{id}/recording → { recording }
export type InstanceRecording = {
  instanceId: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  events: RecordingEvent[];
  markers: RecordingMarker[];
};

// GET /api/v1/instances/{id}/participants → { participants, total }
export type InstanceParticipant = {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  roleLabel: string;
  owner: boolean;
  joinedAt?: string;
};

// GET /api/v1/archives?from&to&sceneKey&participant&archiveNo&page&pageSize
export type ArchiveEntry = {
  archiveNo: string;
  instanceId: string;
  sceneKey: string;
  sceneName: string;
  exerciseCode: string;
  participants: Array<{ username: string; displayName: string }>;
  actorName: string;
  score: number | null;
  reviewScore: number | null;
  submittedAt: string;
  archivedAt: string;
  exportedAt?: string | null;
};

export type ArchivePage = {
  items: ArchiveEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

// GET /api/v1/archives/{archiveNo}/export?format=html|pdf → { export }
export type ArchiveFile = {
  archiveNo: string;
  format: "html" | "pdf";
  filename: string;
  downloadUrl: string;
  generatedAt: string;
};

// POST /api/v1/archives/export { archiveNos } → { export }
export type ArchiveBundle = {
  archiveNos: string[];
  count: number;
  filename: string;
  downloadUrl: string;
  expiresAt: string;
};

// GET /api/v1/scenes/targets?sceneKey= → { targets, total }
export type TargetBuildState = "built" | "building" | "failed" | "pending";

export type SceneTargetBuild = {
  sceneKey: string;
  key: string;
  name: string;
  image: string;
  status: TargetBuildState;
  build: {
    state: TargetBuildState;
    message: string;
    updatedAt: string;
  };
};

// POST /api/v1/scenes/packages/validate（multipart）→ { validation }
export type PackageCheck = {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
};

export type PackageValidation = {
  sceneKey: string;
  name: string;
  semver: string;
  sha256: string;
  size: number;
  targets: number;
  objectives: number;
  status: string;
  passed: boolean;
  checks: PackageCheck[];
  warnings: string[];
};
