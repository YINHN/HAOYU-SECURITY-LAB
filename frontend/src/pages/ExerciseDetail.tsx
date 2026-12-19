import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Badge, Button, Empty, ErrorNote, Panel, PanelHeader, Stat } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import {
  authorizationStatusLabels,
  exerciseStatusLabels,
  formatDateTime,
  instanceStatusLabels,
  statusTone,
} from "../lib/format";
import type { Authorization, Exercise, Instance, SceneRow } from "../lib/types";

type DetailPayload = {
  exercise: Exercise;
  authorization?: Authorization;
};

const TYPE_LABELS: Record<string, string> = {
  REPRO: "漏洞复现",
  CHAIN: "攻击链",
  IR: "应急响应",
};

export default function ExerciseDetailPage() {
  const { id = "" } = useParams();
  const { can, user } = useAuth();
  const navigate = useNavigate();
  const [exercise, setExercise] = useState<Exercise | null>(null);
  const [authorization, setAuthorization] = useState<Authorization | null>(null);
  const [instances, setInstances] = useState<Instance[]>([]);
  const [scenes, setScenes] = useState<SceneRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  // 全局成功 / 失败统一走顶部 toast；字段级问题仍留在表单内。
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
    setError(null);
    try {
      const [detail, instanceData, sceneData] = await Promise.all([
        api.get<DetailPayload>(`/api/v1/exercises/${id}`),
        api.get<{ instances: Instance[] }>(`/api/v1/instances?exerciseId=${encodeURIComponent(id)}`),
        api.get<{ scenes: SceneRow[] }>("/api/v1/scenes"),
      ]);
      setExercise(detail.exercise);
      setAuthorization(detail.authorization ?? null);
      setInstances(instanceData.instances ?? []);
      setScenes(sceneData.scenes ?? []);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const scene = useMemo(
    () => (exercise?.sceneKey ? scenes.find((item) => item.key === exercise.sceneKey) ?? null : null),
    [exercise, scenes],
  );

  const visibleInstances = useMemo(
    () => (can("score:read:all") ? instances : instances.filter((item) => item.ownerId === user?.id)),
    [can, instances, user],
  );

  async function activate() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api.post<{ exercise: Exercise }>(`/api/v1/exercises/${id}/activate`);
      setExercise(data.exercise);
      setNotice("演练已激活，可以开局");
      await load();
    } catch (activateError) {
      setError(errorMessage(activateError));
    } finally {
      setBusy(false);
    }
  }

  async function launch() {
    if (!exercise) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await api.post<{ instance: Instance }>("/api/v1/instances", {
        exerciseId: exercise.id,
        sceneKey: exercise.sceneKey,
      });
      navigate(`/workbench/${data.instance.id}`);
    } catch (launchError) {
      setError(errorMessage(launchError));
    } finally {
      setBusy(false);
    }
  }

  if (!exercise && error) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-8">
        <Link to="/console" className="font-mono text-[11px] uppercase tracking-[0.2em] text-mist-600 hover:text-cyber-300">
          ← 返回演练大厅
        </Link>
        <ErrorNote>{error}</ErrorNote>
      </div>
    );
  }

  if (!exercise) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-line-strong border-t-cyber-400" />
      </div>
    );
  }

  return (
    <div className="page-enter stagger space-y-5">
      <header className="border-b border-line pb-5">
        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] uppercase tracking-[0.2em] text-mist-600">
          <Link to="/console" className="transition-colors hover:text-cyber-300">← 返回演练大厅</Link>
          <span className="h-3 w-px bg-line-strong" />
          <span>exercise detail / 演练详情</span>
        </div>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="title-gradient text-[clamp(1.8rem,3.2vw,2.6rem)] font-bold tracking-[0.02em]">{exercise.name}</h1>
            <p className="mt-1.5 font-mono text-[12px] tracking-[0.08em] text-mist-600">
              {exercise.code} · {exercise.sceneKey || "未绑定场景"} · {exercise.authorizationId.slice(0, 8)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={statusTone(exercise.status)}>{exerciseStatusLabels[exercise.status] ?? exercise.status}</Badge>
            {can("exercise:manage") && (exercise.status === "draft" || exercise.status === "ready") ? (
              <Button size="sm" disabled={busy} onClick={activate}>激活演练</Button>
            ) : null}
            {can("instance:create") && exercise.status === "active" && exercise.sceneKey ? (
              <Button size="sm" variant="ghost" disabled={busy} onClick={launch}>立即开局</Button>
            ) : null}
          </div>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="演练状态" value={exerciseStatusLabels[exercise.status] ?? exercise.status} hint={exercise.code} />
        <Stat label="可见实例" value={visibleInstances.length} hint={`全部 ${exercise.instanceCount ?? instances.length}`} tone="jade" />
        <Stat label="参与人" value={authorization?.participants.length ?? 0} hint="含创建人" />
        <Stat label="场景深度" value={scene?.depth ?? "—"} hint={scene?.name ?? "未绑定场景"} />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Panel>
          <PanelHeader title="演练信息" description="时间窗、场景绑定与授权边界共同决定实例能否创建。" />
          <dl className="grid gap-3 p-5 sm:grid-cols-2">
            {[
              ["开始时间", formatDateTime(exercise.startAt)],
              ["结束时间", formatDateTime(exercise.endAt)],
              ["绑定场景", scene?.name ?? exercise.sceneKey ?? "—"],
              ["场景类型", scene ? `${TYPE_LABELS[scene.type] ?? scene.type} · ${scene.depth}` : "—"],
            ].map(([label, value]) => (
              <div key={label} className="border border-line bg-[#101013]/50 p-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">{label}</dt>
                <dd className="mt-1 text-[13px] leading-7 text-mist-300">{value}</dd>
              </div>
            ))}
            {scene ? (
              <div className="sm:col-span-2 border border-line bg-[#101013]/50 p-3">
                <dt className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">场景说明</dt>
                <dd className="mt-1 text-[13px] leading-7 text-mist-400">{scene.summary || "—"}</dd>
                <Link to={`/scenes/${scene.key}`} className="mt-2 inline-block text-[12px] text-cyber-400 hover:text-cyber-300">
                  查看靶标拓扑与技能点 →
                </Link>
              </div>
            ) : null}
          </dl>
        </Panel>

        <Panel>
          <PanelHeader
            title="授权书"
            description="授权书由创建流程同步生成并签署，到期自动失效且不可续期。"
            actions={authorization ? <Badge tone={statusTone(authorization.status)}>{authorizationStatusLabels[authorization.status] ?? authorization.status}</Badge> : null}
          />
          <div className="space-y-3 p-5">
            {authorization ? (
              <>
                <div>
                  <p className="text-[13.5px] text-mist-100">{authorization.title}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-mist-600">{authorization.code}</p>
                </div>
                <dl className="space-y-2 text-[12.5px]">
                  {[
                    ["时间窗", `${formatDateTime(authorization.windowStart)} → ${formatDateTime(authorization.windowEnd)}`],
                    ["目标网段", authorization.targetCidrs.join(", ")],
                    ["参与人", authorization.participants.join(", ") || "—"],
                    ["签署人", authorization.signerName ? `${authorization.signerName} · ${authorization.signerOrg ?? ""}` : "未签署"],
                    ["当前可用", authorization.effective ? "是" : "否"],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-4 border-b border-line/60 pb-2 last:border-0">
                      <dt className="shrink-0 text-mist-600">{label}</dt>
                      <dd className="text-right text-mist-300">{value}</dd>
                    </div>
                  ))}
                </dl>
                {authorization.prohibitedActions.length ? (
                  <ul className="space-y-1 border-t border-line pt-3">
                    {authorization.prohibitedActions.map((action) => (
                      <li key={action} className="flex gap-2 text-[12px] leading-6 text-mist-500">
                        <span className="mt-2.5 h-1 w-1 shrink-0 bg-cyber-400/70" />
                        {action}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            ) : (
              <Empty title="暂无授权书信息" description="当前角色无权查看授权书，或演练授权记录缺失。" />
            )}
          </div>
        </Panel>
      </div>

      <Panel>
        <PanelHeader
          title="演练实例"
          description="实例按授权边界创建，到期或演练结束后自动销毁；复盘入口按权限展示。"
          actions={<Button size="sm" variant="ghost" onClick={load}>刷新</Button>}
        />
        {visibleInstances.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-[#0f0f12]/80 font-mono text-[11px] uppercase tracking-[0.16em] text-mist-600">
                  <th className="px-5 py-2.5 font-normal">实例</th>
                  <th className="px-4 py-2.5 font-normal">靶标</th>
                  <th className="px-4 py-2.5 font-normal">状态</th>
                  <th className="px-4 py-2.5 font-normal">所属人</th>
                  <th className="px-4 py-2.5 font-normal">到期</th>
                  <th className="px-5 py-2.5 text-right font-normal">操作</th>
                </tr>
              </thead>
              <tbody>
                {visibleInstances.map((item) => (
                  <tr key={item.id} className="border-b border-line last:border-0">
                    <td className="px-5 py-3 font-mono text-[11px] text-mist-400">{item.id.slice(0, 8)}</td>
                    <td className="px-4 py-3 text-[12.5px] text-mist-300">{item.targetKey}</td>
                    <td className="px-4 py-3">
                      <Badge tone={statusTone(item.status)}>{instanceStatusLabels[item.status] ?? item.status}</Badge>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-mist-500">{item.ownerId?.slice(0, 12) ?? "—"}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-mist-500">{formatDateTime(item.expiresAt)}</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center justify-end gap-3">
                        {can("terminal:attach") && item.status === "running" ? (
                          <Link to={`/workbench/${item.id}`} className="text-[12px] text-mist-400 hover:text-cyber-300">
                            工作台
                          </Link>
                        ) : null}
                        {can("score:read:self") || can("score:read:all") ? (
                          <Link to={`/review/${item.id}`} className="text-[12px] text-cyber-400 hover:text-cyber-300">
                            复盘
                          </Link>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-5">
            <Empty title="暂无实例" description={can("instance:create") && exercise.status === "active" ? "点击「立即开局」创建实例并进入工作台。" : "演练激活后，参与人可在演练大厅选择该演练开局。"} />
          </div>
        )}
      </Panel>

      <p className="font-mono text-[10.5px] uppercase tracking-[0.2em] text-mist-600">
        exercise {exercise.id} · scene {exercise.sceneKey || "unbound"} · authorization {authorization?.code ?? "hidden"}
      </p>
    </div>
  );
}
