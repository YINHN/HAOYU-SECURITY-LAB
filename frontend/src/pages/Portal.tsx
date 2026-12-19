import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, useApiMode } from "../lib/api";
import { BRAND, PLATFORM_VERSION } from "../lib/brand";
import { DOMAINS } from "../lib/domains";
import { DomainMatrix } from "../components/DomainMatrix";
import { Badge, cn, DataTicker } from "../components/ui";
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

function SectionTitle({ index, en, zh, aside }: { index: string; en: string; zh: string; aside?: string }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-[10px] text-cyber-400/60">{index}</span>
          <span className="h-px w-8 bg-gradient-to-r from-cyber-400/70 to-transparent" />
          <span className="hud-kicker">{en}</span>
        </div>
        <h2 className="mt-2 text-xl font-semibold tracking-[0.06em] text-mist-100 sm:text-2xl">{zh}</h2>
      </div>
      {aside ? <p className="max-w-md text-right font-mono text-[10px] leading-5 tracking-wide text-mist-600">{aside}</p> : null}
    </div>
  );
}

function EntryCard({ entry, index }: { entry: PortalEntry; index: number }) {
  const permission = entry.permission ?? entryPermissions[entry.path];
  return (
    <Link
      to={entry.path}
      className="group hud-panel hud-corners relative overflow-hidden p-5 transition-all duration-300 hover:-translate-y-1 hover:border-cyber-400/40"
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_85%_0%,rgba(255,43,61,0.12),transparent_55%)] opacity-0 transition-opacity group-hover:opacity-100" />
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] tracking-[0.22em] text-mist-600">ENTRY / {String(index + 1).padStart(2, "0")}</span>
        {permission ? (
          <span className="border border-line-strong bg-ink-900 px-1.5 py-0.5 font-mono text-[8px] tracking-wide text-mist-600">{permission}</span>
        ) : (
          <span className="border border-jade-400/30 bg-jade-400/10 px-1.5 py-0.5 font-mono text-[8px] tracking-wide text-jade-400">公开</span>
        )}
      </div>
      <div className="mt-4 flex items-end justify-between">
        <span className="font-mono text-3xl text-cyber-400/70 transition-colors group-hover:text-cyber-300">{entryGlyph[entry.key] ?? "▸"}</span>
        <span className="font-mono text-[10px] text-mist-600 transition-all group-hover:translate-x-1 group-hover:text-cyber-300">OPEN →</span>
      </div>
      <p className="mt-4 text-base font-semibold tracking-wide text-mist-100">{entry.title}</p>
      <p className="mt-2 min-h-[40px] text-[11px] leading-5 text-mist-500">{entry.description}</p>
      <div className="hud-divider mt-4 flex items-center justify-between pt-3">
        <span className="font-mono text-[9px] text-mist-600">{entry.path}</span>
        <span className="h-1 w-1 bg-cyber-400/60 shadow-[0_0_8px_rgba(255,43,61,0.9)]" />
      </div>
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
    <div className="page-enter relative min-h-screen overflow-hidden">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0 bg-[radial-gradient(1100px_700px_at_15%_0%,rgba(212,0,28,0.17),transparent_60%),radial-gradient(900px_600px_at_95%_10%,rgba(255,80,0,0.13),transparent_62%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,43,61,0.04)_1px,transparent_1px),linear-gradient(90deg,rgba(255,43,61,0.04)_1px,transparent_1px)] bg-[size:72px_72px] [mask-image:radial-gradient(1000px_700px_at_35%_25%,#000_20%,transparent_78%)]" />
        <div className="absolute left-[-10%] top-[18%] h-[26rem] w-[70rem] -rotate-[18deg] bg-[linear-gradient(90deg,transparent,rgba(255,43,61,0.06),rgba(255,255,255,0.1),rgba(255,43,61,0.05),transparent)] blur-3xl" />
      </div>

      <header className="sticky top-0 z-40 border-b border-cyber-400/15 bg-[#060203]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-5 px-5 py-3 lg:px-8">
          <Link to="/" className="flex items-center gap-3">
            <span className="relative grid h-10 w-10 place-items-center border border-cyber-400/50 bg-cyber-500/10 font-mono text-xs font-bold tracking-widest text-cyber-300 shadow-[0_0_24px_-8px_rgba(255,43,61,0.9)]">
              HY
              <span className="absolute -left-1 -top-1 h-2 w-2 border-l border-t border-cyber-300" />
              <span className="absolute -bottom-1 -right-1 h-2 w-2 border-b border-r border-cyber-300" />
            </span>
            <span className="leading-tight">
              <span className="block text-[13px] font-semibold tracking-[0.1em] text-mist-100">{BRAND.nameZh}</span>
              <span className="mt-1 block font-mono text-[8px] uppercase tracking-[0.26em] text-cyber-400/45">{BRAND.nameEn}</span>
            </span>
          </Link>
          <nav className="hidden items-center gap-7 font-mono text-[10px] uppercase tracking-[0.18em] text-mist-500 md:flex">
            <a className="transition-colors hover:text-cyber-300" href="#capabilities">能力 / CAP</a>
            <a className="transition-colors hover:text-cyber-300" href="#domains">知识域 / K1–K10</a>
            <a className="transition-colors hover:text-cyber-300" href="#catalog">目录 / CATALOG</a>
            <a className="transition-colors hover:text-cyber-300" href="#compliance">合规 / COMPLIANCE</a>
          </nav>
          <div className="flex items-center gap-2">
            {mode === "mock" ? (
              <span className="hidden border border-amber-400/40 bg-amber-400/10 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.16em] text-amber-400 sm:block">
                mock
              </span>
            ) : null}
            <Link to="/login" className="border border-line-strong px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-mist-300 transition-colors hover:border-cyber-400/50 hover:text-cyber-300">
              登录
            </Link>
            <Link to="/console" className="hidden border border-cyber-400/60 bg-cyber-500/15 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-cyber-300 transition-all hover:bg-cyber-500 hover:text-[#1a0204] sm:block">
              进入靶场 →
            </Link>
          </div>
        </div>
      </header>

      <DataTicker
        className="relative z-10"
        items={[
          "AUTHORIZED RANGE ONLY",
          "RED TEAM OPERATIONS ACTIVE",
          "K1–K10 KNOWLEDGE MATRIX",
          "L1–L4 DEPTH LEVELS",
          "ALL SESSIONS AUDITED",
          "ARCHIVE IMMUTABLE",
        ]}
      />

      <section className="relative z-10 mx-auto grid max-w-7xl gap-10 px-5 pb-16 pt-12 lg:grid-cols-[1.08fr_0.92fr] lg:px-8 lg:pt-16">
        <div className="animate-rise relative">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 border border-cyber-400/35 bg-cyber-500/10 px-3 py-1 font-mono text-[9px] uppercase tracking-[0.26em] text-cyber-300">
              <span className="pulse-live h-1.5 w-1.5 rounded-full bg-jade-400" />
              authorized range only
            </span>
            <span className="border border-line px-3 py-1 font-mono text-[9px] uppercase tracking-[0.16em] text-mist-500">
              {BRAND.shortZh} / {BRAND.shortEn} · {PLATFORM_VERSION}
            </span>
          </div>

          <p className="mt-8 font-mono text-[10px] uppercase tracking-[0.5em] text-cyber-400/50">{BRAND.nameEn}</p>
          <h1 className="title-gradient glitch-text mt-3 text-[clamp(2.4rem,5.2vw,4.6rem)] font-bold leading-[1.04] tracking-[0.02em]">
            浩宇攻防
            <br />
            实验室
          </h1>
          <div className="mt-5 flex items-center gap-3">
            <span className="h-px w-16 bg-cyber-400/60" />
            <p className="text-balance text-xl font-medium leading-snug text-cyber-300 sm:text-2xl">「{BRAND.slogan}」</p>
          </div>
          <p className="mt-3 font-mono text-[9px] uppercase tracking-[0.28em] text-mist-600">
            {BRAND.vendor} · 企业内部授权演练平台
          </p>
          <p className="mt-6 max-w-2xl text-[13px] leading-7 text-mist-300">{portal.intro}</p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              to="/console"
              className="group flex h-12 items-center gap-3 bg-gradient-to-r from-cyber-300 via-cyber-400 to-cyber-500 px-6 font-mono text-xs font-bold uppercase tracking-[0.16em] text-[#1a0204] shadow-[0_0_38px_-10px_rgba(255,43,61,0.85)] transition-all hover:brightness-110"
              style={{ clipPath: "polygon(0 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%)" }}
            >
              进入靶场
              <span className="transition-transform group-hover:translate-x-1">→</span>
            </Link>
            <Link to="/login" className="h-12 border border-line-strong px-6 font-mono text-[11px] uppercase tracking-[0.14em] leading-[3rem] text-mist-300 transition-colors hover:border-cyber-400/50 hover:text-cyber-300">
              使用平台账号登录
            </Link>
            <a href="#catalog" className="px-2 font-mono text-[10px] uppercase tracking-[0.12em] text-mist-500 transition-colors hover:text-cyber-300">
              查看脱敏场景目录 →
            </a>
          </div>

          <dl className="mt-10 grid max-w-xl grid-cols-3 gap-px border border-cyber-400/15 bg-cyber-400/10">
            {[
              { label: "已上架场景", value: stats?.publishedScenes ?? scenes?.total ?? "—", unit: "SCN" },
              { label: "运行中实例", value: stats?.runningInstances ?? "—", unit: "RUN" },
              { label: "进行中演练", value: stats?.activeExercises ?? "—", unit: "EX" },
            ].map((item) => (
              <div key={item.label} className="bg-[#0f0709]/90 px-4 py-4">
                <dt className="font-mono text-[9px] uppercase tracking-[0.2em] text-mist-600">{item.label}</dt>
                <dd className="mt-2 flex items-end gap-1.5">
                  <span className="hud-readout text-3xl font-semibold text-mist-100">{item.value}</span>
                  <span className="mb-1 font-mono text-[9px] text-cyber-400/55">{item.unit}</span>
                </dd>
                <div className="tick-bar mt-3" />
              </div>
            ))}
          </dl>
        </div>

        <div className="animate-rise relative" style={{ animationDelay: "120ms" }}>
          <div className="hud-panel hud-corners scan-overlay relative overflow-hidden p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="hud-kicker">authorization posture</p>
                <p className="mt-2 text-sm font-medium tracking-wide text-mist-100">授权态势 / RANGE CONTROL</p>
              </div>
              <Badge tone="jade">online</Badge>
            </div>

            <div className="relative mt-5 grid grid-cols-[1fr_auto] items-center gap-4 border border-cyber-400/15 bg-[#080405]/80 p-4">
              <div className="relative mx-auto h-40 w-40">
                <div className="absolute inset-0 rounded-full border border-cyber-400/25" />
                <div className="absolute inset-[18%] rounded-full border border-cyber-400/20" />
                <div className="absolute inset-[36%] rounded-full border border-cyber-400/15" />
                <div className="radar-grid absolute inset-0 rounded-full opacity-60" />
                <div className="radar-sweep" />
                <span className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-jade-400 shadow-[0_0_18px_rgba(93,255,178,1)]" />
                <span className="absolute left-[68%] top-[30%] h-1.5 w-1.5 rounded-full bg-cyber-300 shadow-[0_0_12px_rgba(255,43,61,1)]" />
                <span className="absolute left-[32%] top-[66%] h-1.5 w-1.5 rounded-full bg-amber-400 shadow-[0_0_12px_rgba(255,200,87,1)]" />
              </div>
              <div className="space-y-3 font-mono text-[9px] uppercase tracking-[0.14em] text-mist-600">
                <div>
                  <p className="text-mist-600">scope</p>
                  <p className="mt-0.5 text-cyber-300">10.60.0.0/16</p>
                </div>
                <div>
                  <p className="text-mist-600">window</p>
                  <p className="mt-0.5 text-mist-300">T+00:00 / ACTIVE</p>
                </div>
                <div>
                  <p className="text-mist-600">nodes</p>
                  <p className="mt-0.5 text-jade-400">{stats?.publishedScenes ?? scenes?.total ?? "—"} / READY</p>
                </div>
                <div>
                  <p className="text-mist-600">audit</p>
                  <p className="mt-0.5 text-cyber-300">IMMUTABLE</p>
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              {["授权书签署", "演练开局", "过程留痕", "到期销毁"].map((step, index) => (
                <div key={step} className="flex items-center gap-3 border border-transparent px-1 py-1.5">
                  <span className="font-mono text-[9px] text-cyber-400/65">0{index + 1}</span>
                  <span className="flex-1 text-[11px] tracking-wide text-mist-300">{step}</span>
                  <div className="flex gap-1">
                    {Array.from({ length: 8 }).map((_, tick) => (
                      <span
                        key={tick}
                        className={cn("h-2 w-1", tick < (index < 2 ? 8 : 4) ? "bg-cyber-400/70" : "bg-line-strong")}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-3 gap-px border border-cyber-400/10 bg-cyber-400/10">
              {[
                { label: "知识域", value: "K1–K10" },
                { label: "深度", value: "L1–L4" },
                { label: "场景类型", value: "3 类" },
              ].map((item) => (
                <div key={item.label} className="bg-[#0f0709]/90 px-2.5 py-2.5">
                  <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-mist-600">{item.label}</p>
                  <p className="mt-1 font-mono text-[11px] text-cyber-300">{item.value}</p>
                </div>
              ))}
            </div>

            <p className="mt-4 border-t border-cyber-400/10 pt-3 font-mono text-[9px] leading-5 tracking-wide text-mist-600">
              未签署不开局 · 到期强制销毁 · 审计只读 · 授权不可续期
            </p>
          </div>
        </div>
      </section>

      <section className="relative z-10 mx-auto max-w-7xl px-5 pb-14 lg:px-8">
        <SectionTitle index="01" en="access points" zh="四个入口" aside="入口按角色与权限点收敛，越权请求在网关层直接拒绝" />
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {entries.map((entry, index) => (
            <EntryCard key={entry.key} entry={entry} index={index} />
          ))}
        </div>
      </section>

      <section id="capabilities" className="relative z-10 mx-auto max-w-7xl px-5 pb-16 lg:px-8">
        <SectionTitle index="02" en="operational capabilities" zh="能力矩阵" aside="从靶标编排到复盘归档，一条链闭环" />
        <div className="mt-5 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {portal.capabilities.map((capability, index) => (
            <article
              key={capability.title}
              className="group hud-panel-soft relative overflow-hidden p-5 transition-colors hover:border-cyber-400/35"
            >
              <div className="flex items-start justify-between">
                <span className="hud-readout text-3xl font-semibold text-cyber-400/25 transition-colors group-hover:text-cyber-400/45">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="font-mono text-[8px] uppercase tracking-[0.2em] text-mist-600">cap / {String(index + 1).padStart(2, "0")}</span>
              </div>
              <h3 className="mt-3 text-sm font-semibold tracking-wide text-mist-100">{capability.title}</h3>
              <p className="mt-2 text-[11px] leading-6 text-mist-500">{capability.description}</p>
              <div className="mt-4 h-px w-full bg-gradient-to-r from-cyber-400/30 to-transparent" />
            </article>
          ))}
        </div>
      </section>

      <section id="domains" className="relative z-10 mx-auto max-w-7xl px-5 pb-16 lg:px-8">
        <SectionTitle
          index="03"
          en="knowledge matrix K1–K10"
          zh="知识域作战矩阵"
          aside="点击知识域过滤场景目录；覆盖 Web、API、身份、主机、网络、容器、数据、供应链、检测与取证"
        />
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

      <section id="catalog" className="relative z-10 mx-auto max-w-7xl px-5 pb-16 lg:px-8">
        <SectionTitle
          index="04"
          en="desensitized catalog"
          zh="脱敏场景目录"
          aside="公开目录仅展示知识域与难度分布，不暴露靶标、镜像与攻击路径"
        />
        <div className="mt-5 flex flex-wrap items-center gap-2 border-y border-cyber-400/10 py-3">
          {typeFilters.map((item) => (
            <button
              key={item.key}
              onClick={() => setTypeFilter(item.key)}
              className={cn(
                "border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] transition-colors",
                typeFilter === item.key
                  ? "border-cyber-400/50 bg-cyber-500/10 text-cyber-300"
                  : "border-line text-mist-500 hover:border-line-strong hover:text-mist-100",
              )}
            >
              {item.label}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-line-strong" />
          {depthFilters.map((item) => (
            <button
              key={item.key}
              onClick={() => setDepthFilter(item.key)}
              className={cn(
                "border px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors",
                depthFilter === item.key ? "border-jade-400/40 bg-jade-400/10 text-jade-400" : "border-line text-mist-500 hover:text-mist-200",
              )}
            >
              {item.label}
            </button>
          ))}
          {domainFilter ? (
            <button
              onClick={() => setDomainFilter(null)}
              className="border border-rose-400/40 bg-rose-400/10 px-2.5 py-1 font-mono text-[9px] uppercase text-rose-400"
            >
              {domainFilter} {selectedDomain?.short} ×
            </button>
          ) : null}
          <span className="ml-auto font-mono text-[9px] tracking-wide text-mist-600">
            {visibleScenes.length} / {scenes?.total ?? 0} 个脱敏条目
          </span>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {visibleScenes.map((scene) => (
            <article
              key={scene.id}
              className="group hud-panel-soft relative flex flex-col overflow-hidden p-4 transition-all duration-300 hover:-translate-y-0.5 hover:border-cyber-400/35"
            >
              <span className={cn("absolute left-0 top-0 h-full w-px", scene.type === "IR" ? "bg-amber-400/60" : scene.type === "CHAIN" ? "bg-cyber-400/60" : "bg-jade-400/60")} />
              <div className="flex items-center justify-between">
                <span className="font-mono text-[9px] tracking-[0.18em] text-mist-600">{scene.id}</span>
                <Badge tone={scene.type === "IR" ? "amber" : scene.type === "CHAIN" ? "cyan" : "jade"}>{scene.typeLabel}</Badge>
              </div>
              <h3 className="mt-3 text-[13px] font-medium tracking-wide text-mist-100">{scene.title}</h3>
              <p className="mt-1.5 flex-1 text-[11px] leading-5 text-mist-500">{scene.summary}</p>
              <div className="mt-4 flex items-center justify-between border-t border-cyber-400/10 pt-3 font-mono text-[9px] text-mist-600">
                <span>{scene.domainLabel}</span>
                <span className="text-cyber-300/80">{scene.depth} · {scene.depthLabel}</span>
              </div>
              <div className="mt-3 flex items-center justify-between">
                <Link to="/login" className="font-mono text-[9px] uppercase tracking-[0.08em] text-mist-600 transition-colors hover:text-cyber-300">
                  登录后查看拓扑 →
                </Link>
                <span className="font-mono text-[8px] text-mist-600/60">CLASSIFIED / PUBLIC SUMMARY</span>
              </div>
            </article>
          ))}
          {visibleScenes.length === 0 ? (
            <p className="col-span-full border border-dashed border-line-strong px-6 py-12 text-center font-mono text-[11px] text-mist-600">
              当前筛选条件下暂无可展示的脱敏条目。
            </p>
          ) : null}
        </div>
      </section>

      <section id="compliance" className="relative z-10 mx-auto max-w-7xl px-5 pb-20 lg:px-8">
        <SectionTitle index="05" en="rules of engagement" zh="合规声明" aside="授权即边界；所有动作可追溯、可审计、可封存" />
        <div className="mt-5 grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="hud-panel hud-corners p-6">
            <div className="flex items-center justify-between">
              <span className="hud-kicker">compliance directive</span>
              <span className="border border-jade-400/30 bg-jade-400/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-jade-400">
                授权即边界
              </span>
            </div>
            <ul className="mt-5 space-y-3">
              {portal.compliance.map((item, index) => (
                <li key={item} className="flex gap-4 border-b border-cyber-400/[0.07] pb-3 text-[11px] leading-6 text-mist-300 last:border-0">
                  <span className="font-mono text-[9px] text-cyber-400/60">R-{String(index + 1).padStart(2, "0")}</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-3">
            <div className="hud-panel p-5">
              <p className="hud-kicker">archive protocol</p>
              <h3 className="mt-2 text-sm font-semibold text-mist-100">演练档案归档</h3>
              <p className="mt-2 text-[11px] leading-6 text-mist-500">
                每次演练结束后生成归档编号 <span className="font-mono text-cyber-300">HYSL-AR-YYYYMMDD-NNN</span>，汇总加权得分、时间线、K1–K10 覆盖与四段式报告，支持 HTML / PDF 导出。
              </p>
            </div>
            <div className="hud-panel p-5">
              <p className="hud-kicker">separation of duties</p>
              <h3 className="mt-2 text-sm font-semibold text-mist-100">职责分离</h3>
              <p className="mt-2 text-[11px] leading-6 text-mist-500">
                办赛（负责人）、执裁（审计员）、平台运维（管理员）与观察者互不越权；管理员不具备授权签署与演练指挥能力。
              </p>
            </div>
            <div className="hud-panel border-cyber-400/25 p-4">
              <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.18em] text-mist-600">
                <span>audit seal</span>
                <span className="text-jade-400">verified</span>
              </div>
              <div className="stamp mt-3 inline-block px-3 py-1.5 font-mono text-[10px] tracking-[0.14em]">
                HYSL · RANGE CONTROL · {PLATFORM_VERSION}
              </div>
            </div>
          </div>
        </div>
      </section>

      <footer className="relative z-10 border-t border-cyber-400/15 px-5 py-8 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm tracking-wide text-mist-300">{BRAND.nameZh} · {BRAND.nameEn}</p>
            <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.22em] text-mist-600">
              {BRAND.shortZh} / {BRAND.shortEn} · {BRAND.slogan}
            </p>
          </div>
          <div className="text-right font-mono text-[9px] uppercase leading-5 tracking-[0.14em] text-mist-600">
            <p>{BRAND.vendor} · {PLATFORM_VERSION}</p>
            <p className="text-jade-400/60">authorized environment / audit trail enabled</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
