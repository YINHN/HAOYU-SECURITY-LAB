import { useCallback, useEffect, useMemo, useState } from "react";
import { TerminalPanel } from "../components/Terminal";
import { Badge, Button, Empty, ErrorNote, Field, Input, Panel, PanelHeader, Select, Stat, cn } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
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
  status: string;
  startAt: string;
  endAt: string;
  authorizationId: string;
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
  status: string;
  accessUrl?: string | null;
  expiresAt: string;
  createdAt: string;
  destroyReason?: string | null;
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

export default function ConsolePage() {
  const { can, user } = useAuth();
  const [tab, setTab] = useState<"range" | "authz">("range");
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [scenes, setScenes] = useState<SceneRow[]>([]);
  const [instances, setInstances] = useState<InstanceRow[]>([]);
  const [authorizations, setAuthorizations] = useState<AuthorizationRow[]>([]);
  const [exerciseId, setExerciseId] = useState("");
  const [sceneKey, setSceneKey] = useState("");
  const [terminal, setTerminal] = useState<InstanceRow | null>(null);
  const [flagTarget, setFlagTarget] = useState<InstanceRow | null>(null);
  const [flagObjective, setFlagObjective] = useState("");
  const [flagValue, setFlagValue] = useState("");
  const [reportTarget, setReportTarget] = useState<InstanceRow | null>(null);
  const [reportText, setReportText] = useState("");
  const [score, setScore] = useState<{ instance: InstanceRow; row: ScoreRow } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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
      setExercises(exerciseData.exercises ?? []);
      setScenes(sceneData.scenes ?? []);
      if (!exerciseId && exerciseData.exercises?.length) {
        const active = exerciseData.exercises.find((item) => item.status === "active") ?? exerciseData.exercises[0];
        setExerciseId(active.id);
      }
      if (!sceneKey && sceneData.scenes?.length) {
        setSceneKey(sceneData.scenes[0].key);
      }
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [exerciseId, sceneKey]);

  const loadInstances = useCallback(async () => {
    try {
      const query = exerciseId ? `?exerciseId=${exerciseId}` : "";
      const data = await api.get<{ instances: InstanceRow[] }>(`/api/v1/instances${query}`);
      setInstances(data.instances ?? []);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [exerciseId]);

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
    loadAuthorizations();
  }, [loadAuthorizations]);

  const currentExercise = useMemo(() => exercises.find((item) => item.id === exerciseId), [exercises, exerciseId]);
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
      await Promise.all([loadInstances(), loadBase(), loadAuthorizations()]);
    } catch (actionError) {
      setError(errorMessage(actionError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-mist-600">range console</p>
          <h1 className="mt-2 text-2xl font-semibold text-mist-100">靶场控制台</h1>
          <p className="mt-1 text-xs text-mist-500">
            {user?.displayName} · {user?.roleLabel} · 开局与操作均受授权书约束并全量留痕
          </p>
        </div>
        <div className="flex gap-2">
          {[
            { key: "range" as const, label: "演练与实例" },
            { key: "authz" as const, label: "授权书" },
          ].map((item) => (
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
      {notice ? (
        <div className="rounded-lg border border-jade-400/30 bg-jade-400/10 px-3 py-2 text-xs text-jade-400">{notice}</div>
      ) : null}

      {tab === "range" ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="当前演练" value={currentExercise?.code ?? "—"} hint={currentExercise ? exerciseStatusLabels[currentExercise.status] : "未选择演练"} />
            <Stat label="我的实例" value={instances.length} hint={`运行中 ${runningCount}`} tone="jade" />
            <Stat label="可用场景" value={scenes.length} hint="已上架且可立即开局" />
          </div>

          <Panel>
            <PanelHeader title="开局" description="选择演练与场景创建实例；系统会核对授权书时间窗、目标网段与参与人。" />
            <div className="grid gap-4 p-5 md:grid-cols-[1fr_1fr_auto]">
              <Field label="演练">
                <Select value={exerciseId} onChange={(event) => setExerciseId(event.target.value)}>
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
              </Field>
              <div className="flex items-end">
                <Button
                  disabled={busy || !exerciseId || !sceneKey || !can("instance:create")}
                  onClick={() =>
                    run(async () => {
                      await api.post("/api/v1/instances", { exerciseId, sceneKey });
                      return "实例创建成功，正在编排容器";
                    })
                  }
                >
                  创建实例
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
                <article key={instance.id} className="flex flex-col rounded-xl border border-line bg-ink-900/70 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-mist-100">{instance.sceneKey}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-mist-600">{instance.id.slice(0, 8)}</p>
                    </div>
                    <Badge tone={statusTone(instance.status)}>{instanceStatusLabels[instance.status] ?? instance.status}</Badge>
                  </div>
                  <dl className="mt-3 space-y-1 text-[11px] text-mist-500">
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
                    ) : null}
                  </dl>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={instance.status !== "running"}
                      onClick={() => setTerminal(instance)}
                    >
                      浏览器终端
                    </Button>
                    <Button size="sm" variant="ghost" disabled={instance.status !== "running"} onClick={() => {
                      setFlagTarget(instance);
                      setFlagObjective(objectiveOptions[0]?.key ?? "");
                      setFlagValue("");
                    }}>
                      提交关卡
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => { setReportTarget(instance); setReportText(""); }}>
                      报告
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
                          return "实例已停止";
                        })
                      }
                    >
                      停止
                    </Button>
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
                <article key={item.id} className="rounded-xl border border-line bg-ink-900/70 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-mist-100">{item.title}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-mist-600">{item.code}</p>
                    </div>
                    <Badge tone={statusTone(item.status)}>{authorizationStatusLabels[item.status] ?? item.status}</Badge>
                  </div>
                  <dl className="mt-3 space-y-1 text-[11px] text-mist-500">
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
                    <ul className="mt-3 space-y-1 border-t border-line pt-3 text-[11px] leading-5 text-mist-500">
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

      {flagTarget ? (
        <Modal title={`提交关卡 · ${flagTarget.sceneKey}`} onClose={() => setFlagTarget(null)}>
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
        <Modal title={`演练报告 · ${reportTarget.sceneKey}`} onClose={() => setReportTarget(null)}>
          <div className="space-y-3">
            <Field label="报告正文" hint="建议包含攻击路径、关键证据、修复建议；提交后由演练负责人复核给分。">
              <textarea
                className="min-h-[160px] rounded-lg border border-line-strong bg-ink-900 px-3 py-2 text-sm text-mist-100 outline-none focus:border-cyber-500/60"
                value={reportText}
                onChange={(event) => setReportText(event.target.value)}
              />
            </Field>
            <Button
              disabled={busy || reportText.trim().length < 10}
              onClick={() =>
                run(async () => {
                  await api.post(`/api/v1/instances/${reportTarget.id}/report`, {
                    content: { summary: reportText, submittedAt: new Date().toISOString() },
                  });
                  setReportTarget(null);
                  return "报告已提交，等待复核";
                })
              }
            >
              提交报告
            </Button>
          </div>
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
                <p className="text-[11px] text-mist-600">{label}</p>
                <p className="mt-1 font-mono text-lg text-mist-100">{String(value)}</p>
              </div>
            ))}
          </div>
          <div className="mt-3 rounded-lg border border-cyber-500/30 bg-cyber-500/10 px-3 py-2">
            <p className="text-[11px] uppercase tracking-widest text-cyber-300">total</p>
            <p className="font-mono text-2xl text-cyber-300">{score.row.total}</p>
          </div>
          <pre className="mt-3 max-h-56 overflow-auto rounded-lg border border-line bg-ink-900 p-3 font-mono text-[11px] leading-5 text-mist-400">
            {JSON.stringify(score.row.detail ?? {}, null, 2)}
          </pre>
        </Modal>
      ) : null}
    </div>
  );
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-ink-950/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-line-strong bg-ink-900 p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-mist-100">{title}</h3>
          <button onClick={onClose} className="text-xs text-mist-500 hover:text-mist-100">
            关闭
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}
