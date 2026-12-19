import type {
  ArchiveEntry,
  AuditLog,
  Authorization,
  Exercise,
  Instance,
  PortalContent,
  ProcessEvent,
  Report,
  SceneManifest,
  SceneObjective,
  SceneRow,
  SceneStage,
  SceneTarget,
  ScoreSheet,
} from "../types";

// ---------------------------------------------------------------------------
// mock 适配层的固定内容。仅在真实接口不可用时启用，页面不直接依赖本文件。
// 数据覆盖五个页面所需的全部视图：门户、场景详情、工作台、复盘、审计。
// ---------------------------------------------------------------------------

const NET_CORE = "10.60.10.0/24";
const NET_LATERAL = "10.60.20.0/24";
const NET_CLOUD = "10.60.30.0/24";

const iso = (offsetMinutes: number) => new Date(Date.now() + offsetMinutes * 60_000).toISOString();

function target(
  key: string,
  name: string,
  image: string,
  scheme: string,
  internalPort: number,
  channel: string,
  network: string,
): SceneTarget {
  return { key, name, image, scheme, internalPort, network, channel, healthcheck: scheme === "ssh" ? "" : "/healthz" };
}

function stage(stageName: string, technique: string, targetKey: string, description: string): SceneStage {
  return { stage: stageName, technique, target: targetKey, description };
}

function objective(key: string, name: string, points: number, skillPoints: string[]): SceneObjective {
  return { key, name, points, skillPoints };
}

type SceneSeed = {
  key: string;
  name: string;
  type: string;
  domain: string;
  depth: string;
  status: string;
  summary: string;
  skills: string[];
  targets: SceneTarget[];
  stages: SceneStage[];
  objectives: SceneObjective[];
  flags: Record<string, string>;
  semver: string;
};

