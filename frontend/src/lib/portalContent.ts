// 门户静态内容：能力详情、场景类型与深度说明、演练流程、合规要点、常见问题与新手教程。
// 动态品牌与摘要来自 /api/v1/public/portal，本文件补充可展开的具体说明，避免门户只有标题。

export type CapabilityDetail = {
  points: string[];
  roles: string;
  related?: { label: string; path: string };
};

// 兼容后端与 mock 两套能力标题：按标题匹配细节，未命中时退回通用说明。
export const CAPABILITY_DETAILS: Record<string, CapabilityDetail> = {
  真实靶标与双通道作业: {
    points: [
      "浏览器终端通过 WebSocket 直连实例，本地无需安装任何工具链，打开工作台即可作业。",
      "场景开放跳板机时，可在实例卡片获取一次性 SSH 凭证，用真实命令行复现完整操作。",
      "浏览器终端与跳板机写入同一条过程事件流，切换通道不会打断时间线。",
      "靶标镜像随场景版本锁定，实例创建时完成编排，开局即进入可攻击状态。",
    ],
    roles: "队员发起作业；负责人可查看全量实例；管理员只负责平台运行，不参与作业与评分。",
    related: { label: "前往演练大厅", path: "/console" },
  },
  真实攻防演练: {
    points: [
      "以真实业务漏洞与主流攻击链为素材，靶标按场景包编排，不依赖演示用假接口。",
      "提供浏览器终端与跳板机 SSH 两条通道，贴近日常渗透与应急的真实作业方式。",
      "攻击路径按阶段拆解，队员需要自己完成侦察、利用与后渗透，而不是照抄步骤。",
      "所有操作留痕，过程事件同时用于过程分与复盘时间线。",
    ],
    roles: "适合演练队员与负责人；审计员可只读复核过程记录。",
    related: { label: "查看场景目录", path: "#catalog" },
  },
  授权即边界: {
    points: [
      "授权书固定四个要素：目标网段、有效时间窗、参与人名单、禁止行为清单。",
      "未签署、已撤销或超出时间窗的授权，服务端直接拒绝创建实例，前端无法绕过。",
      "开局前执行 preflight 校验：演练状态、授权有效性、场景上架状态与目标网段覆盖。",
      "授权到期后实例与容器强制销毁并记录原因；授权不提供续期接口，需重新签署。",
    ],
    roles: "负责人创建并签署；队员只能使用已生效授权；审计员只读复核签署记录。",
    related: { label: "查看授权书", path: "/console" },
  },
  "K1–K10 知识域矩阵": {
    points: [
      "每个场景在 scene.yaml 中声明 knowledgeDomain 与 depth，不允许缺失。",
      "技能点前缀映射到知识域，复盘页据此生成 K1–K10 覆盖矩阵。",
      "矩阵同时给出场景密度与个人覆盖，关注的是能力盲区而不是完成数量。",
      "覆盖分三档：已覆盖、部分覆盖、未覆盖，对应不同的训练建议。",
    ],
    roles: "队员看个人覆盖；负责人看团队分布；观察者只读公开密度。",
    related: { label: "查看知识域矩阵", path: "#domains" },
  },
  可解释评分: {
    points: [
      "总分 = 关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分，每项都可在复盘页展开。",
      "深度系数固定为 L1 1.0、L2 1.2、L3 1.5、L4 2.0，选择更深场景意味着更高上限也更高要求。",
      "技能点覆盖按场景声明的技能点计算，最高 20 分；只统计真正达成的关卡所关联的技能。",
      "过程分最高 10 分，综合事件密度、双通道使用与作业时效；违规扣分逐条记录。",
      "报告分由负责人复核分折算，最高 20 分；未复核前不计入。",
    ],
    roles: "队员查看本人明细；负责人可复核报告并封存；审计员可核对计算口径。",
    related: { label: "查看评分规则", path: "#workflow" },
  },
  场景工程化: {
    points: [
      "scene.yaml 描述靶标、关卡、攻击路径与合规约束，场景包即唯一事实来源。",
      "hysl 工具链打包并计算 sha256，上传后进入 uploaded 状态，等待试跑。",
      "生命周期为上传 → 试跑 → 灰度 → 上架 → 下线，灰度按百分比放量，上架零停机。",
      "版本号遵循 semver，可回滚到上一稳定版本；离线环境可通过场景包导入。",
    ],
    roles: "仅靶场管理员可上传与上架；负责人只能选择已上架场景开局。",
    related: { label: "进入场景工作室", path: "/studio" },
  },
  全程可复盘: {
    points: [
      "过程事件按实例记录，包含通道、动作、载荷摘要与时间戳，可在复盘页回放。",
      "报告采用四段式：目标与授权范围、过程与攻击路径、证据与影响、加固与复测建议。",
      "归档时生成编号 HYSL-AR-YYYYMMDD-NNN，汇总加权得分、时间线与知识域覆盖。",
      "支持 HTML / PDF 导出，归档后内容进入只读状态，供合规复核。",
    ],
    roles: "队员提交报告；负责人复核并封存；审计员与管理员按权限导出。",
    related: { label: "了解演练流程", path: "#workflow" },
  },
  全程留痕: {
    points: [
      "关键动作写入审计日志：登录、授权签署、开局、终端接入、关卡提交与报告归档。",
      "日志采用哈希链，每条记录包含 prevHash 与 hash，校验接口可验证完整性。",
      "所有角色（含靶场管理员）对审计日志只有读取权限，没有修改与删除接口。",
      "过程事件与审计日志分离存储，复盘看过程，合规看审计，互不替代。",
    ],
    roles: "审计员负责查询与校验；其他角色按权限只读。",
    related: { label: "查看审计说明", path: "#compliance" },
  },
};

