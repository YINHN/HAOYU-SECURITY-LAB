import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Empty, Field, Input, Modal, Panel, PanelHeader, Select, Stat, StatusDot, cn } from "../components/ui";
import { SceneUpload } from "../components/SceneUpload";
import { api, errorMessage } from "../lib/api";
import { useToast } from "../lib/toast";
import { exerciseStatusLabels, formatDateTime, instanceStatusLabels, sceneStatusLabels, statusTone } from "../lib/format";
import type { Exercise, Instance, SceneDetail, SceneRow, SceneTargetBuild } from "../lib/types";

type VersionRow = {
  id: string;
  semver: string;
  state: string;
  grayPercent: number;
  sha256: string;
  size: number;
  uploadedAt: string;
  publishedAt?: string | null;
};

type PreflightCheck = { key: string; label: string; passed: boolean; detail: string };
type Preflight = { passed: boolean; checks: PreflightCheck[]; targets: string[] };

type VersionAction = "trial" | "gray" | "publish" | "deprecate" | "rollback";

const versionActionLabels: Record<VersionAction, string> = {
  trial: "试跑",
  gray: "灰度",
  publish: "上架",
  deprecate: "下线",
  rollback: "回滚上架",
};

const versionActionHints: Record<VersionAction, string> = {
  trial: "在沙箱中试跑该版本，不接流量，用于确认靶标可用。",
  gray: "按比例把新版本放量给稳定分桶用户，命中实例立即生效。",
  publish: "原子切换线上流量到该版本，上架过程零停机。",
  deprecate: "把该版本从线上摘除，历史评分与归档不受影响。",
  rollback: "把曾上架且已下线的版本重新切回线上，用于故障回退。",
};

const tabLabels = [
  { key: "scenes" as const, label: "场景与版本", code: "SCENES" },
  { key: "targets" as const, label: "靶标镜像", code: "TARGETS" },
  { key: "instances" as const, label: "实例", code: "INSTANCES" },
];

const targetBuildTone: Record<SceneTargetBuild["status"], "jade" | "cyan" | "amber" | "rose"> = {
  built: "jade",
  building: "cyan",
  pending: "amber",
  failed: "rose",
};

const targetBuildLabels: Record<SceneTargetBuild["status"], string> = {
  built: "已构建",
  building: "构建中",
  pending: "待构建",
  failed: "构建失败",
};

