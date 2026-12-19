// K1–K10 知识域与 L1–L4 深度的展示口径，和场景清单的字典保持一致。
export type DomainMeta = {
  code: string;
  name: string;
  short: string;
  prefix: string;
  scope: string;
};

export const DOMAINS: DomainMeta[] = [
  { code: "K1", name: "Web 应用安全", short: "Web 应用", prefix: "web", scope: "注入、文件操作、SSRF 与服务端模板" },
  { code: "K2", name: "API 与微服务安全", short: "API 微服务", prefix: "api", scope: "越权、批量导出、网关与内部服务信任" },
  { code: "K3", name: "身份认证与访问控制", short: "身份权限", prefix: "auth", scope: "令牌、会话、OAuth/OIDC 与横向授权" },
  { code: "K4", name: "主机与操作系统", short: "主机系统", prefix: "host", scope: "提权、持久化、计划任务与内核面" },
  { code: "K5", name: "网络与流量对抗", short: "网络对抗", prefix: "network", scope: "内网探测、代理隧道与流量识别" },
  { code: "K6", name: "容器与云原生", short: "容器云原生", prefix: "container", scope: "RBAC、逃逸、镜像与编排面攻击" },
  { code: "K7", name: "数据与凭据安全", short: "数据凭据", prefix: "data", scope: "凭据泄露、密钥管理与数据外带" },
  { code: "K8", name: "供应链与依赖", short: "供应链", prefix: "supply", scope: "依赖投毒、构建链与制品完整性" },
  { code: "K9", name: "日志与检测对抗", short: "日志检测", prefix: "log", scope: "日志篡改、规避检测与告警验证" },
  { code: "K10", name: "应急响应与取证", short: "应急取证", prefix: "ir", scope: "事件分级、取证保全与恢复验证" },
];

export const DEPTHS: Record<string, { label: string; hint: string; coefficient: number }> = {
  L1: { label: "单点漏洞验证", hint: "验证单个漏洞的可利用性", coefficient: 1.0 },
  L2: { label: "多步利用与横向", hint: "串联多个弱点完成横向", coefficient: 1.2 },
  L3: { label: "完整攻击链与权限维持", hint: "覆盖完整链路与驻留", coefficient: 1.5 },
  L4: { label: "复杂对抗与溯源反制", hint: "对抗检测与反溯源", coefficient: 2.0 },
};

export const TYPE_LABELS: Record<string, string> = {
  REPRO: "漏洞复现",
  CHAIN: "攻击链",
  IR: "应急响应",
};

// 技能点前缀 → 知识域，用于复盘页的 K1–K10 覆盖矩阵。
const SKILL_PREFIX_MAP: Record<string, string> = {
  web: "K1",
  http: "K1",
  api: "K2",
  grpc: "K2",
  auth: "K3",
  oauth: "K3",
  iam: "K3",
  host: "K4",
  linux: "K4",
  windows: "K4",
  ad: "K5",
  network: "K5",
  proxy: "K5",
  container: "K6",
  k8s: "K6",
  cloud: "K6",
  data: "K7",
  credential: "K7",
  secret: "K7",
  supply: "K8",
  ci: "K8",
  log: "K9",
  detect: "K9",
  ir: "K10",
  forensic: "K10",
};

export function domainOfSkill(skill: string): string {
  const prefix = skill.split(/[.\-_/]/)[0]?.toLowerCase() ?? "";
  return SKILL_PREFIX_MAP[prefix] ?? "K1";
}

export function domainMeta(code: string): DomainMeta {
  return DOMAINS.find((item) => item.code === code) ?? DOMAINS[0];
}

// 修复验证基线：按知识域给出通用复核口径，具体场景仍以场景包自测项为准。
export const REMEDIATION_BASELINES: Record<string, string[]> = {
  K1: ["复现载荷再次请求时被输入校验或模板沙箱阻断", "错误回显不包含堆栈、路径与命令输出", "对关键参数增加服务端白名单并留存校验日志"],
  K2: ["越权对象访问返回 403/404，且无法通过枚举推断资源", "内部接口默认拒绝外部调用，网关校验调用方身份", "批量导出接口具备配额、审计与脱敏"],
  K3: ["令牌受众、签发方与作用域校验通过才可访问", "会话轮换后旧令牌立即失效", "高权限操作要求二次确认并记录审计"],
  K4: ["提权路径被权限收敛与最小化 SUID 消除", "计划任务与自启项具备基线校验", "主机关键文件变更产生告警"],
  K5: ["横向移动路径被分段与访问控制阻断", "异常代理与隧道流量可被检测规则识别", "域内高权限凭据启用保护与轮换"],
  K6: ["工作负载 RBAC 收敛到最小权限", "容器逃逸相关挂载与特权被移除", "镜像与编排配置进入准入校验"],
  K7: ["凭据与密钥不再以明文形式出现在代码与制品中", "泄露凭据全部轮换且验证旧凭据失效", "敏感数据访问具备审计与脱敏"],
  K8: ["依赖来源与校验和进入白名单", "构建链产物签名验证通过", "可疑依赖回滚并完成复现验证"],
  K9: ["关键攻击步骤在日志中可被还原", "日志完整性与时钟同步校验通过", "检测规则命中并完成误报评估"],
  K10: ["取证镜像与证据链完整可校验", "受影响范围与时间线可复述", "恢复后业务与安全基线回归通过"],
};