export type SceneTypeDetail = {
  code: string;
  name: string;
  description: string;
  trains: string[];
  stages: string[];
};

export const SCENE_TYPES: SceneTypeDetail[] = [
  {
    code: "REPRO",
    name: "漏洞复现",
    description: "围绕一个明确的漏洞或弱点，验证它能否被稳定利用，并沉淀可复现的步骤与证据。",
    trains: ["输入校验与利用条件判断", "最小可用载荷的构造", "影响面与证据固定"],
    stages: ["定位入口", "构造载荷", "验证结果", "记录证据"],
  },
  {
    code: "CHAIN",
    name: "攻击链",
    description: "把多个弱点串成一条完整路径，从边界入口一路推进到内网、云上控制面或高权限数据。",
    trains: ["信息串联与路径规划", "权限提升与横向移动", "权限维持与清理痕迹"],
    stages: ["侦察", "突破", "横向", "权限维持"],
  },
  {
    code: "IR",
    name: "应急响应",
    description: "在已经失陷的环境中完成发现、研判、取证与恢复，练习防守侧的处置节奏。",
    trains: ["告警研判与影响范围界定", "证据保全与取证规范", "恢复验证与复盘输出"],
    stages: ["发现", "隔离", "取证", "恢复", "复盘"],
  },
];

export type DepthDetail = {
  code: string;
  label: string;
  expectation: string;
  deliverable: string;
  coefficient: number;
};

export const DEPTH_DETAILS: DepthDetail[] = [
  {
    code: "L1",
    label: "单点漏洞验证",
    expectation: "验证单个漏洞的可利用性，能说清触发条件与影响范围。",
    deliverable: "一条最简复现路径 + 关键回显证据",
    coefficient: 1.0,
  },
  {
    code: "L2",
    label: "多步利用与横向",
    expectation: "串联两个以上弱点，完成一次横向或本地提权。",
    deliverable: "阶段化攻击路径 + 至少两个关卡",
    coefficient: 1.2,
  },
  {
    code: "L3",
    label: "完整攻击链与权限维持",
    expectation: "从边界打到目标资产，并维持访问、清理可发现痕迹。",
    deliverable: "完整链路、权限维持方式与检测对抗说明",
    coefficient: 1.5,
  },
  {
    code: "L4",
    label: "复杂对抗与溯源反制",
    expectation: "在存在检测与反制的前提下完成目标，并解释被发现的路径。",
    deliverable: "对抗过程、被检测点分析与反溯源结论",
    coefficient: 2.0,
  },
];

export type WorkflowStep = {
  key: string;
  index: string;
  title: string;
  en: string;
  summary: string;
  actions: string[];
  output: string;
  tip: string;
  entry: { label: string; path: string; permission?: string };
};