const SCENE_SEEDS: SceneSeed[] = [
  {
    key: "demo-web-rce",
    name: "示例：Web 入口命令执行",
    type: "REPRO",
    domain: "K1",
    depth: "L2",
    status: "published",
    semver: "1.0.0",
    summary: "通过公开入口的注入点获取命令执行权限，完成从边界突破到主机信息收集的完整验证。",
    skills: ["web.injection", "web.rce", "linux.recon"],
    targets: [
      target("edge-web", "边界 Web 应用", "hysl/target-web-rce:1.0.0", "http", 8080, "browser_terminal", NET_CORE),
      target("jump-ssh", "运维跳板机", "hysl/target-jumpbox:1.0.0", "ssh", 22, "jumpbox", NET_CORE),
    ],
    stages: [
      stage("侦察", "目录与参数探测", "edge-web", "识别入口服务的路由结构与可控参数。"),
      stage("利用", "注入获取命令执行", "edge-web", "在参数拼接处构造载荷，获得服务器命令执行能力。"),
      stage("后渗透", "主机信息收集", "edge-web", "读取主机标识文件，确认权限与运行环境。"),
    ],
    objectives: [
      objective("flag-rce", "获取命令执行权限", 100, ["web.injection", "web.rce"]),
      objective("flag-host", "读取主机标识", 60, ["linux.recon"]),
    ],
    flags: { "flag-rce": "HYSL{rce_via_parameter_injection}", "flag-host": "HYSL{host_identity_recovered}" },
  },
  {
    key: "web-ssrf-cloudmeta",
    name: "SSRF 到云元数据",
    type: "CHAIN",
    domain: "K1",
    depth: "L3",
    status: "published",
    semver: "2.1.0",
    summary: "从图片抓取接口的 SSRF 出发，读取实例元数据并获取临时凭据，完成云上横向的完整链路。",
    skills: ["web.ssrf", "cloud.metadata", "auth.token"],
    targets: [
      target("portal-api", "对外门户 API", "hysl/target-portal-api:2.1.0", "http", 8080, "browser_terminal", NET_CORE),
      target("metadata-svc", "实例元数据服务", "hysl/target-cloud-meta:2.1.0", "http", 80, "browser_terminal", NET_CLOUD),
      target("cloud-iam", "云 IAM 控制面", "hysl/target-cloud-iam:2.1.0", "https", 443, "browser_terminal", NET_CLOUD),
    ],
    stages: [
      stage("入口", "图片抓取参数探测", "portal-api", "定位可控制目标地址的抓取参数。"),
      stage("突破", "SSRF 读取元数据", "metadata-svc", "通过内网地址访问实例元数据，获取临时凭据。"),
      stage("横向", "临时凭据换取权限", "cloud-iam", "使用凭据调用控制面接口，确认权限边界。"),
    ],
    objectives: [
      objective("flag-ssrf", "确认 SSRF 可达内网", 80, ["web.ssrf"]),
      objective("flag-metadata", "读取实例元数据", 70, ["cloud.metadata"]),
      objective("flag-iam", "换取有效临时凭据", 60, ["auth.token", "cloud.metadata"]),
    ],
    flags: { "flag-ssrf": "HYSL{ssrf_internal_reach}", "flag-metadata": "HYSL{metadata_role_arn}", "flag-iam": "HYSL{temp_credential_valid}" },
  },
  {
    key: "api-bola-order",
    name: "订单接口越权与批量导出",
    type: "CHAIN",
    domain: "K2",
    depth: "L2",
    status: "published",
    semver: "1.3.2",
    summary: "利用对象级授权缺失读取他人订单，并借助导出接口放大影响范围。",
    skills: ["api.bola", "api.export", "data.mask"],
    targets: [
      target("order-api", "订单服务", "hysl/target-order-api:1.3.2", "http", 8080, "browser_terminal", NET_CORE),
      target("report-worker", "导出任务节点", "hysl/target-report-worker:1.3.2", "http", 9000, "jumpbox", NET_CORE),
    ],
    stages: [
      stage("侦察", "订单标识枚举", "order-api", "分析订单 ID 与用户绑定关系。"),
      stage("利用", "对象级越权读取", "order-api", "替换订单归属标识读取他人数据。"),
      stage("放大", "导出任务注入", "report-worker", "向导出任务提交超范围查询条件。"),
    ],
    objectives: [
      objective("flag-bola", "越权读取他人订单", 80, ["api.bola"]),
      objective("flag-export", "触发超范围导出", 70, ["api.export", "data.mask"]),
    ],
    flags: { "flag-bola": "HYSL{order_idor_confirmed}", "flag-export": "HYSL{export_scope_bypass}" },
  },
  {
    key: "oauth-token-confusion",
    name: "OAuth 令牌受众混淆",
    type: "CHAIN",
    domain: "K3",
    depth: "L3",
    status: "published",
    semver: "1.1.0",
    summary: "利用受众校验缺失把低权限令牌用于高权限服务，完成权限提升与持久化。",
    skills: ["auth.oauth", "auth.jwt", "iam.role"],
    targets: [
      target("sso-gateway", "统一认证网关", "hysl/target-sso:1.1.0", "https", 443, "browser_terminal", NET_CORE),
      target("admin-console", "运营管理台", "hysl/target-admin-console:1.1.0", "http", 8080, "browser_terminal", NET_CORE),
    ],
    stages: [
      stage("侦察", "令牌结构与受众分析", "sso-gateway", "比对不同客户端令牌的声明差异。"),
      stage("利用", "跨服务令牌复用", "admin-console", "将低权限令牌用于管理接口。"),
      stage("维持", "后门客户端注册", "sso-gateway", "注册可长期换取令牌的客户端。"),
    ],
    objectives: [
      objective("flag-aud", "确认受众校验缺失", 70, ["auth.jwt"]),
      objective("flag-admin", "访问管理接口", 90, ["auth.oauth", "iam.role"]),
      objective("flag-client", "注册后门客户端", 60, ["auth.oauth"]),
    ],
    flags: { "flag-aud": "HYSL{audience_not_checked}", "flag-admin": "HYSL{admin_console_reached}", "flag-client": "HYSL{rogue_client_registered}" },
  },
  {
    key: "linux-suid-escape",
    name: "主机 SUID 提权链",
    type: "REPRO",
    domain: "K4",
    depth: "L2",
    status: "published",
    semver: "1.0.4",
    summary: "从低权限 Web Shell 出发，定位配置不当的 SUID 程序并完成提权与持久化验证。",
    skills: ["linux.recon", "linux.privesc", "host.persistence"],
    targets: [
      target("app-host", "应用主机", "hysl/target-linux-host:1.0.4", "ssh", 22, "jumpbox", NET_CORE),
      target("bastion", "运维跳板", "hysl/target-jumpbox:1.0.4", "ssh", 22, "jumpbox", NET_CORE),
    ],
    stages: [
      stage("侦察", "本地信息收集", "app-host", "枚举用户、服务与文件权限。"),
      stage("利用", "SUID 程序提权", "app-host", "利用配置缺陷获取 root 权限。"),
      stage("维持", "计划任务驻留", "app-host", "验证持久化路径是否可行。"),
    ],
    objectives: [
      objective("flag-privesc", "获取 root 权限", 90, ["linux.privesc"]),
      objective("flag-persist", "写入计划任务", 60, ["host.persistence"]),
    ],
    flags: { "flag-privesc": "HYSL{suid_root_shell}", "flag-persist": "HYSL{cron_persistence_set}" },
  },
  {
    key: "ad-dcsync-shadow",
    name: "域内凭证窃取与横向",
    type: "CHAIN",
    domain: "K5",
    depth: "L3",
    status: "gray",
    semver: "1.2.0",
    summary: "在授权域环境中复现凭证窃取与横向移动，验证检测规则与访问控制的有效性。",
    skills: ["ad.enum", "network.lateral", "credential.dump"],
    targets: [
      target("dc-core", "域控节点", "hysl/target-dc:1.2.0", "tcp", 389, "jumpbox", NET_LATERAL),
      target("file-srv", "文件服务器", "hysl/target-file-srv:1.2.0", "tcp", 445, "browser_terminal", NET_LATERAL),
    ],
    stages: [
      stage("侦察", "域内资产与权限枚举", "dc-core", "梳理域内主机与高权限账户。"),
      stage("利用", "凭证复制", "dc-core", "验证凭证复制权限是否被错误授予。"),
      stage("横向", "文件服务器访问", "file-srv", "使用获取的凭据访问共享资源。"),
    ],
    objectives: [
      objective("flag-enum", "确认域内枚举可达", 60, ["ad.enum"]),
      objective("flag-dump", "获取域内凭据", 100, ["credential.dump"]),
      objective("flag-lateral", "完成横向访问", 70, ["network.lateral"]),
    ],
    flags: { "flag-enum": "HYSL{domain_enum_ok}", "flag-dump": "HYSL{dcsync_credential}", "flag-lateral": "HYSL{smb_lateral_ok}" },
  },
  {
    key: "k8s-rbac-pivot",
    name: "容器逃逸与集群横向",
    type: "CHAIN",
    domain: "K6",
    depth: "L3",
    status: "published",
    semver: "1.4.0",
    summary: "从工作负载的 ServiceAccount 权限出发，利用编排配置缺陷实现集群内横向。",
    skills: ["container.escape", "k8s.rbac", "cloud.token"],
    targets: [
      target("workload", "业务工作负载", "hysl/target-k8s-workload:1.4.0", "http", 8080, "browser_terminal", NET_CLOUD),
      target("api-server", "集群 API Server", "hysl/target-k8s-api:1.4.0", "https", 6443, "browser_terminal", NET_CLOUD),
    ],
    stages: [
      stage("侦察", "ServiceAccount 权限枚举", "workload", "确认令牌可访问的 API 资源。"),
      stage("利用", "挂载逃逸", "workload", "利用主机路径挂载读取节点信息。"),
      stage("横向", "创建高权限工作负载", "api-server", "在集群内创建可调度的高权限 Pod。"),
    ],
    objectives: [
      objective("flag-rbac", "枚举集群权限", 70, ["k8s.rbac"]),
      objective("flag-escape", "读取节点文件", 90, ["container.escape"]),
      objective("flag-pod", "创建高权限工作负载", 80, ["k8s.rbac", "cloud.token"]),
    ],
    flags: { "flag-rbac": "HYSL{k8s_rbac_enum}", "flag-escape": "HYSL{node_file_read}", "flag-pod": "HYSL{privileged_pod_created}" },
  },
  {
    key: "vault-leak-recovery",
    name: "凭据库泄露与轮换验证",
    type: "REPRO",
    domain: "K7",
    depth: "L2",
    status: "published",
    semver: "1.0.1",
    summary: "从日志与制品中发现明文凭据，验证凭据轮换与最小权限收敛是否到位。",
    skills: ["secret.scan", "credential.rotate", "data.mask"],
    targets: [
      target("vault-svc", "凭据服务", "hysl/target-vault:1.0.1", "https", 8200, "browser_terminal", NET_CORE),
      target("log-store", "日志检索节点", "hysl/target-log-store:1.0.1", "http", 9200, "jumpbox", NET_CORE),
    ],
    stages: [
      stage("发现", "日志与制品扫描", "log-store", "定位写入日志的明文凭据。"),
      stage("利用", "凭据可用性验证", "vault-svc", "确认泄露凭据仍可换取高权限令牌。"),
      stage("验证", "轮换后失效复核", "vault-svc", "确认轮换流程使旧凭据立即失效。"),
    ],
    objectives: [
      objective("flag-secret", "发现明文凭据", 70, ["secret.scan"]),
      objective("flag-vault", "验证凭据可用", 80, ["credential.rotate", "data.mask"]),
    ],
    flags: { "flag-secret": "HYSL{plaintext_secret_found}", "flag-vault": "HYSL{vault_token_valid}" },
  },
  {
    key: "npm-dependency-backdoor",
    name: "依赖投毒应急响应",
    type: "IR",
    domain: "K8",
    depth: "L3",
    status: "published",
    semver: "1.5.0",
    summary: "模拟依赖包被植入后门后的应急处置：定位、隔离、取证与恢复验证。",
    skills: ["supply.audit", "ir.triage", "forensic.evidence"],
    targets: [
      target("build-runner", "构建节点", "hysl/target-ci-runner:1.5.0", "ssh", 22, "jumpbox", NET_CORE),
      target("registry-mirror", "制品仓库", "hysl/target-registry:1.5.0", "http", 8081, "browser_terminal", NET_CORE),
    ],
    stages: [
      stage("发现", "异常出站流量", "build-runner", "从告警确认构建节点异常外联。"),
      stage("处置", "隔离与证据保全", "build-runner", "隔离节点并固定进程与文件证据。"),
      stage("恢复", "回滚依赖并复核", "registry-mirror", "回滚受影响版本并验证构建产物。"),
    ],
    objectives: [
      objective("flag-ioc", "定位后门包", 70, ["supply.audit"]),
      objective("flag-contain", "完成隔离与取证", 90, ["ir.triage", "forensic.evidence"]),
      objective("flag-restore", "恢复并验证构建", 80, ["supply.audit"]),
    ],
    flags: { "flag-ioc": "HYSL{malicious_package_found}", "flag-contain": "HYSL{evidence_preserved}", "flag-restore": "HYSL{clean_build_verified}" },
  },
  {
    key: "log-tamper-hunt",
    name: "日志篡改检测与规避对抗",
    type: "IR",
    domain: "K9",
    depth: "L2",
    status: "published",
    semver: "1.2.3",
    summary: "从时间线断点与告警缺失出发，还原攻击者清理日志的路径并验证检测规则。",
    skills: ["log.forensic", "detect.rule", "ir.timeline"],
    targets: [
      target("siem-node", "SIEM 节点", "hysl/target-siem:1.2.3", "http", 5601, "browser_terminal", NET_CORE),
      target("app-node", "应用节点", "hysl/target-app-node:1.2.3", "ssh", 22, "jumpbox", NET_CORE),
    ],
    stages: [
      stage("发现", "日志时间线断点", "siem-node", "定位缺失的时间窗口。"),
      stage("分析", "清理命令还原", "app-node", "从进程与历史记录还原清理动作。"),
      stage("验证", "检测规则复核", "siem-node", "确认规则可命中同源行为。"),
    ],
    objectives: [
      objective("flag-gap", "定位日志缺口", 60, ["log.forensic", "ir.timeline"]),
      objective("flag-rule", "还原清理路径", 80, ["detect.rule"]),
    ],
    flags: { "flag-gap": "HYSL{log_gap_located}", "flag-rule": "HYSL{cleanup_path_rebuilt}" },
  },
  {
    key: "ransomware-triage",
    name: "勒索事件取证与恢复",
    type: "IR",
    domain: "K10",
    depth: "L4",
    status: "published",
    semver: "2.0.0",
    summary: "面向复杂勒索事件的分级、取证、遏制与恢复演练，强调证据链与恢复验证。",
    skills: ["ir.triage", "forensic.evidence", "ir.recovery", "network.contain"],
    targets: [
      target("file-share", "文件共享节点", "hysl/target-file-share:2.0.0", "tcp", 445, "jumpbox", NET_CORE),
      target("backup-node", "备份节点", "hysl/target-backup:2.0.0", "ssh", 22, "jumpbox", NET_CORE),
      target("edr-console", "终端检测平台", "hysl/target-edr:2.0.0", "https", 443, "browser_terminal", NET_CORE),
    ],
    stages: [
      stage("分级", "事件定级与影响面", "edr-console", "确认加密文件范围与受影响主机。"),
      stage("取证", "证据保全与样本提取", "file-share", "固定样本、进程与登录记录。"),
      stage("遏制", "隔离受感染网段", "backup-node", "阻断横向并保护备份通道。"),
      stage("恢复", "恢复与回归验证", "backup-node", "从备份恢复并验证完整性。"),
    ],
    objectives: [
      objective("flag-scope", "确认受影响范围", 80, ["ir.triage"]),
      objective("flag-evidence", "完成证据保全", 100, ["forensic.evidence"]),
      objective("flag-recover", "恢复并验证数据", 90, ["ir.recovery", "network.contain"]),
    ],
    flags: { "flag-scope": "HYSL{ransom_scope_mapped}", "flag-evidence": "HYSL{evidence_chain_ok}", "flag-recover": "HYSL{restore_verified}" },
  },
  {
    key: "ci-runner-poison",
    name: "CI Runner 投毒与制品污染",
    type: "REPRO",
    domain: "K8",
    depth: "L2",
    status: "published",
    semver: "1.0.6",
    summary: "复现流水线权限过宽导致的构建节点投毒，验证制品完整性与构建隔离。",
    skills: ["ci.pipeline", "supply.artifact", "container.escape"],
    targets: [
      target("ci-runner", "共享构建节点", "hysl/target-ci-runner:1.0.6", "http", 8080, "browser_terminal", NET_CORE),
      target("artifact-store", "制品存储", "hysl/target-artifact:1.0.6", "http", 9000, "browser_terminal", NET_CORE),
    ],
    stages: [
      stage("侦察", "流水线配置分析", "ci-runner", "确认构建任务可访问的凭据与路径。"),
      stage("利用", "构建脚本注入", "ci-runner", "在合法构建流程中植入污染步骤。"),
      stage("验证", "制品污染确认", "artifact-store", "确认产物哈希与预期不一致。"),
    ],
    objectives: [
      objective("flag-pipeline", "获取流水线凭据", 70, ["ci.pipeline"]),
      objective("flag-artifact", "污染构建产物", 80, ["supply.artifact", "container.escape"]),
    ],
    flags: { "flag-pipeline": "HYSL{ci_token_exposed}", "flag-artifact": "HYSL{artifact_poisoned}" },
  },
];

