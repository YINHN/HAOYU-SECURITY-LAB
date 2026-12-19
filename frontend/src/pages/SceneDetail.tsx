import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import { DOMAINS, DEPTHS, REMEDIATION_BASELINES, TYPE_LABELS, domainMeta } from "../lib/domains";
import { exerciseStatusLabels, formatDateTime, sceneStatusLabels } from "../lib/format";
import { Topology } from "../components/Topology";
import { DomainMatrix } from "../components/DomainMatrix";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, Panel, PanelHeader, Select, cn } from "../components/ui";
import type { Authorization, Exercise, Instance, SceneDetail } from "../lib/types";

// IPv4 CIDR 覆盖判断：靶标网段必须被授权书某个网段覆盖，与服务端守卫口径一致。
function ipToInt(ip: string): number {
  return ip.split(".").reduce((sum, part) => (sum << 8) + (Number(part) & 255), 0) >>> 0;
}

function covers(cidr: string, network: string): boolean {
  const [base, bitsRaw] = cidr.split("/");
  const [target, targetBitsRaw] = network.split("/");
  if (!base || !target) return false;
  const bits = Number(bitsRaw ?? 32);
  const targetBits = Number(targetBitsRaw ?? 32);
  if (bits > targetBits) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipToInt(base) & mask) === (ipToInt(target) & mask);
}