export const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    key: "select",
    index: "01",
    title: "选靶",
    en: "select target",
    summary: "先确定练哪个知识域、什么深度，再进演练大厅锁定场景。",
    actions: [
      "登录后在演练大厅点「新建演练」，选择已上架场景并核对靶标与技能点，无需先打开场景详情。",
      "确认关卡数量与分值，它们直接决定评分中的关卡分。",
    ],
    output: "场景 key、靶标清单、关卡与技能点",
    tip: "公开目录不暴露靶标与攻击路径；首次建议从 L1 / L2 开始。",
    entry: { label: "去选场景", path: "/console", permission: "exercise:read" },
  },
  {
    key: "authorize",
    index: "02",
    title: "签授权",
    en: "authorize",
    summary: "授权书绑定网段、时间窗、参与人与禁止行为，未签署不可开局。",
    actions: [
      "负责人在演练大厅点「新建演练」，填写名称、时间窗、参与人，授权网段按场景自动带出并可微调。",
      "核对目标网段覆盖场景靶标网段，勾选禁止行为确认并完成签署。",
      "提交后同步生成演练与授权书，可直接激活并开局。",
    ],
    output: "授权编号、签名哈希、生效时间窗",
    tip: "授权不存在续期；换时间窗必须重新签署，到期实例会被强制销毁。",
    entry: { label: "查看授权书", path: "/console", permission: "authz:read" },
  },
  {
    key: "launch",
    index: "03",
    title: "开局",
    en: "launch instance",
    summary: "开局前执行四项合规校验，全部通过后服务端才创建实例。",
    actions: [
      "选择状态为 active 的演练与已上架场景。",
      "点击开局前校验，逐项确认演练状态、授权书、场景状态与目标网段。",
      "全部通过后确认开局，等待实例进入 running，记录到期时间与入口地址。",
    ],
    output: "实例 ID、入口地址、到期时间",
    tip: "任一检查阻断时服务端会拒绝开局，先修授权或等待场景上架。",
    entry: { label: "前往开局", path: "/console", permission: "instance:create" },
  },
  {
    key: "operate",
    index: "04",
    title: "终端作业",
    en: "operate",
    summary: "用浏览器终端或跳板机 SSH 完成侦察、利用与后渗透。",
    actions: [
      "实例卡片进入工作台，等待终端连接并确认提示符。",
      "需要真实命令行时获取跳板机凭证，复制 SSH 命令与口令。",
      "按阶段推进并保留关键回显，所有操作都会进入过程事件。",
    ],
    output: "过程事件、命令回显、阶段结论",
    tip: "双通道使用会影响过程分；断线重连不会丢失时间线。",
    entry: { label: "进入工作台", path: "/console", permission: "terminal:attach" },
  },
  {
    key: "flag",
    index: "05",
    title: "提交关卡",
    en: "capture flag",
    summary: "拿到 HYSL{...} 后回到实例卡片提交，首次正确才计入关卡分。",
    actions: [
      "在工作台读取关卡标识，确认格式为 HYSL{...}。",
      "打开实例卡片的提交关卡，选择关卡并粘贴 flag。",
      "提交后查看当前总分；重复提交不会重复计分。",
    ],
    output: "关卡通过记录、关卡分、评分重算结果",
    tip: "flag 区分大小写，粘贴后去掉多余空格；错误提交不扣分。",
    entry: { label: "去提交关卡", path: "/console", permission: "instance:create" },
  },
  {
    key: "report",
    index: "06",
    title: "提交报告",
    en: "submit report",
    summary: "四段式报告说明目标、路径、证据与加固建议，由负责人复核。",
    actions: [
      "在实例卡片打开报告与归档，按四段式结构填写。",
      "目标与授权范围不少于 10 字，证据需包含关键回显与关卡。",
      "提交后等待负责人复核，复核分折算为报告分。",
    ],
    output: "报告正文、复核分、提交时间",
    tip: "报告不是流水账：路径要能复述，证据要能复核，建议要能执行。",
    entry: { label: "填写报告", path: "/console", permission: "report:submit" },
  },
  {
    key: "review",
    index: "07",
    title: "复盘归档",
    en: "review & archive",
    summary: "查看评分明细与知识域覆盖，封存后导出归档文件。",
    actions: [
      "进入复盘页核对总分公式、关卡明细与技能覆盖。",
      "回放过程时间线，确认双通道使用与关键动作。",
      "负责人封存评分并导出归档，获得归档编号。",
    ],
    output: "归档编号、HTML / PDF、只读评分记录",
    tip: "归档后内容只读；审计日志哈希链可校验完整性。",
    entry: { label: "查看复盘", path: "/console", permission: "score:read:self" },
  },
];

export type CompliancePillar = {
  key: string;
  title: string;
  en: string;
  detail: string;
};

export const COMPLIANCE_PILLARS: CompliancePillar[] = [
  { key: "scope", title: "范围", en: "scope", detail: "只允许授权书声明的目标网段，越界请求在网关层拒绝并记录。" },
  { key: "window", title: "时间", en: "window", detail: "只在授权时间窗内允许开局与作业，到期强制销毁，不提供续期。" },
  { key: "people", title: "人员", en: "people", detail: "只有参与人名单内的账号可以创建实例，角色权限逐点校验。" },
  { key: "data", title: "数据", en: "data", detail: "演练数据仅用于内部复盘与合规审计，不落地业务数据、不对外提供。" },
];