const DOMAIN_LABELS: Record<string, string> = {
  K1: "Web 应用安全",
  K2: "API 与微服务安全",
  K3: "身份认证与访问控制",
  K4: "主机与操作系统",
  K5: "网络与流量对抗",
  K6: "容器与云原生",
  K7: "数据与凭据安全",
  K8: "供应链与依赖",
  K9: "日志与检测对抗",
  K10: "应急响应与取证",
};

const DEPTH_LABELS: Record<string, string> = {
  L1: "单点漏洞验证",
  L2: "多步利用与横向",
  L3: "完整攻击链与权限维持",
  L4: "复杂对抗与溯源反制",
};

const TYPE_LABELS: Record<string, string> = { REPRO: "漏洞复现", CHAIN: "攻击链", IR: "应急响应" };

export const MOCK_FLAGS: Record<string, Record<string, string>> = Object.fromEntries(
  SCENE_SEEDS.map((seed) => [seed.key, seed.flags]),
);

function buildManifest(seed: SceneSeed): SceneManifest {
  const commonProhibited = [
    "禁止攻击授权网段以外的资产",
    "禁止使用破坏性载荷影响宿主机或其他实例",
    "禁止将获取的凭据用于演练之外用途",
  ];
  return {
    key: seed.key,
    name: seed.name,
    type: seed.type,
    knowledgeDomain: seed.domain,
    domainLabel: DOMAIN_LABELS[seed.domain],
    depth: seed.depth,
    depthLabel: DEPTH_LABELS[seed.depth],
    summary: seed.summary,
    skillPoints: seed.skills,
    targets: seed.targets,
    objectives: seed.objectives,
    attackPath: seed.stages,
    compliance: {
      prohibitedActions: commonProhibited,
      dataPolicy: "演练数据仅限本次演练使用，演练结束后随实例销毁。",
      networkPolicy: `靶标仅加入 ${seed.targets[0]?.network ?? NET_CORE} 演练网络，禁止访问互联网与管理网段。`,
    },
    live:
      seed.status === "published"
        ? {
            id: `${seed.key}-v${seed.semver}`,
            semver: seed.semver,
            state: "published",
            grayPercent: 0,
            sha256: "9f2c5ab41d7a8e6c0b31fe94a5d2c7b8e6f01a3d5c9b2e4f7a8d0c1b3e5f7a9d",
            publishedAt: iso(-60 * 24 * 6),
          }
        : null,
    gray:
      seed.status === "gray"
        ? {
            id: `${seed.key}-v${seed.semver}-gray`,
            semver: seed.semver,
            state: "gray",
            grayPercent: 20,
            sha256: "3b7d1f0a9c2e4b6d8f0a1c3e5b7d9f1a2c4e6b8d0f2a4c6e8b0d1f3a5c7e9b0d",
          }
        : null,
  };
}

