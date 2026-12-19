import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError, api, downloadFile, errorMessage, useApiMode } from "../lib/api";
import { useAuth } from "../lib/auth";
import { DOMAINS, domainOfSkill } from "../lib/domains";
import { elapsedSeconds, formatClock, processKindLabel, ringSummary } from "../lib/analysis";
import { emptyReport, loadLocalReport, saveLocalReport } from "../lib/report";
import { formatDateTime, instanceStatusLabels, statusTone } from "../lib/format";
import { ScoreRing, RingLegend } from "../components/ScoreRing";
import { DomainMatrix } from "../components/DomainMatrix";
import { Badge, Button, ErrorNote, Field, Input, Panel, PanelHeader, Stat, cn } from "../components/ui";
import type { Instance, InstanceRecording, ProcessEvent, RecordingEvent, ReportContent, SceneDetail, ScoreSheet } from "../lib/types";

// 服务端报告视图：报告内容与归档编号均以接口返回为准。
type ServerReport = {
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
  htmlUrl?: string;
  pdfUrl?: string;
};

const REPORT_SECTIONS: Array<{ key: keyof ReportContent; title: string; hint: string }> = [
  { key: "scope", title: "一、目标与授权范围", hint: "说明本次演练目标、授权书编号及授权网段/时间窗，标明边界。" },
  { key: "attackPath", title: "二、过程与攻击路径", hint: "按阶段描述入口、利用、横向与影响范围，标注对应关卡与技能点。" },
  { key: "evidence", title: "三、证据与影响", hint: "列出关键请求/响应、命令输出与过程记录编号，说明受影响资产。" },
  { key: "remediation", title: "四、加固与复测建议", hint: "给出可落地的加固项与优先级，并说明复测方式与结果。" },
];