export const ALLOWED_PRACTICES = [
  "在授权网段与时间窗内进行侦察、利用与后渗透验证",
  "使用平台提供的浏览器终端或跳板机 SSH 通道作业",
  "提交关卡 flag 与四段式报告，参与复盘与评分",
  "由负责人复核报告、封存评分并导出归档",
];

export const PROHIBITED_PRACTICES = [
  "攻击授权网段以外的任何资产或真实业务系统",
  "使用破坏性载荷影响宿主机、其他实例或平台自身",
  "将获取的凭据、数据用于演练之外的任何用途",
  "删除或篡改操作痕迹，绕过过程留痕与审计",
];

export type FaqItem = { question: string; answer: string };

export const FAQ_ITEMS: FaqItem[] = [
  {
    question: "没有账号可以先看看吗？",
    answer:
      "可以。门户的能力介绍、知识域矩阵、场景目录、演练流程与合规说明都对匿名访问开放。但选靶后的开局、终端、提交关卡与复盘必须登录，账号由演练负责人或靶场管理员开通。",
  },
  {
    question: "授权书由谁签署，队员能自己签吗？",
    answer:
      "授权书由演练负责人创建并签署，需要填写签署人与所属单位并确认已获得书面授权。队员只能使用已生效的授权，管理员不具备签署权限，审计员只读复核。",
  },
  {
    question: "授权快到期了可以续期吗？",
    answer:
      "不能。平台不提供续期接口，授权到期后实例与容器会被强制销毁并记录原因。需要延长作业时，请重新签署新的授权书并在新的时间窗内开局。",
  },
  {
    question: "浏览器终端和跳板机 SSH 有什么区别？",
    answer:
      "浏览器终端零安装、连接快，适合快速验证与演示；跳板机提供真实命令行环境，适合脚本、工具链与批量操作。两条通道都会写入同一条过程事件流，影响过程分中的通道使用项。",
  },
  {
    question: "flag 在哪里提交，提交错了会扣分吗？",
    answer:
      "在演练大厅的实例卡片点击提交关卡，选择关卡后粘贴 HYSL{...}。错误提交只记录事件、不扣分；同一关卡重复正确提交不会重复计分。flag 区分大小写，首尾空格会被裁剪。",
  },
  {
    question: "评分是怎么算出来的？",
    answer:
      "总分 = 关卡分 × 深度系数 + 技能点覆盖（最高 20）− 扣分 + 过程分（最高 10）+ 报告分（最高 20）。深度系数为 L1 1.0、L2 1.2、L3 1.5、L4 2.0，复盘页会逐项展开公式与明细。",
  },
  {
    question: "演练数据会被怎么使用？",
    answer:
      "过程记录与报告只用于内部复盘、能力评估与合规审计，不对外提供。审计日志采用哈希链只追加写入，任何角色（含管理员）都没有修改与删除权限，可通过校验接口验证完整性。",
  },
  {
    question: "怎么把新的靶场场景加进来？",
    answer:
      "由靶场管理员在场景工作室上传按 scene.yaml 打包的场景包，系统校验清单与 sha256 后进入试跑，再按百分比灰度，确认无误后上架。上架零停机，历史版本可回滚。",
  },
];