export const MOCK_MANIFESTS: Record<string, SceneManifest> = Object.fromEntries(
  SCENE_SEEDS.map((seed) => [seed.key, buildManifest(seed)]),
);

export const MOCK_SCENES: SceneRow[] = SCENE_SEEDS.map((seed) => {
  const manifest = MOCK_MANIFESTS[seed.key];
  return {
    key: seed.key,
    name: seed.name,
    type: seed.type,
    knowledgeDomain: seed.domain,
    depth: seed.depth,
    status: seed.status,
    summary: seed.summary,
    skillPoints: seed.skills,
    liveSemver: seed.status === "published" ? seed.semver : undefined,
    graySemver: seed.status === "gray" ? seed.semver : undefined,
    grayPercent: seed.status === "gray" ? 20 : undefined,
    updatedAt: iso(-60 * 24 * 3),
    manifest,
  };
});

export const MOCK_PORTAL: PortalContent = {
  brand: "浩宇攻防实验室",
  slogan: "在授权环境中，练真本事",
  intro:
    "面向企业内部安全团队的授权攻防演练靶场：以主流业务漏洞与真实攻防链为素材，覆盖漏洞复现、攻击链与应急响应三类场景，K1–K10 知识域与 L1–L4 深度分级，全程留痕、可审计、可复盘。",
  capabilities: [
    { title: "真实靶标与双通道作业", description: "浏览器终端与跳板机 SSH 双通道，贴近真实作业方式，关键操作全程留痕。" },
    { title: "授权即边界", description: "授权书绑定目标网段、时间窗、参与人与禁止行为；未签署不开局，到期强制销毁。" },
    { title: "K1–K10 知识域矩阵", description: "十个知识域 × 四级深度，用矩阵识别团队能力盲区，而不是只统计完成数量。" },
    { title: "可解释评分", description: "关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分，明细逐项公开。" },
    { title: "场景工程化", description: "scene.yaml + hysl 工具链，版本化、可灰度、上架零停机，离线环境可导入。" },
    { title: "全程可复盘", description: "过程事件、时间线回放、四段式报告与归档编号，形成可追溯的演练档案。" },
  ],
  compliance: [
    "所有靶标仅部署在授权书声明的目标网段与时间窗内，超范围操作一律拒绝。",
    "开局前须完成授权书签署与参与人确认，未签署不可开局，授权不存在续期接口。",
    "授权到期后平台自动销毁全部实例与容器，并保留审计记录用于合规复核。",
    "演练数据与过程记录仅用于内部复盘与合规审计，不对外提供、不用于绩效之外的用途。",
    "审计日志仅追加写入，任何角色（含靶场管理员）均无修改与删除权限。",
  ],
  entries: [
    { key: "range", title: "进入靶场", description: "登录后进入演练大厅，选择场景、确认授权并开局。", path: "/console", permission: "exercise:read" },
    { key: "login", title: "登录", description: "使用平台账号登录，按角色获得演练、指挥、审计或平台能力。", path: "/login" },
    { key: "screen", title: "态势大屏", description: "实时查看实例、知识域覆盖与评分排行。", path: "/screen", permission: "metrics:read" },
    { key: "studio", title: "场景工作室", description: "上传场景包，完成试跑、灰度与上架。", path: "/studio", permission: "scene:publish" },
  ],
  domains: DOMAIN_LABELS,
  depths: DEPTH_LABELS,
  types: TYPE_LABELS,
};

