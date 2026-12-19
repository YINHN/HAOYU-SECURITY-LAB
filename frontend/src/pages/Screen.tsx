import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
import { BRAND } from "../lib/brand";
import { instanceStatusLabels, relativeTime } from "../lib/format";
import { realtimeLabel } from "../lib/analysis";
import { useRealtime } from "../lib/realtime";
import { DOMAINS } from "../lib/domains";
import { cn } from "../components/ui";

type OverviewPayload = {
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

type SceneBrief = {
  key: string;
  manifest?: { attackPath?: Array<{ stage: string }> };
};

const STATUS_TONE: Record<string, string> = {
  running: "bg-cyber-400",
  stopped: "bg-amber-400",
  failed: "bg-rose-400",
  provisioning: "bg-mist-500",
};

const FALLBACK_CHAIN = ["边界突破", "执行", "权限提升", "横向移动", "数据外带", "痕迹清理"];

function useScreenClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function ScreenKpi({ index, label, en, value, hint, tone = "cyan" }: { index: string; label: string; en: string; value: string | number; hint: string; tone?: "cyan" | "jade" | "amber" }) {
  const bar = tone === "jade" ? "bg-jade-400" : tone === "amber" ? "bg-amber-400" : "bg-cyber-400";
  return (
    <div className="hud-panel hud-corners relative overflow-hidden px-5 py-4">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_90%_0%,rgba(61,240,255,0.12),transparent_55%)]" />
      <div className="flex items-center justify-between">
        <p className="hud-kicker">{index} / {en}</p>
        <span className={cn("h-1.5 w-1.5", bar, "shadow-[0_0_10px_currentColor]")} />
      </div>
      <p className="mt-3 flex items-end gap-2">
        <span className="hud-readout text-[clamp(2.4rem,3.2vw,3.8rem)] font-semibold leading-none text-mist-100 text-glow">{value}</span>
        <span className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">units</span>
      </p>
      <div className="mt-3 flex items-center justify-between">
        <span className="text-[11px] tracking-[0.08em] text-mist-400">{label}</span>
        <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-mist-600">{hint}</span>
      </div>
      <div className="tick-bar mt-3" />
    </div>
  );
}

