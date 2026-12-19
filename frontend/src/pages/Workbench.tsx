import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, errorMessage, useApiMode } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useRealtime } from "../lib/realtime";
import { useToast } from "../lib/toast";
import { elapsedSeconds, formatClock, processKindLabel, realtimeLabel, stageStates } from "../lib/analysis";
import { instanceStatusLabels, relativeTime, statusTone } from "../lib/format";
import { TerminalView } from "../components/Terminal";
import { Badge, Button, ErrorNote, Field, Input, Panel, PanelHeader, Select, Stat, cn } from "../components/ui";
import type { Instance, JumpboxCredentials, ProcessEvent, SceneDetail, ScoreSheet } from "../lib/types";

type FlagResult = { correct: boolean; objectiveId: string; points: number; repeated: boolean; total: number };

type HintView = {
  index: number;
  level: number;
  title: string;
  text: string;
  penalty: number;
  used: boolean;
  usedAt?: string | null;
};

type HintState = {
  objective: string;
  objectiveName: string;
  hints: HintView[];
  hint?: HintView | null;
  used: number;
  totalPenalty: number;
};

type HintUseResult = Omit<HintState, "hint"> & {
  hint: HintView;
  next?: HintView | null;
  penalty: number;
  created: boolean;
  score?: ScoreSheet | null;
};

