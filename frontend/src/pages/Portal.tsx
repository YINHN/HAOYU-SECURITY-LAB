import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { Badge, cn } from "../components/ui";

type Capability = { title: string; description: string };
type Entry = { key: string; title: string; description: string; path: string };
type PortalContent = {
  brand: string;
  slogan: string;
  intro: string;
  capabilities: Capability[];
  compliance: string[];
  entries: Entry[];
  domains: Record<string, string>;
  depths: Record<string, string>;
  types: Record<string, string>;
};

type PublicScene = {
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

type PublicScenes = {
  total: number;
  scenes: PublicScene[];
  byDomain: Record<string, number>;
  byType: Record<string, number>;
  byDepth: Record<string, number>;
  note: string;
};

type PublicStats = {
  publishedScenes: number;
  runningInstances: number;
  activeExercises: number;
};

const typeFilters = [
  { key: "ALL", label: "全部" },
  { key: "REPRO", label: "漏洞复现" },
  { key: "CHAIN", label: "攻击链" },
  { key: "IR", label: "应急响应" },
];

export default function PortalPage() {
  const [portal, setPortal] = useState<PortalContent | null>(null);
  const [scenes, setScenes] = useState<PublicScenes | null>(null);
  const [stats, setStats] = useState<PublicStats | null>(null);
  const [filter, setFilter] = useState("ALL");

  useEffect(() => {
    api.get<PortalContent>("/api/v1/public/portal").then(setPortal).catch(() => undefined);
    api.get<PublicScenes>("/api/v1/public/scenes").then(setScenes).catch(() => undefined);
    api.get<PublicStats>("/api/v1/public/stats").then(setStats).catch(() => undefined);
  }, []);

  const visibleScenes = useMemo(() => {
    if (!scenes) return [];
    return filter === "ALL" ? scenes.scenes : scenes.scenes.filter((item) => item.type === filter);
  }, [scenes, filter]);

  return (
    <div className="relative min-h-screen overflow-hidden bg-ink-950">
      <div className="pointer-events-none absolute inset-0 grid-backdrop opacity-40" />
      <div className="pointer-events-none absolute -left-40 top-[-10rem] h-[32rem] w-[32rem] rounded-full bg-cyber-500/10 blur-[120px]" />
      <div className="pointer-events-none absolute right-[-12rem] top-[18rem] h-[28rem] w-[28rem] rounded-full bg-jade-400/5 blur-[140px]" />

      <header className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl border border-cyber-500/40 bg-cyber-500/10 font-mono text-sm font-bold text-cyber-300">
            HY
          </span>
          <div className="leading-tight">
            <p className="text-sm font-semibold tracking-wide text-mist-100">{portal?.brand ?? "浩宇攻防实验室"}</p>
            <p className="font-mono text-[10px] uppercase tracking-[0.28em] text-mist-600">haoyu security lab</p>
          </div>
        </div>
        <nav className="flex items-center gap-2">
          <Link
            to="/screen"
            className="hidden rounded-lg px-3 py-2 text-sm text-mist-300 transition-colors hover:text-cyber-300 sm:block"
          >
            态势大屏
          </Link>
          <Link
            to="/login"
            className="rounded-lg border border-line-strong px-4 py-2 text-sm text-mist-300 transition-colors hover:border-cyber-500/50 hover:text-cyber-300"
          >
            登录
          </Link>
          <Link
            to="/console"
            className="rounded-lg bg-cyber-500 px-4 py-2 text-sm font-medium text-ink-950 transition-colors hover:bg-cyber-400"
          >
            进入靶场
          </Link>
        </nav>
      </header>

      <section className="relative z-10 mx-auto grid max-w-6xl gap-10 px-6 pb-16 pt-10 lg:grid-cols-[1.2fr_0.8fr] lg:pt-16">
        <div className="animate-rise">
          <span className="inline-flex items-center gap-2 rounded-full border border-cyber-500/30 bg-cyber-500/10 px-3 py-1 font-mono text-[11px] uppercase tracking-[0.2em] text-cyber-300">
            authorized range only
          </span>
          <h1 className="mt-6 text-balance text-4xl font-semibold leading-tight text-mist-100 lg:text-5xl">
            {portal?.slogan ?? "在授权边界内，把真实的攻防练成肌肉记忆"}
          </h1>
          <p className="mt-5 max-w-2xl text-sm leading-7 text-mist-300">{portal?.intro}</p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              to="/login"
              className="rounded-lg bg-cyber-500 px-5 py-3 text-sm font-medium text-ink-950 transition-colors hover:bg-cyber-400"
            >
              使用平台账号登录
            </Link>
            <a
              href="#catalog"
              className="rounded-lg border border-line-strong px-5 py-3 text-sm text-mist-300 transition-colors hover:border-cyber-500/50 hover:text-cyber-300"
            >
              查看脱敏场景目录
            </a>
          </div>
          <dl className="mt-10 grid grid-cols-3 gap-4 border-t border-line pt-6">
            {[
              { label: "已上架场景", value: stats?.publishedScenes ?? "—" },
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
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-mist-600">platform posture</span>
            <Badge tone="jade">online</Badge>
          </div>
          <div className="mt-4 space-y-3">
            {Object.entries(portal?.types ?? { REPRO: "漏洞复现", CHAIN: "攻击链", IR: "应急响应" }).map(([key, label]) => {
              const count = scenes?.byType?.[key] ?? 0;
              const total = scenes?.total || 1;
              return (
                <div key={key}>
                  <div className="flex items-center justify-between text-xs text-mist-300">
                    <span>{label}</span>
                    <span className="font-mono text-mist-500">{count}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-ink-800">
                    <div
                      className="h-full rounded-full bg-cyber-500/70"
                      style={{ width: `${Math.min(100, (count / total) * 100)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-4">
            {Object.entries(portal?.depths ?? { L1: "单点漏洞验证", L2: "多步利用与横向", L3: "完整攻击链", L4: "复杂对抗" })
              .slice(0, 4)
              .map(([key, label]) => (
                <div key={key} className="rounded-lg border border-line bg-ink-850 px-3 py-2">
                  <p className="font-mono text-xs text-cyber-300">{key}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-mist-500">{label}</p>
                </div>
              ))}
          </div>
          <p className="mt-4 font-mono text-[10px] leading-relaxed text-mist-600">
            所有演练须在授权书声明的网段与时间窗内进行；未签署不开局，到期强制销毁。
          </p>
        </div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 pb-14">
        <h2 className="font-mono text-[11px] uppercase tracking-[0.3em] text-mist-600">capabilities</h2>
        <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {(portal?.capabilities ?? []).map((capability, index) => (
            <article
              key={capability.title}
              className="group rounded-2xl border border-line bg-ink-900/60 p-5 transition-colors hover:border-cyber-500/40"
            >
              <span className="font-mono text-[11px] text-cyber-400/80">{String(index + 1).padStart(2, "0")}</span>
              <h3 className="mt-3 text-sm font-semibold text-mist-100">{capability.title}</h3>
              <p className="mt-2 text-xs leading-6 text-mist-500">{capability.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="catalog" className="relative z-10 mx-auto max-w-6xl px-6 pb-14">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="font-mono text-[11px] uppercase tracking-[0.3em] text-mist-600">desensitized catalog</h2>
            <p className="mt-2 text-sm text-mist-300">公开目录仅展示知识域与难度分布，不暴露靶标、镜像与攻击路径。</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {typeFilters.map((item) => (
              <button
                key={item.key}
                onClick={() => setFilter(item.key)}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-xs transition-colors",
                  filter === item.key
                    ? "border-cyber-500/50 bg-cyber-500/10 text-cyber-300"
                    : "border-line text-mist-400 hover:text-mist-100",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {visibleScenes.map((scene) => (
            <article key={scene.id} className="rounded-xl border border-line bg-ink-900/70 p-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] text-mist-600">{scene.id}</span>
                <Badge tone={scene.type === "IR" ? "amber" : scene.type === "CHAIN" ? "cyan" : "jade"}>{scene.typeLabel}</Badge>
              </div>
              <h3 className="mt-3 text-sm font-medium text-mist-100">{scene.title}</h3>
              <p className="mt-1.5 text-xs leading-5 text-mist-500">{scene.summary}</p>
              <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-[11px] text-mist-600">
                <span>{scene.domainLabel}</span>
                <span className="font-mono text-cyber-300/80">{scene.depth}</span>
              </div>
            </article>
          ))}
          {visibleScenes.length === 0 ? (
            <p className="col-span-full rounded-xl border border-dashed border-line-strong px-6 py-10 text-center text-xs text-mist-600">
              该分类暂无已上架场景。
            </p>
          ) : null}
        </div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-6 pb-16">
        <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="rounded-2xl border border-line bg-ink-900/70 p-6">
            <h2 className="font-mono text-[11px] uppercase tracking-[0.3em] text-mist-600">compliance</h2>
            <ul className="mt-4 space-y-3">
              {(portal?.compliance ?? []).map((item) => (
                <li key={item} className="flex gap-3 text-xs leading-6 text-mist-300">
                  <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-cyber-400" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {(portal?.entries ?? []).map((entry) => (
              <Link
                key={entry.key}
                to={entry.path}
                className="group rounded-2xl border border-line bg-ink-900/60 p-5 transition-colors hover:border-cyber-500/40"
              >
                <p className="text-sm font-medium text-mist-100">{entry.title}</p>
                <p className="mt-2 text-xs leading-5 text-mist-500">{entry.description}</p>
                <span className="mt-4 inline-block font-mono text-[11px] text-cyber-400/70 group-hover:text-cyber-300">
                  {entry.path} →
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <footer className="relative z-10 border-t border-line px-6 py-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 text-[11px] text-mist-600">
          <span>浩宇软件 · 安全部 · 内部演练平台</span>
          <span className="font-mono">authorized environment / audit trail enabled</span>
        </div>
      </footer>
    </div>
  );
}