export default function ReviewPage() {
  const { instanceId = "" } = useParams();
  const { user, can } = useAuth();
  const mode = useApiMode();
  const [instance, setInstance] = useState<Instance | null>(null);
  const [scene, setScene] = useState<SceneDetail | null>(null);
  const [score, setScore] = useState<ScoreSheet | null>(null);
  const [events, setEvents] = useState<ProcessEvent[]>([]);
  const [report, setReport] = useState<ReportContent>(emptyReport());
  const [serverReport, setServerReport] = useState<ServerReport | null>(null);
  const [archiveNo, setArchiveNo] = useState("");
  // 操作回放：录制事件流、时间轴位置与播放状态；仅持有 recording:read 的角色加载。
  const [recording, setRecording] = useState<InstanceRecording | null>(null);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [recordingLoading, setRecordingLoading] = useState(false);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const terminalRef = useRef<HTMLDivElement | null>(null);
  const canRecording = can("recording:read");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reviewScore, setReviewScore] = useState("85");

  const loadInstance = useCallback(async () => {
    try {
      const data = await api.get<{ instance: Instance }>(`/api/v1/instances/${instanceId}`);
      setInstance(data.instance);
      setError(null);
      return data.instance;
    } catch (loadError) {
      setError(errorMessage(loadError));
      return null;
    }
  }, [instanceId]);

  const loadScore = useCallback(async () => {
    try {
      const data = await api.get<{ score: ScoreSheet | null }>(`/api/v1/instances/${instanceId}/score`);
      setScore(data.score ?? null);
      if (data.score?.detail.reportReviewed) {
        setReviewScore(String(Math.round((data.score.reportScore / 20) * 100)));
      }
    } catch {
      setScore(null);
    }
  }, [instanceId]);

  const loadProcess = useCallback(async () => {
    try {
      const data = await api.get<{ events: ProcessEvent[] }>(`/api/v1/instances/${instanceId}/process`);
      const list = (data.events ?? []).slice().sort((a, b) => a.id - b.id);
      setEvents(list);
    } catch {
      setEvents([]);
    }
  }, [instanceId]);

  // 录制接口未就绪或录像缺失时只降级回放面板，不影响评分与报告展示。
  const loadRecording = useCallback(async () => {
    if (!canRecording) return;
    setRecordingLoading(true);
    try {
      const data = await api.get<{ recording: InstanceRecording }>(`/api/v1/instances/${instanceId}/recording`);
      setRecording(data.recording);
      setPosition(data.recording.durationMs);
      setRecordingError(null);
    } catch (loadError) {
      setRecording(null);
      setRecordingError(errorMessage(loadError));
    } finally {
      setRecordingLoading(false);
    }
  }, [canRecording, instanceId]);

  // 报告正文与归档编号从服务端读取；404 表示尚未提交，不是错误。
  const loadRemoteReport = useCallback(async () => {
    if (!can("report:export")) return;
    try {
      const data = await api.get<{ report: ServerReport | null }>(`/api/v1/instances/${instanceId}/report`);
      const item = data.report ?? null;
      setServerReport(item);
      setArchiveNo(item?.archiveNo ?? "");
      if (item?.content && typeof item.content === "object") {
        setReport({ ...emptyReport(), ...(item.content as ReportContent) });
      } else {
        setReport(loadLocalReport(instanceId) ?? emptyReport());
      }
    } catch (loadError) {
      if (loadError instanceof ApiError && loadError.status === 404) {
        setServerReport(null);
        setArchiveNo("");
        setReport(loadLocalReport(instanceId) ?? emptyReport());
        return;
      }
      setError(errorMessage(loadError));
    }
  }, [can, instanceId]);

  useEffect(() => {
    let cancelled = false;
    loadInstance().then((item) => {
      if (!item || cancelled) return;
      api
        .get<SceneDetail>(`/api/v1/scenes/${encodeURIComponent(item.sceneKey)}`)
        .then((data) => {
          if (!cancelled) setScene(data);
        })
        .catch(() => undefined);
    });
    loadScore();
    loadProcess();
    loadRecording();
    loadRemoteReport();
    return () => {
      cancelled = true;
    };
  }, [instanceId, loadInstance, loadScore, loadProcess, loadRecording, loadRemoteReport]);

  // 回放按时间推进：100ms 步进 × 倍速，走到末尾自动暂停。
  useEffect(() => {
    if (!playing || !recording || recording.durationMs <= 0) return;
    const timer = window.setInterval(() => {
      setPosition((current) => {
        const next = current + 100 * playbackRate;
        if (next >= recording.durationMs) {
          setPlaying(false);
          return recording.durationMs;
        }
        return next;
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing, playbackRate, recording]);

  // 终端画面跟随回放位置滚动到最新输出。
  useEffect(() => {
    const element = terminalRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [position, recording]);

  const manifest = scene?.manifest ?? null;
  // 提示扣分与使用次数取服务端评分明细，前端不再叠加本地记录。
  const penalty = Number(score?.detail.hintPenalty ?? 0);
  const hintUsages = Number(score?.detail.hintUsages ?? 0);
  const summary = useMemo(() => ringSummary(score, manifest), [score, manifest]);

  const coverage = useMemo(() => {
    const covered = new Set(score?.detail.coveredSkillPoints ?? []);
    const declared = new Set(score?.detail.declaredSkillPoints ?? manifest?.skillPoints ?? []);
    const values: Record<string, number> = {};
    DOMAINS.forEach((domain) => {
      const coveredHit = [...covered].some((skill) => domainOfSkill(skill) === domain.code);
      const declaredHit = [...declared].some((skill) => domainOfSkill(skill) === domain.code);
      const isSceneDomain = (manifest?.knowledgeDomain ?? scene?.scene.knowledgeDomain) === domain.code;
      values[domain.code] = coveredHit || (isSceneDomain && (score?.levelScore ?? 0) > 0) ? 2 : declaredHit ? 1 : 0;
    });
    return values;
  }, [score, manifest, scene]);

  const visibleEvents = useMemo(
    () => (recording ? recording.events.filter((event) => event.offsetMs <= position) : []),
    [recording, position],
  );
  const currentRecordingEvent = visibleEvents[visibleEvents.length - 1] ?? null;
  const terminalLines = useMemo(() => buildTerminalLines(visibleEvents), [visibleEvents]);
  const elapsed = instance ? elapsedSeconds(instance.startedAt, instance.stoppedAt) : 0;
  const reportReady = REPORT_SECTIONS.every((section) => String(report[section.key] ?? "").trim().length >= 10);

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await action();
      if (message) setNotice(message);
      await Promise.all([loadInstance(), loadScore(), loadProcess(), loadRemoteReport()]);
    } catch (actionError) {
      setError(errorMessage(actionError));
    } finally {
      setBusy(false);
    }
  }

  function updateSection(key: keyof ReportContent, value: string) {
    setReport((current) => ({ ...current, [key]: value }));
  }

  function saveDraft() {
    saveLocalReport(instanceId, report);
    setNotice("报告草稿已保存在本机浏览器；提交后以服务端归档内容为准");
  }

  async function submitReport() {
    // 提交前显式校验四段齐全，避免只依赖按钮禁用状态。
    const missing = REPORT_SECTIONS.filter((section) => String(report[section.key] ?? "").trim().length < 10).map(
      (section) => section.title,
    );
    if (missing.length > 0) {
      setNotice(null);
      setError(`报告尚未完成：${missing.join("、")} 均需不少于 10 个字符`);
      return;
    }
    await run(async () => {
      const signature = {
        name: report.signature?.name || user?.displayName || "",
        org: report.signature?.org || "浩宇软件 安全部",
        signedAt: new Date().toISOString(),
      };
      const content: ReportContent = { ...report, signature };
      await api.post(`/api/v1/instances/${instanceId}/report`, { content });
      setReport(content);
      return "报告已提交，归档编号由服务端分配";
    });
  }

  // 归档导出由服务端生成 HTML/PDF 并分配归档号，前端只负责下载。
  async function exportReport(format: "html" | "pdf") {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api.post<{ export: { archiveNo: string; htmlUrl: string; pdfUrl: string } }>(
        `/api/v1/instances/${instanceId}/report/export`,
      );
      const item = data.export;
      const url = format === "html" ? item.htmlUrl : item.pdfUrl;
      if (!url) throw new Error(`服务端未返回 ${format.toUpperCase()} 归档文件`);
      setArchiveNo(item.archiveNo);
      await downloadFile(url, `${item.archiveNo}.${format}`);
      setNotice(`归档 ${item.archiveNo} 的 ${format.toUpperCase()} 已导出`);
      await loadRemoteReport();
    } catch (exportError) {
      setError(errorMessage(exportError));
    } finally {
      setBusy(false);
    }
  }

  async function submitReview() {
    const value = Number(reviewScore);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      setError("复核分需为 0–100 的数字");
      return;
    }
    await run(async () => {
      await api.post(`/api/v1/instances/${instanceId}/report/review`, { score: value });
      return `报告复核已完成：${value} 分`;
    });
  }

  if (!instance) {
    return (
      <div className="space-y-4">
        {error ? <ErrorNote>{error}</ErrorNote> : null}
        <Link to="/console" className="text-xs text-cyber-300 hover:text-cyber-100">← 返回演练大厅</Link>
      </div>
    );
  }

  return (
    <div className="page-enter stagger space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/console" className="font-mono text-[12px] uppercase tracking-[0.22em] text-mist-500 transition-colors hover:text-cyber-300">
          ← 演练大厅 / after action review
        </Link>
        <span className="border border-cyber-400/20 bg-cyber-500/[0.06] px-2 py-1 font-mono text-[11px] tracking-[0.12em] text-cyber-300/80">
          {archiveNo || "待归档"}
        </span>
      </div>

      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="min-w-0 animate-rise">
          <div className="flex items-center gap-3">
            <span className="h-px w-10 bg-cyber-400/70" />
            <span className="hud-kicker">after action review / 演练复盘</span>
          </div>
          <h1 className="title-gradient glitch-text mt-3 flex flex-wrap items-center gap-2 text-[clamp(1.8rem,3.4vw,2.8rem)] font-bold leading-tight tracking-[0.02em]">
            {manifest?.name ?? instance.sceneKey}
            <Badge tone={statusTone(instance.status)}>{instanceStatusLabels[instance.status] ?? instance.status}</Badge>
            {mode === "mock" ? <span className="border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[11px] uppercase text-amber-400">mock</span> : null}
          </h1>
          <p className="mt-2 font-mono text-[12px] tracking-[0.08em] text-mist-600">
            {instance.id.slice(0, 8)} · {user?.displayName}（{user?.roleLabel}） · ARCHIVE SEALED
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" onClick={() => window.print()}>
            打印当前视图
          </Button>
          {can("report:export") ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || !serverReport}
                title={serverReport ? "由服务端生成 HTML 归档并下载" : "提交报告后才能导出归档"}
                onClick={() => exportReport("html")}
              >
                导出 HTML
              </Button>
              <Button
                size="sm"
                disabled={busy || !serverReport}
                title={serverReport ? "由服务端生成 PDF 归档并下载" : "提交报告后才能导出归档"}
                onClick={() => exportReport("pdf")}
              >
                导出 PDF
              </Button>
            </>
          ) : null}
        </div>
      </header>

      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {notice ? <div className="rounded-lg border border-jade-400/30 bg-jade-400/10 px-3 py-2 text-xs text-jade-400">{notice}</div> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="加权达成度" value={`${summary.weighted.toFixed(1)}`} hint="关卡 5 : 过程 3 : 报告 2" tone="jade" />
        <Stat label="原始总分" value={score ? score.total.toFixed(2) : "—"} hint={score ? `${score.depth} ×${score.depthCoefficient}` : "暂无评分"} />
        <Stat label="演练用时" value={formatClock(elapsed)} hint={`过程记录 ${events.length} 条`} />
        <Stat label="归档编号" value={<span className="text-base">{archiveNo || "待归档"}</span>} hint="提交报告后由服务端分配" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[0.95fr_1.05fr]">
        <Panel>
          <PanelHeader title="加权得分环" code="WEIGHTED" description="按关卡 5 : 过程 3 : 报告 2 折算为 100 分制达成度，原始总分保留平台口径。" />
          <div className="flex flex-col items-center gap-5 p-5 sm:flex-row sm:items-center sm:justify-around">
            <ScoreRing segments={summary.segments} weighted={summary.weighted} total={score?.total ?? 0} size={248} />
            <div className="w-full max-w-[250px]">
              <RingLegend segments={summary.segments} />
              <div className="mt-4 border border-line bg-[#0a0a0c]/60 px-3 py-2 font-mono text-[11px] leading-8 text-mist-600">
                提示扣分 <span className="text-amber-400">-{penalty}</span>（{hintUsages} 次，服务端记录），已并入关卡分；报告分按复核分 / 100 × 20。
              </div>
            </div>
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="评分明细" code="BREAKDOWN" description="公式：关卡分 × 深度系数 + 技能点覆盖 − 扣分 + 过程分 + 报告分。" />
          <div className="grid gap-2 p-5 sm:grid-cols-3">
            {[
              { label: "关卡分", value: score?.levelScore ?? 0, hint: `${score?.detail.achievedObjectives?.length ?? 0} 个关卡达成` },
              { label: "深度系数", value: score ? `×${score.depthCoefficient}` : "—", hint: score?.depth ?? "—" },
              { label: "技能点覆盖", value: score?.skillCoverage ?? 0, hint: "上限 20" },
              { label: "扣分", value: `-${score?.deductions ?? 0}`, hint: `禁止行为 ${score?.detail.prohibitedViolations ?? 0} 次 · 含提示扣分` },
              { label: "过程分", value: score?.processScore ?? 0, hint: "上限 10" },
              { label: "报告分", value: score?.reportScore ?? 0, hint: "上限 20" },
            ].map((item) => (
              <div key={item.label} className="border border-line bg-[#0a0a0c]/60 px-3 py-2.5">
                <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-mist-600">{item.label}</p>
                <p className="hud-readout mt-1 text-lg text-mist-100">{item.value}</p>
                <p className="mt-0.5 font-mono text-[11px] text-mist-600">{item.hint}</p>
              </div>
            ))}
          </div>
          <div className="border-t border-line px-5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
              <span className="text-mist-500">评分口径与明细随归档一并留存，封存后不可改写。</span>
              <span className="text-mist-600">computed {formatDateTime(score?.computedAt)}</span>
            </div>
            {score?.sealedAt ? (
              <p className="mt-2 border border-jade-400/30 bg-jade-400/10 px-2 py-1 font-mono text-[11px] text-jade-400">
                评分已封存 · {formatDateTime(score.sealedAt)}
              </p>
            ) : null}
          </div>
        </Panel>
      </div>

      <Panel>
        <PanelHeader
          title="K1–K10 覆盖矩阵"
          code="COVERAGE"
          description="按场景声明的技能点与实际覆盖计算；已覆盖为实心，部分覆盖表示已声明但未达成。"
          actions={<span className="font-mono text-[11px] uppercase tracking-[0.1em] text-mist-600">scene {manifest?.knowledgeDomain ?? "—"} · {manifest?.depth ?? "—"}</span>}
        />
        <div className="space-y-4 p-5">
          <DomainMatrix values={coverage} mode="coverage" />
          <div className="grid gap-2 sm:grid-cols-2">
            {(score?.detail.declaredSkillPoints ?? manifest?.skillPoints ?? []).map((skill) => {
              const covered = (score?.detail.coveredSkillPoints ?? []).includes(skill);
              return (
                <div key={skill} className="flex items-center justify-between gap-2 border border-line bg-[#0a0a0c]/60 px-3 py-2">
                  <span className="font-mono text-[12px] text-mist-300">{skill}</span>
                  <span className={cn("font-mono text-[11px]", covered ? "text-jade-400" : "text-mist-600")}>
                    {covered ? "已覆盖" : "未覆盖"} · {domainOfSkill(skill)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title="时间线回放"
          code="TIMELINE"
          description="过程记录按发生顺序回放，覆盖浏览器终端与跳板机双通道。"
          actions={
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => setPlaying((value) => !value)} disabled={events.length === 0}>
                {playing ? "暂停" : "播放"}
              </Button>
              <select
                value={speed}
                onChange={(event) => setSpeed(Number(event.target.value))}
                className="h-8 rounded-none border border-line-strong bg-[#0b0b0d] px-2 font-mono text-[12px] text-mist-300"
              >
                <option value={1}>1×</option>
                <option value={2}>2×</option>
                <option value={4}>4×</option>
              </select>
            </div>
          }
        />
        <div className="grid gap-4 p-5 lg:grid-cols-[1.1fr_0.9fr]">
          <div>
            <input
              type="range"
              min={0}
              max={Math.max(0, events.length - 1)}
              value={cursor}
              onChange={(event) => {
                setPlaying(false);
                setCursor(Number(event.target.value));
              }}
              className="w-full accent-[#b02536]"
            />
            <div className="mt-1 flex justify-between font-mono text-[11px] text-mist-600">
              <span>{events[0] ? formatDateTime(events[0].occurredAt) : "—"}</span>
              <span>
                {events.length === 0 ? 0 : cursor + 1} / {events.length}
              </span>
              <span>{events[events.length - 1] ? formatDateTime(events[events.length - 1].occurredAt) : "—"}</span>
            </div>
            <div className="mt-3 max-h-[230px] space-y-1 overflow-auto pr-1">
              {events.map((event, index) => (
                <button
                  key={event.id}
                  onClick={() => {
                    setPlaying(false);
                    setCursor(index);
                  }}
                  className={cn(
                    "flex w-full items-center gap-3 border px-2.5 py-1.5 text-left transition-colors",
                    index === cursor ? "border-line-strong bg-cyber-500/[0.08]" : "border-transparent hover:bg-ink-800/60",
                  )}
                >
                  <span className="w-14 shrink-0 font-mono text-[10px] text-mist-600">{formatDateTime(event.occurredAt).slice(11)}</span>
                  <span
                    className={cn(
                      "shrink-0 border px-1 py-0.5 font-mono text-[10px]",
                      event.channel === "jumpbox" ? "border-amber-400/25 bg-amber-400/10 text-amber-400" : "border-cyber-400/25 bg-cyber-500/10 text-cyber-300",
                    )}
                  >
                    {event.channel === "jumpbox" ? "JUMP" : "WEB"}
                  </span>
                  <span className="truncate text-[12px] text-mist-300">{processKindLabel(event.kind)}</span>
                </button>
              ))}
              {events.length === 0 ? <p className="px-2 font-mono text-[12px] text-mist-600">暂无可回放的过程记录。</p> : null}
            </div>
          </div>

          <div className="border border-line bg-[#0a0a0c]/70 p-4">
            {currentEvent ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-cyber-300">{processKindLabel(currentEvent.kind)}</span>
                  <span className="font-mono text-[11px] text-mist-600">#{currentEvent.id}</span>
                </div>
                <p className="mt-2 font-mono text-[12px] text-mist-400">{formatDateTime(currentEvent.occurredAt)}</p>
                <p className="mt-1 font-mono text-[11px] text-mist-500">
                  通道 {currentEvent.channel === "jumpbox" ? "跳板机 SSH" : "浏览器终端"} · 记录 {currentEvent.id}
                </p>
                {currentEvent.payload.command ? (
                  <pre className="mt-3 overflow-auto border border-line bg-[#08080a] px-3 py-2 font-mono text-[12px] leading-8 text-jade-400">
                    $ {String(currentEvent.payload.command)}
                  </pre>
                ) : null}
                <pre className="mt-3 max-h-[180px] overflow-auto border border-line bg-[#08080a] px-3 py-2 font-mono text-[11px] leading-8 text-mist-400">
                  {JSON.stringify(currentEvent.payload, null, 2)}
                </pre>
              </>
            ) : (
              <p className="font-mono text-[12px] text-mist-600">选择左侧记录查看详情。</p>
            )}
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title="四段式演练报告"
          code="REPORT"
          description="攻击路径、关键证据、修复方案、复盘总结四段不可缺失；提交后由演练负责人复核给分。"
          actions={
            can("report:submit") ? (
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={saveDraft}>保存草稿</Button>
                <Button size="sm" disabled={busy} onClick={submitReport}>提交报告</Button>
              </div>
            ) : (
              <Badge tone="neutral">只读</Badge>
            )
          }
        />
        <div className="grid gap-4 p-5 lg:grid-cols-2">
          {REPORT_SECTIONS.map((section, index) => (
            <div key={section.key} className="border border-line bg-[#0a0a0c]/60 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-cyber-400/50">0{index + 1}</span>
                  <p className="text-[13px] font-medium text-mist-100">{section.title}</p>
                </div>
                <span className="font-mono text-[11px] text-mist-600">{String(report[section.key] ?? "").length} 字</span>
              </div>
              <p className="mt-1 text-[11px] leading-8 text-mist-600">{section.hint}</p>
              <textarea
                className={cn(
                  "mt-3 min-h-[150px] w-full rounded-none border border-line-strong bg-[#08080a] px-3 py-2 text-[13px] leading-8 text-mist-200 outline-none focus:border-cyber-400/60",
                  !can("report:submit") && "cursor-not-allowed opacity-70",
                )}
                value={String(report[section.key] ?? "")}
                onChange={(event) => updateSection(section.key, event.target.value)}
                readOnly={!can("report:submit")}
                placeholder={`请输入${section.title.slice(2)}…`}
              />
            </div>
          ))}
        </div>
        {!reportReady ? (
          <p className="px-5 pb-4 text-[13px] text-amber-400">四段内容均需不少于 10 个字符才可提交。</p>
        ) : null}
        {serverReport ? (
          <p className="px-5 pb-4 font-mono text-[11px] text-mist-600">
            报告已提交 · {formatDateTime(serverReport.submittedAt)} · 归档编号 {archiveNo || "待分配"}
          </p>
        ) : null}
      </Panel>

      <Panel className="print-report">
        <PanelHeader
          title="末页 · 签章区"
          code="SIGN-OFF"
          description="签章随报告归档；归档编号一经生成即固定，用于审计检索。"
          actions={<Badge tone="jade">archive</Badge>}
        />
        <div className="grid gap-4 p-5 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="演练队员签名">
              <Input
                value={report.signature?.name ?? user?.displayName ?? ""}
                readOnly={!can("report:submit")}
                onChange={(event) =>
                  setReport((current) => ({
                    ...current,
                    signature: {
                      name: event.target.value,
                      org: current.signature?.org ?? "浩宇软件 安全部",
                      signedAt: current.signature?.signedAt ?? new Date().toISOString(),
                    },
                  }))
                }
              />
            </Field>
            <Field label="所属单位">
              <Input
                value={report.signature?.org ?? "浩宇软件 安全部"}
                readOnly={!can("report:submit")}
                onChange={(event) =>
                  setReport((current) => ({
                    ...current,
                    signature: {
                      name: current.signature?.name ?? user?.displayName ?? "",
                      org: event.target.value,
                      signedAt: current.signature?.signedAt ?? new Date().toISOString(),
                    },
                  }))
                }
              />
            </Field>
            <div className="border border-line bg-[#0a0a0c]/70 p-4">
              <p className="hud-kicker text-cyber-400/40">reviewer</p>
              <p className="mt-1.5 text-sm text-mist-100">演练负责人复核</p>
              <p className="mt-1 font-mono text-[11px] text-mist-600">{score?.detail.reportReviewed ? "已复核" : "待复核"}</p>
              <p className="mt-2 font-mono text-[12px] text-mist-500">
                报告分 <span className="text-cyber-300">{score?.reportScore.toFixed(2) ?? "0.00"}</span> / 20
              </p>
              {can("report:review") ? (
                <div className="mt-3 flex items-end gap-2">
                  <Input
                    value={reviewScore}
                    onChange={(event) => setReviewScore(event.target.value)}
                    className="h-8 w-20 text-xs"
                    inputMode="numeric"
                  />
                  <Button size="sm" disabled={busy} onClick={submitReview}>
                    提交复核
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="border border-line bg-[#0a0a0c]/70 p-4">
              <p className="hud-kicker text-cyber-400/40">witness</p>
              <p className="mt-1.5 text-sm text-mist-100">合规审计员见证</p>
              <p className="mt-1 font-mono text-[11px] text-jade-400">审计链只读</p>
              <p className="mt-2 break-all font-mono text-[11px] text-mist-600">归档编号 {archiveNo || "待归档"}</p>
              <p className="mt-1 font-mono text-[11px] text-mist-600">签名时间 {formatDateTime(report.signature?.signedAt)}</p>
            </div>
          </div>

          <div className="relative overflow-hidden border border-line-strong bg-[#0a0a0c]/80 p-4">
            <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(176,37,54,0.04)_1px,transparent_1px),linear-gradient(90deg,rgba(176,37,54,0.04)_1px,transparent_1px)] bg-[size:24px_24px]" />
            <div className="relative">
              <p className="hud-kicker text-cyber-400/50">archive stamp</p>
              <p className="hud-readout mt-2 text-xl text-mist-100">{archiveNo || "待归档"}</p>
              <div className="mt-3 space-y-1 font-mono text-[11px] leading-8 text-mist-500">
                <p>场景 {manifest?.name ?? instance.sceneKey}</p>
                <p>知识域 {manifest?.knowledgeDomain ?? "—"} / 深度 {manifest?.depth ?? "—"}</p>
                <p>实例 {instance.id.slice(0, 8)} · 用时 {formatClock(elapsed)}</p>
                <p>评分 {score ? score.total.toFixed(2) : "—"} · 加权 {summary.weighted.toFixed(1)}</p>
              </div>
              <div className="stamp mt-4 inline-block px-3 py-2 font-mono text-[12px] leading-8 tracking-[0.12em]">
                浩宇攻防实验室
                <br />
                RANGE CONTROL / ARCHIVED
              </div>
              <p className="mt-3 text-[11px] leading-8 text-mist-600">
                本页与报告四段合并归档；导出 HTML / PDF 时包含编号、得分、覆盖矩阵与签章。
              </p>
            </div>
          </div>
        </div>
      </Panel>

      <p className="text-center font-mono text-[11px] uppercase leading-8 tracking-[0.14em] text-mist-600">
        归档编号由服务端在提交报告时分配 · 审计日志仅追加 · 评分封存后不可改写
      </p>
    </div>
  );
}