export default function ScreenPage() {
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [scenes, setScenes] = useState<SceneBrief[]>([]);
  const [error, setError] = useState<string | null>(null);
  const { events, connected } = useRealtime(true);
  const now = useScreenClock();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const payload = await api.get<OverviewPayload>("/api/v1/metrics/overview");
        if (!cancelled) {
          setData(payload);
          setError(null);
        }
      } catch (loadError) {
        if (!cancelled) setError(errorMessage(loadError));
      }
    }
    async function loadScenes() {
      try {
        const payload = await api.get<{ scenes: SceneBrief[] }>("/api/v1/scenes");
        if (!cancelled) setScenes(payload.scenes ?? []);
      } catch {
        // 场景链路为辅助指标，失败不阻断大屏主数据。
      }
    }
    load();
    loadScenes();
    const timer = window.setInterval(load, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const overview = data?.overview;
  const statuses = useMemo(() => {
    const source = overview?.instanceStatuses ?? {};
    return Object.entries(source).filter(([, value]) => value > 0);
  }, [overview]);

  const chain = useMemo(() => {
    const counts = new Map<string, number>();
    for (const scene of scenes) {
      for (const stage of scene.manifest?.attackPath ?? []) {
        counts.set(stage.stage, (counts.get(stage.stage) ?? 0) + 1);
      }
    }
    const entries = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    if (entries.length === 0) return FALLBACK_CHAIN.map((stage) => [stage, 0] as [string, number]);
    return entries;
  }, [scenes]);

  const maxChain = Math.max(1, ...chain.map(([, value]) => value));
  const top = (overview?.scoreTop ?? []).slice(0, 6);
  const maxScore = Math.max(1, ...top.map((item) => item.total));
  const domains = DOMAINS.map((domain) => ({ ...domain, value: overview?.domainScenes?.[domain.code] ?? 0 }));
  const maxDomain = Math.max(1, ...domains.map((domain) => domain.value));

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-[#02060b]">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0 bg-[radial-gradient(1400px_900px_at_50%_-10%,rgba(0,198,221,0.16),transparent_60%),radial-gradient(1000px_700px_at_100%_100%,rgba(56,80,255,0.12),transparent_60%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(61,240,255,0.04)_1px,transparent_1px),linear-gradient(90deg,rgba(61,240,255,0.04)_1px,transparent_1px)] bg-[size:80px_80px] opacity-70" />
        <div className="absolute inset-x-0 top-0 h-px bg-cyber-400/40 shadow-[0_0_24px_rgba(61,240,255,0.7)]" />
      </div>

      <header className="relative z-20 flex items-center justify-between gap-4 border-b border-cyber-400/20 bg-[#02060b]/80 px-5 py-3 backdrop-blur-xl lg:px-8">
        <div className="flex items-center gap-4">
          <span className="relative grid h-10 w-10 place-items-center border border-cyber-400/50 bg-cyber-500/10 font-mono text-xs font-bold text-cyber-300">
            HY
            <span className="absolute -left-1 -top-1 h-2 w-2 border-l border-t border-cyber-300" />
            <span className="absolute -bottom-1 -right-1 h-2 w-2 border-b border-r border-cyber-300" />
          </span>
          <div className="leading-tight">
            <p className="text-base font-semibold tracking-[0.12em] text-mist-100">{BRAND.nameZh} · 攻防态势总览</p>
            <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.24em] text-cyber-400/45">situation awareness / command display</p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <div className="hidden items-center gap-2 font-mono text-[10px] text-mist-500 md:flex">
            <span className="text-cyber-400/40">CST</span>
            <span className="hud-readout text-base text-mist-200">{now.toLocaleTimeString("zh-CN", { hour12: false })}</span>
            <span className="text-mist-600">{now.toLocaleDateString("zh-CN")}</span>
          </div>
          <span className={cn("flex items-center gap-1.5 border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.14em]", connected ? "border-jade-400/40 bg-jade-400/10 text-jade-400" : "border-amber-400/40 bg-amber-400/10 text-amber-400")}>
            <span className={cn("h-1.5 w-1.5 rounded-full", connected ? "pulse-live bg-jade-400" : "bg-amber-400")} />
            {connected ? "live data" : "reconnecting"}
          </span>
          <button
            onClick={() => document.documentElement.requestFullscreen?.().catch(() => undefined)}
            className="hidden border border-line-strong px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-mist-400 transition-colors hover:border-cyber-400/40 hover:text-cyber-300 sm:block"
          >
            全屏
          </button>
          <Link to="/console" className="border border-line-strong px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-mist-500 transition-colors hover:border-cyber-400/40 hover:text-cyber-300">
            退出大屏
          </Link>
        </div>
      </header>

      {error ? (
        <div className="relative z-10 mx-5 mt-4 border border-rose-400/30 bg-rose-400/10 px-3 py-2 font-mono text-[10px] text-rose-400 lg:mx-8">
          {error}
        </div>
      ) : null}

      <main className="relative z-10 flex-1 space-y-4 px-5 py-5 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-2 border-b border-cyber-400/10 pb-3">
          <div>
            <p className="hud-kicker">combat readiness / 实时作战态势</p>
            <h1 className="title-gradient mt-2 text-[clamp(1.4rem,2.2vw,2.1rem)] font-bold tracking-[0.06em]">
              授权范围 · 演练链路 · 能力覆盖
            </h1>
          </div>
          <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-mist-600">
            refresh 10s · runtime {data?.runtime.driver ?? "—"} · clients {data?.realtime.clients ?? 0} · generated {overview ? relativeTime(overview.generatedAt) : "—"}
          </p>
        </div>

        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <ScreenKpi index="01" en="active exercises" label="进行中演练" value={overview?.activeExercises ?? "—"} hint="authorized window" tone="jade" />
          <ScreenKpi index="02" en="running instances" label="运行实例" value={overview?.runningInstances ?? "—"} hint={`active ${overview?.activeInstances ?? 0}`} />
          <ScreenKpi index="03" en="published scenes" label="上架场景" value={overview?.publishedScenes ?? "—"} hint={`registry ${data?.registry.scenes ?? 0}`} />
          <ScreenKpi index="04" en="audit events 24h" label="24h 审计事件" value={overview?.auditEventsLast24h ?? "—"} hint={`submissions ${overview?.submissionsLast24h ?? 0}`} tone="amber" />
        </section>

        <section className="grid gap-4 xl:grid-cols-[1.55fr_0.85fr]">
          <div className="hud-panel hud-corners scan-overlay relative p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="hud-kicker">attack chain / 攻击链路</p>
                <p className="mt-2 text-sm font-medium tracking-[0.08em] text-mist-100">全场景攻击路径阶段分布</p>
              </div>
              <span className="border border-cyber-400/25 bg-cyber-500/10 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.14em] text-cyber-300">
                {scenes.length} scenes mapped
              </span>
            </div>

            <div className="relative mt-8 grid grid-cols-3 gap-x-2 gap-y-6 sm:grid-cols-6">
              {chain.map(([stage, value], index) => (
                <div key={stage} className="relative">
                  {index < chain.length - 1 ? (
                    <span className="absolute left-1/2 top-6 hidden h-px w-full bg-gradient-to-r from-cyber-400/50 via-cyber-400/25 to-transparent sm:block" />
                  ) : null}
                  <div className="relative flex flex-col items-center text-center">
                    <span
                      className={cn(
                        "relative z-10 grid h-14 w-14 place-items-center border font-mono text-xs transition-all",
                        value > 0
                          ? "border-cyber-400/55 bg-cyber-500/15 text-cyber-300 shadow-[0_0_26px_-6px_rgba(61,240,255,0.8)]"
                          : "border-line-strong bg-[#02070d] text-mist-600",
                      )}
                      style={{ clipPath: "polygon(50% 0, 100% 25%, 100% 75%, 50% 100%, 0 75%, 0 25%)" }}
                    >
                      {value > 0 ? <span className="absolute inset-0 animate-ping-slow rounded-full bg-cyber-400/10" /> : null}
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <p className="mt-3 max-w-[10rem] text-xs leading-5 text-mist-300">{stage}</p>
                    <p className="hud-readout mt-1 text-2xl text-cyber-300">{value}</p>
                    <div className="mt-2 h-[3px] w-20 bg-[#0a1a28]">
                      <div className="h-full bg-cyber-400/80 shadow-[0_0_10px_rgba(61,240,255,0.8)]" style={{ width: `${(value / maxChain) * 100}%` }} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-6 border-t border-cyber-400/10 pt-3 font-mono text-[9px] uppercase tracking-[0.12em] text-mist-600">
              依据已上架场景 manifest.attackPath 聚合 · 仅展示平台参考链路，不代表实时攻击行为
            </p>
          </div>

          <div className="hud-panel hud-corners p-5">
            <p className="hud-kicker">instance posture / 实例与演练状态</p>
            <div className="mt-4 flex items-center gap-5">
              <div className="relative h-32 w-32 shrink-0">
                <div className="absolute inset-0 rounded-full border border-cyber-400/20" />
                <div className="absolute inset-[14%] rounded-full border border-cyber-400/15" />
                <div className="radar-grid absolute inset-0 rounded-full opacity-50" />
                <div className="radar-sweep" />
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="hud-readout text-3xl text-mist-100">{overview?.activeInstances ?? "—"}</span>
                  <span className="font-mono text-[8px] uppercase tracking-[0.14em] text-mist-600">active</span>
                </div>
              </div>
              <div className="min-w-0 flex-1 space-y-2.5">
                {statuses.map(([status, value]) => (
                  <div key={status}>
                    <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.1em]">
                      <span className="text-mist-400">{instanceStatusLabels[status] ?? status}</span>
                      <span className="text-mist-200">{value}</span>
                    </div>
                    <div className="mt-1 h-1.5 bg-[#0a1a28]">
                      <div className={cn("h-full", STATUS_TONE[status] ?? "bg-mist-500")} style={{ width: `${(value / Math.max(1, overview?.activeInstances ?? 1)) * 100}%` }} />
                    </div>
                  </div>
                ))}
                {statuses.length === 0 ? <p className="font-mono text-[10px] text-mist-600">暂无实例数据</p> : null}
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-px border border-cyber-400/10 bg-cyber-400/10">
              {[
                ["演练窗口", `${overview?.activeExercises ?? 0} ACTIVE`],
                ["审计事件", `${overview?.auditEventsLast24h ?? 0} / 24H`],
                ["关卡提交", `${overview?.submissionsLast24h ?? 0} / 24H`],
                ["实时客户端", `${data?.realtime.clients ?? 0} LINK`],
              ].map(([label, value]) => (
                <div key={label} className="bg-[#030a13]/90 px-3 py-2.5">
                  <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-mist-600">{label}</p>
                  <p className="mt-1 font-mono text-[11px] text-cyber-300">{value}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="grid gap-4 xl:grid-cols-[1.45fr_0.95fr_0.9fr]">
          <div className="hud-panel hud-corners p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="hud-kicker">score ranking / 评分排行</p>
                <p className="mt-2 text-sm font-medium text-mist-100">TOP OPERATORS</p>
              </div>
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-mist-600">level × depth + coverage + process + report</span>
            </div>
            <div className="mt-4 space-y-2">
              {top.map((item, index) => (
                <div key={`${item.actorName}-${index}`} className="flex items-center gap-3">
                  <span className={cn("w-8 shrink-0 font-mono text-lg", index === 0 ? "text-cyber-300" : "text-mist-600")}>{String(index + 1).padStart(2, "0")}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate text-sm text-mist-100">{item.actorName}</p>
                      <span className="hud-readout text-xl text-cyber-300">{item.total.toFixed(1)}</span>
                    </div>
                    <p className="truncate font-mono text-[10px] text-mist-600">{item.sceneKey} · {item.depth}</p>
                    <div className="mt-2 h-2 bg-[#0a1a28]">
                      <div
                        className={cn("h-full", index === 0 ? "bg-gradient-to-r from-cyber-400 to-jade-400 shadow-[0_0_12px_rgba(61,240,255,0.7)]" : "bg-cyber-400/50")}
                        style={{ width: `${(item.total / maxScore) * 100}%` }}
                      />
                    </div>
                  </div>
                </div>
              ))}
              {top.length === 0 ? <p className="py-6 font-mono text-[10px] text-mist-600">暂无评分数据。</p> : null}
            </div>
          </div>

          <div className="hud-panel hud-corners p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="hud-kicker">knowledge coverage / 知识域覆盖</p>
                <p className="mt-2 text-sm font-medium text-mist-100">K1–K10 场景分布</p>
              </div>
              <span className="hud-readout text-2xl text-cyber-300">{overview?.publishedScenes ?? 0}</span>
            </div>
            <div className="mt-4 space-y-2">
              {domains.map((domain) => (
                <div key={domain.code} className="flex items-center gap-3">
                  <span className="w-8 shrink-0 font-mono text-xs text-cyber-300/80">{domain.code}</span>
                  <span className="w-20 shrink-0 truncate text-[10px] text-mist-500">{domain.short}</span>
                  <div className="h-1.5 min-w-0 flex-1 bg-[#0a1a28]">
                    <div className="h-full bg-cyber-400/65 shadow-[0_0_8px_rgba(61,240,255,0.35)]" style={{ width: `${(domain.value / maxDomain) * 100}%` }} />
                  </div>
                  <span className="w-5 shrink-0 text-right font-mono text-[11px] text-mist-300">{domain.value}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="hud-panel hud-corners flex flex-col p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="hud-kicker">live feed / 实时战况</p>
                <p className="mt-2 text-sm font-medium text-mist-100">EVENT STREAM</p>
              </div>
              <span className={cn("h-1.5 w-1.5 rounded-full", connected ? "pulse-live bg-jade-400" : "bg-amber-400")} />
            </div>
            <div className="mt-3 max-h-[210px] flex-1 space-y-2 overflow-auto pr-1">
              {events.slice(0, 8).map((event, index) => (
                <div key={`${event.at}-${index}`} className="flex items-start justify-between gap-2 border-b border-cyber-400/[0.07] pb-2.5 last:border-0">
                  <div className="min-w-0">
                    <p className="truncate text-xs text-mist-200">{realtimeLabel(event.type)}</p>
                    <p className="mt-0.5 truncate font-mono text-[9px] text-mist-600">{event.topic}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[9px] text-mist-600">{relativeTime(event.at)}</span>
                </div>
              ))}
              {events.length === 0 ? <p className="font-mono text-[10px] leading-6 text-mist-600">等待事件推送…<br />开局、终端接入与关卡提交会实时出现。</p> : null}
            </div>
            <p className="mt-3 border-t border-cyber-400/10 pt-2 font-mono text-[8px] uppercase tracking-[0.14em] text-mist-600">
              authorized environment · immutable audit trail
            </p>
          </div>
        </section>
      </main>

      <footer className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-t border-cyber-400/15 px-5 py-2.5 font-mono text-[8px] uppercase tracking-[0.16em] text-mist-600 lg:px-8">
        <span>{BRAND.vendor} · {BRAND.nameEn} · {BRAND.slogan}</span>
        <span className="text-cyber-400/40">authorized range only / all sessions audited / archive immutable</span>
      </footer>
    </div>
  );
}
