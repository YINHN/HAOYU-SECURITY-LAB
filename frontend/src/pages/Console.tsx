import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { TerminalPanel } from "../components/Terminal";
import { Badge, Button, Empty, Field, Input, Modal, Panel, PanelHeader, Select, Stat, cn } from "../components/ui";
import { ApiError, api, downloadFile, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { ROLE_LABELS } from "../lib/roles";
import { useToast } from "../lib/toast";
import type { InstanceParticipant, TargetImageList, TargetImageSummary } from "../lib/types";
import {
  authorizationStatusLabels,
  exerciseStatusLabels,
  formatDateTime,
  instanceStatusLabels,
  statusTone,
} from "../lib/format";

type Exercise = {
  id: string;
  code: string;
  name: string;
  sceneKey?: string;
  status: string;
  startAt: string;
  endAt: string;
  authorizationId: string;
  instanceCount?: number;
};

type SceneRow = {
  key: string;
  name: string;
  type: string;
  knowledgeDomain: string;
  depth: string;
  status: string;
  summary: string;
  manifest?: { objectives?: Array<{ key: string; name: string; points: number }> };
};

type InstanceRow = {
  id: string;
  exerciseId: string;
  sceneKey: string;
  targetKey: string;
  ownerId?: string;
  status: string;
  accessUrl?: string | null;
  expiresAt: string;
  createdAt: string;
  destroyReason?: string | null;
  jumpboxAvailable?: boolean;
};

type AuthorizationRow = {
  id: string;
  code: string;
  title: string;
  targetCidrs: string[];
  windowStart: string;
  windowEnd: string;
  participants: string[];
  prohibitedActions: string[];
  status: string;
  signerName?: string;
  signerOrg?: string;
  effective: boolean;
};

type ScoreRow = {
  levelScore: number;
  depthCoefficient: number;
  skillCoverage: number;
  deductions: number;
  processScore: number;
  reportScore: number;
  total: number;
  depth: string;
  detail?: Record<string, unknown>;
};

type PreflightCheck = { key: string; label: string; passed: boolean; detail: string };

type PreflightResult = {
  exerciseId: string;
  sceneKey: string;
  passed: boolean;
  checks: PreflightCheck[];
  targets: string[];
};

type ReportRow = {
  id: string;
  content: Record<string, unknown>;
  submittedAt: string;
  reviewScore?: number | null;
  archiveNo?: string | null;
  archivedAt?: string | null;
  exportedAt?: string | null;
  htmlUrl?: string;
  pdfUrl?: string;
};

type JumpboxCredentials = {
  host: string;
  port: string;
  username: string;
  password: string;
  sshCommand: string;
  expiresAt: string;
};

export default function ConsolePage() {
  const { can, user } = useAuth();
  const [tab, setTab] = useState<"range" | "authz">("range");
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [scenes, setScenes] = useState<SceneRow[]>([]);
  const [instances, setInstances] = useState<InstanceRow[]>([]);
  const [allInstances, setAllInstances] = useState<InstanceRow[]>([]);
  const [authorizations, setAuthorizations] = useState<AuthorizationRow[]>([]);
  const [exerciseId, setExerciseId] = useState("");
  const [sceneKey, setSceneKey] = useState("");
  const [terminal, setTerminal] = useState<InstanceRow | null>(null);
  const [flagTarget, setFlagTarget] = useState<InstanceRow | null>(null);
  const [flagObjective, setFlagObjective] = useState("");
  const [flagValue, setFlagValue] = useState("");
  const [reportTarget, setReportTarget] = useState<InstanceRow | null>(null);
  const [reportRow, setReportRow] = useState<ReportRow | null>(null);
  const [reportScope, setReportScope] = useState("");
  const [reportAttackPath, setReportAttackPath] = useState("");
  const [reportEvidence, setReportEvidence] = useState("");
  const [reportRemediation, setReportRemediation] = useState("");
  const [preflight, setPreflight] = useState<PreflightResult | null>(null);
  const [imageSummary, setImageSummary] = useState<TargetImageSummary | null>(null);
  const [jumpbox, setJumpbox] = useState<{ instance: InstanceRow; credentials: JumpboxCredentials } | null>(null);
  const [score, setScore] = useState<{ instance: InstanceRow; row: ScoreRow } | null>(null);
  const [participantsTarget, setParticipantsTarget] = useState<InstanceRow | null>(null);
  const [participants, setParticipants] = useState<InstanceParticipant[]>([]);
  const [participantsLoading, setParticipantsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const [authzTitle, setAuthzTitle] = useState("内部攻防演练授权书");
  const [authzCidrs, setAuthzCidrs] = useState("10.60.10.0/24");
  const [authzStart, setAuthzStart] = useState("");
  const [authzEnd, setAuthzEnd] = useState("");
  const [authzParticipants, setAuthzParticipants] = useState("trainee1,trainee2");
  const [authzProhibited, setAuthzProhibited] = useState("禁止攻击授权网段以外的资产\n禁止使用破坏性载荷\n禁止将凭据用于演练之外用途");

  const loadBase = useCallback(async () => {
    try {
      const [exerciseData, sceneData] = await Promise.all([
        api.get<{ exercises: Exercise[] }>("/api/v1/exercises"),
        api.get<{ scenes: SceneRow[] }>("/api/v1/scenes"),
      ]);
      // 只有已上架与灰度中的场景可以开局，草稿/试跑/下线场景不进入选单。
      const available = (sceneData.scenes ?? []).filter(
        (item) => item.status === "published" || item.status === "gray",
      );
      setExercises(exerciseData.exercises ?? []);
      setScenes(available);
      let nextScene = sceneKey;
      if (!exerciseId && exerciseData.exercises?.length) {
        const active = exerciseData.exercises.find((item) => item.status === "active") ?? exerciseData.exercises[0];
        setExerciseId(active.id);
        if (active.sceneKey) nextScene = active.sceneKey;
      }
      if (!available.some((item) => item.key === nextScene)) nextScene = available[0]?.key ?? "";
      if (nextScene !== sceneKey) setSceneKey(nextScene);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [exerciseId, sceneKey]);

  const loadInstances = useCallback(async () => {
    try {
      const query = exerciseId ? `?exerciseId=${exerciseId}` : "";
      const data = await api.get<{ instances: InstanceRow[] }>(`/api/v1/instances${query}`);
      setInstances(data.instances ?? []);
      if (!exerciseId) setAllInstances(data.instances ?? []);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [exerciseId]);

  const loadAllInstances = useCallback(async () => {
    try {
      const data = await api.get<{ instances: InstanceRow[] }>("/api/v1/instances");
      setAllInstances(data.instances ?? []);
    } catch {
      // 列表统计失败不阻塞开局流程，实例数回退为 0。
      setAllInstances([]);
    }
  }, []);

  const loadAuthorizations = useCallback(async () => {
    if (!can("authz:read")) return;
    try {
      const data = await api.get<{ authorizations: AuthorizationRow[] }>("/api/v1/authorizations");
      setAuthorizations(data.authorizations ?? []);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [can]);

  useEffect(() => {
    loadBase();
  }, [loadBase]);

  useEffect(() => {
    loadInstances();
  }, [loadInstances]);

  useEffect(() => {
    loadAllInstances();
  }, [loadAllInstances]);

  useEffect(() => {
    loadAuthorizations();
  }, [loadAuthorizations]);

  // 开局前补充靶标镜像检查：仅管理员有镜像权限，按当前场景汇总缺失与构建中数量。
  useEffect(() => {
    if (!preflight || !can("scene:publish")) {
      setImageSummary(null);
      return;
    }
    let cancelled = false;
    api
      .get<TargetImageList>(`/api/v1/target-images?sceneKey=${encodeURIComponent(preflight.sceneKey)}`)
      .then((data) => {
        if (!cancelled) setImageSummary(data.summary ?? null);
      })
      .catch(() => {
        if (!cancelled) setImageSummary(null);
      });
    return () => {
      cancelled = true;
    };
  }, [preflight, can]);

  // 全局提示改为顶部 toast：失败保留后端信息，成功不再插入文档流。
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

  const currentExercise = useMemo(() => exercises.find((item) => item.id === exerciseId), [exercises, exerciseId]);
  const sceneMap = useMemo(() => new Map(scenes.map((item) => [item.key, item])), [scenes]);
  const authorizationMap = useMemo(
    () => new Map(authorizations.map((item) => [item.id, item])),
    [authorizations],
  );
  const reviewInstanceFor = useCallback(
    (targetExerciseId: string) => {
      const candidates = allInstances.filter((item) => item.exerciseId === targetExerciseId);
      if (can("score:read:all")) return candidates[0] ?? null;
      return candidates.find((item) => item.ownerId === user?.id) ?? null;
    },
    [allInstances, can, user],
  );
  const reportReady = [reportScope, reportAttackPath, reportEvidence, reportRemediation].every(
    (value) => value.trim().length >= 10,
  );
  const reportDirty = reportRow
    ? reportScope !== textValue(reportRow.content.scope ?? reportRow.content.summary) ||
      reportAttackPath !== textValue(reportRow.content.attackPath) ||
      reportEvidence !== textValue(reportRow.content.evidence) ||
      reportRemediation !== textValue(reportRow.content.remediation)
    : Boolean(reportScope || reportAttackPath || reportEvidence || reportRemediation);
  const runningCount = instances.filter((item) => item.status === "running").length;
  const objectiveOptions = useMemo(() => {
    if (!flagTarget) return [];
    const scene = scenes.find((item) => item.key === flagTarget.sceneKey);
    return scene?.manifest?.objectives ?? [];
  }, [flagTarget, scenes]);

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await action();
      if (message) setNotice(message);
      await Promise.all([loadInstances(), loadAllInstances(), loadBase(), loadAuthorizations()]);
    } catch (actionError) {
      setError(errorMessage(actionError));
    } finally {
      setBusy(false);
    }
  }

  // 开局前先展示服务端合规检查，全部通过后才允许创建实例。
  async function openPreflight() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api.get<{ preflight: PreflightResult }>(
        `/api/v1/exercises/${exerciseId}/preflight?sceneKey=${encodeURIComponent(sceneKey)}`,
      );
      setPreflight(data.preflight);
    } catch (preflightError) {
      setError(errorMessage(preflightError));
    } finally {
      setBusy(false);
    }
  }

  // 参与人明细随实例详情返回，避免额外接口；只读展示参与人活动计数。
  async function openParticipants(instance: InstanceRow) {
    setParticipantsTarget(instance);
    setParticipants([]);
    setParticipantsLoading(true);
    try {
      const data = await api.get<{ participants: InstanceParticipant[] }>(`/api/v1/instances/${instance.id}`);
      setParticipants(data.participants ?? []);
    } catch (participantError) {
      setError(errorMessage(participantError));
    } finally {
      setParticipantsLoading(false);
    }
  }

  async function openReport(instance: InstanceRow) {
    setReportTarget(instance);
    setReportRow(null);
    setReportScope("");
    setReportAttackPath("");
    setReportEvidence("");
    setReportRemediation("");
    try {
      const data = await api.get<{ report: ReportRow }>(`/api/v1/instances/${instance.id}/report`);
      setReportRow(data.report);
      const content = data.report.content ?? {};
      setReportScope(textValue(content.scope ?? content.summary));
      setReportAttackPath(textValue(content.attackPath));
      setReportEvidence(textValue(content.evidence));
      setReportRemediation(textValue(content.remediation));
    } catch (loadError) {
      const status = (loadError as { status?: number } | null)?.status;
      if (!(loadError instanceof ApiError) || loadError.status !== 404) {
        if (status !== 404) setError(errorMessage(loadError));
      }
    }
  }

  async function exportReport(instance: InstanceRow) {
    return run(async () => {
      const data = await api.post<{ export: { archiveNo: string; htmlUrl: string; pdfUrl: string } }>(
        `/api/v1/instances/${instance.id}/report/export`,
      );
      setReportRow((previous) =>
        previous
          ? { ...previous, archiveNo: data.export.archiveNo, htmlUrl: data.export.htmlUrl, pdfUrl: data.export.pdfUrl }
          : previous,
      );
      return `报告已归档：${data.export.archiveNo}`;
    });
  }

  return (
    <div className="page-enter stagger space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="animate-rise">
          <div className="flex items-center gap-3">
            <span className="h-px w-10 bg-cyber-400/70" />
            <p className="hud-kicker">range control / 演练大厅</p>
          </div>
          <h1 className="title-gradient mt-3 text-[clamp(1.8rem,3.2vw,2.6rem)] font-bold tracking-[0.02em]">靶场控制台</h1>
          <p className="mt-1.5 font-mono text-[12px] tracking-[0.08em] text-mist-600">
            {user?.displayName} · {user?.roleLabel} · 开局与操作均受授权书约束并全量留痕
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {can("exercise:manage") ? (
            <Link
              to="/console/new"
              className="border border-cyber-400/50 bg-cyber-500/10 px-3.5 py-2 font-mono text-[12px] uppercase tracking-[0.1em] text-cyber-300 transition-colors hover:border-cyber-400 hover:bg-cyber-500/20 hover:text-mist-100"
            >
              + 新建演练
            </Link>
          ) : null}
          <div className="flex gap-1.5">
            {[
              { key: "range" as const, label: "演练与实例" },
              { key: "authz" as const, label: "授权书" },
            ].map((item) => (
              <button
                key={item.key}
                onClick={() => setTab(item.key)}
                className={cn(
                  "border px-3.5 py-2 font-mono text-[12px] uppercase tracking-[0.1em] transition-colors",
                  tab === item.key
                    ? "border-cyber-400/40 bg-cyber-500/10 text-cyber-300"
                    : "border-line text-mist-500 hover:border-line-strong hover:text-mist-100",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {tab === "range" ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="当前演练" value={currentExercise?.code ?? "—"} hint={currentExercise ? exerciseStatusLabels[currentExercise.status] : "未选择演练"} />
            <Stat label="我的实例" value={instances.length} hint={`运行中 ${runningCount}`} tone="jade" />
            <Stat label="可用场景" value={scenes.length} hint="已上架或灰度中，可立即开局" />
          </div>

          <Panel>
            <PanelHeader
              title="演练列表"
              description="演练与场景、授权时间窗、参与人绑定；点击详情查看授权边界与实例，可进入复盘。"
              actions={
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => { loadBase(); loadAllInstances(); loadAuthorizations(); }}>
                    刷新
                  </Button>
                  {can("exercise:manage") ? (
                    <Link
                      to="/console/new"
                      className="inline-flex items-center border border-cyber-400/40 bg-cyber-500/10 px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-cyber-300 transition-colors hover:border-cyber-400 hover:text-mist-100"
                    >
                      新建演练
                    </Link>
                  ) : null}
                </div>
              }
            />
            {exercises.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-line bg-[#0f0f12]/80 font-mono text-[11px] uppercase tracking-[0.16em] text-mist-600">
                      <th className="px-5 py-2.5 font-normal">状态</th>
                      <th className="px-4 py-2.5 font-normal">演练</th>
                      <th className="px-4 py-2.5 font-normal">场景</th>
                      <th className="px-4 py-2.5 font-normal">时间窗</th>
                      <th className="px-4 py-2.5 font-normal">参与人</th>
                      <th className="px-4 py-2.5 font-normal">实例数</th>
                      <th className="px-5 py-2.5 text-right font-normal">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {exercises.map((item) => {
                      const scene = item.sceneKey ? sceneMap.get(item.sceneKey) : null;
                      const participants = authorizationMap.get(item.authorizationId)?.participants ?? [];
                      const reviewTarget = reviewInstanceFor(item.id);
                      const instanceCount =
                        item.instanceCount ?? allInstances.filter((instance) => instance.exerciseId === item.id).length;
                      return (
                        <tr key={item.id} className="border-b border-line transition-colors last:border-0 hover:bg-[#101013]/60">
                          <td className="px-5 py-3">
                            <Badge tone={statusTone(item.status)}>{exerciseStatusLabels[item.status] ?? item.status}</Badge>
                          </td>
                          <td className="px-4 py-3">
                            <Link to={`/exercises/${item.id}`} className="text-[13.5px] font-medium text-mist-100 transition-colors hover:text-cyber-300">
                              {item.name}
                            </Link>
                            <p className="mt-0.5 font-mono text-[11px] tracking-wide text-mist-600">{item.code}</p>
                          </td>
                          <td className="px-4 py-3">
                            {scene ? (
                              <div>
                                <p className="text-[13px] text-mist-300">{scene.name}</p>
                                <p className="mt-0.5 font-mono text-[10px] text-mist-600">{item.sceneKey} · {scene.depth}</p>
                              </div>
                            ) : (
                              <span className="font-mono text-[11px] text-mist-600">{item.sceneKey || "未绑定场景"}</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <p className="text-[12px] text-mist-400">{formatDateTime(item.startAt)}</p>
                            <p className="mt-0.5 text-[12px] text-mist-500">→ {formatDateTime(item.endAt)}</p>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1">
                              {participants.slice(0, 3).map((name) => (
                                <span key={name} className="border border-line bg-[#0f0f12] px-1.5 py-0.5 font-mono text-[10px] text-mist-400">
                                  {name}
                                </span>
                              ))}
                              {participants.length > 3 ? (
                                <span className="px-1 py-0.5 font-mono text-[10px] text-mist-600">+{participants.length - 3}</span>
                              ) : null}
                              {participants.length === 0 ? <span className="font-mono text-[11px] text-mist-600">—</span> : null}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-[13px] text-mist-300">{instanceCount}</td>
                          <td className="px-5 py-3">
                            <div className="flex items-center justify-end gap-3">
                              <Link to={`/exercises/${item.id}`} className="text-[12px] text-mist-400 transition-colors hover:text-cyber-300">
                                详情
                              </Link>
                              {can("score:read:self") || can("score:read:all") ? (
                                reviewTarget ? (
                                  <Link to={`/review/${reviewTarget.id}`} className="text-[12px] text-cyber-400 transition-colors hover:text-cyber-300">
                                    复盘
                                  </Link>
                                ) : (
                                  <span className="text-[12px] text-mist-600">暂无实例</span>
                                )
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-5">
                <Empty title="暂无演练" description={can("exercise:manage") ? "点击「新建演练」选择已上架场景并签署授权书。" : "等待演练负责人创建并激活演练。"} />
              </div>
            )}
          </Panel>

          <Panel>
            <PanelHeader title="开局" description="选择演练与场景创建实例；系统会核对授权书时间窗、目标网段与参与人。" />
            <div className="grid gap-4 p-5 md:grid-cols-[1fr_1fr_auto]">
              <Field label="演练">
                <Select value={exerciseId} onChange={(event) => {
                  const next = event.target.value;
                  setExerciseId(next);
                  const target = exercises.find((item) => item.id === next);
                  if (target?.sceneKey && scenes.some((item) => item.key === target.sceneKey)) setSceneKey(target.sceneKey);
                }}>
                  <option value="">全部演练</option>
                  {exercises.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.code} · {item.name}（{exerciseStatusLabels[item.status]}）
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="场景">
                <Select value={sceneKey} onChange={(event) => setSceneKey(event.target.value)}>
                  {scenes.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.name}（{item.depth}）
                    </option>
                  ))}
                </Select>
                {sceneKey ? (
                  <Link to={`/scenes/${sceneKey}`} className="mt-2 inline-block text-[13px] text-cyber-400 transition-colors hover:text-cyber-300">
                    查看靶标拓扑与技能点 →
                  </Link>
                ) : null}
              </Field>
              <div className="flex items-end">
                <Button
                  disabled={busy || !exerciseId || !sceneKey || !can("instance:create")}
                  onClick={openPreflight}
                >
                  开局前校验
                </Button>
              </div>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="实例"
              description="浏览器终端是主通道；若场景开放跳板机，可在实例卡片中获取 SSH 凭证。"
              actions={
                <Button variant="ghost" size="sm" onClick={() => loadInstances()}>
                  刷新
                </Button>
              }
            />
            <div className="grid gap-3 p-5 md:grid-cols-2 xl:grid-cols-3">
              {instances.map((instance) => (
                <article key={instance.id} className="hud-panel-soft relative flex flex-col overflow-hidden p-4">
                  <span className="absolute left-0 top-0 h-full w-px bg-cyber-400/50" />
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-mist-100">{instance.sceneKey}</p>
                      <p className="mt-0.5 font-mono text-[13px] text-mist-600">{instance.id.slice(0, 8)}</p>
                    </div>
                    <Badge tone={statusTone(instance.status)}>{instanceStatusLabels[instance.status] ?? instance.status}</Badge>
                  </div>
                  <dl className="mt-3 space-y-1 text-[13px] text-mist-500">
                    <div className="flex justify-between">
                      <dt>靶标</dt>
                      <dd className="font-mono text-mist-400">{instance.targetKey}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>到期</dt>
                      <dd className="font-mono text-mist-400">{formatDateTime(instance.expiresAt)}</dd>
                    </div>
                    {instance.accessUrl ? (
                      <div className="flex justify-between gap-3">
                        <dt>入口</dt>
                        <dd className="truncate font-mono text-cyber-300/80">{instance.accessUrl}</dd>
                      </div>
                    ) : instance.status === "running" ? (
                      <div className="flex justify-between gap-3">
                        <dt>入口</dt>
                        <dd className="text-mist-600">按权限隐藏，请通过浏览器终端作业</dd>
                      </div>
                    ) : null}
                  </dl>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {can("terminal:attach") && instance.status === "running" ? (
                      <Link
                        to={`/workbench/${instance.id}`}
                        className="rounded-md border border-cyber-500/40 bg-cyber-500/10 px-3 py-1.5 text-xs text-cyber-300 transition-colors hover:bg-cyber-500/20"
                      >
                        进入工作台
                      </Link>
                    ) : null}
                    {can("score:read:self") || can("score:read:all") ? (
                      <Link
                        to={`/review/${instance.id}`}
                        className="rounded-md border border-line px-3 py-1.5 text-xs text-mist-300 transition-colors hover:border-cyber-500/40 hover:text-cyber-300"
                      >
                        复盘
                      </Link>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={instance.status !== "running"}
                      onClick={() => setTerminal(instance)}
                    >
                      浏览器终端
                    </Button>
                    {instance.jumpboxAvailable ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={instance.status !== "running"}
                        onClick={() =>
                          run(async () => {
                            const data = await api.get<JumpboxCredentials>(`/api/v1/instances/${instance.id}/jumpbox`);
                            setJumpbox({ instance, credentials: data });
                            return undefined;
                          })
                        }
                      >
                        跳板机凭证
                      </Button>
                    ) : null}
                    <Button size="sm" variant="ghost" disabled={instance.status !== "running"} onClick={() => {
                      setFlagTarget(instance);
                      setFlagObjective(objectiveOptions[0]?.key ?? "");
                      setFlagValue("");
                    }}>
                      提交关卡
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => openParticipants(instance)}>
                      参与人
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => openReport(instance)}>
                      报告与归档
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        run(async () => {
                          const data = await api.get<{ score: ScoreRow | null }>(`/api/v1/instances/${instance.id}/score`);
                          if (!data.score) throw new Error("尚无评分，先提交关卡或等待报告复核");
                          setScore({ instance, row: data.score });
                          return undefined;
                        })
                      }
                    >
                      评分
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={instance.status !== "running"}
                      onClick={() =>
                        run(async () => {
                          await api.post(`/api/v1/instances/${instance.id}/stop`);
                          return "实例已停止，容器保留以便复盘";
                        })
                      }
                    >
                      停止
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={instance.status !== "stopped"}
                      onClick={() =>
                        run(async () => {
                          await api.post(`/api/v1/instances/${instance.id}/start`);
                          return "实例已重新启动";
                        })
                      }
                    >
                      启动
                    </Button>
                    {can("exercise:manage") && instance.status !== "destroyed" ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          const action = window.prompt("违规行为（如：访问授权网段外资产）");
                          if (!action) return;
                          const detail = window.prompt("补充说明（可选）", "") ?? "";
                          run(async () => {
                            await api.post(`/api/v1/instances/${instance.id}/violations`, { action, detail });
                            return "违规已记录，扣分与评分已重算";
                          });
                        }}
                      >
                        记录违规
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={instance.status === "destroyed"}
                      onClick={() =>
                        run(async () => {
                          await api.post(`/api/v1/instances/${instance.id}/destroy`, { reason: "队员主动销毁" });
                          return "实例已销毁";
                        })
                      }
                    >
                      销毁
                    </Button>
                  </div>
                </article>
              ))}
              {instances.length === 0 ? <div className="md:col-span-2 xl:col-span-3"><Empty title="暂无实例" description="选择已激活的演练与已上架场景后创建实例。" /></div> : null}
            </div>
          </Panel>
        </>
      ) : (
        <>
          {can("authz:create") ? (
            <Panel>
              <PanelHeader title="创建授权书" description="授权书绑定目标网段、时间窗、参与人与禁止行为；签署前不可开局。" />
              <div className="grid gap-4 p-5 md:grid-cols-2">
                <Field label="标题">
                  <Input value={authzTitle} onChange={(event) => setAuthzTitle(event.target.value)} />
                </Field>
                <Field label="目标网段（逗号分隔，禁止 0.0.0.0/0）">
                  <Input value={authzCidrs} onChange={(event) => setAuthzCidrs(event.target.value)} />
                </Field>
                <Field label="时间窗开始">
                  <Input type="datetime-local" value={authzStart} onChange={(event) => setAuthzStart(event.target.value)} />
                </Field>
                <Field label="时间窗结束">
                  <Input type="datetime-local" value={authzEnd} onChange={(event) => setAuthzEnd(event.target.value)} />
                </Field>
                <Field label="参与人（用户名逗号分隔）">
                  <Input value={authzParticipants} onChange={(event) => setAuthzParticipants(event.target.value)} />
                </Field>
                <Field label="禁止行为（每行一条）">
                  <textarea
                    className="min-h-[88px] rounded-lg border border-line-strong bg-ink-900 px-3 py-2 text-sm text-mist-100 outline-none focus:border-cyber-500/60"
                    value={authzProhibited}
                    onChange={(event) => setAuthzProhibited(event.target.value)}
                  />
                </Field>
                <div className="md:col-span-2">
                  <Button
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api.post("/api/v1/authorizations", {
                          title: authzTitle,
                          targetCidrs: authzCidrs.split(",").map((item) => item.trim()).filter(Boolean),
                          windowStart: new Date(authzStart).toISOString(),
                          windowEnd: new Date(authzEnd).toISOString(),
                          participants: authzParticipants.split(",").map((item) => item.trim()).filter(Boolean),
                          prohibitedActions: authzProhibited.split("\n").map((item) => item.trim()).filter(Boolean),
                        });
                        return "授权书草稿已创建，签署后方可开局";
                      })
                    }
                  >
                    创建草稿
                  </Button>
                </div>
              </div>
            </Panel>
          ) : null}

          <Panel>
            <PanelHeader title="授权书" description="到期自动置为 expired 并强制销毁实例，不可续期。" />
            <div className="grid gap-3 p-5 md:grid-cols-2">
              {authorizations.map((item) => (
                <article key={item.id} className="hud-panel-soft relative overflow-hidden p-4">
                  <span className={cn("absolute left-0 top-0 h-full w-px", item.effective ? "bg-jade-400/60" : "bg-amber-400/60")} />
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-mist-100">{item.title}</p>
                      <p className="mt-0.5 font-mono text-[13px] text-mist-600">{item.code}</p>
                    </div>
                    <Badge tone={statusTone(item.status)}>{authorizationStatusLabels[item.status] ?? item.status}</Badge>
                  </div>
                  <dl className="mt-3 space-y-1 text-[13px] text-mist-500">
                    <div className="flex justify-between gap-3">
                      <dt>目标网段</dt>
                      <dd className="font-mono text-mist-400">{item.targetCidrs.join(", ")}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt>时间窗</dt>
                      <dd className="font-mono text-mist-400">
                        {formatDateTime(item.windowStart)} → {formatDateTime(item.windowEnd)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt>参与人</dt>
                      <dd className="text-mist-400">{item.participants.join(", ") || "—"}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt>当前可用</dt>
                      <dd className={item.effective ? "text-jade-400" : "text-rose-400"}>{item.effective ? "是" : "否"}</dd>
                    </div>
                  </dl>
                  {item.prohibitedActions.length ? (
                    <ul className="mt-3 space-y-1 border-t border-line pt-3 text-[13px] leading-8 text-mist-500">
                      {item.prohibitedActions.map((action) => (
                        <li key={action}>· {action}</li>
                      ))}
                    </ul>
                  ) : null}
                  {can("authz:sign") && item.status === "draft" ? (
                    <div className="mt-3">
                      <Button
                        size="sm"
                        onClick={() =>
                          run(async () => {
                            const signerName = window.prompt("签署人姓名", user?.displayName ?? "");
                            if (!signerName) return;
                            const signerOrg = window.prompt("签署人所属单位", "浩宇软件 安全部");
                            if (!signerOrg) return;
                            await api.post(`/api/v1/authorizations/${item.id}/sign`, {
                              signerName,
                              signerOrg,
                              confirmed: true,
                            });
                            return "授权书已签署";
                          })
                        }
                      >
                        签署授权书
                      </Button>
                    </div>
                  ) : null}
                </article>
              ))}
              {authorizations.length === 0 ? (
                <div className="md:col-span-2">
                  <Empty title="暂无授权书" description="由演练负责人创建并签署后，方可激活演练与创建实例。" />
                </div>
              ) : null}
            </div>
          </Panel>
        </>
      )}

      {terminal ? (
        <TerminalPanel instanceId={terminal.id} sceneKey={terminal.sceneKey} onClose={() => setTerminal(null)} />
      ) : null}

      {preflight ? (
        <Modal title={`开局前校验 · ${preflight.sceneKey}`} onClose={() => setPreflight(null)}>
          <div className="space-y-2">
            {preflight.checks.map((check) => (
              <div key={check.key} className="flex gap-3 rounded-lg border border-line bg-ink-850 px-3 py-2">
                <Badge tone={check.passed ? "jade" : "rose"}>{check.passed ? "通过" : "阻断"}</Badge>
                <div className="min-w-0">
                  <p className="text-xs text-mist-100">{check.label}</p>
                  <p className="mt-0.5 text-[13px] leading-8 text-mist-500">{check.detail}</p>
                </div>
              </div>
            ))}
          </div>
          {imageSummary && imageSummary.missing + imageSummary.failed > 0 ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/40 bg-amber-400/[0.07] px-3 py-2">
              <p className="text-xs leading-6 text-amber-400">
                靶标镜像未就绪：缺失 {imageSummary.missing} 个、失败 {imageSummary.failed} 个
                {imageSummary.building > 0 ? `、构建中 ${imageSummary.building} 个` : ""}，缺少镜像会导致编排失败。
              </p>
              <Link
                to={`/range?tab=targets&scene=${encodeURIComponent(preflight.sceneKey)}`}
                className="shrink-0 text-[12px] text-cyber-400 transition-colors hover:text-cyber-300"
              >
                前往靶标镜像页
              </Link>
            </div>
          ) : imageSummary && imageSummary.building > 0 ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cyber-400/40 bg-cyber-500/[0.06] px-3 py-2">
              <p className="text-xs leading-6 text-cyber-300">
                靶标镜像构建中（{imageSummary.building} 个），完成后再开局。
              </p>
              <Link
                to={`/range?tab=targets&scene=${encodeURIComponent(preflight.sceneKey)}`}
                className="shrink-0 text-[12px] text-cyber-400 transition-colors hover:text-cyber-300"
              >
                查看构建进度
              </Link>
            </div>
          ) : null}
          <div className="mt-4 flex items-center justify-between gap-3">
            <span className={`text-xs ${preflight.passed ? "text-jade-400" : "text-rose-400"}`}>
              {preflight.passed ? "全部合规检查通过" : "存在阻断项，服务端将拒绝开局"}
            </span>
            <Button
              disabled={busy || !preflight.passed}
              onClick={() =>
                run(async () => {
                  await api.post("/api/v1/instances", { exerciseId: preflight.exerciseId, sceneKey: preflight.sceneKey });
                  setPreflight(null);
                  return "实例创建成功，正在编排容器";
                })
              }
            >
              确认开局
            </Button>
          </div>
        </Modal>
      ) : null}

      {jumpbox ? (
        <Modal title={`跳板机凭证 · ${jumpbox.instance.sceneKey}`} onClose={() => setJumpbox(null)}>
          <dl className="space-y-2 text-xs">
            {[
              ["主机", jumpbox.credentials.host],
              ["端口", jumpbox.credentials.port],
              ["用户名", jumpbox.credentials.username],
              ["口令", jumpbox.credentials.password],
              ["到期", formatDateTime(jumpbox.credentials.expiresAt)],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 rounded-lg border border-line bg-ink-850 px-3 py-2">
                <dt className="text-mist-500">{label}</dt>
                <dd className="font-mono text-mist-100">{value}</dd>
              </div>
            ))}
          </dl>
          <pre className="mt-3 overflow-auto rounded-lg border border-line bg-ink-900 p-3 font-mono text-[13px] text-cyber-300">
            {jumpbox.credentials.sshCommand}
          </pre>
          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                navigator.clipboard?.writeText(jumpbox.credentials.sshCommand);
                setNotice("SSH 命令已复制到剪贴板");
              }}
            >
              复制命令
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                navigator.clipboard?.writeText(jumpbox.credentials.password);
                setNotice("跳板机口令已复制到剪贴板");
              }}
            >
              复制口令
            </Button>
          </div>
          <p className="mt-3 text-[13px] leading-8 text-mist-600">
            跳板机凭证与浏览器终端共用同一过程留痕；凭证随实例到期自动失效。
          </p>
        </Modal>
      ) : null}

      {flagTarget ? (
        <Modal title={`提交关卡 · ${flagTarget.sceneKey}`} onClose={() => setFlagTarget(null)} dirty={flagValue.trim().length > 0} confirmMessage="Flag 尚未提交，关闭后将丢失，确定关闭？">
          <div className="space-y-3">
            <Field label="关卡">
              <Select value={flagObjective} onChange={(event) => setFlagObjective(event.target.value)}>
                {objectiveOptions.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.name}（{item.points} 分）
                  </option>
                ))}
                {objectiveOptions.length === 0 ? <option value="">请手动输入关卡 key</option> : null}
              </Select>
            </Field>
            {objectiveOptions.length === 0 ? (
              <Field label="关卡 key">
                <Input value={flagObjective} onChange={(event) => setFlagObjective(event.target.value)} />
              </Field>
            ) : null}
            <Field label="Flag">
              <Input value={flagValue} onChange={(event) => setFlagValue(event.target.value)} placeholder="HYSL{...}" />
            </Field>
            <Button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const result = await api.post<{ correct: boolean; total: number }>(
                    `/api/v1/instances/${flagTarget.id}/flags`,
                    { objective: flagObjective, value: flagValue },
                  );
                  setFlagTarget(null);
                  return result.correct ? `关卡通过，当前总分 ${result.total}` : "答案不正确";
                })
              }
            >
              提交
            </Button>
          </div>
        </Modal>
      ) : null}

      {reportTarget ? (
        <Modal title={`演练报告 · ${reportTarget.sceneKey}`} onClose={() => setReportTarget(null)} width="max-w-2xl" dirty={reportDirty} confirmMessage="报告内容尚未提交，关闭后将丢失，确定关闭？">
          <div className="space-y-3">
            {reportRow?.archiveNo ? (
              <div className="rounded-lg border border-jade-400/30 bg-jade-400/10 px-3 py-2.5">
                <p className="text-[13px] text-mist-500">归档编号</p>
                <p className="font-mono text-sm text-jade-400">{reportRow.archiveNo}</p>
                <p className="mt-1 text-[13px] text-mist-500">
                  提交 {formatDateTime(reportRow.submittedAt)} · 复核分{" "}
                  {reportRow.reviewScore == null ? "待复核" : reportRow.reviewScore}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={busy || !reportRow.htmlUrl}
                    onClick={() => downloadFile(reportRow.htmlUrl!, `${reportRow.archiveNo}.html`).catch((error) => setError(errorMessage(error)))}
                  >
                    下载 HTML
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || !reportRow.pdfUrl}
                    onClick={() => downloadFile(reportRow.pdfUrl!, `${reportRow.archiveNo}.pdf`).catch((error) => setError(errorMessage(error)))}
                  >
                    下载 PDF
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => exportReport(reportTarget)}>
                    重新导出
                  </Button>
                </div>
              </div>
            ) : null}
            <Field label="目标与授权范围" hint="说明本次演练目标、授权书编号及授权网段/时间窗（≥10 字）。">
              <textarea
                className="min-h-[72px] rounded-lg border border-line-strong bg-ink-900 px-3 py-2 text-sm text-mist-100 outline-none focus:border-cyber-500/60"
                value={reportScope}
                onChange={(event) => setReportScope(event.target.value)}
              />
            </Field>
            <Field label="过程与攻击路径" hint="按阶段记录侦察、利用、后渗透与权限维持的关键步骤（≥10 字）。">
              <textarea
                className="min-h-[72px] rounded-lg border border-line-strong bg-ink-900 px-3 py-2 text-sm text-mist-100 outline-none focus:border-cyber-500/60"
                value={reportAttackPath}
                onChange={(event) => setReportAttackPath(event.target.value)}
              />
            </Field>
            <Field label="证据与影响" hint="命令回显、文件内容、关卡 flag，以及受影响资产与业务影响（≥10 字）。">
              <textarea
                className="min-h-[64px] rounded-lg border border-line-strong bg-ink-900 px-3 py-2 text-sm text-mist-100 outline-none focus:border-cyber-500/60"
                value={reportEvidence}
                onChange={(event) => setReportEvidence(event.target.value)}
              />
            </Field>
            <Field label="加固与复测建议" hint="给出可执行的加固项，并说明复测方法与结果（≥10 字）。">
              <textarea
                className="min-h-[64px] rounded-lg border border-line-strong bg-ink-900 px-3 py-2 text-sm text-mist-100 outline-none focus:border-cyber-500/60"
                value={reportRemediation}
                onChange={(event) => setReportRemediation(event.target.value)}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy}
                onClick={() => {
                  if (!reportReady) {
                    setError("报告尚未完成：目标与授权范围、过程与攻击路径、证据与影响、加固与复测建议均需不少于 10 个字符");
                    return;
                  }
                  void run(async () => {
                    const data = await api.post<{ report: ReportRow }>(`/api/v1/instances/${reportTarget.id}/report`, {
                      content: {
                        scope: reportScope,
                        attackPath: reportAttackPath,
                        evidence: reportEvidence,
                        remediation: reportRemediation,
                      },
                    });
                    setReportRow(data.report);
                    return `报告已提交并归档：${data.report.archiveNo ?? "编号生成中"}`;
                  });
                }}
              >
                提交报告
              </Button>
              <Button variant="ghost" disabled={busy || !reportRow} onClick={() => exportReport(reportTarget)}>
                生成归档文件
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}

      {participantsTarget ? (
        <Modal
          title={`实例参与人 · ${participantsTarget.id.slice(0, 8)}`}
          description="参与人来自实例所属人与所属演练授权书，只读；变更需走授权书流程。"
          onClose={() => {
            setParticipantsTarget(null);
            setParticipants([]);
          }}
          width="max-w-lg"
        >
          {participantsLoading ? (
            <div className="flex items-center gap-2 px-1 py-4 font-mono text-[12px] text-mist-500">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-cyber-400" />
              正在读取参与人…
            </div>
          ) : participants.length ? (
            <ul className="space-y-2">
              {participants.map((person) => (
                <li
                  key={person.userId}
                  className="flex items-center justify-between gap-3 border border-line bg-ink-850 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13px] text-mist-100">{person.displayName}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-mist-600">@{person.username}</p>
                    <p className="mt-1 font-mono text-[10px] text-mist-600">
                      事件 {person.processEvents ?? 0} · 提交 {person.submissions ?? 0} · 正确{" "}
                      {person.correctSubmissions ?? 0} · 提示 {person.hintsUsed ?? 0}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <Badge tone="neutral">{ROLE_LABELS[person.role] ?? person.role}</Badge>
                    {person.isOwner ? <Badge tone="jade">所属人</Badge> : null}
                    {person.hasReport ? <Badge tone="cyan">已提交报告</Badge> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="暂无参与人信息" description="参与人目录为空，或该演练授权书未声明参与人。" />
          )}
        </Modal>
      ) : null}

      {score ? (
        <Modal title={`评分明细 · ${score.instance.sceneKey}`} onClose={() => setScore(null)}>
          <div className="grid grid-cols-2 gap-3">
            {[
              ["关卡分", score.row.levelScore],
              ["深度系数", score.row.depthCoefficient],
              ["技能点覆盖", score.row.skillCoverage],
              ["扣分", `-${score.row.deductions}`],
              ["过程分", score.row.processScore],
              ["报告分", score.row.reportScore],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-lg border border-line bg-ink-850 px-3 py-2">
                <p className="text-[13px] text-mist-600">{label}</p>
                <p className="mt-1 font-mono text-lg text-mist-100">{String(value)}</p>
              </div>
            ))}
          </div>
          <div className="mt-3 rounded-lg border border-line-strong bg-cyber-500/10 px-3 py-2">
            <p className="text-[13px] uppercase tracking-widest text-cyber-300">total</p>
            <p className="font-mono text-2xl text-cyber-300">{score.row.total}</p>
          </div>
          <pre className="mt-3 max-h-56 overflow-auto rounded-lg border border-line bg-ink-900 p-3 font-mono text-[13px] leading-8 text-mist-400">
            {JSON.stringify(score.row.detail ?? {}, null, 2)}
          </pre>
        </Modal>
      ) : null}
    </div>
  );
}

function textValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("\n");
  }
  if (value == null) return "";
  return JSON.stringify(value, null, 2);
}
