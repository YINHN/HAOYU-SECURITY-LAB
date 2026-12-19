import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { api, useApiMode } from "../lib/api";
import { BRAND, PLATFORM_VERSION } from "../lib/brand";
import { DOMAINS } from "../lib/domains";
import { ROLE_DUTIES, ROLE_LABELS, ROLE_ORDER } from "../lib/roles";
import { DomainMatrix } from "../components/DomainMatrix";
import { DigitalRain } from "../components/DigitalRain";
import { Badge, BrandMark, cn, DataTicker, Modal } from "../components/ui";
import {
  ALLOWED_PRACTICES,
  CAPABILITY_DETAILS,
  COMPLIANCE_PILLARS,
  DEPTH_DETAILS,
  FAQ_ITEMS,
  PROHIBITED_PRACTICES,
  SCENE_TYPES,
  TUTORIAL_STEPS,
  WORKFLOW_STEPS,
  hasSeenGuide,
  markGuideSeen,
  type CapabilityDetail,
} from "../lib/portalContent";
import type { Capability, PortalContent, PortalEntry, PublicScene, PublicScenes, PublicStats } from "../lib/types";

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

const entryAudience: Record<string, string> = {
  range: "适合：演练队员 / 演练负责人",
  login: "适合：全部角色",
  screen: "适合：负责人 / 审计员 / 观察者",
  studio: "适合：靶场管理员",
};

const typeTone: Record<string, "cyan" | "jade" | "amber"> = { REPRO: "jade", CHAIN: "cyan", IR: "amber" };

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function formatStamp(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { hour12: false });
}

function fallbackCapability(capability: Capability): CapabilityDetail {
  return {
    points: [capability.description, "具体规则以平台实际配置与授权书条款为准，越权请求由服务端直接拒绝。"],
    roles: "能力按角色权限开放，未授权角色只能查看公开说明。",
  };
}

function SectionTitle({ index, en, zh, aside }: { index: string; en: string; zh: string; aside?: string }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-[12px] text-cyber-400/60">{index}</span>
          <span className="h-px w-8 bg-gradient-to-r from-cyber-400/70 to-transparent" />
          <span className="hud-kicker">{en}</span>
        </div>
        <h2 className="mt-2 text-xl font-semibold tracking-[0.06em] text-mist-100 sm:text-2xl">{zh}</h2>
      </div>
      {aside ? <p className="max-w-md text-right font-mono text-[12px] leading-8 tracking-wide text-mist-600">{aside}</p> : null}
    </div>
  );
}

function EntryCard({ entry, index }: { entry: PortalEntry; index: number }) {
  const permission = entry.permission ?? entryPermissions[entry.path];
  return (
    <Link
      to={entry.path}
      className="group hud-panel hud-corners relative overflow-hidden p-5 transition-all duration-300 hover:-translate-y-1 hover:border-line-strong"
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_85%_0%,rgba(255,255,255,0.05),transparent_55%)] opacity-0 transition-opacity group-hover:opacity-100" />
      <div className="flex items-center justify-between">
        <span className="font-mono text-[12px] tracking-[0.22em] text-mist-600">ENTRY / {String(index + 1).padStart(2, "0")}</span>
        {permission ? (
          <span className="border border-line-strong bg-ink-900 px-1.5 py-0.5 font-mono text-[10px] tracking-wide text-mist-600">{permission}</span>
        ) : (
          <span className="border border-jade-400/30 bg-jade-400/10 px-1.5 py-0.5 font-mono text-[10px] tracking-wide text-jade-400">公开</span>
        )}
      </div>
      <div className="mt-4 flex items-end justify-between">
        <span className="font-mono text-3xl text-cyber-400/70 transition-colors group-hover:text-cyber-300">{entryGlyph[entry.key] ?? "▸"}</span>
        <span className="font-mono text-[12px] text-mist-600 transition-all group-hover:translate-x-1 group-hover:text-cyber-300">OPEN →</span>
      </div>
      <p className="mt-4 text-base font-semibold tracking-wide text-mist-100">{entry.title}</p>
      <p className="mt-2 min-h-[40px] text-[13px] leading-8 text-mist-500">{entry.description}</p>
      <div className="hud-divider mt-4 flex items-center justify-between pt-3">
        <span className="font-mono text-[11px] text-mist-600">{entryAudience[entry.key] ?? entry.path}</span>
        <span className="h-1 w-1 bg-cyber-400/60 shadow-[0_0_8px_rgba(176,37,54,0.4)]" />
      </div>
    </Link>
  );
}

