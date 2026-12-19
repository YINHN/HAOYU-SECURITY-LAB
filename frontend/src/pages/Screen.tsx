import { useEffect, useRef, useState } from "react";
import * as echarts from "echarts";
import { Badge, Empty, Panel, PanelHeader, Stat } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { instanceStatusLabels, relativeTime } from "../lib/format";
import { realtimeLabel } from "../lib/analysis";
import { useRealtime } from "../lib/realtime";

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

const domainLabels: Record<string, string> = {
  K1: "Web 应用",
  K2: "API/微服务",
  K3: "身份与访问",
  K4: "主机/系统",
  K5: "网络对抗",
  K6: "容器云原生",
  K7: "数据与凭据",
  K8: "供应链",
  K9: "日志与检测",
  K10: "应急取证",
};

export default function ScreenPage() {
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const domainRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const { events, connected } = useRealtime(true);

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
    load();
    const timer = setInterval(load, 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!data || !domainRef.current) return;
    const chart = echarts.init(domainRef.current, undefined, { renderer: "canvas" });
    const entries = Object.entries(data.overview.domainScenes).sort(([a], [b]) => a.localeCompare(b));
    chart.setOption({
      backgroundColor: "transparent",
      grid: { left: 48, right: 16, top: 24, bottom: 32 },
      tooltip: {
        trigger: "axis",
        backgroundColor: "#0d1421",
        borderColor: "#26344a",
        textStyle: { color: "#d7e3f5", fontSize: 11 },
        formatter: (params: Array<{ dataIndex: number; value: number }>) => {
          const item = params[0];
          if (!item) return "";
          const [code] = entries[item.dataIndex] ?? ["", 0];
          return `${code} ${domainLabels[code] ?? code}<br/>已上架 ${item.value} 个场景`;
        },
      },
      xAxis: {
        type: "category",
        data: entries.map(([key]) => key),
        axisLabel: { color: "#7688a6", fontSize: 10, interval: 0 },
        axisLine: { lineStyle: { color: "#26344a" } },
      },
      yAxis: {
        type: "value",
        minInterval: 1,
        axisLabel: { color: "#7688a6", fontSize: 10 },
        splitLine: { lineStyle: { color: "rgba(38,52,74,0.5)" } },
      },
      series: [
        {
          type: "bar",
          barWidth: 18,
          data: entries.map(([, value]) => value),
          itemStyle: { borderRadius: [4, 4, 0, 0], color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: "#3dd6f5" },
            { offset: 1, color: "rgba(13,144,176,0.15)" },
          ]) },
        },
      ],
    });
    const resize = () => chart.resize();
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      chart.dispose();
    };
  }, [data]);

  useEffect(() => {
    if (!data || !statusRef.current) return;
    const chart = echarts.init(statusRef.current, undefined, { renderer: "canvas" });
    const entries = Object.entries(data.overview.instanceStatuses).filter(([, value]) => value > 0);
    chart.setOption({
      backgroundColor: "transparent",
      tooltip: { backgroundColor: "#0d1421", borderColor: "#26344a", textStyle: { color: "#d7e3f5", fontSize: 11 } },
      legend: { bottom: 0, textStyle: { color: "#7688a6", fontSize: 10 }, itemWidth: 8, itemHeight: 8 },
      series: [
        {
          type: "pie",
          radius: ["48%", "72%"],
          center: ["50%", "44%"],
          itemStyle: { borderColor: "#070b14", borderWidth: 2 },
          label: { show: false },
          data: entries.map(([key, value]) => ({
            name: instanceStatusLabels[key] ?? key,
            value,
            itemStyle: { color: key === "running" ? "#3dd6f5" : key === "failed" ? "#fb7185" : key === "stopped" ? "#fbbf5c" : "#41536e" },
          })),
        },
      ],
    });
    const resize = () => chart.resize();
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      chart.dispose();
    };
  }, [data]);

  const overview = data?.overview;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-mist-600">situation screen</p>
          <h1 className="mt-2 text-2xl font-semibold text-mist-100">态势大屏</h1>
          <p className="mt-1 text-xs text-mist-500">
            数据每 10 秒刷新，事件通道 {connected ? "已连接" : "重连中"} · 运行时 {data?.runtime.driver ?? "—"}
          </p>
        </div>
        <Badge tone={connected ? "jade" : "amber"}>{connected ? "realtime" : "reconnecting"}</Badge>
      </header>

      {error ? <div className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-xs text-rose-400">{error}</div> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="运行实例" value={overview?.runningInstances ?? "—"} hint="容器已就绪" tone="jade" />
        <Stat label="活动实例" value={overview?.activeInstances ?? "—"} hint="含编排中/已停止" />
        <Stat label="进行演练" value={overview?.activeExercises ?? "—"} hint="授权时间窗内" />
        <Stat label="已上架场景" value={overview?.publishedScenes ?? "—"} hint={`注册表 ${data?.registry.scenes ?? 0}`} />
        <Stat label="24h 审计事件" value={overview?.auditEventsLast24h ?? "—"} hint={`提交 ${overview?.submissionsLast24h ?? 0}`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel>
          <PanelHeader title="知识域覆盖" description="已上架场景在 K1–K10 的分布，用于识别练兵盲区。" />
          <div ref={domainRef} className="h-[280px] w-full px-2 py-2" />
        </Panel>
        <Panel>
          <PanelHeader title="实例状态" description="单机 60 实例基线下的容量占用。" />
          <div ref={statusRef} className="h-[280px] w-full px-2 py-2" />
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Panel>
          <PanelHeader title="评分排行" description="按总分倒序，评分口径公开可解释。" />
          <div className="divide-y divide-line">
            {(overview?.scoreTop ?? []).map((item, index) => (
              <div key={`${item.actorName}-${index}`} className="flex items-center justify-between px-5 py-3">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs text-mist-600">{String(index + 1).padStart(2, "0")}</span>
                  <div>
                    <p className="text-sm text-mist-100">{item.actorName}</p>
                    <p className="font-mono text-[11px] text-mist-600">
                      {item.sceneKey} · {item.depth}
                    </p>
                  </div>
                </div>
                <span className="font-mono text-lg text-cyber-300">{item.total}</span>
              </div>
            ))}
            {(overview?.scoreTop ?? []).length === 0 ? (
              <div className="p-5">
                <Empty title="暂无评分" description="提交关卡或复核报告后生成评分明细。" />
              </div>
            ) : null}
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="实时事件" description="实例生命周期、终端会话与关卡提交。" />
          <div className="max-h-[320px] divide-y divide-line overflow-auto">
            {events.map((event, index) => (
              <div key={`${event.at}-${index}`} className="flex items-start justify-between gap-3 px-5 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs text-mist-200">{realtimeLabel(event.type)}</p>
                  <p className="truncate text-[11px] text-mist-600">
                    {event.data ? JSON.stringify(event.data) : "—"}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <Badge tone={event.topic === "audit" ? "amber" : "cyan"}>{event.topic}</Badge>
                  <p className="mt-1 text-[10px] text-mist-600">{relativeTime(event.at)}</p>
                </div>
              </div>
            ))}
            {events.length === 0 ? (
              <div className="p-5">
                <Empty title="等待事件" description="开局、进终端、提交关卡都会实时推送到这里。" />
              </div>
            ) : null}
          </div>
        </Panel>
      </div>
    </div>
  );
}