export const MOCK_AUTHORIZATIONS: Authorization[] = [
  {
    id: "authz-demo-0001",
    code: "AUTHZ-DEMO-0001",
    title: "示例演练授权书（本地演示）",
    targetCidrs: ["10.60.0.0/16"],
    windowStart: iso(-60),
    windowEnd: iso(60 * 24),
    participants: ["commander1", "trainee1", "trainee2", "admin"],
    prohibitedActions: [
      "禁止攻击授权网段以外的任何资产",
      "禁止使用破坏性载荷影响宿主机或其他实例",
      "禁止将获取的凭据用于非演练用途",
    ],
    status: "signed",
    signerName: "林岚",
    signerOrg: "浩宇软件 安全部",
    signatureHash: "c4f8a2e6b0d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f1a3c5e7b9d1f3a5",
    signedAt: iso(-90),
    effective: true,
    createdAt: iso(-120),
  },
  {
    id: "authz-demo-0002",
    code: "AUTHZ-DEMO-0002",
    title: "季度红蓝对抗授权书（待签署）",
    targetCidrs: ["10.60.20.0/24"],
    windowStart: iso(60 * 24),
    windowEnd: iso(60 * 24 * 6),
    participants: ["commander1", "trainee1"],
    prohibitedActions: ["禁止攻击授权网段以外的任何资产", "禁止留存任何业务数据副本"],
    status: "draft",
    signerName: "",
    signerOrg: "",
    signatureHash: null,
    signedAt: null,
    effective: false,
    createdAt: iso(-30),
  },
];

export const MOCK_EXERCISES: Exercise[] = [
  {
    id: "exercise-demo-0001",
    code: "EX-DEMO-001",
    name: "示例：Web 入口命令执行演练",
    sceneKey: "demo-web-rce",
    status: "active",
    startAt: iso(-60),
    endAt: iso(60 * 8),
    authorizationId: "authz-demo-0001",
    activatedAt: iso(-58),
  },
  {
    id: "exercise-demo-0002",
    code: "EX-Q3-014",
    name: "第三季度红蓝对抗（准备中）",
    sceneKey: "web-ssrf-cloudmeta",
    status: "draft",
    startAt: iso(60 * 24),
    endAt: iso(60 * 24 * 2),
    authorizationId: "authz-demo-0002",
  },
];

export const RUNNING_INSTANCE_ID = "11111111-1111-4111-8111-111111111111";
export const REVIEW_INSTANCE_ID = "22222222-2222-4222-8222-222222222222";

export const MOCK_INSTANCES: Instance[] = [
  {
    id: RUNNING_INSTANCE_ID,
    exerciseId: "exercise-demo-0001",
    sceneKey: "demo-web-rce",
    targetKey: "edge-web",
    ownerId: "user-trainee1",
    status: "running",
    accessUrl: "http://10.60.10.11:18080",
    terminalPath: `/ws/v1/terminal/${RUNNING_INSTANCE_ID}`,
    jumpboxAvailable: true,
    expiresAt: iso(118),
    createdAt: iso(-36),
    startedAt: iso(-32),
  },
  {
    id: REVIEW_INSTANCE_ID,
    exerciseId: "exercise-demo-0001",
    sceneKey: "web-ssrf-cloudmeta",
    targetKey: "portal-api",
    ownerId: "user-trainee1",
    status: "stopped",
    accessUrl: null,
    jumpboxAvailable: false,
    expiresAt: iso(60 * 4),
    createdAt: iso(-60 * 30),
    startedAt: iso(-60 * 29),
    stoppedAt: iso(-60 * 24),
  },
];

export const MOCK_SCORES: Record<string, ScoreSheet> = {
  [RUNNING_INSTANCE_ID]: {
    id: "score-running-0001",
    instanceId: RUNNING_INSTANCE_ID,
    actorId: "user-trainee1",
    depth: "L2",
    levelScore: 100,
    depthCoefficient: 1.2,
    skillCoverage: 6.67,
    deductions: 0,
    processScore: 7.5,
    reportScore: 0,
    total: 134.17,
    detail: {
      formula: "关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分",
      depth: "L2",
      achievedObjectives: ["flag-rce"],
      coveredSkillPoints: ["web.injection", "web.rce"],
      declaredSkillPoints: ["web.injection", "web.rce", "linux.recon"],
      skillCoverageRatio: 0.6667,
      processEvents: 11,
      processChannels: ["browser_terminal", "jumpbox"],
      prohibitedViolations: 0,
      reportReviewed: false,
    },
    computedAt: iso(-8),
  },
  [REVIEW_INSTANCE_ID]: {
    id: "score-review-0002",
    instanceId: REVIEW_INSTANCE_ID,
    actorId: "user-trainee1",
    depth: "L3",
    levelScore: 210,
    depthCoefficient: 1.5,
    skillCoverage: 20,
    deductions: 5,
    processScore: 9.1,
    reportScore: 17,
    total: 356.1,
    detail: {
      formula: "关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分",
      depth: "L3",
      achievedObjectives: ["flag-ssrf", "flag-metadata", "flag-iam"],
      coveredSkillPoints: ["auth.token", "cloud.metadata", "web.ssrf"],
      declaredSkillPoints: ["web.ssrf", "cloud.metadata", "auth.token"],
      skillCoverageRatio: 1,
      processEvents: 26,
      processChannels: ["browser_terminal", "jumpbox"],
      prohibitedViolations: 1,
      reportReviewed: true,
    },
    sealedAt: iso(-60 * 20),
    computedAt: iso(-60 * 21),
  },
};