function DistBars({ title, en, rows }: { title: string; en: string; rows: Array<{ label: string; value: number }> }) {
  if (rows.length === 0) return null;
  const max = Math.max(1, ...rows.map((row) => row.value));
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  return (
    <div className="hud-panel p-5">
      <div className="flex items-center justify-between">
        <div>
          <p className="hud-kicker">{en}</p>
          <h3 className="mt-1.5 text-sm font-semibold tracking-wide text-mist-100">{title}</h3>
        </div>
        <span className="hud-readout text-lg text-cyber-300">{total}</span>
      </div>
      <div className="mt-4 space-y-3">
        {rows.map((row) => (
          <div key={row.label}>
            <div className="flex items-center justify-between gap-3 font-mono text-[11px] text-mist-600">
              <span className="truncate text-mist-400">{row.label}</span>
              <span className="shrink-0 text-mist-300">{row.value}</span>
            </div>
            <div className="mt-1.5 h-[3px] overflow-hidden bg-[#1a1a1e]">
              <div className="h-full bg-mist-500/50 transition-[width] duration-700" style={{ width: `${(row.value / max) * 100}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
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
  const [capability, setCapability] = useState<Capability | null>(null);
  const [domainDetail, setDomainDetail] = useState<string | null>(null);
  const [sceneDetail, setSceneDetail] = useState<PublicScene | null>(null);
  const [openStep, setOpenStep] = useState<string>(WORKFLOW_STEPS[0].key);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [guideOpen, setGuideOpen] = useState(false);
  const [showBackTop, setShowBackTop] = useState(false);

  // 滚动超过一屏后才显示返回顶部按钮，回到顶部后自动隐藏。
  useEffect(() => {
    const onScroll = () => setShowBackTop(window.scrollY > window.innerHeight);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  useEffect(() => {
    api.get<PortalContent>("/api/v1/public/portal").then(setPortal).catch(() => undefined);
    api.get<PublicScenes>("/api/v1/public/scenes").then(setScenes).catch(() => undefined);
    api.get<PublicStats>("/api/v1/public/stats").then(setStats).catch(() => undefined);
  }, []);

  // 首次进入自动打开六步引导，读过一次后不再打扰，可随时从顶部重新打开。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!hasSeenGuide()) setGuideOpen(true);
    }, 700);
    return () => window.clearTimeout(timer);
  }, []);

  const closeGuide = () => {
    markGuideSeen();
    setGuideOpen(false);
  };

  useEffect(() => {
    if (!guideOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeGuide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [guideOpen]);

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

  const metricCards = useMemo(() => {
    const cards: Array<{ label: string; value: number; unit: string; hint: string }> = [];
    if (stats?.publishedScenes != null) {
      cards.push({ label: "已上架场景", value: stats.publishedScenes, unit: "SCN", hint: "可直接开局" });
    }
    if (stats?.runningInstances != null) {
      cards.push({ label: "运行中实例", value: stats.runningInstances, unit: "RUN", hint: "实时编排状态" });
    }
    if (stats?.activeExercises != null) {
      cards.push({ label: "进行中演练", value: stats.activeExercises, unit: "EX", hint: "状态为 active" });
    }
    if (scenes) {
      cards.push({ label: "公开场景条目", value: scenes.total, unit: "PUB", hint: "脱敏目录口径" });
      const covered = DOMAINS.filter((domain) => (scenes.byDomain[domain.code] ?? 0) > 0).length;
      if (covered > 0) {
        cards.push({ label: "已覆盖知识域", value: covered, unit: "/ 10", hint: "有已上架场景" });
      }
    }
    return cards;
  }, [stats, scenes]);

  const heroStats =
    metricCards.length >= 2
      ? metricCards.slice(0, 3)
      : [
          { label: "知识域", value: 10, unit: "K", hint: "K1–K10" },
          { label: "深度等级", value: 4, unit: "L", hint: "L1–L4" },
          { label: "场景类型", value: 3, unit: "T", hint: "复现 / 链路 / 应急" },
        ];

  const typeCards = SCENE_TYPES.filter((type) => !scenes || (scenes.byType[type.code] ?? 0) > 0);
  const typeRows = SCENE_TYPES.map((type) => ({
    label: `${type.code} · ${type.name}`,
    value: scenes?.byType[type.code] ?? 0,
  })).filter((row) => row.value > 0);
  const depthRows = DEPTH_DETAILS.map((depth) => ({
    label: `${depth.code} · ${depth.label}`,
    value: scenes?.byDepth[depth.code] ?? 0,
  })).filter((row) => row.value > 0);
  const hasMetrics = metricCards.length > 0 || typeRows.length > 0 || depthRows.length > 0;

  const capabilityDetail = capability ? CAPABILITY_DETAILS[capability.title] ?? fallbackCapability(capability) : null;
  const domainInfo = domainDetail ? DOMAINS.find((item) => item.code === domainDetail) ?? null : null;
  const domainSceneList = domainInfo && scenes ? scenes.scenes.filter((item) => item.domain === domainInfo.code) : [];
  const sceneType = sceneDetail ? SCENE_TYPES.find((item) => item.code === sceneDetail.type) ?? null : null;
  const sceneDepth = sceneDetail ? DEPTH_DETAILS.find((item) => item.code === sceneDetail.depth) ?? null : null;

  return (
    <div className="page-enter stagger relative min-h-screen overflow-hidden">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0 bg-[radial-gradient(1100px_700px_at_15%_0%,rgba(125,21,34,0.1),transparent_60%),radial-gradient(900px_600px_at_95%_10%,rgba(125,21,34,0.06),transparent_62%)]" />
        <DigitalRain className="absolute inset-0 opacity-[0.55] [mask-image:linear-gradient(to_bottom,#000,transparent_92%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:72px_72px] [mask-image:radial-gradient(1000px_700px_at_35%_25%,#000_20%,transparent_78%)]" />
        <div className="absolute left-[-10%] top-[18%] h-[26rem] w-[70rem] -rotate-[18deg] bg-[linear-gradient(90deg,transparent,rgba(176,37,54,0.04),rgba(255,255,255,0.05),rgba(176,37,54,0.03),transparent)] blur-3xl" />
      </div>

      <header className="sticky top-0 z-40 border-b border-line bg-[#08080a]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-5 px-5 py-3 lg:px-8">
          <Link to="/" className="flex items-center gap-3">
            <BrandMark size="md" />
            <span className="leading-tight">
              <span className="block text-[14px] font-semibold tracking-[0.1em] text-mist-100">{BRAND.nameZh}</span>
              <span className="mt-1 block font-mono text-[10px] uppercase tracking-[0.26em] text-cyber-400/45">{BRAND.nameEn}</span>
            </span>
          </Link>
          <nav className="hidden items-center gap-5 font-mono text-[11.5px] uppercase tracking-[0.16em] text-mist-500 lg:flex">
            <a className="transition-colors hover:text-cyber-300" href="#capabilities">能力</a>
            <a className="transition-colors hover:text-cyber-300" href="#domains">知识域</a>
            <a className="transition-colors hover:text-cyber-300" href="#workflow">流程</a>
            <a className="transition-colors hover:text-cyber-300" href="#catalog">目录</a>
            <a className="transition-colors hover:text-cyber-300" href="#compliance">合规</a>
            <a className="transition-colors hover:text-cyber-300" href="#faq">FAQ</a>
          </nav>
          <div className="flex items-center gap-2">
            {mode === "mock" ? (
              <span className="hidden border border-amber-400/40 bg-amber-400/10 px-2 py-1 font-mono text-[11px] uppercase tracking-[0.16em] text-amber-400 sm:block">
                mock
              </span>
            ) : null}
            <Link
              to="/tutorial"
              className="hidden border border-jade-400/35 bg-jade-400/[0.08] px-3 py-2 font-mono text-[12px] uppercase tracking-[0.14em] text-jade-400 transition-colors hover:border-jade-400/60 hover:text-mist-100 sm:block"
            >
              新手教程
            </Link>
            <Link to="/login" className="border border-line-strong px-3 py-2 font-mono text-[12px] uppercase tracking-[0.14em] text-mist-300 transition-colors hover:border-cyber-400/50 hover:text-cyber-300">
              登录
            </Link>
            <Link to="/console" className="hidden border border-cyber-400/50 bg-cyber-500/10 px-3 py-2 font-mono text-[12px] uppercase tracking-[0.14em] text-cyber-300 transition-all hover:border-cyber-400 hover:bg-cyber-500/20 hover:text-mist-100 sm:block">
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
            <span className="inline-flex items-center gap-2 border border-cyber-400/35 bg-cyber-500/10 px-3 py-1 font-mono text-[11px] uppercase tracking-[0.26em] text-cyber-300">
              <span className="pulse-live h-1.5 w-1.5 rounded-full bg-jade-400" />
              authorized range only
            </span>
            <span className="border border-line px-3 py-1 font-mono text-[11px] uppercase tracking-[0.16em] text-mist-500">
              {BRAND.shortZh} / {BRAND.shortEn} · {PLATFORM_VERSION}
            </span>
          </div>

          <p className="mt-8 font-mono text-[12px] uppercase tracking-[0.5em] text-cyber-400/50">{BRAND.nameEn}</p>
          <h1 className="title-gradient glitch-text mt-3 text-[clamp(2.6rem,5.4vw,4.9rem)] font-bold leading-[1.04] tracking-[0.02em]">
            浩宇攻防
            <br />
            实验室
          </h1>
          <div className="mt-5 flex items-center gap-3">
            <span className="h-px w-16 bg-cyber-400/60" />
            <p className="text-balance text-xl font-medium leading-snug text-cyber-300 sm:text-2xl">「{portal.slogan || BRAND.slogan}」</p>
          </div>
          <p className="mt-3 font-mono text-[11px] uppercase tracking-[0.28em] text-mist-600">
            {BRAND.vendor} · 企业内部授权演练平台
          </p>
          <p className="mt-6 max-w-2xl text-[14px] leading-8 text-mist-300">{portal.intro}</p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              to="/console"
              className="group flex h-12 items-center gap-3 border border-cyber-400/60 bg-cyber-500 px-6 font-mono text-xs font-bold uppercase tracking-[0.16em] text-mist-100 transition-all hover:border-cyber-400 hover:bg-cyber-400"
              style={{ clipPath: "polygon(0 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%)" }}
            >
              进入靶场
              <span className="transition-transform group-hover:translate-x-1">→</span>
            </Link>
            <Link
              to="/tutorial"
              className="group flex h-12 items-center gap-2 border border-jade-400/40 bg-jade-400/[0.07] px-5 font-mono text-[13px] uppercase tracking-[0.14em] text-jade-400 transition-colors hover:border-jade-400/70 hover:text-mist-100"
            >
              六步新手教程
              <span className="transition-transform group-hover:translate-x-1">→</span>
            </Link>
            <a href="#catalog" className="px-2 font-mono text-[12px] uppercase tracking-[0.12em] text-mist-500 transition-colors hover:text-cyber-300">
              查看脱敏场景目录 →
            </a>
          </div>

          <dl className="mt-10 grid max-w-xl grid-cols-3 gap-px border border-line bg-line">
            {heroStats.map((item) => (
              <div key={item.label} className="bg-[#0e0e11]/90 px-4 py-4">
                <dt className="font-mono text-[11px] uppercase tracking-[0.2em] text-mist-600">{item.label}</dt>
                <dd className="mt-2 flex items-end gap-1.5">
                  <span className="hud-readout text-3xl font-semibold text-mist-100">{item.value}</span>
                  <span className="mb-1 font-mono text-[11px] text-cyber-400/55">{item.unit}</span>
                </dd>
                <p className="mt-1 font-mono text-[10px] tracking-wide text-mist-600/80">{item.hint}</p>
                <div className="tick-bar mt-3" />
              </div>
            ))}
          </dl>
        </div>

        <div className="animate-rise relative" style={{ animationDelay: "120ms" }}>
          <div className="hero-tilt-stage">
            <div className="hero-tilt hud-panel hud-corners scan-overlay relative overflow-hidden p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="hud-kicker">authorization posture</p>
                <p className="mt-2 text-sm font-medium tracking-wide text-mist-100">授权态势 / RANGE CONTROL</p>
              </div>
              <Badge tone="jade">online</Badge>
            </div>

            <div className="relative mt-5 grid grid-cols-[1fr_auto] items-center gap-4 border border-line bg-[#0a0a0c]/80 p-4">
              <div className="relative mx-auto h-40 w-40">
                <div className="absolute inset-0 rounded-full border border-line-strong" />
                <div className="absolute inset-[18%] rounded-full border border-line-strong" />
                <div className="absolute inset-[36%] rounded-full border border-line" />
                <div className="radar-grid absolute inset-0 rounded-full opacity-60" />
                <div className="radar-sweep" />
                <span className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-jade-400 shadow-[0_0_18px_rgba(216,169,42,1)]" />
                <span className="absolute left-[68%] top-[30%] h-1.5 w-1.5 rounded-full bg-cyber-300 shadow-[0_0_12px_rgba(176,37,54,0.45)]" />
                <span className="absolute left-[32%] top-[66%] h-1.5 w-1.5 rounded-full bg-amber-400 shadow-[0_0_12px_rgba(201,139,39,1)]" />
              </div>
              <div className="space-y-3 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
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
                  <p className="mt-0.5 text-jade-400">{metricCards[0]?.value ?? "READY"} / READY</p>
                </div>
                <div>
                  <p className="text-mist-600">audit</p>
                  <p className="mt-0.5 text-cyber-300">IMMUTABLE</p>
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              {WORKFLOW_STEPS.slice(0, 4).map((step, index) => (
                <div key={step.key} className="flex items-center gap-3 border border-transparent px-1 py-1.5">
                  <span className="font-mono text-[11px] text-cyber-400/65">{step.index}</span>
                  <span className="flex-1 text-[13px] tracking-wide text-mist-300">{step.title}</span>
                  <div className="flex gap-1">
                    {Array.from({ length: 8 }).map((_, tick) => (
                      <span
                        key={tick}
                        className={cn("h-2 w-1", tick < (index < 2 ? 8 : 4) ? "bg-mist-300/60" : "bg-line-strong")}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-3 gap-px border border-line bg-line">
              {[
                { label: "知识域", value: "K1–K10" },
                { label: "深度", value: "L1–L4" },
                { label: "场景类型", value: "3 类" },
              ].map((item) => (
                <div key={item.label} className="bg-[#0e0e11]/90 px-2.5 py-2.5">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">{item.label}</p>
                  <p className="mt-1 font-mono text-[13px] text-cyber-300">{item.value}</p>
                </div>
              ))}
            </div>

            <p className="mt-4 border-t border-line pt-3 font-mono text-[11px] leading-8 tracking-wide text-mist-600">
              未签署不开局 · 到期强制销毁 · 审计只读 · 授权不可续期
            </p>
            </div>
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

      <section id="capabilities" className="relative z-10 mx-auto max-w-7xl scroll-mt-24 px-5 pb-16 lg:px-8">
        <SectionTitle index="02" en="operational capabilities" zh="能力矩阵" aside="点击任意能力查看具体做法、适用角色与对应入口" />
        <div className="mt-5 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {portal.capabilities.map((item, index) => {
            const detail = CAPABILITY_DETAILS[item.title];
            return (
              <button
                key={item.title}
                onClick={() => setCapability(item)}
                className="group hud-panel-soft relative overflow-hidden p-5 text-left transition-all duration-300 hover:-translate-y-0.5 hover:border-line-strong"
              >
                <div className="flex items-start justify-between">
                  <span className="hud-readout text-3xl font-semibold text-cyber-400/25 transition-colors group-hover:text-cyber-400/45">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-mist-600">cap / {String(index + 1).padStart(2, "0")}</span>
                </div>
                <h3 className="mt-3 text-sm font-semibold tracking-wide text-mist-100">{item.title}</h3>
                <p className="mt-2 text-[13px] leading-8 text-mist-500">{item.description}</p>
                <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
                  <span className="font-mono text-[11px] tracking-[0.1em] text-mist-600 transition-colors group-hover:text-cyber-300">
                    {detail ? `${detail.points.length} 条实施要点` : "查看能力说明"}
                  </span>
                  <span className="font-mono text-[11px] text-mist-600 transition-all group-hover:translate-x-1 group-hover:text-cyber-300">展开 →</span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section id="domains" className="relative z-10 mx-auto max-w-7xl scroll-mt-24 px-5 pb-16 lg:px-8">
        <SectionTitle
          index="03"
          en="knowledge matrix K1–K10"
          zh="知识域与场景说明"
          aside="点击知识域查看覆盖范围与相关场景；点击类型或深度可筛选下方目录"
        />
        <div className="mt-5">
          <DomainMatrix
            values={domainCounts}
            active={domainFilter}
            onSelect={(code) => setDomainDetail(code)}
          />
        </div>

        <div className="mt-8 grid gap-3 lg:grid-cols-3">
          {typeCards.map((type) => {
            const count = scenes?.byType[type.code];
            return (
              <button
                key={type.code}
                onClick={() => {
                  setTypeFilter(type.code);
                  setDomainFilter(null);
                  scrollToId("catalog");
                }}
                className="group hud-panel-soft relative overflow-hidden p-5 text-left transition-all duration-300 hover:-translate-y-0.5 hover:border-line-strong"
              >
                <div className="flex items-center justify-between">
                  <Badge tone={typeTone[type.code]}>{type.name}</Badge>
                  <span className="font-mono text-[11px] tracking-[0.14em] text-mist-600">
                    {count != null && count > 0 ? `${count} 个场景` : "TYPE"}
                  </span>
                </div>
                <p className="mt-3 text-[13px] leading-8 text-mist-400">{type.description}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {type.stages.map((stage) => (
                    <span key={stage} className="border border-line px-2 py-0.5 font-mono text-[10px] tracking-wide text-mist-600">
                      {stage}
                    </span>
                  ))}
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-line pt-3 font-mono text-[11px] text-mist-600">
                  <span>训练重点：{type.trains[0]}</span>
                  <span className="transition-all group-hover:translate-x-1 group-hover:text-cyber-300">筛选 →</span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {DEPTH_DETAILS.map((depth) => {
            const count = scenes?.byDepth[depth.code];
            return (
              <button
                key={depth.code}
                onClick={() => {
                  setDepthFilter(depth.code);
                  scrollToId("catalog");
                }}
                className="group border border-line bg-[#101013]/70 px-4 py-3 text-left transition-colors hover:border-line-strong"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[13px] tracking-[0.1em] text-cyber-300">{depth.code}</span>
                  <span className="font-mono text-[10px] text-mist-600">×{depth.coefficient.toFixed(1)}</span>
                </div>
                <p className="mt-1 text-[13px] tracking-wide text-mist-200">{depth.label}</p>
                <p className="mt-1.5 text-[12px] leading-6 text-mist-500">{depth.expectation}</p>
                <p className="mt-2 font-mono text-[10px] tracking-wide text-mist-600">
                  {count != null && count > 0 ? `${count} 个场景 · ` : ""}
                  交付：{depth.deliverable}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      <section id="workflow" className="relative z-10 mx-auto max-w-7xl scroll-mt-24 px-5 pb-16 lg:px-8">
        <SectionTitle index="04" en="exercise workflow" zh="演练流程" aside="七步闭环：选靶、签授权、开局、终端、提交关卡、报告、复盘归档" />
        <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_300px]">
          <div className="space-y-2">
            {WORKFLOW_STEPS.map((step) => {
              const open = openStep === step.key;
              return (
                <div key={step.key} className={cn("hud-panel-soft transition-colors", open ? "border-line-strong" : "")}>
                  <button
                    onClick={() => setOpenStep(open ? "" : step.key)}
                    aria-expanded={open}
                    className="flex w-full items-center gap-4 px-4 py-3.5 text-left"
                  >
                    <span
                      className={cn(
                        "grid h-8 w-8 shrink-0 place-items-center border font-mono text-[11px]",
                        open ? "border-cyber-400/50 bg-cyber-500/15 text-cyber-300" : "border-line-strong text-mist-600",
                      )}
                    >
                      {step.index}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-2">
                        <span className="text-sm font-semibold tracking-wide text-mist-100">{step.title}</span>
                        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-mist-600">{step.en}</span>
                      </span>
                      <span className="mt-0.5 block text-[12.5px] leading-7 text-mist-500">{step.summary}</span>
                    </span>
                    <span className="font-mono text-[11px] text-mist-600">{open ? "收起 −" : "展开 +"}</span>
                  </button>
                  {open ? (
                    <div className="grid gap-4 border-t border-line px-4 pb-4 pt-3 md:grid-cols-[1.3fr_0.7fr]">
                      <ol className="space-y-2">
                        {step.actions.map((action, actionIndex) => (
                          <li key={action} className="flex gap-2.5 text-[13px] leading-7 text-mist-300">
                            <span className="mt-1 font-mono text-[10px] text-cyber-400/70">{actionIndex + 1}.</span>
                            <span>{action}</span>
                          </li>
                        ))}
                      </ol>
                      <div className="space-y-2.5 border-l border-line pl-4">
                        <div>
                          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">产出</p>
                          <p className="mt-1 text-[12.5px] leading-7 text-mist-400">{step.output}</p>
                        </div>
                        <div>
                          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">提示</p>
                          <p className="mt-1 text-[12.5px] leading-7 text-amber-400/80">{step.tip}</p>
                        </div>
                        <Link to={step.entry.path} className="inline-block font-mono text-[11px] uppercase tracking-[0.1em] text-cyber-300 transition-colors hover:text-mist-100">
                          {step.entry.label} →
                        </Link>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="space-y-3">
            <div className="hud-panel hud-corners p-5">
              <p className="hud-kicker">guided walkthrough</p>
              <h3 className="mt-2 text-sm font-semibold tracking-wide text-mist-100">没走过完整流程？</h3>
              <p className="mt-2 text-[13px] leading-8 text-mist-500">
                六步图文教程会把界面、按钮与注意事项逐步拆开，从选靶一直带到复盘归档，可以随时回到任意一步。
              </p>
              <Link
                to="/tutorial"
                className="mt-4 flex h-10 items-center justify-between border border-jade-400/40 bg-jade-400/[0.07] px-3 font-mono text-[11px] uppercase tracking-[0.12em] text-jade-400 transition-colors hover:border-jade-400/70 hover:text-mist-100"
              >
                打开六步教程
                <span>→</span>
              </Link>
            </div>
            <div className="hud-panel p-4">
              <p className="hud-kicker">depth coefficient</p>
              <div className="mt-3 space-y-2">
                {DEPTH_DETAILS.map((depth) => (
                  <div key={depth.code} className="flex items-center justify-between border-b border-line pb-1.5 font-mono text-[11px] last:border-0">
                    <span className="text-mist-400">
                      {depth.code} · {depth.label}
                    </span>
                    <span className="text-cyber-300">×{depth.coefficient.toFixed(1)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {hasMetrics ? (
        <section id="metrics" className="relative z-10 mx-auto max-w-7xl scroll-mt-24 px-5 pb-16 lg:px-8">
          <SectionTitle
            index="05"
            en="platform telemetry"
            zh="平台数据指标"
            aside={stats?.generatedAt ? `统计时间 ${formatStamp(stats.generatedAt)}` : "数据来自公开统计与脱敏目录接口"}
          />
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {metricCards.map((card) => (
              <div key={card.label} className="hud-panel-soft relative overflow-hidden px-4 py-3.5">
                <span className="absolute right-0 top-0 h-8 w-8 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.05),transparent_70%)]" />
                <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.2em] text-mist-600">
                  <span>{card.label}</span>
                  <span className="h-1.5 w-1.5 bg-cyber-400 shadow-[0_0_8px_rgba(176,37,54,0.5)]" />
                </div>
                <div className="mt-2 flex items-end gap-1.5">
                  <span className="hud-readout text-3xl font-semibold text-mist-100">{card.value}</span>
                  <span className="mb-1 font-mono text-[11px] text-cyber-400/55">{card.unit}</span>
                </div>
                <p className="mt-1 font-mono text-[11px] text-mist-600">{card.hint}</p>
                <div className="tick-bar mt-3" />
              </div>
            ))}
          </div>

          <div className="mt-3 grid gap-3 lg:grid-cols-3">
            <DistBars title="场景类型分布" en="by type" rows={typeRows} />
            <DistBars title="深度分布" en="by depth" rows={depthRows} />
            <div className="hud-panel p-5">
              <p className="hud-kicker">data note</p>
              <h3 className="mt-1.5 text-sm font-semibold tracking-wide text-mist-100">数据口径</h3>
              <ul className="mt-3 space-y-2 text-[12.5px] leading-7 text-mist-500">
                <li>公开目录只展示知识域、类型与难度分布，不暴露靶标、镜像与攻击路径。</li>
                <li>运行中实例与进行中演练为实时统计，随开局、停止与销毁变化。</li>
                <li>知识域覆盖按已上架场景计数，不代表个人能力覆盖，个人覆盖见复盘页。</li>
                {scenes?.note ? <li>{scenes.note}</li> : null}
              </ul>
              <div className="mt-4 border-t border-line pt-3 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
                {scenes?.desensitized ? "desensitized / 已脱敏" : "public summary"}
              </div>
            </div>
          </div>
        </section>
      ) : null}

      <section id="catalog" className="relative z-10 mx-auto max-w-7xl scroll-mt-24 px-5 pb-16 lg:px-8">
        <SectionTitle
          index="06"
          en="desensitized catalog"
          zh="脱敏场景目录"
          aside="点击场景查看训练重点与典型阶段；靶标与攻击路径需登录后查看"
        />
        <div className="mt-5 flex flex-wrap items-center gap-2 border-y border-line py-3">
          {typeFilters.map((item) => (
            <button
              key={item.key}
              onClick={() => setTypeFilter(item.key)}
              className={cn(
                "border px-3 py-1.5 font-mono text-[12px] uppercase tracking-[0.1em] transition-colors",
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
                "border px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.1em] transition-colors",
                depthFilter === item.key ? "border-jade-400/40 bg-jade-400/10 text-jade-400" : "border-line text-mist-500 hover:text-mist-200",
              )}
            >
              {item.label}
            </button>
          ))}
          {domainFilter ? (
            <button
              onClick={() => setDomainFilter(null)}
              className="border border-rose-400/40 bg-rose-400/10 px-2.5 py-1 font-mono text-[11px] uppercase text-rose-400"
            >
              {domainFilter} {selectedDomain?.short} ×
            </button>
          ) : null}
          <span className="ml-auto font-mono text-[11px] tracking-wide text-mist-600">
            {visibleScenes.length} / {scenes?.total ?? 0} 个脱敏条目
          </span>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {visibleScenes.map((scene) => (
            <button
              key={scene.id}
              onClick={() => setSceneDetail(scene)}
              className="group hud-panel-soft relative flex flex-col overflow-hidden p-4 text-left transition-all duration-300 hover:-translate-y-0.5 hover:border-line-strong"
            >
              <span className={cn("absolute left-0 top-0 h-full w-px", scene.type === "IR" ? "bg-amber-400/60" : scene.type === "CHAIN" ? "bg-cyber-400/60" : "bg-jade-400/60")} />
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] tracking-[0.18em] text-mist-600">{scene.id}</span>
                <Badge tone={scene.type === "IR" ? "amber" : scene.type === "CHAIN" ? "cyan" : "jade"}>{scene.typeLabel}</Badge>
              </div>
              <h3 className="mt-3 text-[14px] font-medium tracking-wide text-mist-100">{scene.title}</h3>
              <p className="mt-1.5 flex-1 text-[13px] leading-8 text-mist-500">{scene.summary}</p>
              <div className="mt-4 flex items-center justify-between border-t border-line pt-3 font-mono text-[11px] text-mist-600">
                <span>{scene.domainLabel}</span>
                <span className="text-cyber-300/80">{scene.depth} · {scene.depthLabel}</span>
              </div>
              <div className="mt-3 flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-mist-600 transition-colors group-hover:text-cyber-300">
                  查看训练详情 →
                </span>
                <span className="font-mono text-[10px] text-mist-600/60">CLASSIFIED / PUBLIC SUMMARY</span>
              </div>
            </button>
          ))}
          {visibleScenes.length === 0 ? (
            <p className="col-span-full border border-dashed border-line-strong px-6 py-12 text-center font-mono text-[13px] text-mist-600">
              {scenes ? "当前筛选条件下暂无可展示的脱敏条目。" : "场景目录接口未连接，登录后可查看完整场景清单。"}
            </p>
          ) : null}
        </div>
      </section>

      <section id="compliance" className="relative z-10 mx-auto max-w-7xl scroll-mt-24 px-5 pb-16 lg:px-8">
        <SectionTitle index="07" en="rules of engagement" zh="合规与授权" aside="授权即边界；范围、时间、人员、数据四项同时成立才允许作业" />
        <div className="mt-5 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="space-y-3">
            <div className="hud-panel hud-corners p-6">
              <div className="flex items-center justify-between">
                <span className="hud-kicker">compliance directive</span>
                <span className="border border-jade-400/30 bg-jade-400/10 px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.12em] text-jade-400">
                  授权即边界
                </span>
              </div>
              <ul className="mt-5 space-y-3">
                {portal.compliance.map((item, index) => (
                  <li key={item} className="flex gap-4 border-b border-line pb-3 text-[13px] leading-8 text-mist-300 last:border-0">
                    <span className="font-mono text-[11px] text-cyber-400/60">R-{String(index + 1).padStart(2, "0")}</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="hud-panel border-jade-400/20 p-5">
                <p className="hud-kicker text-jade-400/70">allowed / 允许</p>
                <ul className="mt-3 space-y-2">
                  {ALLOWED_PRACTICES.map((item) => (
                    <li key={item} className="flex gap-2 text-[12.5px] leading-7 text-mist-400">
                      <span className="mt-2 h-1 w-1 shrink-0 bg-jade-400/80" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="hud-panel border-rose-400/20 p-5">
                <p className="hud-kicker text-rose-400/70">prohibited / 禁止</p>
                <ul className="mt-3 space-y-2">
                  {PROHIBITED_PRACTICES.map((item) => (
                    <li key={item} className="flex gap-2 text-[12.5px] leading-7 text-mist-400">
                      <span className="mt-2 h-1 w-1 shrink-0 bg-rose-400/80" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {COMPLIANCE_PILLARS.map((pillar) => (
                <div key={pillar.key} className="hud-panel-soft p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold tracking-wide text-mist-100">{pillar.title}</span>
                    <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-cyber-400/50">{pillar.en}</span>
                  </div>
                  <p className="mt-2 text-[12.5px] leading-7 text-mist-500">{pillar.detail}</p>
                </div>
              ))}
            </div>

            <div className="hud-panel p-5">
              <p className="hud-kicker">separation of duties</p>
              <h3 className="mt-2 text-sm font-semibold text-mist-100">职责分离</h3>
              <div className="mt-3 space-y-2">
                {ROLE_ORDER.map((role) => (
                  <div key={role} className="grid gap-1 border-b border-line pb-2 last:border-0 sm:grid-cols-[88px_1fr]">
                    <span className="font-mono text-[11px] text-cyber-300/80">{ROLE_LABELS[role]}</span>
                    <span className="text-[12px] leading-6 text-mist-500">{ROLE_DUTIES[role]}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="hud-panel p-5">
              <p className="hud-kicker">archive protocol</p>
              <h3 className="mt-2 text-sm font-semibold text-mist-100">演练档案归档</h3>
              <p className="mt-2 text-[13px] leading-8 text-mist-500">
                每次演练结束后生成归档编号 <span className="font-mono text-cyber-300">HYSL-AR-YYYYMMDD-NNN</span>
                ，汇总加权得分、时间线、K1–K10 覆盖与四段式报告，支持 HTML / PDF 导出。
              </p>
            </div>

            <div className="hud-panel border-line-strong p-4">
              <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.18em] text-mist-600">
                <span>audit seal</span>
                <span className="text-jade-400">verified</span>
              </div>
              <div className="stamp mt-3 inline-block px-3 py-1.5 font-mono text-[12px] tracking-[0.14em]">
                HYSL · RANGE CONTROL · {PLATFORM_VERSION}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="faq" className="relative z-10 mx-auto max-w-7xl scroll-mt-24 px-5 pb-20 lg:px-8">
        <SectionTitle index="08" en="frequently asked" zh="常见问题" aside="关于账号、授权、通道、关卡、评分与数据使用的直接回答" />
        <div className="mt-5 grid gap-2 lg:grid-cols-2">
          {FAQ_ITEMS.map((item, index) => {
            const open = openFaq === index;
            return (
              <div key={item.question} className={cn("hud-panel-soft transition-colors", open ? "border-line-strong" : "")}>
                <button
                  onClick={() => setOpenFaq(open ? null : index)}
                  aria-expanded={open}
                  className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left"
                >
                  <span className="flex gap-3">
                    <span className="mt-0.5 font-mono text-[11px] text-cyber-400/60">Q{String(index + 1).padStart(2, "0")}</span>
                    <span className="text-[13.5px] font-medium leading-7 text-mist-200">{item.question}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[12px] text-mist-600">{open ? "−" : "+"}</span>
                </button>
                {open ? <p className="border-t border-line px-4 pb-4 pt-3 text-[13px] leading-8 text-mist-400">{item.answer}</p> : null}
              </div>
            );
          })}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-line bg-[#0f0f12]/80 px-4 py-3">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">还有问题？先跟着教程走一遍完整流程</p>
          <Link to="/tutorial" className="font-mono text-[11px] uppercase tracking-[0.12em] text-cyber-300 transition-colors hover:text-mist-100">
            打开新手教程 →
          </Link>
        </div>
      </section>

      <footer className="relative z-10 border-t border-line px-5 pb-24 pt-8 lg:px-8 sm:pb-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm tracking-wide text-mist-300">{BRAND.nameZh} · {BRAND.nameEn}</p>
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.22em] text-mist-600">
              {BRAND.shortZh} / {BRAND.shortEn} · {BRAND.slogan}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
            <Link to="/tutorial" className="transition-colors hover:text-cyber-300">新手教程</Link>
            <Link to="/login" className="transition-colors hover:text-cyber-300">登录</Link>
            <a href="#faq" className="transition-colors hover:text-cyber-300">常见问题</a>
          </div>
          <div className="text-right font-mono text-[11px] uppercase leading-8 tracking-[0.14em] text-mist-600">
            <p>{BRAND.vendor} · {PLATFORM_VERSION}</p>
            <p className="text-jade-400/60">authorized environment / audit trail enabled</p>
          </div>
        </div>
      </footer>

      {/* 返回顶部：挂到 body 避免门户入场动画覆盖透明度；移动端让出安全区，页脚已预留底部空间 */}
      {createPortal(
        <button
          type="button"
          aria-label="返回顶部"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          className={cn(
            "fixed right-4 z-40 flex h-10 items-center gap-1.5 border border-line-strong bg-[#0b0b0d]/90 px-3 font-mono text-[11px] uppercase tracking-[0.12em] text-mist-300 shadow-[0_6px_24px_rgba(0,0,0,0.38)] backdrop-blur transition-all duration-300 hover:border-cyber-400/60 hover:text-cyber-300 sm:right-6 sm:bottom-8",
            "bottom-[calc(1rem+env(safe-area-inset-bottom))]",
            showBackTop ? "pointer-events-auto translate-y-0 opacity-100" : "pointer-events-none translate-y-3 opacity-0",
          )}
        >
          <span aria-hidden="true">↑</span>
          顶部
        </button>,
        document.body,
      )}

      {guideOpen
        ? createPortal(
            <div
              className="fixed inset-0 z-50 grid place-items-center bg-[#050507]/93 p-4 backdrop-blur-md"
              role="dialog"
              aria-modal="true"
              aria-label="新手引导"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) closeGuide();
              }}
            >
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:48px_48px]" />
          <div className="hud-panel hud-corners relative w-full max-w-2xl p-6">
            <div className="flex items-start justify-between gap-4 border-b border-line pb-4">
              <div>
                <p className="hud-kicker">first run / 首次进入</p>
                <h3 className="mt-2 text-xl font-semibold tracking-wide text-mist-100">六步完成第一次授权演练</h3>
                <p className="mt-1.5 text-[13px] leading-8 text-mist-500">
                  从选靶到复盘归档，教程会逐步说明界面位置、操作动作与合规约束。
                </p>
              </div>
              <button
                onClick={closeGuide}
                className="border border-line-strong px-2.5 py-1 font-mono text-[12px] uppercase tracking-[0.16em] text-mist-500 transition-colors hover:border-rose-400/50 hover:text-rose-400"
              >
                esc
              </button>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {TUTORIAL_STEPS.map((step) => (
                <div key={step.key} className="flex items-center gap-3 border border-line bg-[#101013]/70 px-3 py-2.5">
                  <span className="grid h-6 w-6 shrink-0 place-items-center border border-cyber-400/35 bg-cyber-500/10 font-mono text-[10px] text-cyber-300">
                    {step.index}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] text-mist-200">{step.title}</span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] uppercase tracking-[0.14em] text-mist-600">{step.en}</span>
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-4 font-mono text-[11px] leading-7 tracking-wide text-mist-600">
              教程会记住阅读进度；随时可从顶部「新手教程」重新打开本引导。
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Link
                to="/tutorial"
                onClick={closeGuide}
                className="flex h-11 items-center gap-3 border border-cyber-400/60 bg-cyber-500 px-5 font-mono text-[12px] font-semibold uppercase tracking-[0.14em] text-mist-100 transition-colors hover:bg-cyber-400"
              >
                开始新手教程 →
              </Link>
              <button
                onClick={closeGuide}
                className="h-11 border border-line-strong px-5 font-mono text-[12px] uppercase tracking-[0.14em] text-mist-400 transition-colors hover:border-line-strong hover:text-mist-100"
              >
                先浏览门户
              </button>
            </div>
          </div>
        </div>,
            document.body,
          )
        : null}

      {capability && capabilityDetail ? (
        <Modal title={capability.title} description={capability.description} onClose={() => setCapability(null)} width="max-w-2xl">
          <div className="space-y-4">
            <div className="space-y-2">
              {capabilityDetail.points.map((point, index) => (
                <div key={point} className="flex gap-3 border border-line bg-[#101013]/70 px-3 py-2.5">
                  <span className="font-mono text-[11px] text-cyber-400/60">P{String(index + 1).padStart(2, "0")}</span>
                  <p className="text-[13px] leading-8 text-mist-300">{point}</p>
                </div>
              ))}
            </div>
            <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
              <p className="hud-kicker">适用角色</p>
              <p className="mt-1.5 text-[13px] leading-8 text-mist-400">{capabilityDetail.roles}</p>
            </div>
            {capabilityDetail.related ? (
              capabilityDetail.related.path.startsWith("#") ? (
                <a
                  href={capabilityDetail.related.path}
                  onClick={() => setCapability(null)}
                  className="inline-block font-mono text-[11px] uppercase tracking-[0.12em] text-cyber-300 transition-colors hover:text-mist-100"
                >
                  {capabilityDetail.related.label} →
                </a>
              ) : (
                <Link
                  to={capabilityDetail.related.path}
                  className="inline-block font-mono text-[11px] uppercase tracking-[0.12em] text-cyber-300 transition-colors hover:text-mist-100"
                >
                  {capabilityDetail.related.label} →
                </Link>
              )
            ) : null}
          </div>
        </Modal>
      ) : null}

      {domainInfo ? (
        <Modal
          title={`${domainInfo.code} ${domainInfo.name}`}
          description={domainInfo.scope}
          onClose={() => setDomainDetail(null)}
          width="max-w-xl"
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">已上架场景</p>
                <p className="hud-readout mt-1 text-2xl text-mist-100">{domainCounts[domainInfo.code] ?? 0}</p>
              </div>
              <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">覆盖状态</p>
                <p className={cn("mt-1.5 text-[13px]", (domainCounts[domainInfo.code] ?? 0) > 0 ? "text-jade-400" : "text-mist-500")}>
                  {(domainCounts[domainInfo.code] ?? 0) > 0 ? "已有场景覆盖" : "暂无已上架场景"}
                </p>
              </div>
            </div>

            {domainSceneList.length > 0 ? (
              <div>
                <p className="hud-kicker">相关场景</p>
                <div className="mt-2 space-y-1.5">
                  {domainSceneList.slice(0, 6).map((scene) => (
                    <button
                      key={scene.id}
                      onClick={() => {
                        setDomainDetail(null);
                        setSceneDetail(scene);
                      }}
                      className="flex w-full items-center justify-between gap-3 border border-line bg-[#101013]/60 px-3 py-2 text-left transition-colors hover:border-line-strong"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] text-mist-200">{scene.title}</span>
                        <span className="mt-0.5 block font-mono text-[10px] text-mist-600">{scene.id} · {scene.depthLabel}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-cyber-300/80">{scene.depth}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <p className="border border-dashed border-line-strong px-3 py-4 text-center font-mono text-[12px] text-mist-600">
                {scenes ? "当前没有已上架场景覆盖该知识域，后续上架后会出现在这里。" : "场景目录接口未连接，登录后可查看完整清单。"}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <button
                onClick={() => {
                  setDomainFilter(domainInfo.code);
                  setDomainDetail(null);
                  scrollToId("catalog");
                }}
                className="border border-cyber-400/50 bg-cyber-500/10 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.1em] text-cyber-300 transition-colors hover:border-cyber-400 hover:text-mist-100"
              >
                在目录中筛选该知识域
              </button>
              <Link
                to="/login"
                className="border border-line-strong px-3 py-2 font-mono text-[11px] uppercase tracking-[0.1em] text-mist-400 transition-colors hover:border-line-strong hover:text-mist-100"
              >
                登录后查看靶标
              </Link>
            </div>
          </div>
        </Modal>
      ) : null}

      {sceneDetail ? (
        <Modal
          title={sceneDetail.title}
          description={`${sceneDetail.id} · ${sceneDetail.typeLabel} · ${sceneDetail.depth} ${sceneDetail.depthLabel}`}
          onClose={() => setSceneDetail(null)}
          width="max-w-xl"
        >
          <div className="space-y-4">
            <p className="text-[13px] leading-8 text-mist-300">{sceneDetail.summary}</p>
            <div className="grid grid-cols-2 gap-2">
              <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">知识域</p>
                <p className="mt-1 text-[13px] text-mist-200">{sceneDetail.domain} · {sceneDetail.domainLabel}</p>
              </div>
              <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">深度</p>
                <p className="mt-1 text-[13px] text-mist-200">{sceneDetail.depth} · {sceneDetail.depthLabel}</p>
              </div>
            </div>
            {sceneType ? (
              <div>
                <p className="hud-kicker">训练重点</p>
                <ul className="mt-2 space-y-1.5">
                  {sceneType.trains.map((train) => (
                    <li key={train} className="flex gap-2 text-[13px] leading-7 text-mist-400">
                      <span className="mt-2 h-1 w-1 shrink-0 bg-cyber-400/70" />
                      {train}
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {sceneType.stages.map((stage) => (
                    <span key={stage} className="border border-line px-2 py-0.5 font-mono text-[10px] tracking-wide text-mist-600">
                      {stage}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
            {sceneDepth ? (
              <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">交付要求 · 系数 ×{sceneDepth.coefficient.toFixed(1)}</p>
                <p className="mt-1.5 text-[13px] leading-8 text-mist-400">{sceneDepth.deliverable}</p>
              </div>
            ) : null}
            <p className="font-mono text-[11px] leading-7 tracking-wide text-mist-600">
              公开摘要不含靶标、镜像、关卡分值与攻击路径；登录后可在场景详情页查看完整拓扑。
            </p>
            <Link
              to="/login"
              className="inline-block border border-cyber-400/50 bg-cyber-500/10 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.1em] text-cyber-300 transition-colors hover:border-cyber-400 hover:text-mist-100"
            >
              登录后查看拓扑与关卡 →
            </Link>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