export default function WorkbenchPage() {
  const { instanceId = "" } = useParams();
  const navigate = useNavigate();
  const { user, can } = useAuth();
  const mode = useApiMode();
  const [instance, setInstance] = useState<Instance | null>(null);
  const [scene, setScene] = useState<SceneDetail | null>(null);
  const [score, setScore] = useState<ScoreSheet | null>(null);
  const [events, setEvents] = useState<ProcessEvent[]>([]);
  const [channel, setChannel] = useState<"browser" | "jumpbox">("browser");
  const [jumpbox, setJumpbox] = useState<JumpboxCredentials | null>(null);
  const [jumpboxError, setJumpboxError] = useState<string | null>(null);
  const [objective, setObjective] = useState("");
  const [flagValue, setFlagValue] = useState("");
  const [hintStates, setHintStates] = useState<HintState[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const { events: realtimeEvents, connected } = useRealtime(true);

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
    } catch {
      // 尚未评分时保持空态
    }
  }, [instanceId]);

  const loadProcess = useCallback(async () => {
    try {
      const data = await api.get<{ events: ProcessEvent[] }>(`/api/v1/instances/${instanceId}/process`);
      setEvents(data.events ?? []);
    } catch {
      // 过程记录不可用时由实时事件兜底
    }
  }, [instanceId]);

  // 提示内容与使用状态以服务端为准；实例未运行时后端不提供提示接口。
  const loadHints = useCallback(async () => {
    try {
      const data = await api.get<{ objectives: HintState[] }>(`/api/v1/instances/${instanceId}/hints`);
      setHintStates(data.objectives ?? []);
    } catch {
      setHintStates([]);
    }
  }, [instanceId]);

  useEffect(() => {
    loadInstance();
    loadScore();
    loadProcess();
  }, [instanceId, loadInstance, loadScore, loadProcess]);

  const runningStatus = instance?.status === "running";
  useEffect(() => {
    if (runningStatus) loadHints();
    else setHintStates([]);
  }, [runningStatus, loadHints]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!instance) return;
    api
      .get<SceneDetail>(`/api/v1/scenes/${encodeURIComponent(instance.sceneKey)}`)
      .then((data) => setScene(data))
      .catch(() => undefined);
  }, [instance]);

  const manifest = scene?.manifest ?? null;
  const objectives = manifest?.objectives ?? [];
  const achieved = useMemo(() => new Set(score?.detail.achievedObjectives ?? []), [score]);
  const lit = useMemo(
    () => stageStates(manifest?.attackPath ?? [], objectives.length, achieved.size),
    [manifest, objectives.length, achieved],
  );
  const elapsed = instance ? elapsedSeconds(instance.startedAt, instance.stoppedAt) : 0;
  void now;

  // 全局成功 / 失败统一走顶部 toast，提交与复制结果不再插入页面文档流。
  useEffect(() => {
    if (!error) return;
    toast.error(error);
    setError(null);
  }, [error, toast]);

  useEffect(() => {
    if (!notice) return;
    toast.success(notice);
    setNotice(null);
  }, [notice, toast]);

  useEffect(() => {
    if (!objective && objectives.length > 0) setObjective(objectives[0].key);
  }, [objectives, objective]);

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await action();
      if (message) setNotice(message);
      await Promise.all([loadInstance(), loadScore(), loadProcess()]);
    } catch (actionError) {
      setError(errorMessage(actionError));
    } finally {
      setBusy(false);
    }
  }

  async function submitFlag() {
    await run(async () => {
      const result = await api.post<FlagResult>(`/api/v1/instances/${instanceId}/flags`, {
        objective,
        value: flagValue.trim(),
      });
      setFlagValue("");
      if (result.correct) return result.repeated ? "该关卡已通过，本次提交不重复计分" : `关卡通过，当前总分 ${result.total.toFixed(2)}`;
      return "flag 不正确，请回到终端确认输出";
    });
  }

  async function openJumpbox() {
    setChannel("jumpbox");
    if (instance?.status !== "running") return;
    if (jumpbox) return;
    setJumpboxError(null);
    try {
      const data = await api.get<JumpboxCredentials>(`/api/v1/instances/${instanceId}/jumpbox`);
      setJumpbox(data);
    } catch (jumpError) {
      setJumpboxError(errorMessage(jumpError));
    }
  }

  async function useHint(objectiveKey: string, index: number) {
    await run(async () => {
      const result = await api.post<HintUseResult>(`/api/v1/instances/${instanceId}/hints`, {
        objective: objectiveKey,
        index,
      });
      setHintStates((previous) =>
        previous.map((item) =>
          item.objective === result.objective
            ? {
                objective: result.objective,
                objectiveName: result.objectiveName,
                hints: result.hints,
                hint: result.next ?? null,
                used: result.used,
                totalPenalty: result.totalPenalty,
              }
            : item,
        ),
      );
      if (result.created) return `已使用提示 ${result.hint.index + 1}，扣 ${result.penalty} 分（服务端已记录）`;
      return "该提示已使用过，不重复扣分";
    });
  }

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`${label}已复制`);
    } catch {
      setNotice("浏览器拒绝剪贴板访问，请手动选择复制");
    }
  }

  if (!instance) {
    return (
      <div className="space-y-4">
        {error ? <ErrorNote>{error}</ErrorNote> : null}
        <Link to="/console" className="text-xs text-cyber-300 hover:text-cyber-100">← 返回演练大厅</Link>
      </div>
    );
  }

  const isRunning = instance.status === "running";
  const canOperate = can("instance:create") || can("instance:manage:all");
  // 提示扣分与使用次数以服务端评分明细为准，前端只做展示。
  const penalty = Number(score?.detail.hintPenalty ?? 0);
  const hintUsages = Number(
    score?.detail.hintUsages ?? hintStates.reduce((sum, item) => sum + item.used, 0),
  );
  const feed = [
    ...realtimeEvents.map((event) => ({
      key: `rt-${event.at}-${event.type}`,
      title: realtimeLabel(event.type),
      detail: event.topic,
      at: event.at,
      channel: "realtime",
    })),
    ...events
      .slice()
      .reverse()
      .map((event) => ({
        key: `ev-${event.id}`,
        title: processKindLabel(event.kind),
        detail: String(event.payload.command ?? event.payload.objective ?? event.payload.hint ?? event.payload.reason ?? event.payload.host ?? "—"),
        at: event.occurredAt,
        channel: event.channel,
      })),
  ].slice(0, 14);

  return (
    <div className="page-enter stagger space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/console" className="font-mono text-[12px] uppercase tracking-[0.22em] text-mist-500 transition-colors hover:text-cyber-300">
          ← 演练大厅 / live operation
        </Link>
        <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-mist-600">
          OPS-{instance.id.slice(0, 8).toUpperCase()} / {instance.targetKey}
        </span>
      </div>

      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="min-w-0 animate-rise">
          <div className="flex items-center gap-3">
            <span className="h-px w-10 bg-cyber-400/70" />
            <span className="hud-kicker">live operation / 演练工作台</span>
          </div>
          <h1 className="glitch-text mt-3 flex flex-wrap items-center gap-2 text-[clamp(2rem,3.6vw,3rem)] font-bold leading-tight tracking-[0.02em] text-mist-100">
            {scene?.scene.name ?? instance.sceneKey}
            <Badge tone={statusTone(instance.status)}>{instanceStatusLabels[instance.status] ?? instance.status}</Badge>
            {mode === "mock" ? <span className="border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[11px] uppercase text-amber-400">mock</span> : null}
          </h1>
          <p className="mt-2 font-mono text-[12px] tracking-[0.08em] text-mist-600">
            {instance.id.slice(0, 8)} · {instance.targetKey} · OPERATOR {user?.displayName} · {connected ? "LINK STABLE" : "RECONNECTING"}
          </p>
        </div>
        <div className="flex items-end gap-3">
          <div className="hud-panel relative px-5 py-3 text-right">
            <p className="hud-kicker text-cyber-400/55">mission clock</p>
            <p className="hud-readout mt-1 text-3xl font-semibold text-cyber-300">{formatClock(elapsed)}</p>
            <div className="tick-bar mt-2" />
          </div>
          <Button variant="ghost" size="sm" onClick={() => navigate(`/review/${instance.id}`)}>
            进入复盘 →
          </Button>
        </div>
      </header>

      <div className="ops-terminal relative flex items-center gap-2 overflow-hidden px-3 py-1.5 font-mono text-[12px] tracking-[0.06em] text-cyber-300/80">
        <span className="shrink-0 text-jade-400">redteam@hysl:~$</span>
        <span className="type-line">session established -- uplink encrypted</span>
      </div>

      {!isRunning ? (
        <div className="border border-amber-400/30 bg-amber-400/10 px-3 py-2 font-mono text-[12px] text-amber-400">
          实例当前为「{instanceStatusLabels[instance.status] ?? instance.status}」，终端与关卡提交不可用；仍可查看过程记录与评分。
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="关卡进度" value={`${achieved.size}/${objectives.length}`} hint={`已完成 ${achieved.size} 个关卡`} tone="jade" />
        <Stat label="当前总分" value={score ? score.total.toFixed(2) : "—"} hint={score ? `${score.depth} ×${score.depthCoefficient}` : "提交关卡后生成"} />
        <Stat label="提示扣分" value={penalty > 0 ? `-${penalty}` : "0"} hint={`已使用 ${hintUsages} 次，服务端计分`} tone={penalty > 0 ? "rose" : "neutral"} />
        <Stat label="过程记录" value={events.length} hint={`事件通道${connected ? "已连接" : "重连中"}`} tone={connected ? "jade" : "amber"} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.55fr_0.95fr]">
        <div className="min-w-0 space-y-4">
          <Panel className="flex h-[600px] flex-col overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-[#0a0a0c]/70 px-4 py-2.5">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-cyber-400/50">channel</span>
                <div className="flex gap-1">
                  <button
                    onClick={() => setChannel("browser")}
                    className={cn(
                      "border px-3 py-1.5 font-mono text-[12px] uppercase tracking-[0.1em] transition-colors",
                      channel === "browser" ? "border-cyber-400/40 bg-cyber-500/10 text-cyber-300" : "border-transparent text-mist-500 hover:text-mist-100",
                    )}
                  >
                    浏览器终端
                  </button>
                  <button
                    onClick={openJumpbox}
                    className={cn(
                      "border px-3 py-1.5 font-mono text-[12px] uppercase tracking-[0.1em] transition-colors",
                      channel === "jumpbox" ? "border-cyber-400/40 bg-cyber-500/10 text-cyber-300" : "border-transparent text-mist-500 hover:text-mist-100",
                    )}
                  >
                    跳板机
                  </button>
                </div>
              </div>
              <span className="font-mono text-[11px] tracking-[0.08em] text-mist-600">
                {instance.accessUrl ? `入口 ${instance.accessUrl}` : "无对外入口"}
              </span>
            </div>

            {channel === "browser" ? (
              isRunning ? (
                <TerminalView
                  instanceId={instance.id}
                  sceneKey={instance.sceneKey}
                  targetKey={instance.targetKey}
                  className="flex min-h-0 flex-1 flex-col border-0"
                />
              ) : (
                <div className="grid flex-1 place-items-center px-6 text-center">
                  <div>
                    <p className="text-sm text-mist-300">实例未运行，终端不可用</p>
                    <p className="mt-1 text-[13px] text-mist-600">可进入复盘查看过程记录与评分；需要继续作业请重新开局。</p>
                  </div>
                </div>
              )
            ) : isRunning ? (
              <div className="flex flex-1 flex-col gap-4 p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-mist-100">跳板机凭证</p>
                    <p className="mt-1 text-[13px] text-mist-500">第二作业通道；凭证一次性下发，过期或实例销毁后失效。</p>
                  </div>
                  <Badge tone="amber">jumpbox</Badge>
                </div>
                {jumpboxError ? <ErrorNote>{jumpboxError}</ErrorNote> : null}
                {jumpbox ? (
                  <>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {[
                        ["主机", jumpbox.host],
                        ["端口", jumpbox.port],
                        ["用户名", jumpbox.username],
                        ["口令", jumpbox.password],
                      ].map(([label, value]) => (
                        <div key={label} className="rounded-lg border border-line bg-ink-900/70 px-3 py-2">
                          <p className="text-[12px] text-mist-600">{label}</p>
                          <div className="mt-1 flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-sm text-mist-200">{value}</span>
                            <button onClick={() => copy(value, label)} className="text-[12px] text-cyber-400/80 hover:text-cyber-300">复制</button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="rounded-lg border border-line bg-ink-950/70 p-3">
                      <p className="font-mono text-[12px] uppercase tracking-[0.2em] text-mist-600">ssh command</p>
                      <code className="mt-2 block break-all font-mono text-xs text-jade-400">
                        ssh {jumpbox.username}@{jumpbox.host} -p {jumpbox.port}
                      </code>
                      <p className="mt-2 text-[13px] text-mist-600">有效期至 {relativeTime(jumpbox.expiresAt)}内，请勿将凭据写入脚本或外部文件。</p>
                    </div>
                  </>
                ) : (
                  <div className="grid flex-1 place-items-center">
                    <Button variant="ghost" onClick={openJumpbox} disabled={!isRunning}>
                      获取跳板机凭证
                    </Button>
                  </div>
                )}
                <p className="mt-auto font-mono text-[12px] leading-8 text-mist-600">
                  通道切换会写入过程记录，纳入过程分（双通道覆盖占 30%）。
                </p>
              </div>
            ) : (
              <div className="grid flex-1 place-items-center px-6 text-center">
                <p className="text-[13px] text-mist-600">实例未运行，跳板机凭证已失效。</p>
              </div>
            )}
          </Panel>

          <Panel>
            <PanelHeader title="提交关卡" code="FLAG CHECK" description="flag 仅比对哈希；同一关卡重复提交不重复计分。" />
            <div className="grid gap-3 p-5 md:grid-cols-[1fr_1.4fr_auto]">
              <Field label="关卡">
                <Select value={objective} onChange={(event) => setObjective(event.target.value)}>
                  {objectives.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.name}（{item.points} 分）{achieved.has(item.key) ? " · 已通过" : ""}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Flag">
                <Input
                  value={flagValue}
                  onChange={(event) => setFlagValue(event.target.value)}
                  readOnly={!canOperate}
                  placeholder="HYSL{...}"
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && flagValue.trim() && isRunning && canOperate) submitFlag();
                  }}
                />
              </Field>
              <div className="flex items-end">
                <Button disabled={busy || !isRunning || !canOperate || !objective || !flagValue.trim()} onClick={submitFlag}>
                  校验
                </Button>
              </div>
            </div>
            <div className="border-t border-line px-5 py-3">
              <ul className="grid gap-2 sm:grid-cols-2">
                {objectives.map((item) => {
                  const done = achieved.has(item.key);
                  return (
                    <li key={item.key} className={cn("flex items-center justify-between gap-2 border px-3 py-2", done ? "border-jade-400/30 bg-jade-400/5" : "border-line bg-[#0a0a0c]/60")}>
                      <span className="flex items-center gap-2 text-[13px] text-mist-300">
                        <span className={cn("grid h-4 w-4 place-items-center border font-mono text-[10px]", done ? "border-jade-400/50 text-jade-400" : "border-line-strong text-mist-600")}>
                          {done ? "✓" : ""}
                        </span>
                        {item.name}
                      </span>
                      <span className={cn("hud-readout text-[12px]", done ? "text-jade-400" : "text-mist-600")}>{item.points} 分</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </Panel>
        </div>

        <div className="min-w-0 space-y-4">
          <Panel>
            <PanelHeader
              title="阶段点亮"
              code="PHASE"
              description="关卡达成进度映射到参考攻击路径，实时点亮当前阶段。"
              actions={<span className="hud-readout text-sm text-cyber-300">{lit.filter((state) => state === "done").length}/{manifest?.attackPath.length ?? 0}</span>}
            />
            <ol className="space-y-0 p-5">
              {(manifest?.attackPath ?? []).map((stage, index) => {
                const state = lit[index] ?? "idle";
                return (
                  <li key={`${stage.stage}-${index}`} className="relative flex gap-3 pb-4 last:pb-0">
                    {index < (manifest?.attackPath.length ?? 0) - 1 ? (
                      <span className={cn("absolute left-[13px] top-7 h-full w-px", state === "done" ? "bg-cyber-400/60" : "bg-line-strong")} />
                    ) : null}
                    <span
                      className={cn(
                        "relative z-10 grid h-7 w-7 shrink-0 place-items-center border font-mono text-[11px] transition-all",
                        state === "done"
                          ? "border-cyber-400/60 bg-cyber-500/20 text-cyber-300"
                          : state === "active"
                            ? "animate-pulse border-amber-400/50 bg-amber-400/10 text-amber-400"
                            : "border-line-strong bg-[#0a0a0c] text-mist-600",
                      )}
                    >
                      {state === "done" ? "✓" : index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className={cn("text-[13px]", state === "idle" ? "text-mist-500" : "text-mist-100")}>
                          {stage.stage} · {stage.technique}
                        </p>
                        <span className={cn("font-mono text-[10px] uppercase tracking-[0.1em]", state === "done" ? "text-cyber-400/60" : state === "active" ? "text-amber-400/70" : "text-mist-600/60")}>
                          {state === "done" ? "clear" : state === "active" ? "engaged" : "standby"}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-mist-600">target: {stage.target}</p>
                      <div className={cn("mt-2 h-px", state === "done" ? "bg-cyber-400/25" : "bg-line")} />
                    </div>
                  </li>
                );
              })}
              {(manifest?.attackPath ?? []).length === 0 ? <p className="font-mono text-[12px] text-mist-600">场景未声明攻击路径。</p> : null}
            </ol>
          </Panel>

          <Panel>
            <PanelHeader title="提示" code="INTEL" description="提示内容、使用状态与扣分均由服务端记录，写入过程记录并计入评分。" />
            <div className="space-y-2 p-5">
              {hintStates.map((state) => (
                <div key={state.objective} className="border border-line bg-[#0a0a0c]/60">
                  <div className="flex items-center justify-between gap-2 border-b border-line/60 px-3 py-2">
                    <span className="text-[13px] text-mist-200">{state.objectiveName}</span>
                    <span className="font-mono text-[11px] text-amber-400">-{state.totalPenalty}</span>
                  </div>
                  <div className="space-y-1.5 p-3">
                    {state.hints.map((hint) => (
                      <div key={hint.index} className={cn("border px-3 py-2", hint.used ? "border-amber-400/30 bg-amber-400/[0.04]" : "border-line")}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] text-mist-300">{hint.title}</span>
                          {hint.used ? (
                            <span className="font-mono text-[11px] text-amber-400">-{hint.penalty}</span>
                          ) : (
                            <button
                              onClick={() => useHint(state.objective, hint.index)}
                              className="font-mono text-[11px] uppercase tracking-[0.08em] text-cyber-400/80 transition-colors hover:text-cyber-300 disabled:opacity-40"
                              disabled={busy || !isRunning || !canOperate}
                            >
                              使用（-{hint.penalty}）
                            </button>
                          )}
                        </div>
                        {hint.used ? <p className="mt-1.5 text-[12px] leading-8 text-mist-500">{hint.text}</p> : null}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {hintStates.length === 0 ? (
                <p className="font-mono text-[12px] leading-8 text-mist-600">
                  {isRunning ? "该场景暂未配置提示。" : "实例未运行，提示不可用。"}
                </p>
              ) : null}
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="实时战况"
              code="LIVE FEED"
              description="实例生命周期、终端会话与关卡提交实时推送。"
              actions={<Badge tone={connected ? "jade" : "amber"}>{connected ? "realtime" : "重连中"}</Badge>}
            />
            <div className="max-h-[300px] divide-y divide-line/70 overflow-auto">
              {feed.map((item) => (
                <div key={item.key} className="flex items-start justify-between gap-3 px-5 py-2.5 transition-colors hover:bg-cyber-500/[0.03]">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-1.5 h-1 w-1 shrink-0 bg-cyber-400/70 shadow-[0_0_6px_rgba(176,37,54,0.38)]" />
                    <div className="min-w-0">
                      <p className="truncate text-[13px] text-mist-200">{item.title}</p>
                      <p className="truncate font-mono text-[11px] text-mist-600">{item.detail}</p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="border border-line px-1 py-0.5 font-mono text-[10px] uppercase text-mist-600">{item.channel}</span>
                    <p className="mt-1 font-mono text-[11px] text-mist-600">{relativeTime(item.at)}</p>
                  </div>
                </div>
              ))}
              {feed.length === 0 ? <p className="p-5 font-mono text-[12px] text-mist-600">等待事件推送…</p> : null}
            </div>
          </Panel>

          {score ? (
            <Panel>
              <PanelHeader title="当前评分明细" code="SCORE" description="随关卡提交与报告复核实时重算。" actions={<Link to={`/review/${instance.id}`} className="font-mono text-[12px] uppercase text-cyber-300 hover:text-cyber-100">复盘 →</Link>} />
              <dl className="grid grid-cols-2 gap-2 p-5 font-mono text-[12px]">
                {[
                  ["关卡分", score.levelScore],
                  ["深度系数", `×${score.depthCoefficient}`],
                  ["技能点覆盖", score.skillCoverage],
                  ["扣分", `-${score.deductions}`],
                  ["过程分", score.processScore],
                  ["报告分", score.reportScore],
                ].map(([label, value]) => (
                  <div key={String(label)} className="border border-line bg-[#0a0a0c]/60 px-3 py-2">
                    <dt className="text-mist-600">{label}</dt>
                    <dd className="mt-0.5 text-sm text-mist-100">{String(value)}</dd>
                  </div>
                ))}
              </dl>
              <div className="border-t border-line px-5 py-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[12px] uppercase tracking-[0.14em] text-mist-500">当前总分</span>
                  <span className="hud-readout text-2xl text-cyber-300">{score.total.toFixed(2)}</span>
                </div>
              </div>
            </Panel>
          ) : null}

          {!canOperate ? (
            <p className="border border-line bg-[#0a0a0c]/50 px-3 py-2 font-mono text-[11px] text-mist-600">
              当前角色为观察/审计视角：可查看战况与评分，不可操作终端与关卡。
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