export type TutorialStep = {
  key: string;
  index: string;
  title: string;
  en: string;
  goal: string;
  actions: string[];
  visual: "select" | "authorize" | "launch" | "terminal" | "flag" | "review";
  tips: string[];
  entry: { label: string; path: string; permission?: string };
};

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    key: "select",
    index: "01",
    title: "选靶",
    en: "choose a target",
    goal: "先想清楚这次练什么：哪个知识域、什么深度、要拿哪几个关卡。",
    actions: [
      "在门户「脱敏场景目录」按类型与深度筛选，读摘要确认训练目标。",
      "负责人登录后进入演练大厅，点「新建演练」选择已上架场景；队员在场景下拉中选择演练绑定的场景。",
      "核对靶标数量、关卡与技能点是否符合预期。",
      "记住关卡列表与分值——它们直接决定评分里的关卡分。",
    ],
    visual: "select",
    tips: [
      "公开目录只给知识域与难度分布，不暴露靶标、镜像与攻击路径。",
      "第一次演练建议选 L1 或 L2，先跑通完整流程再挑战 L3 / L4。",
    ],
    entry: { label: "去演练大厅选靶", path: "/console", permission: "exercise:read" },
  },
  {
    key: "authorize",
    index: "02",
    title: "签授权",
    en: "sign authorization",
    goal: "让本次演练落在书面授权范围内：网段、时间窗、参与人、禁止行为缺一不可。",
    actions: [
      "负责人在演练大厅点「新建演练」，一次填完场景、名称、时间窗、参与人、授权网段与禁止行为。",
      "核对目标网段必须覆盖场景靶标网段，时间窗覆盖计划作业时段。",
      "填写签署人与所属单位，勾选确认后提交；系统同步生成授权书、完成签署并创建演练。",
      "也可在「授权书」标签单独创建草稿，供已有演练复用。",
    ],
    visual: "authorize",
    tips: [
      "未签署、已撤销或超出时间窗的授权，服务端会直接拒绝开局。",
      "授权不可续期；换时间窗需要重新签署一份新的授权书。",
    ],
    entry: { label: "去创建 / 签署授权", path: "/console", permission: "authz:read" },
  },
  {
    key: "launch",
    index: "03",
    title: "开局",
    en: "launch an instance",
    goal: "通过四项合规校验后创建实例，拿到入口、到期时间与终端。",
    actions: [
      "在演练大厅选择状态为 active 的演练与已上架场景。",
      "点击「开局前校验」，逐项确认演练状态、授权书、场景状态与目标网段。",
      "全部通过后点「确认开局」，等待实例状态变为 running。",
      "记录实例 ID、入口地址与到期时间，到期后实例会自动销毁。",
    ],
    visual: "launch",
    tips: [
      "任何一项校验阻断，服务端都会拒绝创建实例，先修授权或等场景上架。",
      "同一场景可以开多个实例，但每个实例独立计时、独立评分。",
    ],
    entry: { label: "去开局", path: "/console", permission: "instance:create" },
  },
  {
    key: "terminal",
    index: "04",
    title: "用终端",
    en: "work in terminal",
    goal: "用浏览器终端或跳板机 SSH 完成侦察、利用与后渗透。",
    actions: [
      "在实例卡片点「进入工作台」或「浏览器终端」，等待终端连接成功。",
      "先确认提示符与网络位置，再按阶段做侦察、利用与信息收集。",
      "需要真实命令行时，在实例卡片获取跳板机凭证并复制 SSH 命令。",
      "关键回显及时记录到报告草稿，过程事件会自动进入时间线。",
    ],
    visual: "terminal",
    tips: [
      "两条通道都支持，双通道使用会提高过程分中的通道项。",
      "断线重连不会丢失时间线；跳板机凭证随实例到期失效。",
    ],
    entry: { label: "进入工作台", path: "/console", permission: "terminal:attach" },
  },
  {
    key: "flag",
    index: "05",
    title: "提交 flag",
    en: "submit a flag",
    goal: "把拿到的 HYSL{...} 提交到对应关卡，换取关卡分并触发评分重算。",
    actions: [
      "在工作台读取关卡标识，确认格式为 HYSL{...}。",
      "回到演练大厅，在实例卡片点「提交关卡」。",
      "选择关卡、粘贴 flag 并提交，查看是否正确与当前总分。",
      "继续下一个关卡；已通过的关卡重复提交不会重复计分。",
    ],
    visual: "flag",
    tips: [
      "flag 区分大小写，粘贴后检查首尾是否带空格。",
      "错误提交只记录事件，不扣分，可以放心试。",
    ],
    entry: { label: "去提交关卡", path: "/console", permission: "instance:create" },
  },
  {
    key: "review",
    index: "06",
    title: "看复盘报告",
    en: "review the report",
    goal: "核对得分构成与知识域覆盖，提交四段式报告并完成归档。",
    actions: [
      "在实例卡片点「复盘」，查看总分与关卡分、深度系数、技能覆盖、过程分、报告分明细。",
      "核对 K1–K10 技能覆盖与过程事件时间线，找出被忽略的环节。",
      "提交四段式报告：目标与授权范围、过程与攻击路径、证据与影响、加固与复测建议。",
      "负责人复核报告分并封存评分，导出归档编号与 HTML / PDF 文件。",
    ],
    visual: "review",
    tips: [
      "报告分最高 20 分，由负责人复核分折算，未复核前不计入。",
      "归档后评分与报告进入只读状态，审计可校验哈希链完整性。",
    ],
    entry: { label: "查看复盘模板", path: "/console", permission: "score:read:self" },
  },
];

const GUIDE_SEEN_KEY = "hysl.portal.guide.v1";

export function hasSeenGuide(): boolean {
  try {
    return localStorage.getItem(GUIDE_SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

export function markGuideSeen() {
  try {
    localStorage.setItem(GUIDE_SEEN_KEY, "1");
  } catch {
    // 隐私模式下 localStorage 不可写，忽略即可，引导仍可正常关闭。
  }
}
