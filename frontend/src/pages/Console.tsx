import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Badge,
  Button,
  Empty,
  ErrorNote,
  Field,
  Input,
  Modal,
  Panel,
  PanelHeader,
  Select,
  Stat,
  cn,
} from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { DOMAINS, DEPTHS, TYPE_LABELS } from "../lib/domains";
import { archiveNumber, elapsedSeconds, formatClock } from "../lib/analysis";
import {
  authorizationStatusLabels,
  exerciseStatusLabels,
  formatDateTime,
  instanceStatusLabels,
  sceneStatusLabels,
  statusTone,
} from "../lib/format";
import type { Authorization, Exercise, Instance, SceneRow } from "../lib/types";

type Tab = "scenes" | "instances" | "authz";

const tabs: Array<{ key: Tab; label: string; permission?: string }> = [
  { key: "scenes", label: "场景库" },
  { key: "instances", label: "实例与复盘" },
  { key: "authz", label: "授权书", permission: "authz:read" },
];

function localInput(offsetHours: number): string {
  const date = new Date(Date.now() + offsetHours * 3600_000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function ConsolePage() {
  const { can, user } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>("scenes");
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [scenes, setScenes] = useState<SceneRow[]>([]);
  const [instances, setInstances] = useState<Instance[]>([]);
  const [authorizations, setAuthorizations] = useState<Authorization[]>([]);
  const [exerciseId, setExerciseId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [signing, setSigning] = useState<Authorization | null>(null);
  const [signerName, setSignerName] = useState("");
  const [signerOrg, setSignerOrg] = useState("浩宇软件 安全部");

  const [authzTitle, setAuthzTitle] = useState("内部攻防演练授权书");
  const [authzCidrs, setAuthzCidrs] = useState("10.60.0.0/16");
  const [authzStart, setAuthzStart] = useState(localInput(1));
  const [authzEnd, setAuthzEnd] = useState(localInput(9));
  const [authzParticipants, setAuthzParticipants] = useState("trainee1,trainee2");
  const [authzProhibited, setAuthzProhibited] = useState(
    "禁止攻击授权网段以外的资产\n禁止使用破坏性载荷\n禁止将凭据用于演练之外用途",
  );

  const loadBase = useCallback(async () => {
    try {
      const [exerciseData, sceneData] = await Promise.all([
        api.get<{ exercises: Exercise[] }>("/api/v1/exercises"),
        api.get<{ scenes: SceneRow[] }>("/api/v1/scenes"),
      ]);
      setExercises(exerciseData.exercises ?? []);
      setScenes(sceneData.scenes ?? []);
      setError(null);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, []);

  const loadInstances = useCallback(async () => {
    try {
      const data = await api.get<{ instances: Instance[] }>("/api/v1/instances");
      setInstances(data.instances ?? []);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, []);

  const loadAuthorizations = useCallback(async () => {
    if (!can("authz:read")) return;
    try {
      const data = await api.get<{ authorizations: Authorization[] }>("/api/v1/authorizations");
      setAuthorizations(data.authorizations ?? []);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [can]);

  useEffect(() => {
    loadBase();
    loadInstances();
    loadAuthorizations();
  }, [loadBase, loadInstances, loadAuthorizations]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!exerciseId && exercises.length > 0) {
      const active = exercises.find((item) => item.status === "active") ?? exercises[0];
      setExerciseId(active.id);
    }
  }, [exercises, exerciseId]);

  const currentExercise = useMemo(() => exercises.find((item) => item.id === exerciseId), [exercises, exerciseId]);
  const effectiveAuthz = useMemo(
    () => authorizations.find((item) => item.id === currentExercise?.authorizationId) ?? authorizations.find((item) => item.effective),
    [authorizations, currentExercise],
  );
  const running = instances.filter((item) => item.status === "running");
  const sceneName = useCallback((key: string) => scenes.find((item) => item.key === key)?.name ?? key, [scenes]);

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await action();
      if (message) setNotice(message);
      await Promise.all([loadInstances(), loadBase(), loadAuthorizations()]);
    } catch (actionError) {
      setError(errorMessage(actionError));
    } finally {
      setBusy(false);
    }
  }

  async function startScene(scene: SceneRow) {
    if (!exerciseId) {
      setError("请先选择一份进行中的演练");
      return;
    }
    await run(async () => {
      const data = await api.post<{ instance: Instance }>("/api/v1/instances", { exerciseId, sceneKey: scene.key });
      navigate(`/workbench/${data.instance.id}`);
      return `已开局：${scene.name}`;
    });
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-mist-600">range hall</p>
          <h1 className="mt-2 text-2xl font-semibold text-mist-100">演练大厅</h1>
          <p className="mt-1 text-xs text-mist-500">
            {user?.displayName} · {user?.roleLabel} · 开局与操作受授权书约束并全量留痕
          </p>
        </div>
        <div className="flex gap-2">
          {tabs
            .filter((item) => !item.permission || can(item.permission))
            .map((item) => (
              <button
                key={item.key}
                onClick={() => setTab(item.key)}
                className={cn(
                  "rounded-lg border px-3 py-2 text-xs transition-colors",
                  tab === item.key
                    ? "border-cyber-500/50 bg-cyber-500/10 text-cyber-300"
                    : "border-line text-mist-400 hover:text-mist-100",
                )}
              >
                {item.label}
              </button>
            ))}
        </div>
      </header>

      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {notice ? <div className="rounded-lg border border-jade-400/30 bg-jade-400/10 px-3 py-2 text-xs text-jade-400">{notice}</div> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="进行中演练" value={exercises.filter((item) => item.status === "active").length} hint={currentExercise ? `${currentExercise.code} · ${exerciseStatusLabels[currentExercise.status]}` : "未选择演练"} tone="jade" />
        <Stat label="运行实例" value={running.length} hint={`累计 ${instances.length} 个`} />
        <Stat label="可用场景" value={scenes.length} hint="已上架与灰度场景" />
        <Stat label="授权状态" value={effectiveAuthz ? "有效" : "待签署"} hint={effectiveAuthz ? effectiveAuthz.code : "签署后方可开局"} tone={effectiveAuthz ? "jade" : "rose"} />
      </div>

      <Panel>
        <PanelHeader
          title="演练与开局"
          description="选择演练后开局；系统会核对授权书状态、时间窗、参与人与目标网段覆盖。"
          actions={
            <Button variant="ghost" size="sm" onClick={() => Promise.all([loadBase(), loadInstances()])}>
              刷新
            </Button>
          }
        />
        <div className="grid gap-4 p-5 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="space-y-3">
            <Field label="当前演练">
              <Select value={exerciseId} onChange={(event) => setExerciseId(event.target.value)}>
                <option value="">请选择演练</option>
                {exercises.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.code} · {item.name}（{exerciseStatusLabels[item.status] ?? item.status}）
                  </option>
                ))}
              </Select>
            </Field>
            {currentExercise ? (
              <div className="rounded-xl border border-line bg-ink-900/70 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-cyber-300">{currentExercise.code}</span>
                  <Badge tone={statusTone(currentExercise.status)}>{exerciseStatusLabels[currentExercise.status] ?? currentExercise.status}</Badge>
                </div>
                <p className="mt-1 text-xs text-mist-400">
                  演练窗口 {formatDateTime(currentExercise.startAt)} → {formatDateTime(currentExercise.endAt)}
                </p>
                <p className="mt-1 text-[11px] text-mist-600">
                  授权书 {effectiveAuthz ? `${effectiveAuthz.code} · ${effectiveAuthz.title}` : "未绑定有效授权"}
                </p>
                {can("exercise:manage") && currentExercise.status !== "active" ? (
                  <Button
                    size="sm"
                    className="mt-3"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api.post(`/api/v1/exercises/${currentExercise.id}/activate`);
                        return "演练已激活，可创建实例";
                      })
                    }
                  >
                    激活演练
                  </Button>
                ) : null}
              </div>
            ) : (
              <Empty title="暂无演练" description="由演练负责人创建并激活演练后，队员方可开局。" />
            )}
          </div>

          <div className="rounded-xl border border-line bg-ink-900/70 p-4">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-mist-600">authorization gate</p>
            <ul className="mt-3 space-y-2 text-[11px] leading-5 text-mist-400">
              {[
                ["授权书状态", effectiveAuthz?.status === "signed" ? "已签署" : "未签署"],
                ["有效时间窗", effectiveAuthz?.effective ? "当前可用" : "不可用"],
                ["参与人", effectiveAuthz?.participants.length ? effectiveAuthz.participants.join("、") : "—"],
                ["目标网段", effectiveAuthz?.targetCidrs.join("、") ?? "—"],
              ].map(([label, value]) => (
                <li key={label} className="flex justify-between gap-3">
                  <span className="text-mist-600">{label}</span>
                  <span className="text-right font-mono text-mist-300">{value}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 border-t border-line pt-3 text-[10px] leading-5 text-mist-600">
              未签署不开局；到期强制销毁；授权无续期接口。
            </p>
          </div>
        </div>
      </Panel>

      {tab === "scenes" ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {scenes.map((scene) => {
            const manifest = scene.manifest;
            const objectivePoints = (manifest?.objectives ?? []).reduce((sum, item) => sum + item.points, 0);
            return (
              <article key={scene.key} className="flex flex-col rounded-xl border border-line bg-ink-850/80 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-mist-100">{scene.name}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-mist-600">{scene.key}</p>
                  </div>
                  <Badge tone={statusTone(scene.status)}>{sceneStatusLabels[scene.status] ?? scene.status}</Badge>
                </div>
                <p className="mt-2 line-clamp-2 text-xs leading-5 text-mist-500">{scene.summary}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className="rounded border border-cyber-500/30 bg-cyber-500/10 px-1.5 py-0.5 font-mono text-[9px] text-cyber-300">
                    {scene.knowledgeDomain} {DOMAINS.find((item) => item.code === scene.knowledgeDomain)?.short}
                  </span>
                  <span className="rounded border border-line-strong bg-ink-800 px-1.5 py-0.5 font-mono text-[9px] text-mist-400">
                    {scene.depth} {DEPTHS[scene.depth]?.label ?? ""}
                  </span>
                  <span className="rounded border border-line-strong bg-ink-800 px-1.5 py-0.5 font-mono text-[9px] text-mist-400">
                    {TYPE_LABELS[scene.type] ?? scene.type}
                  </span>
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 text-[10px] text-mist-600">
                  <div><dt>靶标</dt><dd className="font-mono text-mist-300">{manifest?.targets.length ?? 0}</dd></div>
                  <div><dt>关卡</dt><dd className="font-mono text-mist-300">{manifest?.objectives.length ?? 0}</dd></div>
                  <div><dt>总分</dt><dd className="font-mono text-mist-300">{objectivePoints}</dd></div>
                </dl>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link
                    to={`/scenes/${scene.key}`}
                    className="inline-flex h-8 items-center rounded-lg border border-line-strong px-3 text-xs text-mist-300 transition-colors hover:border-cyber-500/50 hover:text-cyber-300"
                  >
                    场景详情
                  </Link>
                  <Button size="sm" disabled={busy || !can("instance:create") || !exerciseId} onClick={() => startScene(scene)}>
                    开局
                  </Button>
                </div>
              </article>
            );
          })}
          {scenes.length === 0 ? (
            <div className="md:col-span-2 xl:col-span-3">
              <Empty title="暂无可用场景" description="由靶场管理员在场景工作室上传并上架场景包。" />
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "instances" ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {instances.map((instance) => {
            const elapsed = elapsedSeconds(instance.startedAt, instance.stoppedAt);
            return (
              <article key={instance.id} className="flex flex-col rounded-xl border border-line bg-ink-850/80 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-mist-100">{sceneName(instance.sceneKey)}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-mist-600">{instance.id.slice(0, 8)} · {instance.targetKey}</p>
                  </div>
                  <Badge tone={statusTone(instance.status)}>{instanceStatusLabels[instance.status] ?? instance.status}</Badge>
                </div>
                <dl className="mt-3 space-y-1 text-[11px] text-mist-500">
                  <div className="flex justify-between"><dt>用时</dt><dd className="font-mono text-mist-300">{formatClock(elapsed)}</dd></div>
                  <div className="flex justify-between"><dt>到期</dt><dd className="font-mono text-mist-300">{formatDateTime(instance.expiresAt)}</dd></div>
                  <div className="flex justify-between"><dt>归档编号</dt><dd className="font-mono text-cyber-300/80">{archiveNumber(instance.id, instance.stoppedAt ?? instance.createdAt)}</dd></div>
                  {instance.accessUrl ? (
                    <div className="flex justify-between gap-3"><dt>入口</dt><dd className="truncate font-mono text-cyber-300/80">{instance.accessUrl}</dd></div>
                  ) : null}
                </dl>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={instance.status !== "running" || !can("terminal:attach")}
                    onClick={() => navigate(`/workbench/${instance.id}`)}
                  >
                    进入工作台
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => navigate(`/review/${instance.id}`)}>
                    复盘
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || instance.status !== "running"}
                    onClick={() =>
                      run(async () => {
                        await api.post(`/api/v1/instances/${instance.id}/stop`);
                        return "实例已停止，可进入复盘";
                      })
                    }
                  >
                    停止
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy || instance.status === "destroyed"}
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
            );
          })}
          {instances.length === 0 ? (
            <div className="md:col-span-2 xl:col-span-3">
              <Empty title="暂无实例" description="在场景库选择场景并开局，实例就绪后可进入工作台。" />
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "authz" ? (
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

          <div className="grid gap-3 md:grid-cols-2">
            {authorizations.map((item) => (
              <article key={item.id} className="rounded-xl border border-line bg-ink-850/80 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-mist-100">{item.title}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-mist-600">{item.code}</p>
                  </div>
                  <Badge tone={statusTone(item.status)}>{authorizationStatusLabels[item.status] ?? item.status}</Badge>
                </div>
                <dl className="mt-3 space-y-1 text-[11px] text-mist-500">
                  <div className="flex justify-between gap-3"><dt>目标网段</dt><dd className="font-mono text-mist-400">{item.targetCidrs.join(", ")}</dd></div>
                  <div className="flex justify-between gap-3"><dt>时间窗</dt><dd className="font-mono text-mist-400">{formatDateTime(item.windowStart)} → {formatDateTime(item.windowEnd)}</dd></div>
                  <div className="flex justify-between gap-3"><dt>参与人</dt><dd className="text-mist-400">{item.participants.join("、") || "—"}</dd></div>
                  <div className="flex justify-between gap-3"><dt>当前可用</dt><dd className={item.effective ? "text-jade-400" : "text-rose-400"}>{item.effective ? "是" : "否"}</dd></div>
                  {item.signatureHash ? (
                    <div className="flex justify-between gap-3"><dt>签署哈希</dt><dd className="truncate font-mono text-mist-500">{item.signatureHash.slice(0, 16)}…</dd></div>
                  ) : null}
                </dl>
                {item.prohibitedActions.length ? (
                  <ul className="mt-3 space-y-1 border-t border-line pt-3 text-[11px] leading-5 text-mist-500">
                    {item.prohibitedActions.map((action) => (
                      <li key={action}>· {action}</li>
                    ))}
                  </ul>
                ) : null}
                {can("authz:sign") && item.status === "draft" ? (
                  <Button
                    size="sm"
                    className="mt-3"
                    onClick={() => {
                      setSigning(item);
                      setSignerName(user?.displayName ?? "");
                    }}
                  >
                    签署授权书
                  </Button>
                ) : null}
              </article>
            ))}
            {authorizations.length === 0 ? (
              <div className="md:col-span-2">
                <Empty title="暂无授权书" description="由演练负责人创建并签署后，方可激活演练与创建实例。" />
              </div>
            ) : null}
          </div>
        </>
      ) : null}

      {signing ? (
        <Modal
          title={`签署授权书 · ${signing.code}`}
          description="签署后写入内容哈希且不可篡改；到期自动失效，无法续期。"
          onClose={() => setSigning(null)}
        >
          <div className="space-y-3">
            <Field label="签署人姓名">
              <Input value={signerName} onChange={(event) => setSignerName(event.target.value)} placeholder="真实姓名" />
            </Field>
            <Field label="所属单位">
              <Input value={signerOrg} onChange={(event) => setSignerOrg(event.target.value)} />
            </Field>
            <ul className="rounded-lg border border-line bg-ink-850 px-3 py-2 text-[11px] leading-5 text-mist-500">
              {signing.prohibitedActions.map((item) => (
                <li key={item}>· {item}</li>
              ))}
            </ul>
            <Button
              className="w-full"
              disabled={busy || signerName.trim().length === 0 || signerOrg.trim().length === 0}
              onClick={() =>
                run(async () => {
                  await api.post(`/api/v1/authorizations/${signing.id}/sign`, {
                    signerName: signerName.trim(),
                    signerOrg: signerOrg.trim(),
                    confirmed: true,
                  });
                  setSigning(null);
                  return "授权书已签署，可激活演练并开局";
                })
              }
            >
              确认已获授权并签署
            </Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