const ev = (
  id: number,
  instanceId: string,
  channel: ProcessEvent["channel"],
  kind: string,
  offsetMinutes: number,
  payload: Record<string, unknown>,
): ProcessEvent => ({
  id,
  instanceId,
  actorId: "user-trainee1",
  channel,
  kind,
  payload,
  occurredAt: iso(offsetMinutes),
});

export const MOCK_PROCESS_EVENTS: Record<string, ProcessEvent[]> = {
  [RUNNING_INSTANCE_ID]: [
    ev(1, RUNNING_INSTANCE_ID, "browser_terminal", "terminal.open", -32, { cols: 120, rows: 34 }),
    ev(2, RUNNING_INSTANCE_ID, "browser_terminal", "command", -31, {
      command: "id && uname -a",
      summary: "确认容器用户与内核版本",
      output: "uid=1000(hysl) gid=1000(hysl)\nLinux edge-web 6.1.0-hysl #1 SMP x86_64 GNU/Linux",
    }),
    ev(3, RUNNING_INSTANCE_ID, "browser_terminal", "command", -29, {
      command: "curl -s http://10.60.10.11:8080/healthz",
      summary: "入口服务探活",
      output: "{\"status\":\"ok\",\"service\":\"edge-web\",\"build\":\"1.0.0\"}",
    }),
    ev(4, RUNNING_INSTANCE_ID, "browser_terminal", "command", -26, {
      command: "ffuf -u http://10.60.10.11:8080/FUZZ -w routes.txt",
      summary: "路由与参数探测",
      output: "/ping  [200]  /healthz [200]  /admin [403]  /api/debug [401]",
    }),
    ev(5, RUNNING_INSTANCE_ID, "browser_terminal", "command", -22, {
      command: "curl -s 'http://10.60.10.11:8080/ping?host=127.0.0.1;id'",
      summary: "构造注入载荷验证命令执行",
      output: "PING 127.0.0.1 (127.0.0.1): 56 data bytes\nuid=1000(hysl) gid=1000(hysl) groups=1000(hysl)",
    }),
    ev(6, RUNNING_INSTANCE_ID, "browser_terminal", "flag.submit", -20, { objective: "flag-rce", correct: true }),
    ev(7, RUNNING_INSTANCE_ID, "jumpbox", "jumpbox.open", -16, { host: "10.60.10.12", port: "2222", username: "hysl" }),
    ev(8, RUNNING_INSTANCE_ID, "jumpbox", "command", -14, {
      command: "ssh hysl@10.60.10.12 -p 2222",
      summary: "跳板机通道建立",
      output: "Warning: Permanently added '[10.60.10.12]:2222' to the list of known hosts.\nhysl@jumpbox:~$",
    }),
    ev(9, RUNNING_INSTANCE_ID, "browser_terminal", "command", -9, {
      command: "cat /etc/hostname && cat /proc/1/cgroup",
      summary: "主机标识收集",
      output: "edge-web-7d9f4c\n0::/docker/7b21a4c9f0e2",
    }),
    ev(10, RUNNING_INSTANCE_ID, "browser_terminal", "hint", -7, { hint: "主机标识通常在容器根目录或环境变量中", penalty: 2 }),
    ev(11, RUNNING_INSTANCE_ID, "browser_terminal", "command", -3, {
      command: "ls -la /opt/app && env | sort",
      summary: "环境变量与目录枚举",
      output: "total 24\ndrwxr-xr-x 1 hysl hysl 4096 app\ndrwxr-xr-x 1 root root 4096 conf\nAPP_ENV=range\nHOST_FLAG_PATH=/opt/app/.host_id",
    }),
  ],
  [REVIEW_INSTANCE_ID]: [
    ev(21, REVIEW_INSTANCE_ID, "browser_terminal", "terminal.open", -60 * 29, { cols: 132, rows: 36 }),
    ev(22, REVIEW_INSTANCE_ID, "browser_terminal", "command", -60 * 29 + 1, {
      command: "curl -s http://10.60.10.21:8080/api/images/fetch?url=http://example.com",
      summary: "确认图片抓取接口",
      output: "{\"cached\":false,\"bytes\":1256,\"contentType\":\"text/html\"}",
    }),
    ev(23, REVIEW_INSTANCE_ID, "browser_terminal", "command", -60 * 29 + 4, {
      command: "curl -s 'http://10.60.10.21:8080/api/images/fetch?url=http://127.0.0.1:80/'",
      summary: "SSRF 探测本机端口",
      output: "HTTP/1.1 200 OK\nServer: nginx/1.25.3\nX-Upstream: 127.0.0.1:80",
    }),
    ev(24, REVIEW_INSTANCE_ID, "browser_terminal", "command", -60 * 29 + 7, {
      command: "curl -s 'http://10.60.10.21:8080/api/images/fetch?url=http://169.254.169.254/latest/meta-data/'",
      summary: "访问云元数据服务",
      output: "iam/\nhostname\ninstance-id\nplacement/",
    }),
    ev(25, REVIEW_INSTANCE_ID, "browser_terminal", "flag.submit", -60 * 29 + 9, { objective: "flag-ssrf", correct: true }),
    ev(26, REVIEW_INSTANCE_ID, "browser_terminal", "command", -60 * 28, {
      command: "curl -s http://169.254.169.254/latest/meta-data/iam/security-credentials/",
      summary: "枚举实例角色",
      output: "portal-api-role",
    }),
    ev(27, REVIEW_INSTANCE_ID, "browser_terminal", "flag.submit", -60 * 28 + 2, { objective: "flag-metadata", correct: true }),
    ev(28, REVIEW_INSTANCE_ID, "jumpbox", "jumpbox.open", -60 * 27, { host: "10.60.30.10", port: "2222", username: "hysl" }),
    ev(29, REVIEW_INSTANCE_ID, "jumpbox", "command", -60 * 26, {
      command: "aws sts get-caller-identity",
      summary: "验证临时凭据身份",
      output: "{\"UserId\":\"AROAEXAMPLE:portal-api\",\"Account\":\"123456789012\",\"Arn\":\"arn:aws:sts::123456789012:assumed-role/portal-api-role/i-0a1b2c3d\"}",
    }),
    ev(30, REVIEW_INSTANCE_ID, "jumpbox", "command", -60 * 26 + 3, {
      command: "aws iam list-attached-role-policies --role-name portal-api-role",
      summary: "查看角色策略",
      output: "{\"AttachedPolicies\":[{\"PolicyName\":\"portal-api-readonly\",\"PolicyArn\":\"arn:aws:iam::123456789012:policy/portal-api-readonly\"}]}",
    }),
    ev(31, REVIEW_INSTANCE_ID, "jumpbox", "flag.submit", -60 * 26 + 5, { objective: "flag-iam", correct: true }),
    ev(32, REVIEW_INSTANCE_ID, "browser_terminal", "command", -60 * 25, {
      command: "curl -s http://10.60.30.20/healthz",
      summary: "确认控制面可达",
      output: "{\"status\":\"ok\",\"service\":\"cloud-iam\"}",
    }),
    ev(33, REVIEW_INSTANCE_ID, "jumpbox", "command", -60 * 25 + 4, {
      command: "history | tail -40",
      summary: "整理操作记录用于报告",
      output: "  1  aws sts get-caller-identity\n  2  aws iam list-attached-role-policies --role-name portal-api-role\n  3  exit",
    }),
    ev(34, REVIEW_INSTANCE_ID, "browser_terminal", "command", -60 * 24 - 40, {
      command: "tar czf /tmp/evidence.tgz /var/log/app",
      summary: "固定关键日志证据",
      output: "tar: removing leading '/' from member names",
    }),
    ev(35, REVIEW_INSTANCE_ID, "browser_terminal", "report.submit", -60 * 24 - 20, { sections: 4 }),
    ev(36, REVIEW_INSTANCE_ID, "browser_terminal", "report.review", -60 * 23, { score: 85, reviewer: "commander1" }),
    ev(37, REVIEW_INSTANCE_ID, "browser_terminal", "terminal.close", -60 * 22, { reason: "演练结束" }),
  ],
};