export default function RangePage() {
  const [tab, setTab] = useState<"scenes" | "targets" | "instances">("scenes");
  const [scenes, setScenes] = useState<SceneRow[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [instances, setInstances] = useState<Instance[]>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [detail, setDetail] = useState<SceneDetail | null>(null);
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [targetBuilds, setTargetBuilds] = useState<SceneTargetBuild[]>([]);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [targetsError, setTargetsError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const [versionAction, setVersionAction] = useState<{ version: VersionRow; action: VersionAction } | null>(null);
  const [grayPercent, setGrayPercent] = useState(20);
  const [offlineTarget, setOfflineTarget] = useState<SceneRow | null>(null);

  const [launchOpen, setLaunchOpen] = useState(false);
  const [launchExercise, setLaunchExercise] = useState("");
  const [launchScene, setLaunchScene] = useState("");
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [preflightBusy, setPreflightBusy] = useState(false);

  const [instanceAction, setInstanceAction] = useState<{ instance: Instance; action: "stop" | "restart" | "destroy" } | null>(null);
  const [destroyReason, setDestroyReason] = useState("管理员销毁实例");

  const loadScenes = useCallback(async () => {
    try {
      const data = await api.get<{ scenes: SceneRow[] }>("/api/v1/scenes");
      const list = data.scenes ?? [];
      setScenes(list);
      setSelectedKey((previous) => previous || list[0]?.key || "");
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

  const loadExercises = useCallback(async () => {
    try {
      const data = await api.get<{ exercises: Exercise[] }>("/api/v1/exercises");
      setExercises(data.exercises ?? []);
      setLaunchExercise((previous) => previous || data.exercises?.find((item) => item.status === "active")?.id || data.exercises?.[0]?.id || "");
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, []);

  const loadDetail = useCallback(async (key: string) => {
    try {
      const data = await api.get<SceneDetail>(`/api/v1/scenes/${encodeURIComponent(key)}`);
      setDetail(data);
      setVersions((data.versions ?? []) as VersionRow[]);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, []);

  // 靶标构建状态来自独立接口；接口不可用时表格回退到 manifest 声明并标注待查询。
  const loadTargets = useCallback(async (key: string) => {
    setTargetsLoading(true);
    setTargetsError(null);
    try {
      const data = await api.get<{ targets: SceneTargetBuild[] }>(
        `/api/v1/scenes/targets?sceneKey=${encodeURIComponent(key)}`,
      );
      setTargetBuilds(data.targets ?? []);
    } catch (loadError) {
      setTargetBuilds([]);
      setTargetsError(errorMessage(loadError));
    } finally {
      setTargetsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "targets" && selectedKey) loadTargets(selectedKey);
  }, [tab, selectedKey, loadTargets]);

  useEffect(() => {
    loadScenes();
    loadInstances();
    loadExercises();
  }, [loadScenes, loadInstances, loadExercises]);

  useEffect(() => {
    if (selectedKey) loadDetail(selectedKey);
  }, [selectedKey, loadDetail]);

  // 全局提示固定顶部居中，避免长页面把错误提示留在首屏之外。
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

  const scene = useMemo(() => scenes.find((item) => item.key === selectedKey) ?? null, [scenes, selectedKey]);
  const manifest = detail?.manifest ?? scene?.manifest ?? null;
  const targets = manifest?.targets ?? [];
  const objectives = manifest?.objectives ?? [];
  const sceneLaunchable = Boolean(scene && targets.length > 0 && ["published", "gray"].includes(scene.status));

  const stats = useMemo(
    () => ({
      scenes: scenes.length,
      published: scenes.filter((item) => item.status === "published").length,
      running: instances.filter((item) => item.status === "running").length,
      instances: instances.length,
    }),
    [scenes, instances],
  );

  const validationChecks = useMemo(
    () => [
      { label: "场景清单可解析", passed: Boolean(manifest), detail: manifest ? manifest.name : "未获取到 manifest" },
      { label: "靶标已声明", passed: targets.length > 0, detail: `${targets.length} 个靶标` },
      { label: "关卡已声明", passed: objectives.length > 0, detail: `${objectives.length} 个关卡` },
      {
        label: "线上版本存在",
        passed: Boolean(scene?.liveSemver || scene?.graySemver),
        detail: scene?.liveSemver ? `live v${scene.liveSemver}` : scene?.graySemver ? `gray v${scene.graySemver}` : "仅上传，未上架",
      },
      {
        label: "包校验和可用",
        passed: versions.length > 0 && versions.every((item) => (item.sha256 ?? "").length === 64),
        detail: versions.length > 0 ? `${versions.length} 个版本记录` : "暂无版本记录",
      },
    ],
    [manifest, targets.length, objectives.length, scene, versions],
  );

  const validationPassed = validationChecks.every((item) => item.passed);

  async function run(action: () => Promise<string>): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await action();
      setNotice(message);
      await Promise.all([loadScenes(), loadInstances(), selectedKey ? loadDetail(selectedKey) : Promise.resolve()]);
      return true;
    } catch (actionError) {
      setError(errorMessage(actionError));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function applyVersionAction() {
    if (!versionAction) return;
    const { version, action } = versionAction;
    const ok = await run(async () => {
      if (action === "gray") {
        await api.post(`/api/v1/scenes/versions/${version.id}/gray`, { percent: grayPercent });
        return `v${version.semver} 已灰度 ${grayPercent}%`;
      }
      await api.post(`/api/v1/scenes/versions/${version.id}/${action}`);
      return `v${version.semver} ${versionActionLabels[action]}完成`;
    });
    if (ok) setVersionAction(null);
  }

  async function applyOffline() {
    if (!offlineTarget) return;
    const target = offlineTarget;
    const ok = await run(async () => {
      await api.post(`/api/v1/scenes/${target.key}/offline`);
      return `场景 ${target.name} 已下架，新实例不再可选`;
    });
    if (ok) setOfflineTarget(null);
  }

  async function loadPreflight() {
    if (!launchExercise || !launchScene) return;
    setPreflightBusy(true);
    setError(null);
    try {
      const data = await api.get<{ preflight: Preflight }>(
        `/api/v1/exercises/${launchExercise}/preflight?sceneKey=${encodeURIComponent(launchScene)}`,
      );
      setPreflight(data.preflight);
    } catch (preflightError) {
      setError(errorMessage(preflightError));
    } finally {
      setPreflightBusy(false);
    }
  }

  async function createInstance() {
    const ok = await run(async () => {
      const data = await api.post<{ instance: Instance }>("/api/v1/instances", {
        exerciseId: launchExercise,
        sceneKey: launchScene,
      });
      return `实例已创建：${data.instance.id.slice(0, 8)}（${instanceStatusLabels[data.instance.status] ?? data.instance.status}）`;
    });
    if (ok) {
      setLaunchOpen(false);
      setPreflight(null);
    }
  }

  async function applyInstanceAction() {
    if (!instanceAction) return;
    const { instance, action } = instanceAction;
    const ok = await run(async () => {
      if (action === "stop") {
        await api.post(`/api/v1/instances/${instance.id}/stop`);
        return `实例 ${instance.id.slice(0, 8)} 已停止，容器保留`;
      }
      if (action === "restart") {
        if (instance.status === "running") await api.post(`/api/v1/instances/${instance.id}/stop`);
        await api.post(`/api/v1/instances/${instance.id}/start`);
        return `实例 ${instance.id.slice(0, 8)} 已重启`;
      }
      await api.post(`/api/v1/instances/${instance.id}/destroy`, { reason: destroyReason || "管理员销毁实例" });
      return `实例 ${instance.id.slice(0, 8)} 已销毁`;
    });
    if (ok) setInstanceAction(null);
  }

  function sceneName(key: string) {
    return scenes.find((item) => item.key === key)?.name ?? key;
  }

  function exerciseLabel(id: string) {
    const exercise = exercises.find((item) => item.id === id);
    return exercise ? `${exercise.code} · ${exercise.name}` : id.slice(0, 8);
  }

  return (
    <div className="page-enter stagger space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="animate-rise">
          <div className="flex items-center gap-3">
            <span className="h-px w-10 bg-cyber-400/70" />
            <p className="hud-kicker">range operations / 靶场管理</p>
          </div>
          <h1 className="title-gradient mt-3 text-[clamp(1.8rem,3.2vw,2.6rem)] font-bold tracking-[0.02em]">靶场管理</h1>
          <p className="mt-1.5 font-mono text-[12px] tracking-[0.08em] text-mist-600">
            场景包、靶标镜像与实例全部在界面完成；写操作需二次确认，结果实时回显
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await Promise.all([loadScenes(), loadInstances(), loadExercises()]);
                return "数据已刷新";
              })
            }
          >
            刷新
          </Button>
          <SceneUpload
            label="上传场景包"
            disabled={busy}
            className="h-10"
            onUploaded={async (message) => {
              await run(async () => message);
              if (selectedKey) await loadTargets(selectedKey);
            }}
          />
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="场景总数" value={stats.scenes} hint="注册表全部场景" />
        <Stat label="已上架" value={stats.published} hint="可直接开局" tone="jade" />
        <Stat label="运行中实例" value={stats.running} hint="实时状态" tone="amber" />
        <Stat label="实例总数" value={stats.instances} hint="含已停止与已销毁" />
      </div>

      <div className="flex flex-wrap gap-1.5">
        {tabLabels.map((item) => (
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
            <span className="ml-2 text-[10px] text-mist-600">{item.code}</span>
          </button>
        ))}
      </div>

      {tab === "scenes" ? (
        <div className="grid gap-4 lg:grid-cols-[0.85fr_1.15fr]">
          <Panel>
            <PanelHeader title="场景注册表" description="选择场景查看版本与校验结果；状态来自场景注册表。" />
            <div className="max-h-[560px] divide-y divide-line overflow-y-auto">
              {scenes.map((item) => (
                <button
                  key={item.key}
                  onClick={() => setSelectedKey(item.key)}
                  className={cn(
                    "flex w-full flex-col gap-2 px-5 py-4 text-left transition-colors",
                    selectedKey === item.key ? "bg-cyber-500/5 shadow-[inset_2px_0_0_0_var(--color-cyber-400)]" : "hover:bg-ink-800/60",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-mist-100">{item.name}</span>
                    <Badge tone={statusTone(item.status)}>{sceneStatusLabels[item.status] ?? item.status}</Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-mist-600">
                    <span>{item.key}</span>
                    <span>· {item.knowledgeDomain} / {item.depth}</span>
                    {item.liveSemver ? <span className="text-jade-400">live {item.liveSemver}</span> : null}
                    {item.graySemver ? <span className="text-cyber-300">gray {item.graySemver} ({item.grayPercent}%)</span> : null}
                  </div>
                </button>
              ))}
              {scenes.length === 0 ? (
                <div className="p-5">
                  <Empty title="暂无场景" description="上传 .hyslpkg 场景包后，这里会出现场景与版本记录。" />
                </div>
              ) : null}
            </div>
          </Panel>

          <div className="space-y-4">
            <Panel>
              <PanelHeader
                title={scene ? scene.name : "场景详情"}
                description={scene ? `${scene.key} · ${scene.type} / ${scene.knowledgeDomain} / ${scene.depth}` : "从左侧选择场景"}
                actions={
                  scene ? (
                    <Button size="sm" variant="danger" disabled={busy} onClick={() => setOfflineTarget(scene)}>
                      下架场景
                    </Button>
                  ) : null
                }
              />
              {scene ? (
                <div className="space-y-4 p-5">
                  <div className="grid gap-2 sm:grid-cols-3">
                    <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
                      <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">场景状态</p>
                      <p className="mt-1.5 text-[13px] text-mist-200">{sceneStatusLabels[scene.status] ?? scene.status}</p>
                    </div>
                    <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
                      <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">靶标 / 关卡</p>
                      <p className="mt-1.5 font-mono text-[13px] text-mist-200">{targets.length} / {objectives.length}</p>
                    </div>
                    <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
                      <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">可开局</p>
                      <p className={cn("mt-1.5 text-[13px]", sceneLaunchable ? "text-jade-400" : "text-rose-400")}>
                        {sceneLaunchable ? "是" : "否"}
                      </p>
                    </div>
                  </div>

                  <div className="border border-line bg-[#0f0f12]/60 p-3">
                    <div className="flex items-center justify-between">
                      <p className="hud-kicker">package validation</p>
                      <span className={cn("font-mono text-[11px]", validationPassed ? "text-jade-400" : "text-rose-400")}>
                        {validationPassed ? "校验通过" : "存在待处理项"}
                      </span>
                    </div>
                    <div className="mt-2 space-y-1.5">
                      {validationChecks.map((check) => (
                        <div key={check.label} className="flex items-start gap-2 text-[12.5px] leading-6">
                          <StatusDot tone={check.passed ? "jade" : "rose"} />
                          <span className="text-mist-300">{check.label}</span>
                          <span className="ml-auto text-right font-mono text-[11px] text-mist-600">{check.detail}</span>
                        </div>
                      ))}
                    </div>
                    <p className="mt-2 border-t border-line pt-2 font-mono text-[10px] leading-6 tracking-wide text-mist-600">
                      上传时由服务端解析 scene.yaml、计算 sha256 并写入版本记录；此处为复核结果。
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-5">
                  <Empty title="未选择场景" description="在左侧注册表中选择一个场景查看校验与版本。" />
                </div>
              )}
            </Panel>

            <Panel>
              <PanelHeader title="版本记录" description="试跑、灰度、上架、下线与回滚；灰度按稳定分桶生效。" />
              <div className="divide-y divide-line">
                {versions.map((version) => (
                  <div key={version.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm text-mist-100">v{version.semver}</span>
                        <Badge tone={statusTone(version.state)}>{sceneStatusLabels[version.state] ?? version.state}</Badge>
                        {version.grayPercent > 0 ? (
                          <span className="font-mono text-[11px] text-cyber-300">{version.grayPercent}% 灰度</span>
                        ) : null}
                      </div>
                      <p className="mt-1 truncate font-mono text-[11px] text-mist-600">
                        {version.id.slice(0, 24)} · sha256 {version.sha256.slice(0, 12)}… · {(version.size / 1024).toFixed(1)} KiB
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] text-mist-600">
                        上传 {formatDateTime(version.uploadedAt)}
                        {version.publishedAt ? ` · 发布 ${formatDateTime(version.publishedAt)}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || !["uploaded", "trial"].includes(version.state)}
                        onClick={() => setVersionAction({ version, action: "trial" })}
                      >
                        试跑
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || !["uploaded", "trial", "gray"].includes(version.state)}
                        onClick={() => {
                          setGrayPercent(version.grayPercent || 20);
                          setVersionAction({ version, action: "gray" });
                        }}
                      >
                        灰度
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy || !["uploaded", "trial", "gray"].includes(version.state)}
                        onClick={() => setVersionAction({ version, action: "publish" })}
                      >
                        上架
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || version.state !== "deprecated" || !version.publishedAt}
                        title={version.state === "deprecated" && !version.publishedAt ? "该版本未上架过，不能回滚" : undefined}
                        onClick={() => setVersionAction({ version, action: "rollback" })}
                      >
                        回滚
                      </Button>
                      {version.state === "published" || version.state === "gray" ? (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busy}
                          onClick={() => setVersionAction({ version, action: "deprecate" })}
                        >
                          下线
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))}
                {versions.length === 0 ? (
                  <div className="p-5">
                    <Empty title="暂无版本记录" description="上传场景包后会自动生成首个版本记录。" />
                  </div>
                ) : null}
              </div>
            </Panel>
          </div>
        </div>
      ) : null}

      {tab === "targets" ? (
        <div className="space-y-4">
          <Panel>
            <PanelHeader
              title="靶标镜像与构建状态"
              description="构建状态来自靶标构建接口；可开局需同时满足已上架与靶标声明完整。"
              actions={
                <div className="flex items-center gap-2">
                  <Select value={selectedKey} onChange={(event) => setSelectedKey(event.target.value)} className="w-[240px]">
                    {scenes.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.name}
                      </option>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={targetsLoading || !selectedKey}
                    onClick={() => selectedKey && loadTargets(selectedKey)}
                  >
                    {targetsLoading ? "查询中…" : "刷新"}
                  </Button>
                </div>
              }
            />
            <div className="grid gap-3 border-b border-line p-5 sm:grid-cols-3">
              <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">场景状态</p>
                <p className="mt-1.5 text-[13px] text-mist-200">{scene ? sceneStatusLabels[scene.status] ?? scene.status : "—"}</p>
              </div>
              <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">靶标构建</p>
                <p className="mt-1.5 font-mono text-[13px] text-mist-200">
                  {targetBuilds.filter((item) => item.status === "built").length} / {targets.length || targetBuilds.length}
                </p>
              </div>
              <div className="border border-line bg-[#101013]/70 px-3 py-2.5">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">可开局</p>
                <p className={cn("mt-1.5 text-[13px]", sceneLaunchable ? "text-jade-400" : "text-rose-400")}>
                  {sceneLaunchable ? "可开局" : "不可开局"}
                </p>
              </div>
            </div>

            {targetsError ? (
              <p className="border-b border-line px-5 py-2.5 text-[12px] leading-6 text-rose-400">
                构建状态接口不可用：{targetsError}；下表按场景清单展示，构建状态待查询。
              </p>
            ) : null}

            {targets.length > 0 || targetBuilds.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-line bg-[#0f0f12]/80 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
                      <th className="px-5 py-2.5 font-normal">靶标</th>
                      <th className="px-4 py-2.5 font-normal">镜像</th>
                      <th className="px-4 py-2.5 font-normal">访问方式</th>
                      <th className="px-4 py-2.5 font-normal">网段</th>
                      <th className="px-4 py-2.5 font-normal">通道</th>
                      <th className="px-5 py-2.5 text-right font-normal">构建状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {targets.map((target) => {
                      const build = targetBuilds.find((item) => item.key === target.key) ?? null;
                      return (
                        <tr key={target.key} className="border-b border-line last:border-0 hover:bg-[#101013]/60">
                          <td className="px-5 py-3">
                            <p className="text-[13px] text-mist-100">{target.name}</p>
                            <p className="mt-0.5 font-mono text-[11px] text-mist-600">{target.key}</p>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-mist-400">{target.image}</td>
                          <td className="px-4 py-3 font-mono text-[11px] text-mist-400">
                            {target.scheme}://{target.key}:{target.internalPort}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-mist-400">{target.network}</td>
                          <td className="px-4 py-3 font-mono text-[11px] text-mist-400">{target.channel}</td>
                          <td className="px-5 py-3 text-right">
                            {build ? (
                              <div className="flex flex-col items-end gap-1">
                                <Badge tone={targetBuildTone[build.status]}>{targetBuildLabels[build.status]}</Badge>
                                <span className="font-mono text-[10px] text-mist-600">{build.build.message}</span>
                              </div>
                            ) : (
                              <Badge tone="neutral">待查询</Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {targets.length === 0
                      ? targetBuilds.map((build) => (
                          <tr key={build.key} className="border-b border-line last:border-0 hover:bg-[#101013]/60">
                            <td className="px-5 py-3">
                              <p className="text-[13px] text-mist-100">{build.name}</p>
                              <p className="mt-0.5 font-mono text-[11px] text-mist-600">{build.key}</p>
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-mist-400">{build.image}</td>
                            <td className="px-4 py-3 font-mono text-[11px] text-mist-600">—</td>
                            <td className="px-4 py-3 font-mono text-[11px] text-mist-600">—</td>
                            <td className="px-4 py-3 font-mono text-[11px] text-mist-600">—</td>
                            <td className="px-5 py-3 text-right">
                              <div className="flex flex-col items-end gap-1">
                                <Badge tone={targetBuildTone[build.status]}>{targetBuildLabels[build.status]}</Badge>
                                <span className="font-mono text-[10px] text-mist-600">{build.build.message}</span>
                              </div>
                            </td>
                          </tr>
                        ))
                      : null}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-5">
                <Empty
                  title={targetsLoading ? "正在查询构建状态…" : "该场景未声明靶标"}
                  description={targetsLoading ? undefined : "检查 scene.yaml 的 targets 段，重新打包上传后再试。"}
                />
              </div>
            )}
          </Panel>
          <p className="font-mono text-[11px] leading-7 tracking-wide text-mist-600">
            构建状态说明：GET /api/v1/scenes/targets?sceneKey=… 返回每个靶标的构建状态与最近变更；mock
            适配层按场景状态推导，接入真实构建系统后无需改动页面。
          </p>
        </div>
      ) : null}

      {tab === "instances" ? (
        <Panel>
          <PanelHeader
            title="实例"
            description="直接看到实例所属演练、场景与状态；开局、停止、重启与销毁都在这里完成。"
            actions={
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  setLaunchOpen(true);
                  setLaunchScene(scenes.find((item) => item.status === "published")?.key ?? scenes[0]?.key ?? "");
                  setPreflight(null);
                }}
              >
                开局实例
              </Button>
            }
          />
          {instances.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-[#0f0f12]/80 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
                    <th className="px-5 py-2.5 font-normal">实例</th>
                    <th className="px-4 py-2.5 font-normal">所属演练</th>
                    <th className="px-4 py-2.5 font-normal">场景</th>
                    <th className="px-4 py-2.5 font-normal">状态</th>
                    <th className="px-4 py-2.5 font-normal">到期</th>
                    <th className="px-5 py-2.5 text-right font-normal">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {instances.map((instance) => (
                    <tr key={instance.id} className="border-b border-line last:border-0 hover:bg-[#101013]/60">
                      <td className="px-5 py-3">
                        <p className="font-mono text-[12px] text-mist-200">{instance.id.slice(0, 8)}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-mist-600">owner {(instance.ownerId ?? "—").replace(/^user-/, "").slice(0, 12)}</p>
                      </td>
                      <td className="px-4 py-3 text-[12.5px] text-mist-300">{exerciseLabel(instance.exerciseId)}</td>
                      <td className="px-4 py-3">
                        <p className="text-[12.5px] text-mist-300">{sceneName(instance.sceneKey)}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-mist-600">{instance.sceneKey}</p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={statusTone(instance.status)}>{instanceStatusLabels[instance.status] ?? instance.status}</Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-mist-500">{formatDateTime(instance.expiresAt)}</td>
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy || !["running", "stopped"].includes(instance.status)}
                            onClick={() => setInstanceAction({ instance, action: "stop" })}
                          >
                            停止
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy || !["running", "stopped"].includes(instance.status)}
                            onClick={() => setInstanceAction({ instance, action: "restart" })}
                          >
                            重启
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={busy || instance.status === "destroyed"}
                            onClick={() => {
                              setDestroyReason("管理员销毁实例");
                              setInstanceAction({ instance, action: "destroy" });
                            }}
                          >
                            销毁
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-5">
              <Empty title="暂无实例" description="点击右上角开局实例，选择已激活演练与已上架场景。" />
            </div>
          )}
        </Panel>
      ) : null}

      <div className="hud-panel p-5">
        <p className="hud-kicker">api coverage / 接口清单</p>
        <h2 className="mt-2 text-sm font-semibold tracking-wide text-mist-100">已用接口与缺口</h2>
        <div className="mt-3 grid gap-2 lg:grid-cols-2">
          {[
            ["场景列表与详情", "GET /api/v1/scenes、GET /api/v1/scenes/{key}", "已有"],
            ["上传与校验", "POST /api/v1/scenes/packages（multipart）", "已有"],
            ["场景包只校验", "POST /api/v1/scenes/packages/validate（multipart）", "已有"],
            ["版本生命周期", "POST /api/v1/scenes/versions/{id}/(trial|gray|publish|deprecate|rollback)", "已有"],
            ["场景下架", "POST /api/v1/scenes/{key}/offline", "已有"],
            ["实例与开局", "GET/POST /api/v1/instances、POST /{id}/(stop|start|destroy)", "已有"],
            ["靶标构建状态", "GET /api/v1/scenes/targets?sceneKey=", "已有"],
            ["实例参与人明细", "GET /api/v1/instances/{id}/participants", "已有"],
            ["操作回放", "GET /api/v1/instances/{id}/recording", "已有"],
            ["归档检索与导出", "GET /api/v1/archives、GET /{archiveNo}/export、POST /export", "已有"],
          ].map(([name, apiPath, status]) => (
            <div key={name} className="flex items-start justify-between gap-3 border border-line bg-[#101013]/60 px-3 py-2">
              <div className="min-w-0">
                <p className="text-[12.5px] text-mist-200">{name}</p>
                <p className="mt-0.5 truncate font-mono text-[10px] text-mist-600">{apiPath}</p>
              </div>
              <Badge tone="jade">{status}</Badge>
            </div>
          ))}
        </div>
        <p className="mt-3 font-mono text-[10px] leading-6 tracking-wide text-mist-600">
          以上接口在 mock 适配层已按契约提供；后端就绪后按同一路径替换即可。新增权限点 recording:read 与 archive:read
          需后端权限矩阵同步。
        </p>
      </div>

      {versionAction ? (
        <Modal
          title={`${versionActionLabels[versionAction.action]} · v${versionAction.version.semver}`}
          description={versionActionHints[versionAction.action]}
          onClose={() => setVersionAction(null)}
          width="max-w-md"
          dirty={versionAction.action === "gray" && grayPercent !== (versionAction.version.grayPercent || 20)}
          confirmMessage="灰度比例尚未提交，关闭后将丢失，确定关闭？"
        >
          <div className="space-y-3">
            {versionAction.action === "gray" ? (
              <Field label="灰度比例" hint="0–100，按稳定分桶生效；新实例命中新版本立即生效。">
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={grayPercent}
                  onChange={(event) => setGrayPercent(Math.max(0, Math.min(100, Number(event.target.value))))}
                />
              </Field>
            ) : null}
            <div className="border border-line bg-[#101013]/70 px-3 py-2 font-mono text-[11px] text-mist-500">
              场景 {scene?.key ?? "—"} · 版本 v{versionAction.version.semver}（{sceneStatusLabels[versionAction.version.state] ?? versionAction.version.state}）
            </div>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={applyVersionAction}>
                {busy ? "执行中…" : `确认${versionActionLabels[versionAction.action]}`}
              </Button>
              <Button variant="ghost" onClick={() => setVersionAction(null)}>
                取消
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}

      {offlineTarget ? (
        <Modal
          title={`下架场景 · ${offlineTarget.name}`}
          description="下架后新实例不再可选，已运行实例不受影响；历史评分与归档保留。"
          onClose={() => setOfflineTarget(null)}
          width="max-w-md"
        >
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={busy} onClick={applyOffline}>
              {busy ? "处理中…" : "确认下架"}
            </Button>
            <Button variant="ghost" onClick={() => setOfflineTarget(null)}>
              取消
            </Button>
          </div>
        </Modal>
      ) : null}

      {launchOpen ? (
        <Modal
          title="开局实例"
          description="选择已激活演练与已上架场景；开局前校验授权书、场景与目标网段。"
          onClose={() => {
            setLaunchOpen(false);
            setPreflight(null);
          }}
          width="max-w-lg"
        >
          <div className="space-y-3">
            <Field label="演练">
              <Select value={launchExercise} onChange={(event) => { setLaunchExercise(event.target.value); setPreflight(null); }}>
                <option value="">请选择演练</option>
                {exercises.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.code} · {item.name}（{exerciseStatusLabels[item.status] ?? item.status}）
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="场景">
              <Select value={launchScene} onChange={(event) => { setLaunchScene(event.target.value); setPreflight(null); }}>
                <option value="">请选择场景</option>
                {scenes.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.name}（{sceneStatusLabels[item.status] ?? item.status}）
                  </option>
                ))}
              </Select>
            </Field>

            {preflight ? (
              <div className="space-y-1.5 border border-line bg-[#101013]/60 p-3">
                {preflight.checks.map((check) => (
                  <div key={check.key} className="flex items-start gap-2 text-[12px] leading-6">
                    <StatusDot tone={check.passed ? "jade" : "rose"} />
                    <span className="text-mist-300">{check.label}</span>
                    <span className="ml-auto truncate text-right font-mono text-[10px] text-mist-600">{check.detail}</span>
                  </div>
                ))}
                <p className={cn("border-t border-line pt-2 font-mono text-[11px]", preflight.passed ? "text-jade-400" : "text-rose-400")}>
                  {preflight.passed ? "全部合规检查通过" : "存在阻断项，服务端将拒绝开局"}
                </p>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button
                variant="ghost"
                disabled={preflightBusy || !launchExercise || !launchScene}
                onClick={loadPreflight}
              >
                {preflightBusy ? "校验中…" : "开局前校验"}
              </Button>
              <Button disabled={busy || !preflight?.passed} onClick={createInstance}>
                {busy ? "创建中…" : "确认开局"}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setLaunchOpen(false);
                  setPreflight(null);
                }}
              >
                取消
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}

      {instanceAction ? (
        <Modal
          title={
            instanceAction.action === "stop"
              ? `停止实例 · ${instanceAction.instance.id.slice(0, 8)}`
              : instanceAction.action === "restart"
                ? `重启实例 · ${instanceAction.instance.id.slice(0, 8)}`
                : `销毁实例 · ${instanceAction.instance.id.slice(0, 8)}`
          }
          description={
            instanceAction.action === "stop"
              ? "停止后容器保留，可再次启动；评分与过程记录不变。"
              : instanceAction.action === "restart"
                ? instanceAction.instance.status === "running"
                  ? "将先停止再启动该实例，访问地址与过程时间线保留。"
                  : "该实例已停止，将直接启动。"
                : "销毁后容器与访问入口不可恢复，评分与审计记录保留。"
          }
          onClose={() => setInstanceAction(null)}
          width="max-w-md"
          dirty={instanceAction.action === "destroy" && destroyReason !== "管理员销毁实例"}
          confirmMessage="销毁原因尚未提交，关闭后将丢失，确定关闭？"
        >
          <div className="space-y-3">
            <div className="border border-line bg-[#101013]/70 px-3 py-2 text-[12px] text-mist-400">
              演练：{exerciseLabel(instanceAction.instance.exerciseId)}
              <br />
              场景：{sceneName(instanceAction.instance.sceneKey)}
            </div>
            {instanceAction.action === "destroy" ? (
              <Field label="销毁原因" hint="写入审计日志，便于事后追溯。">
                <Input value={destroyReason} onChange={(event) => setDestroyReason(event.target.value)} />
              </Field>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                variant={instanceAction.action === "destroy" ? "danger" : "primary"}
                disabled={busy || (instanceAction.action === "destroy" && !destroyReason.trim())}
                onClick={applyInstanceAction}
              >
                {busy ? "执行中…" : instanceAction.action === "stop" ? "确认停止" : instanceAction.action === "restart" ? "确认重启" : "确认销毁"}
              </Button>
              <Button variant="ghost" onClick={() => setInstanceAction(null)}>
                取消
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