export default function SceneDetailPage() {
  const { key = "" } = useParams();
  const navigate = useNavigate();
  const { can, user } = useAuth();
  const [detail, setDetail] = useState<SceneDetail | null>(null);
  const [authorizations, setAuthorizations] = useState<Authorization[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [selectedAuthz, setSelectedAuthz] = useState("");
  const [exerciseId, setExerciseId] = useState("");
  const [acceptedScope, setAcceptedScope] = useState(false);
  const [acceptedRules, setAcceptedRules] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [signOpen, setSignOpen] = useState(false);
  const [signerName, setSignerName] = useState("");
  const [signerOrg, setSignerOrg] = useState("浩宇软件 安全部");
  const [signDraftId, setSignDraftId] = useState("");

  // 全局成功 / 失败统一走顶部 toast；签署等字段问题仍留在弹窗内。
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

  const load = useCallback(async () => {
    try {
      const data = await api.get<SceneDetail>(`/api/v1/scenes/${encodeURIComponent(key)}`);
      setDetail(data);
      setError(null);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [key]);

  const loadContext = useCallback(async () => {
    try {
      const [authzData, exerciseData] = await Promise.all([
        can("authz:read") ? api.get<{ authorizations: Authorization[] }>("/api/v1/authorizations") : Promise.resolve({ authorizations: [] }),
        api.get<{ exercises: Exercise[] }>("/api/v1/exercises"),
      ]);
      setAuthorizations(authzData.authorizations ?? []);
      setExercises(exerciseData.exercises ?? []);
    } catch {
      // 上下文加载失败不阻塞场景展示
    }
  }, [can]);

  useEffect(() => {
    load();
    loadContext();
  }, [load, loadContext]);

  const manifest = detail?.manifest ?? null;
  const targets = manifest?.targets ?? [];
  const objectives = manifest?.objectives ?? [];
  const stages = manifest?.attackPath ?? [];
  const skillPoints = manifest?.skillPoints ?? detail?.scene.skillPoints ?? [];

  const applicable = useMemo(() => {
    // 未声明靶标的场景无法通过开局预检，任何授权书都不视为适用。
    if (targets.length === 0) return [];
    return authorizations.filter((item) => {
      if (item.status !== "signed") return false;
      return targets.every((target) => item.targetCidrs.some((cidr) => covers(cidr, target.network)));
    });
  }, [authorizations, targets]);

  const signable = useMemo(
    () =>
      targets.length === 0
        ? []
        : authorizations.filter(
            (item) =>
              item.status === "draft" &&
              targets.every((target) => item.targetCidrs.some((cidr) => covers(cidr, target.network))),
          ),
    [authorizations, targets],
  );

  useEffect(() => {
    if (!selectedAuthz && applicable.length > 0) {
      setSelectedAuthz((applicable.find((item) => item.effective) ?? applicable[0]).id);
    }
  }, [applicable, selectedAuthz]);

  const activeExercises = useMemo(() => exercises.filter((item) => item.status === "active"), [exercises]);
  useEffect(() => {
    if (!exerciseId && activeExercises.length > 0) setExerciseId(activeExercises[0].id);
  }, [activeExercises, exerciseId]);

  useEffect(() => {
    if (!signDraftId && signable.length > 0) setSignDraftId(signable[0].id);
  }, [signable, signDraftId]);

  const authz = authorizations.find((item) => item.id === selectedAuthz) ?? null;
  const exercise = exercises.find((item) => item.id === exerciseId) ?? null;
  // 只有已上架与灰度中的场景可开局；草稿/试跑仅供预览。
  const startable = detail?.scene.status === "published" || detail?.scene.status === "gray";
  const canStart =
    startable &&
    targets.length > 0 &&
    can("instance:create") &&
    Boolean(authz?.effective) &&
    Boolean(exercise) &&
    acceptedScope &&
    acceptedRules;
  const domain = domainMeta(detail?.scene.knowledgeDomain ?? manifest?.knowledgeDomain ?? "K1");
  const depth = DEPTHS[detail?.scene.depth ?? manifest?.depth ?? "L1"];
  const remediation = REMEDIATION_BASELINES[domain.code] ?? [];

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await action();
      if (message) setNotice(message);
      await Promise.all([load(), loadContext()]);
    } catch (actionError) {
      setError(errorMessage(actionError));
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (!authz || !exercise) return;
    await run(async () => {
      const data = await api.post<{ instance: Instance }>("/api/v1/instances", { exerciseId: exercise.id, sceneKey: key });
      navigate(`/workbench/${data.instance.id}`);
      return "实例已创建";
    });
  }

  if (!detail && error) {
    return (
      <div className="space-y-4">
        <ErrorNote>{error}</ErrorNote>
        <Link to="/console" className="text-xs text-cyber-300 hover:text-cyber-100">← 返回演练大厅</Link>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-line-strong border-t-cyber-400" />
      </div>
    );
  }

  return (
    <div className="page-enter stagger space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/console" className="font-mono text-[12px] uppercase tracking-[0.22em] text-mist-500 transition-colors hover:text-cyber-300">
          ← 演练大厅 / mission brief
        </Link>
        <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-mist-600">
          SCN-{detail.scene.key.toUpperCase()} / {detail.manifest?.live?.semver ?? detail.scene.currentVersion ?? "v—"}
        </span>
      </div>

      <div className="grid items-end gap-6 border-b border-line pb-6 lg:grid-cols-[1.4fr_0.6fr]">
        <div className="animate-rise">
          <div className="flex items-center gap-3">
            <span className="h-px w-10 bg-cyber-400/70" />
            <span className="hud-kicker">operation brief / 场景任务简报</span>
          </div>
          <h1 className="title-gradient glitch-text mt-4 text-[clamp(2.2rem,4.2vw,3.7rem)] font-bold leading-[1.08] tracking-[0.02em]">
            {detail.scene.name}
          </h1>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Badge tone="cyan">{TYPE_LABELS[detail.scene.type] ?? detail.scene.type}</Badge>
            <Badge tone="jade">{domain.code} {domain.short}</Badge>
            <Badge tone="amber">{detail.scene.depth} {depth.label}</Badge>
            <Badge tone={startable ? "jade" : "amber"}>
              {sceneStatusLabels[detail.scene.status] ?? detail.scene.status}
              {startable ? "" : " · 不可开局"}
            </Badge>
            <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
              更新 {formatDateTime(detail.scene.updatedAt)}
            </span>
          </div>
          <p className="mt-4 max-w-4xl text-[13px] leading-8 text-mist-300">{detail.scene.summary}</p>
        </div>
        <div className="grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-4 lg:grid-cols-2">
          {[
            { label: "靶标", value: targets.length, unit: "NODES" },
            { label: "关卡", value: objectives.length, unit: "OBJ" },
            { label: "攻击阶段", value: stages.length, unit: "PHASE" },
            { label: "技能点", value: skillPoints.length, unit: "SKILL" },
          ].map((item) => (
            <div key={item.label} className="bg-[#0e0e11]/90 px-3 py-3">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-mist-600">{item.label}</p>
              <p className="mt-1.5 flex items-end gap-1">
                <span className="hud-readout text-2xl font-semibold text-mist-100">{item.value}</span>
                <span className="mb-1 font-mono text-[10px] text-cyber-400/50">{item.unit}</span>
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.45fr_0.85fr]">
        <div className="space-y-5">
          <Panel>
            <PanelHeader title="靶标拓扑" code="NODE MAP" description="节点为场景声明的靶标，连线对应参考攻击路径；靶标网段须被授权书覆盖。" />
            <div className="p-4">
              <Topology targets={targets} stages={stages} />
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {targets.map((target) => (
                  <div key={target.key} className="group border border-line bg-[#0e0e11]/80 px-3 py-2 transition-colors hover:border-line-strong">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs text-mist-200">{target.name}</span>
                      <span className="border border-cyber-400/25 bg-cyber-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-cyber-300/80">{target.channel}</span>
                    </div>
                    <p className="mt-1.5 font-mono text-[11px] text-mist-600">
                      {target.scheme}:{target.internalPort} · {target.network} · {target.healthcheck || "NO HC"}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="技能点与阶段" code="KILL CHAIN" description="关卡达成后按技能点覆盖计分；阶段点亮在工作台实时呈现。" />
            <div className="grid gap-4 p-5 lg:grid-cols-[0.9fr_1.1fr]">
              <div>
                <p className="hud-kicker text-cyber-400/45">skill points</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {skillPoints.map((skill) => (
                    <span key={skill} className="border border-cyber-400/30 bg-cyber-500/[0.08] px-2 py-1 font-mono text-[11px] text-cyber-300">
                      {skill}
                    </span>
                  ))}
                </div>
                <p className="hud-kicker mt-5 text-cyber-400/45">objectives</p>
                <ul className="mt-2 space-y-2">
                  {objectives.map((item, index) => (
                    <li key={item.key} className="group flex gap-3 border border-line bg-[#0e0e11]/80 px-3 py-2.5 transition-colors hover:border-line-strong">
                      <span className="font-mono text-[11px] text-cyber-400/50">{String(index + 1).padStart(2, "0")}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] text-mist-200">{item.name}</span>
                          <span className="hud-readout text-[13px] text-cyber-300">{item.points}<span className="ml-0.5 text-[10px] text-mist-600">PTS</span></span>
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-mist-600">
                          {item.key} · {item.skillPoints.join(" / ")}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="hud-kicker text-cyber-400/45">attack path</p>
                <ol className="mt-2 space-y-0">
                  {stages.map((stage, index) => (
                    <li key={`${stage.stage}-${index}`} className="relative flex gap-3 pb-4 last:pb-0">
                      {index < stages.length - 1 ? <span className="absolute left-[11px] top-6 h-full w-px bg-gradient-to-b from-cyber-400/35 to-line-strong" /> : null}
                      <span className="relative z-10 grid h-6 w-6 shrink-0 place-items-center border border-line-strong bg-[#0e0e11] font-mono text-[11px] text-cyber-300">
                        {index + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-mist-200">
                          {stage.stage} · {stage.technique}
                        </p>
                        <p className="mt-1 text-[12px] leading-8 text-mist-500">{stage.description}</p>
                        <p className="mt-1 font-mono text-[11px] text-cyber-400/50">target: {stage.target}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="修复验证" code="VERIFY" description="场景修复后需同时验证阻断效果、证据留存与回归可用性；下方为知识域基线，具体以场景自测项为准。" />
            <div className="grid gap-3 p-5 md:grid-cols-3">
              {[
                { title: "阻断验证", items: remediation.slice(0, 1) },
                { title: "证据留存", items: remediation.slice(1, 2) },
                { title: "回归验证", items: remediation.slice(2, 3) },
              ].map((group, index) => (
                <div key={group.title} className="border border-line bg-[#0e0e11]/80 p-3.5">
                  <div className="flex items-center justify-between">
                    <p className="text-[13px] font-medium text-mist-200">{group.title}</p>
                    <span className="font-mono text-[10px] text-cyber-400/45">V-0{index + 1}</span>
                  </div>
                  <p className="mt-2 text-[12px] leading-8 text-mist-500">{group.items[0] ?? "按场景自测项完成复核。"}</p>
                  <div className="tick-bar mt-3" />
                </div>
              ))}
            </div>
            <div className="border-t border-line px-5 py-4">
              <p className="hud-kicker text-cyber-400/45">verification checklist</p>
              <ul className="mt-2 grid gap-1.5 text-[12px] leading-8 text-mist-400 md:grid-cols-2">
                {objectives.map((item) => (
                  <li key={item.key} className="flex gap-2">
                    <span className="mt-1.5 h-1 w-1 shrink-0 bg-cyber-400 shadow-[0_0_6px_rgba(176,37,54,0.4)]" />
                    <span>复现「{item.name}」的路径已被阻断，且回归用例通过。</span>
                  </li>
                ))}
                <li className="flex gap-2">
                  <span className="mt-1.5 h-1 w-1 shrink-0 bg-cyber-400 shadow-[0_0_6px_rgba(176,37,54,0.4)]" />
                  <span>关键请求与告警可在日志中还原，时间线连续。</span>
                </li>
              </ul>
            </div>
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel>
            <PanelHeader title="知识域与深度" code="PROFILE" description="场景在 K1–K10 与 L1–L4 中的定位。" />
            <div className="space-y-3 p-5">
              <div className="relative overflow-hidden border border-line-strong bg-cyber-500/[0.05] px-4 py-3">
                <span className="absolute right-0 top-0 h-16 w-16 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.06),transparent_70%)]" />
                <div className="flex items-center justify-between">
                  <span className="hud-readout text-xl text-cyber-300">{domain.code}</span>
                  <span className="font-mono text-[12px] uppercase tracking-[0.12em] text-mist-400">{depth.label}</span>
                </div>
                <p className="mt-1 text-sm text-mist-100">{domain.name}</p>
                <p className="mt-1 text-[12px] leading-8 text-mist-500">{domain.scope}</p>
                <p className="mt-2 font-mono text-[11px] text-mist-600">
                  深度系数 ×{depth.coefficient.toFixed(1)} · {depth.hint}
                </p>
              </div>
              <DomainMatrix values={{ [domain.code]: 1 }} active={domain.code} compact />
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="授权与开局" code="ROE / GO" description="勾选确认后可签署并开局；服务端会再次校验全部条件。" />
            <div className="space-y-4 p-5">
              {!startable ? (
                <div className="border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[12px] leading-8 text-amber-400">
                  该场景当前状态为「{sceneStatusLabels[detail.scene.status] ?? detail.scene.status}」，尚未上架，不能开局。请先在靶场管理完成试跑与上架。
                </div>
              ) : targets.length === 0 ? (
                <div className="border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-[12px] leading-8 text-rose-400">
                  该场景未声明靶标，无法通过开局预检，授权书也不视为适用；请重新上传包含靶标的场景包。
                </div>
              ) : applicable.length > 0 ? (
                <Field label="适用授权书">
                  <Select value={selectedAuthz} onChange={(event) => setSelectedAuthz(event.target.value)}>
                    {applicable.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.code} · {item.title}（{item.effective ? "有效" : "已过期/未生效"}）
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <div className="border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[12px] leading-8 text-amber-400">
                  没有覆盖全部靶标网段的已签署授权书。请由演练负责人在授权书中声明 {targets.map((item) => item.network).join("、")}。
                </div>
              )}

              {authz ? (
                <div className="relative overflow-hidden border border-line-strong bg-[#0a0a0c]/80 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[12px] tracking-[0.1em] text-cyber-300">{authz.code}</span>
                    <Badge tone={authz.effective ? "jade" : "rose"}>{authz.effective ? "授权有效" : "不可用"}</Badge>
                  </div>
                  <dl className="mt-3 space-y-1.5 font-mono text-[11px] leading-8 text-mist-500">
                    <div className="flex justify-between gap-2"><dt>WINDOW</dt><dd className="text-right text-mist-300">{formatDateTime(authz.windowStart)} → {formatDateTime(authz.windowEnd)}</dd></div>
                    <div className="flex justify-between gap-2"><dt>CIDR</dt><dd className="text-mist-300">{authz.targetCidrs.join("、")}</dd></div>
                    <div className="flex justify-between gap-2"><dt>CREW</dt><dd className="text-right text-mist-300">{authz.participants.join("、")}</dd></div>
                    <div className="flex justify-between gap-2"><dt>SIGNER</dt><dd className="text-mist-300">{authz.signerName || "—"} · {authz.signerOrg || "—"}</dd></div>
                  </dl>
                  <ul className="mt-3 border-t border-line pt-2 text-[11px] leading-8 text-mist-600">
                    {authz.prohibitedActions.map((item) => <li key={item}>× {item}</li>)}
                  </ul>
                </div>
              ) : null}

              <Field label="演练">
                <Select value={exerciseId} onChange={(event) => setExerciseId(event.target.value)}>
                  <option value="">请选择进行中的演练</option>
                  {exercises.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.code} · {item.name}（{exerciseStatusLabels[item.status] ?? item.status}）
                    </option>
                  ))}
                </Select>
              </Field>

              {can("exercise:manage") && exercise && exercise.status !== "active" ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api.post(`/api/v1/exercises/${exercise.id}/activate`);
                      return "演练已激活";
                    })
                  }
                >
                  激活该演练
                </Button>
              ) : null}

              <label className="flex cursor-pointer items-start gap-2 border border-line bg-[#0a0a0c]/60 px-3 py-2.5 transition-colors hover:border-line-strong">
                <input
                  type="checkbox"
                  className="mt-0.5 h-3.5 w-3.5 accent-[#b02536]"
                  checked={acceptedScope}
                  onChange={(event) => setAcceptedScope(event.target.checked)}
                />
                <span className="text-[12px] leading-8 text-mist-400">
                  我已核对授权书的目标网段、时间窗与参与人，确认本次演练在授权范围内进行。
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 border border-line bg-[#0a0a0c]/60 px-3 py-2.5 transition-colors hover:border-line-strong">
                <input
                  type="checkbox"
                  className="mt-0.5 h-3.5 w-3.5 accent-[#b02536]"
                  checked={acceptedRules}
                  onChange={(event) => setAcceptedRules(event.target.checked)}
                />
                <span className="text-[12px] leading-8 text-mist-400">
                  我承诺遵守禁止行为清单，不使用破坏性载荷，不将凭据用于演练之外用途。
                </span>
              </label>

              <div className="space-y-2">
                {can("instance:create") ? (
                  <Button className="h-12 w-full" disabled={busy || !canStart} onClick={start}>
                    签署确认并开局 →
                  </Button>
                ) : (
                  <Link
                    to="/console"
                    className="flex h-10 items-center justify-center border border-line-strong text-xs text-mist-300 transition-colors hover:text-cyber-300"
                  >
                    当前角色为只读，返回演练大厅
                  </Link>
                )}
                {can("authz:sign") ? (
                  <Button
                    variant="ghost"
                    className="w-full"
                    size="sm"
                    onClick={() => {
                      setSignOpen(true);
                      setSignerName(user?.displayName ?? "");
                    }}
                  >
                    签署或补签授权书
                  </Button>
                ) : null}
                <p className="text-center font-mono text-[11px] leading-8 text-mist-600">
                  开局动作写入审计；授权到期后实例强制销毁。
                </p>
              </div>
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="版本与合规" code="INTEGRITY" description="场景包内容哈希与场景侧合规声明。" />
            <div className="space-y-3 p-5 font-mono text-[11px] leading-8 text-mist-500">
              <div className="flex justify-between gap-3">
                <span>线上版本</span>
                <span className="text-cyber-300">{detail.manifest?.live?.semver ?? "—"}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span>包哈希</span>
                <span className="truncate text-mist-400">{detail.manifest?.live?.sha256?.slice(0, 20) ?? "—"}…</span>
              </div>
              <div className="border-t border-line pt-3">
                <p className="text-mist-300">{manifest?.compliance.dataPolicy}</p>
                <p className="mt-1">{manifest?.compliance.networkPolicy}</p>
              </div>
            </div>
          </Panel>
        </div>
      </div>

      {signOpen ? (
        <Modal
          title="签署授权书"
          description="签署人须已获得授权方书面授权；签署后内容哈希固化，不可篡改。"
          onClose={() => setSignOpen(false)}
          dirty={signerName.trim().length > 0 || signerOrg !== "浩宇软件 安全部"}
          confirmMessage="签署信息尚未提交，关闭后将丢失，确定关闭？"
        >
          {signable.length === 0 ? (
            <Empty title="暂无可签署的授权书" description="请先在演练大厅创建授权书草稿，再由负责人签署。" />
          ) : (
            <div className="space-y-3">
              <Field label="待签署草稿">
                <Select value={signDraftId} onChange={(event) => setSignDraftId(event.target.value)}>
                  {signable.map((item) => (
                    <option key={item.id} value={item.id}>{item.code} · {item.title}</option>
                  ))}
                </Select>
              </Field>
              <Field label="签署人姓名">
                <Input value={signerName} onChange={(event) => setSignerName(event.target.value)} />
              </Field>
              <Field label="所属单位">
                <Input value={signerOrg} onChange={(event) => setSignerOrg(event.target.value)} />
              </Field>
              <Button
                className="w-full"
                disabled={busy || !signDraftId || !signerName.trim() || !signerOrg.trim()}
                onClick={() =>
                  run(async () => {
                    const draft = signable.find((item) => item.id === signDraftId) ?? signable[0];
                    if (!draft) return;
                    await api.post(`/api/v1/authorizations/${draft.id}/sign`, {
                      signerName: signerName.trim(),
                      signerOrg: signerOrg.trim(),
                      confirmed: true,
                    });
                    setSignOpen(false);
                    return "授权书已签署";
                  })
                }
              >
                确认已获授权并签署
              </Button>
              <p className="text-[12px] leading-8 text-mist-600">草稿状态的授权书才能签署；已签署授权书不可重复签署。</p>
            </div>
          )}
        </Modal>
      ) : null}

      <div className={cn("flex flex-wrap items-center gap-2 border-t border-line pt-4 font-mono text-[12px] text-mist-600", !can("instance:create") && "opacity-80")}>
        <span>K1–K10 / L1–L4</span>
        <span className="text-line-strong">·</span>
        <span>{DOMAINS.length} 个知识域矩阵</span>
        <span className="text-line-strong">·</span>
        <span>授权即边界</span>
      </div>
    </div>
  );
}
