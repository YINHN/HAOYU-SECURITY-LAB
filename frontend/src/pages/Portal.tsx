import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, useApiMode } from "../lib/api";
import { BRAND, PLATFORM_VERSION } from "../lib/brand";
import { DOMAINS } from "../lib/domains";
import { DomainMatrix } from "../components/DomainMatrix";
import { Badge, cn } from "../components/ui";
import type { PortalContent, PortalEntry, PublicScenes, PublicStats } from "../lib/types";

const FALLBACK_PORTAL: PortalContent = {
  brand: BRAND.nameZh,
  slogan: BRAND.slogan,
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
    "演练数据与过程记录仅用于内部复盘与合规审计，不对外提供。",
    "审计日志仅追加写入，任何角色（含靶场管理员）均无修改与删除权限。",
  ],
  entries: [
    { key: "range", title: "进入靶场", description: "登录后进入演练大厅，选择场景、确认授权并开局。", path: "/console", permission: "exercise:read" },
    { key: "login", title: "登录", description: "使用平台账号登录，按角色获得演练、指挥、审计或平台能力。", path: "/login" },
    { key: "screen", title: "态势大屏", description: "实时查看实例、知识域覆盖与评分排行。", path: "/screen", permission: "metrics:read" },
    { key: "studio", title: "场景工作室", description: "上传场景包，完成试跑、灰度与上架。", path: "/studio", permission: "scene:publish" },
  ],
  domains: Object.fromEntries(DOMAINS.map((item) => [item.code, item.name])),
  depths: { L1: "单点漏洞验证", L2: "多步利用与横向", L3: "完整攻击链与权限维持", L4: "复杂对抗与溯源反制" },
  types: { REPRO: "漏洞复现", CHAIN: "攻击链", IR: "应急响应" },
};

const typeFilters = [
  { key: "ALL", label: "全部类型" },
  { key: "REPRO", label: "漏洞复现" },
  { key: "CHAIN", label: "攻击链" },
  { key: "IR", label: "应急响应" },
];

const depthFilters = [
  { key: "ALL", label: "全部深度" },
  { key: "L1", label: "L1 单点" },
  { key: "L2", label: "L2 多步" },
  { key: "L3", label: "L3 链路" },
  { key: "L4", label: "L4 对抗" },
];

const entryGlyph: Record<string, string> = { range: "▣", login: "⌘", screen: "◉", studio: "◆" };

const entryPermissions: Record<string, string> = {
  "/console": "exercise:read",
  "/screen": "metrics:read",
  "/studio": "scene:publish",
};

function EntryCard({ entry }: { entry: PortalEntry }) {
  const permission = entry.permission ?? entryPermissions[entry.path];
  return (
    <Link
      to={entry.path}
      className="group relative overflow-hidden rounded-2xl border border-line bg-ink-900/70 p-5 transition-colors hover:border-cyber-500/45 hover:bg-ink-900"
    >
      <div className="pointer-events-none absolute -right-6 -top-6 font-mono text-6xl text-cyber-500/5 transition-colors group-hover:text-cyber-500/10">
        {entryGlyph[entry.key] ?? "▸"}
      </div>
      <div className="flex items-center justify-between">
        <span className="font-mono text-lg text-cyber-300/80">{entryGlyph[entry.key] ?? "▸"}</span>
        {permission ? (
          <span className="rounded border border-line-strong bg-ink-800 px-1.5 py-0.5 font-mono text-[9px] text-mist-600">
            {permission}
          </span>
        ) : (
          <span className="rounded border border-jade-400/30 bg-jade-400/10 px-1.5 py-0.5 font-mono text-[9px] text-jade-400">
            公开
          </span>
        )}
      </div>
      <p className="mt-3 text-sm font-semibold text-mist-100">{entry.title}</p>
      <p className="mt-1.5 text-[11px] leading-5 text-mist-500">{entry.description}</p>
      <span className="mt-3 inline-block font-mono text-[10px] text-cyber-400/70 group-hover:text-cyber-300">{entry.path} →</span>
    </Link>
  );
}