export const MOCK_REPORTS: Record<string, Report> = {
  [REVIEW_INSTANCE_ID]: {
    id: "report-review-0002",
    instanceId: REVIEW_INSTANCE_ID,
    actorId: "user-trainee1",
    submittedAt: iso(-60 * 24 - 20),
    reviewScore: 85,
    reviewedAt: iso(-60 * 23),
    content: {
      scope:
        "依据授权书 AUTHZ-DEMO-0001，在 10.60.0.0/16 网段与授权时间窗内完成 SSRF 到云上横向的验证，不触碰授权范围外的任何资产。",
      attackPath:
        "从图片抓取接口的 url 参数出发，先以 127.0.0.1 验证 SSRF 成立，再访问 169.254.169.254 的元数据服务枚举实例角色，获取临时凭据后调用 IAM 接口确认权限边界。全程未超出授权书声明的 10.60.0.0/16 网段。",
      evidence:
        "1. 抓取接口请求与响应报文（含 127.0.0.1 探测结果）；\n2. 元数据角色名称与临时凭据有效期；\n3. sts get-caller-identity 返回的账号与角色；\n4. 过程记录编号 #21–#37，双通道均有留痕。",
      remediation:
        "1. 抓取接口对目标地址做协议与网段白名单，默认拒绝内网与链路本地地址；\n2. 元数据服务启用 IMDSv2 并限制跳数；\n3. 实例角色策略收敛到最小权限，禁止直接挂载高权限角色；\n4. 对外调用增加出站审计与告警。",
      retrospective:
        "本次演练验证了 SSRF 到云上横向的完整链路。改进点在于证据固定应更早执行，避免环境回收后补证；下次将把关键响应保存为文件并计算哈希，提升报告可复核性。",
      signature: { name: "周野", org: "浩宇软件 安全部", signedAt: iso(-60 * 24 - 10) },
    },
  },
};

// 归档索引的 mock 数据：覆盖多场景、多参与人与分页所需的样本。
// 真实归档由服务端按 reports 表生成，此处仅用于本地 mock 适配层联调。
const ARCHIVE_USERS: Record<string, string> = {
  trainee1: "演练队员·周野",
  trainee2: "演练队员·陈默",
  commander1: "演练负责人·林岚",
  auditor1: "合规审计员·顾清",
  admin: "平台管理员·唐宁",
};

const ARCHIVE_SEEDS: Array<{
  daysAgo: number;
  sceneKey: string;
  exerciseCode: string;
  exerciseName: string;
  targetKey: string;
  owner: string;
  reviewScore: number;
}> = [
  { daysAgo: 1, sceneKey: "demo-web-rce", exerciseCode: "EX-DEMO-001", exerciseName: "Web 入口命令执行演练", targetKey: "edge-web", owner: "trainee1", reviewScore: 88 },
  { daysAgo: 2, sceneKey: "web-ssrf-cloudmeta", exerciseCode: "EX-DEMO-001", exerciseName: "Web 入口命令执行演练", targetKey: "image-fetch", owner: "trainee1", reviewScore: 85 },
  { daysAgo: 3, sceneKey: "api-bola-order", exerciseCode: "EX-Q3-014", exerciseName: "业务 API 越权专项", targetKey: "order-api", owner: "trainee2", reviewScore: 79 },
  { daysAgo: 4, sceneKey: "oauth-token-confusion", exerciseCode: "EX-Q3-014", exerciseName: "业务 API 越权专项", targetKey: "auth-gateway", owner: "trainee2", reviewScore: 92 },
  { daysAgo: 5, sceneKey: "linux-suid-escape", exerciseCode: "EX-Q3-013", exerciseName: "Linux 主机提权专题", targetKey: "suid-host", owner: "trainee1", reviewScore: 81 },
  { daysAgo: 6, sceneKey: "ad-dcsync-shadow", exerciseCode: "EX-Q3-013", exerciseName: "Linux 主机提权专题", targetKey: "dc-primary", owner: "trainee2", reviewScore: 90 },
  { daysAgo: 7, sceneKey: "k8s-rbac-pivot", exerciseCode: "EX-Q3-012", exerciseName: "容器集群横向演练", targetKey: "k8s-api", owner: "trainee1", reviewScore: 84 },
  { daysAgo: 8, sceneKey: "vault-leak-recovery", exerciseCode: "EX-Q3-012", exerciseName: "容器集群横向演练", targetKey: "vault", owner: "trainee2", reviewScore: 76 },
  { daysAgo: 9, sceneKey: "npm-dependency-backdoor", exerciseCode: "EX-Q3-011", exerciseName: "供应链投毒复盘", targetKey: "npm-proxy", owner: "trainee1", reviewScore: 87 },
  { daysAgo: 10, sceneKey: "log-tamper-hunt", exerciseCode: "EX-Q3-011", exerciseName: "供应链投毒复盘", targetKey: "log-sink", owner: "trainee2", reviewScore: 82 },
  { daysAgo: 11, sceneKey: "ransomware-triage", exerciseCode: "EX-Q3-010", exerciseName: "勒索事件应急演练", targetKey: "file-server", owner: "trainee1", reviewScore: 95 },
  { daysAgo: 12, sceneKey: "ci-runner-poison", exerciseCode: "EX-Q3-010", exerciseName: "勒索事件应急演练", targetKey: "ci-runner", owner: "trainee2", reviewScore: 80 },
  { daysAgo: 13, sceneKey: "demo-web-rce", exerciseCode: "EX-Q3-009", exerciseName: "Web 入口命令执行演练", targetKey: "edge-web", owner: "trainee1", reviewScore: 83 },
];

export const MOCK_ARCHIVES: ArchiveEntry[] = ARCHIVE_SEEDS.map((seed, index) => {
  const archivedAt = new Date(Date.now() - seed.daysAgo * 86400_000);
  archivedAt.setHours(9 + (index % 8), 10 + (index % 40), 0, 0);
  const day = [
    archivedAt.getFullYear(),
    String(archivedAt.getMonth() + 1).padStart(2, "0"),
    String(archivedAt.getDate()).padStart(2, "0"),
  ].join("");
  return {
    reportId: `44444444-4444-4444-8444-${String(index + 1).padStart(12, "0")}`,
    archiveNo: `HYSL-AR-${day}-${String(101 + index)}`,
    submittedAt: new Date(archivedAt.getTime() - 45 * 60_000).toISOString(),
    archivedAt: archivedAt.toISOString(),
    exportedAt: index % 3 === 0 ? archivedAt.toISOString() : undefined,
    reviewScore: seed.reviewScore,
    reviewedAt: new Date(archivedAt.getTime() + 30 * 60_000).toISOString(),
    instanceId: `33333333-3333-4333-8333-${String(index + 1).padStart(12, "0")}`,
    exerciseId: `55555555-5555-4555-8555-${String(index + 1).padStart(12, "0")}`,
    exerciseCode: seed.exerciseCode,
    exerciseName: seed.exerciseName,
    sceneKey: seed.sceneKey,
    targetKey: seed.targetKey,
    ownerId: `user-${seed.owner}`,
    ownerUsername: seed.owner,
    ownerDisplayName: ARCHIVE_USERS[seed.owner] ?? seed.owner,
  };
});

const actions: Array<[string, string, string, AuditLog["result"], Record<string, unknown>]> = [
  ["auth.login", "user", "trainee1", "success", { role: "trainee" }],
  ["instance.create", "instance", RUNNING_INSTANCE_ID, "success", { sceneKey: "demo-web-rce" }],
  ["terminal.ticket_issue", "instance", RUNNING_INSTANCE_ID, "success", {}],
  ["instance.flag_submit", "instance", RUNNING_INSTANCE_ID, "success", { objective: "flag-rce", correct: true }],
  ["jumpbox.credentials_issued", "instance", RUNNING_INSTANCE_ID, "success", {}],
  ["hint.use", "instance", RUNNING_INSTANCE_ID, "success", { penalty: 2 }],
  ["report.submit", "instance", REVIEW_INSTANCE_ID, "success", {}],
  ["report.review", "instance", REVIEW_INSTANCE_ID, "success", { score: 85 }],
  ["score.seal", "exercise", "exercise-demo-0001", "success", { sealed: 2 }],
  ["authz.sign", "authorization", "authz-demo-0001", "success", {
    signerName: "林岚",
    before: { status: "draft" },
    after: { status: "signed", signerName: "林岚", signerOrg: "浩宇软件 安全部" },
  }],
  ["exercise.activate", "exercise", "exercise-demo-0001", "success", { code: "EX-DEMO-001", before: { status: "ready" }, after: { status: "active" } }],
  ["scene.publish", "scene_version", "demo-web-rce-v1.0.0", "success", {
    semver: "1.0.0",
    from: "uploaded",
    to: "published",
    before: { state: "uploaded", grayPercent: 0 },
    after: { state: "published", grayPercent: 100 },
  }],
];

export const MOCK_AUDIT: AuditLog[] = actions.map(([action, resourceType, resourceId, result, detail], index) => {
  const seq = 120 + index;
  return {
    seq,
    occurredAt: iso(-(actions.length - index) * 12),
    actorName: index >= 7 ? "commander1" : index === 11 ? "admin" : "trainee1",
    actorRole: index >= 7 ? "commander" : index === 11 ? "admin" : "trainee",
    action,
    resourceType,
    resourceId,
    result,
    clientIp: "10.20.0.24",
    requestId: `req-mock-${String(seq).padStart(5, "0")}`,
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/126.0 Safari/537.36",
    detail,
    prevHash: `${(seq - 1).toString(16).padStart(2, "0")}c4f8a2e6b0d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f1a3c5e7b9d1f3a5`.slice(0, 64),
    hash: `${seq.toString(16).padStart(2, "0")}8b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f1a3c5e7b9d1f3a5c7e9b0d`.slice(0, 64),
  };
});

export const MOCK_JUMBBOX = {
  host: "10.60.10.12",
  port: "2222",
  username: "hysl",
  password: "Jb#Demo2026",
  channel: "jumpbox",
  sshCommand: "ssh hysl@10.60.10.12 -p 2222",
  expiresAt: iso(118),
};

export const MOCK_ROLE_ACCOUNTS = [
  { username: "commander1", password: "Hysl@Dev2026", role: "commander" },
  { username: "trainee1", password: "Hysl@Dev2026", role: "trainee" },
  { username: "auditor1", password: "Hysl@Dev2026", role: "auditor" },
  { username: "admin", password: "Hysl@Admin2026", role: "admin" },
  { username: "observer1", password: "Hysl@Dev2026", role: "observer" },
] as const;