export default function PortalPage() {
  const mode = useApiMode();
  const [portal, setPortal] = useState<PortalContent>(FALLBACK_PORTAL);
  const [scenes, setScenes] = useState<PublicScenes | null>(null);
  const [stats, setStats] = useState<PublicStats | null>(null);
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [depthFilter, setDepthFilter] = useState("ALL");
  const [domainFilter, setDomainFilter] = useState<string | null>(null);

  useEffect(() => {
    api.get<PortalContent>("/api/v1/public/portal").then(setPortal).catch(() => undefined);
    api.get<PublicScenes>("/api/v1/public/scenes").then(setScenes).catch(() => undefined);
    api.get<PublicStats>("/api/v1/public/stats").then(setStats).catch(() => undefined);
  }, []);

  const entries = portal.entries.length ? portal.entries : FALLBACK_PORTAL.entries;
  const domainCounts = useMemo(() => {
    const source = scenes?.byDomain ?? stats?.domains ?? {};
    return Object.fromEntries(DOMAINS.map((domain) => [domain.code, source[domain.code] ?? 0]));
  }, [scenes, stats]);

  const visibleScenes = useMemo(() => {
    if (!scenes) return [];
    return scenes.scenes.filter(
      (item) =>
        (typeFilter === "ALL" || item.type === typeFilter) &&
        (depthFilter === "ALL" || item.depth === depthFilter) &&
        (!domainFilter || item.domain === domainFilter),
    );
  }, [scenes, typeFilter, depthFilter, domainFilter]);

  const selectedDomain = domainFilter ? DOMAINS.find((item) => item.code === domainFilter) : null;

  return (
    <div className="relative min-h-screen overflow-hidden bg-ink-950">
      <div className="pointer-events-none absolute inset-0 grid-backdrop opacity-30" />
      <div className="pointer-events-none absolute -left-40 top-[-12rem] h-[34rem] w-[34rem] rounded-full bg-cyber-500/10 blur-[130px]" />
      <div className="pointer-events-none absolute right-[-14rem] top-[24rem] h-[30rem] w-[30rem] rounded-full bg-jade-400/5 blur-[150px]" />

      <header className="sticky top-0 z-30 border-b border-line/70 bg-ink-950/75 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4">
          <Link to="/" className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl border border-cyber-500/40 bg-cyber-500/10 font-mono text-xs font-bold tracking-widest text-cyber-300">
              HY
            </span>
            <span className="leading-tight">
              <span className="block text-sm font-semibold tracking-wide text-mist-100">{BRAND.nameZh}</span>
              <span className="block font-mono text-[9px] uppercase tracking-[0.24em] text-mist-600">{BRAND.nameEn}</span>
            </span>
          </Link>
          <nav className="hidden items-center gap-6 text-xs text-mist-400 md:flex">
            <a className="transition-colors hover:text-cyber-300" href="#capabilities">能力</a>
            <a className="transition-colors hover:text-cyber-300" href="#domains">知识域</a>
            <a className="transition-colors hover:text-cyber-300" href="#catalog">场景目录</a>
            <a className="transition-colors hover:text-cyber-300" href="#compliance">合规</a>
          </nav>
          <div className="flex items-center gap-2">
            {mode === "mock" ? (
              <span className="hidden rounded border border-amber-400/40 bg-amber-400/10 px-2 py-1 font-mono text-[10px] text-amber-400 sm:block">
                MOCK
              </span>
            ) : null}
            <Link to="/login" className="rounded-lg border border-line-strong px-4 py-2 text-sm text-mist-300 transition-colors hover:border-cyber-500/50 hover:text-cyber-300">
              登录
            </Link>
            <Link to="/console" className="rounded-lg bg-cyber-500 px-4 py-2 text-sm font-medium text-ink-950 transition-colors hover:bg-cyber-400">
              进入靶场
            </Link>
          </div>
        </div>
      </header>

      <section className="relative z-10 mx-auto grid max-w-6xl gap-10 px-6 pb-12 pt-12 lg:grid-cols-[1.15fr_0.85fr] lg:pt-16">
        <div className="animate-rise">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 rounded-full border border-cyber-500/30 bg-cyber-500/10 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.2em] text-cyber-300">
              authorized range only
            </span>
            <span className="rounded-full border border-line px-3 py-1 font-mono text-[10px] text-mist-500">
              {BRAND.shortZh} / {BRAND.shortEn} · {PLATFORM_VERSION}
            </span>
          </div>

          <p className="mt-7 font-mono text-[11px] uppercase tracking-[0.35em] text-mist-600">{BRAND.nameEn}</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-mist-100 sm:text-4xl">{BRAND.nameZh}</h1>
          <p className="mt-4 text-balance text-2xl font-medium leading-snug text-cyber-300 sm:text-3xl">「{BRAND.slogan}」</p>
          <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.25em] text-mist-600">
            {BRAND.vendor} · 企业内部授权演练平台
          </p>
          <p className="mt-5 max-w-2xl text-sm leading-7 text-mist-300">{portal.intro}</p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link to="/console" className="rounded-lg bg-cyber-500 px-5 py-3 text-sm font-medium text-ink-950 transition-colors hover:bg-cyber-400">
              进入靶场
            </Link>
            <Link to="/login" className="rounded-lg border border-line-strong px-5 py-3 text-sm text-mist-300 transition-colors hover:border-cyber-500/50 hover:text-cyber-300">
              使用平台账号登录
            </Link>
            <a href="#catalog" className="px-2 py-3 text-sm text-mist-500 transition-colors hover:text-cyber-300">
              查看脱敏场景目录 →
            </a>
          </div>

          <dl className="mt-9 grid grid-cols-3 gap-4 border-t border-line pt-6">
            {[
              { label: "已上架场景", value: stats?.publishedScenes ?? scenes?.total ?? "—" },
              { label: "运行中实例", value: stats?.runningInstances ?? "—" },
              { label: "进行中演练", value: stats?.activeExercises ?? "—" },
            ].map((item) => (
              <div key={item.label}>
                <dt className="font-mono text-[10px] uppercase tracking-[0.2em] text-mist-600">{item.label}</dt>
                <dd className="mt-1 font-mono text-2xl text-mist-100">{item.value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="relative animate-rise rounded-2xl border border-line bg-ink-900/80 p-5 backdrop-blur">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-mist-600">authorization posture</span>
            <Badge tone="jade">online</Badge>
          </div>

          <div className="mt-4 flex items-center gap-4 rounded-xl border border-line bg-ink-950/60 px-3 py-3">
            <div className="relative grid h-16 w-16 shrink-0 place-items-center rounded-full border border-cyber-500/30">
              <span className="absolute inset-0 animate-ping rounded-full border border-cyber-500/20" />
              <span className="absolute inset-2 rounded-full border border-cyber-500/20" />
              <span className="h-2 w-2 rounded-full bg-jade-400 shadow-[0_0_12px_rgba(74,222,159,0.9)]" />
            </div>
            <div>
              <p className="text-sm text-mist-100">授权窗口内</p>
              <p className="mt-1 text-[11px] leading-5 text-mist-500">
                开局校验授权书状态、时间窗、参与人与目标网段覆盖；四项全部满足才允许创建实例。
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-2">
            {["授权书签署", "演练开局", "过程留痕", "到期销毁"].map((step, index) => (
              <div key={step} className="flex items-center gap-3">
                <span className="font-mono text-[10px] text-cyber-400/70">0{index + 1}</span>
                <span className="flex-1 text-xs text-mist-300">{step}</span>
                <span className={cn("h-1 w-10 rounded-full", index < 2 ? "bg-cyber-500/70" : "bg-line-strong")} />
              </div>
            ))}
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-4">
            {[
              { label: "知识域", value: "K1–K10" },
              { label: "深度", value: "L1–L4" },
              { label: "场景类型", value: "3 类" },
            ].map((item) => (
              <div key={item.label} className="rounded-lg border border-line bg-ink-850 px-2.5 py-2">
                <p className="text-[10px] text-mist-600">{item.label}</p>
                <p className="mt-0.5 font-mono text-xs text-cyber-300">{item.value}</p>
              </div>
            ))}
          </div>

          <p className="mt-4 font-mono text-[10px] leading-relaxed text-mist-600">
            未签署不开局 · 到期强制销毁 · 审计只读 · 授权不可续期
          </p>
        </div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 pb-12">
        <div className="flex items-end justify-between gap-4">
          <h2 className="font-mono text-[10px] uppercase tracking-[0.3em] text-mist-600">four entries</h2>
          <span className="font-mono text-[10px] text-mist-600">入口按角色与权限点收敛</span>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {entries.map((entry) => (
            <EntryCard key={entry.key} entry={entry} />
          ))}
        </div>
      </section>

      <section id="capabilities" className="relative z-10 mx-auto max-w-6xl px-6 pb-14">
        <h2 className="font-mono text-[10px] uppercase tracking-[0.3em] text-mist-600">capabilities</h2>
        <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {portal.capabilities.map((capability, index) => (
            <article key={capability.title} className="group rounded-2xl border border-line bg-ink-900/60 p-5 transition-colors hover:border-cyber-500/40">
              <span className="font-mono text-[11px] text-cyber-400/80">{String(index + 1).padStart(2, "0")}</span>
              <h3 className="mt-3 text-sm font-semibold text-mist-100">{capability.title}</h3>
              <p className="mt-2 text-xs leading-6 text-mist-500">{capability.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="domains" className="relative z-10 mx-auto max-w-6xl px-6 pb-14">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-mono text-[10px] uppercase tracking-[0.3em] text-mist-600">knowledge matrix K1–K10</h2>
            <p className="mt-2 text-sm text-mist-300">十个知识域覆盖 Web、API、身份、主机、网络、容器、数据、供应链、检测与应急取证。</p>
          </div>
          <span className="font-mono text-[10px] text-mist-600">点击知识域过滤场景目录</span>
        </div>
        <div className="mt-5">
          <DomainMatrix
            values={domainCounts}
            active={domainFilter}
            onSelect={(code) => {
              setDomainFilter((current) => (current === code ? null : code));
              document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
          />
        </div>
      </section>

      <section id="catalog" className="relative z-10 mx-auto max-w-6xl px-6 pb-14">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="font-mono text-[10px] uppercase tracking-[0.3em] text-mist-600">desensitized catalog</h2>
            <p className="mt-2 text-sm text-mist-300">公开目录仅展示知识域与难度分布，不暴露靶标、镜像与攻击路径。</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {typeFilters.map((item) => (
              <button
                key={item.key}
                onClick={() => setTypeFilter(item.key)}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-xs transition-colors",
                  typeFilter === item.key
                    ? "border-cyber-500/50 bg-cyber-500/10 text-cyber-300"
                    : "border-line text-mist-400 hover:text-mist-100",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {depthFilters.map((item) => (
            <button
              key={item.key}
              onClick={() => setDepthFilter(item.key)}
              className={cn(
                "rounded-md border px-2.5 py-1 font-mono text-[10px] transition-colors",
                depthFilter === item.key ? "border-jade-400/40 bg-jade-400/10 text-jade-400" : "border-line text-mist-500 hover:text-mist-200",
              )}
            >
              {item.label}
            </button>
          ))}
          {domainFilter ? (
            <button
              onClick={() => setDomainFilter(null)}
              className="rounded-md border border-rose-400/40 bg-rose-400/10 px-2.5 py-1 font-mono text-[10px] text-rose-400"
            >
              {domainFilter} {selectedDomain?.short} ×
            </button>
          ) : null}
          <span className="ml-auto font-mono text-[10px] text-mist-600">
            {visibleScenes.length} / {scenes?.total ?? 0} 个脱敏条目
          </span>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {visibleScenes.map((scene) => (
            <article key={scene.id} className="group flex flex-col rounded-xl border border-line bg-ink-900/70 p-4 transition-colors hover:border-cyber-500/35">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] text-mist-600">{scene.id}</span>
                <Badge tone={scene.type === "IR" ? "amber" : scene.type === "CHAIN" ? "cyan" : "jade"}>{scene.typeLabel}</Badge>
              </div>
              <h3 className="mt-3 text-sm font-medium text-mist-100">{scene.title}</h3>
              <p className="mt-1.5 flex-1 text-xs leading-5 text-mist-500">{scene.summary}</p>
              <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-[11px] text-mist-600">
                <span>{scene.domainLabel}</span>
                <span className="font-mono text-cyber-300/80">{scene.depth} · {scene.depthLabel}</span>
              </div>
              <Link to="/login" className="mt-3 font-mono text-[10px] text-mist-600 transition-colors hover:text-cyber-300">
                登录后查看靶标拓扑与技能点 →
              </Link>
            </article>
          ))}
          {visibleScenes.length === 0 ? (
            <p className="col-span-full rounded-xl border border-dashed border-line-strong px-6 py-10 text-center text-xs text-mist-600">
              当前筛选条件下暂无可展示的脱敏条目。
            </p>
          ) : null}
        </div>
      </section>

      <section id="compliance" className="relative z-10 mx-auto max-w-6xl px-6 pb-16">
        <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="rounded-2xl border border-line bg-ink-900/70 p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-mono text-[10px] uppercase tracking-[0.3em] text-mist-600">compliance</h2>
              <span className="rounded-full border border-jade-400/30 bg-jade-400/10 px-2 py-0.5 font-mono text-[9px] text-jade-400">
                授权即边界
              </span>
            </div>
            <ul className="mt-4 space-y-3">
              {portal.compliance.map((item, index) => (
                <li key={item} className="flex gap-3 text-xs leading-6 text-mist-300">
                  <span className="mt-0.5 font-mono text-[10px] text-cyber-400/70">{String(index + 1).padStart(2, "0")}</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-3">
            <div className="rounded-2xl border border-line bg-ink-900/70 p-5">
              <h3 className="text-sm font-semibold text-mist-100">演练档案归档</h3>
              <p className="mt-2 text-xs leading-6 text-mist-500">
                每次演练结束后生成归档编号 <span className="font-mono text-cyber-300">HYSL-AR-YYYYMMDD-NNN</span>，汇总加权得分、时间线、K1–K10 覆盖与四段式报告，支持 HTML / PDF 导出。
              </p>
            </div>
            <div className="rounded-2xl border border-line bg-ink-900/70 p-5">
              <h3 className="text-sm font-semibold text-mist-100">职责分离</h3>
              <p className="mt-2 text-xs leading-6 text-mist-500">
                办赛（负责人）、执裁（审计员）、平台运维（管理员）与观察者互不越权；管理员不具备授权签署与演练指挥能力。
              </p>
            </div>
          </div>
        </div>
      </section>

      <footer className="relative z-10 border-t border-line px-6 py-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-mist-300">{BRAND.nameZh} · {BRAND.nameEn}</p>
            <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.2em] text-mist-600">
              {BRAND.shortZh} / {BRAND.shortEn} · {BRAND.slogan}
            </p>
          </div>
          <div className="text-right font-mono text-[10px] leading-5 text-mist-600">
            <p>{BRAND.vendor} · {PLATFORM_VERSION}</p>
            <p>authorized environment / audit trail enabled</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
