import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorMessage, uploadForm } from "../lib/api";
import { useToast } from "../lib/toast";
import { formatDateTime } from "../lib/format";
import type {
  TargetImage,
  TargetImageBuildJob,
  TargetImageImport,
  TargetImageList,
  TargetImageStatus,
  TargetImageSummary,
} from "../lib/types";
import { Badge, Button, Empty, ErrorNote, Modal, Panel, PanelHeader, Select, Stat, cn } from "./ui";

// 靶标镜像管理：全局镜像注册表 + 缺失镜像构建任务 + 离线镜像包导入。
// 契约：
//   GET  /api/v1/target-images?sceneKey&status → { images, total, summary }
//   POST /api/v1/target-images/build { sceneKeys?, imageIds? } → { job }
//   GET  /api/v1/target-images/jobs/{id} → { job }
//   POST /api/v1/target-images/import（multipart 字段 package）→ { import }

type Tone = "cyan" | "jade" | "amber" | "rose" | "neutral";

const statusLabels: Record<TargetImageStatus, string> = {
  ready: "已就绪",
  missing: "缺失",
  building: "构建中",
  failed: "失败",
};

const statusTones: Record<TargetImageStatus, Tone> = {
  ready: "jade",
  missing: "rose",
  building: "cyan",
  failed: "amber",
};

const jobLabels: Record<TargetImageBuildJob["status"], string> = {
  queued: "排队中",
  running: "构建中",
  succeeded: "已完成",
  failed: "失败",
};

const jobTones: Record<TargetImageBuildJob["status"], Tone> = {
  queued: "cyan",
  running: "cyan",
  succeeded: "jade",
  failed: "rose",
};

const isBuildable = (status: TargetImageStatus) => status === "missing" || status === "failed";
const isActiveJob = (job: TargetImageBuildJob | null) =>
  Boolean(job && (job.status === "queued" || job.status === "running"));

function formatBytes(bytes: number): string {
  if (!bytes) return "—";
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

function formatElapsed(ms: number): string {
  if (!ms) return "0.0s";
  return `${(ms / 1000).toFixed(1)}s`;
}

const emptySummary: TargetImageSummary = { ready: 0, missing: 0, building: 0, failed: 0 };

export function TargetImagesPanel({
  focusSceneKey,
  onImagesChange,
}: {
  focusSceneKey?: string;
  onImagesChange?: (images: TargetImage[]) => void;
}) {
  const toast = useToast();
  const [images, setImages] = useState<TargetImage[]>([]);
  const [summary, setSummary] = useState<TargetImageSummary>(emptySummary);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sceneFilter, setSceneFilter] = useState(focusSceneKey || "all");
  const [statusFilter, setStatusFilter] = useState<TargetImageStatus | "all">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const [buildOpen, setBuildOpen] = useState(false);
  const [buildSubmitting, setBuildSubmitting] = useState(false);
  const [job, setJob] = useState<TargetImageBuildJob | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importProgress, setImportProgress] = useState(0);
  const [importBusy, setImportBusy] = useState(false);
  const [importResult, setImportResult] = useState<TargetImageImport | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const load = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) setLoading(true);
      try {
        const data = await api.get<TargetImageList>("/api/v1/target-images");
        const list = data.images ?? [];
        setImages(list);
        setSummary(data.summary ?? emptySummary);
        setError(null);
        onImagesChange?.(list);
      } catch (loadError) {
        setError(errorMessage(loadError));
      } finally {
        setLoading(false);
      }
    },
    [onImagesChange],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // 深链带入的场景：切换目标场景时同步筛选，并清空旧选择避免误构建。
  useEffect(() => {
    if (!focusSceneKey) return;
    setSceneFilter(focusSceneKey);
    setSelected(new Set());
  }, [focusSceneKey]);

  // 构建任务轮询：1s 一次推进进度，完成后刷新列表并解除重复提交限制。
  useEffect(() => {
    if (!job || !isActiveJob(job) || pollError) return;
    const timer = window.setInterval(async () => {
      try {
        const data = await api.get<{ job: TargetImageBuildJob }>(
          `/api/v1/target-images/jobs/${encodeURIComponent(job.id)}`,
        );
        setJob(data.job);
        if (data.job.status === "succeeded") {
          toast.success(data.job.message ?? "镜像构建完成");
          await load({ silent: true });
        } else if (data.job.status === "failed") {
          toast.error(data.job.message ?? "镜像构建失败");
          await load({ silent: true });
        }
      } catch (pollFailure) {
        setPollError(errorMessage(pollFailure));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [job, load, pollError, toast]);

  const buildable = useMemo(() => images.filter((item) => isBuildable(item.status)), [images]);
  const activeJob = isActiveJob(job);
  const busyBuild = activeJob || buildSubmitting || Boolean(pollError);

  const sceneGroups = useMemo(() => {
    const map = new Map<
      string,
      { key: string; name: string; version: string; ready: number; missing: number; building: number; failed: number; buildableIds: string[] }
    >();
    images.forEach((image) => {
      const group =
        map.get(image.sceneKey) ??
        {
          key: image.sceneKey,
          name: image.sceneName,
          version: image.sceneVersion,
          ready: 0,
          missing: 0,
          building: 0,
          failed: 0,
          buildableIds: [] as string[],
        };
      group[image.status] += 1;
      if (isBuildable(image.status)) group.buildableIds.push(image.id);
      map.set(image.sceneKey, group);
    });
    return [...map.values()].sort((left, right) => left.name.localeCompare(right.name, "zh-CN"));
  }, [images]);

  const visible = useMemo(
    () =>
      images.filter(
        (image) =>
          (sceneFilter === "all" || image.sceneKey === sceneFilter) &&
          (statusFilter === "all" || image.status === statusFilter),
      ),
    [images, sceneFilter, statusFilter],
  );

  const selectedImages = useMemo(() => images.filter((image) => selected.has(image.id)), [images, selected]);
  const selectedScenes = useMemo(() => [...new Set(selectedImages.map((image) => image.sceneKey))], [selectedImages]);

  function toggleImage(image: TargetImage) {
    if (!isBuildable(image.status) || busyBuild) return;
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(image.id)) next.delete(image.id);
      else next.add(image.id);
      return next;
    });
  }

  function toggleScene(sceneKey: string) {
    if (busyBuild) return;
    const ids = images
      .filter((image) => image.sceneKey === sceneKey && isBuildable(image.status))
      .map((image) => image.id);
    if (ids.length === 0) return;
    setSelected((previous) => {
      const next = new Set(previous);
      const allSelected = ids.every((id) => next.has(id));
      ids.forEach((id) => (allSelected ? next.delete(id) : next.add(id)));
      return next;
    });
  }

  function selectAllBuildable() {
    if (busyBuild) return;
    setSelected(new Set(buildable.map((image) => image.id)));
  }

  async function submitBuild() {
    if (selectedImages.length === 0 || busyBuild) return;
    setBuildSubmitting(true);
    try {
      const data = await api.post<{ job: TargetImageBuildJob }>("/api/v1/target-images/build", {
        imageIds: selectedImages.map((image) => image.id),
        sceneKeys: selectedScenes,
      });
      setJob(data.job);
      setPollError(null);
      setBuildOpen(false);
      setSelected(new Set());
      toast.success(`构建任务已提交：${data.job.imageIds.length} 个镜像`);
      await load({ silent: true });
    } catch (submitError) {
      toast.error(errorMessage(submitError));
    } finally {
      setBuildSubmitting(false);
    }
  }

  async function submitImport() {
    if (!importFile || importBusy) return;
    setImportBusy(true);
    setImportProgress(0);
    setImportResult(null);
    setImportError(null);
    try {
      const form = new FormData();
      form.append("package", importFile);
      const data = await uploadForm<{ import: TargetImageImport }>(
        "/api/v1/target-images/import",
        form,
        setImportProgress,
      );
      setImportResult(data.import);
      toast.success(data.import.message || "镜像导入完成");
      await load({ silent: true });
    } catch (uploadError) {
      setImportError(errorMessage(uploadError));
    } finally {
      setImportBusy(false);
    }
  }

  function closeImport() {
    if (importBusy) return;
    setImportOpen(false);
    setImportFile(null);
    setImportProgress(0);
    setImportResult(null);
    setImportError(null);
  }

  return (
    <div className="space-y-4">
      <Panel>
        <PanelHeader
          title="靶标镜像"
          description="按场景核对靶标镜像的就绪情况；缺失或失败的镜像可批量构建，也可导入离线镜像包。"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" disabled={loading} onClick={() => void load()}>
                {loading ? "加载中…" : "刷新"}
              </Button>
              <Button
                size="sm"
                disabled={busyBuild || buildable.length === 0}
                title={activeJob ? "构建任务进行中，完成前不可重复提交" : undefined}
                onClick={() => {
                  if (selectedImages.length === 0) {
                    toast.error("请先勾选场景或单个镜像");
                    return;
                  }
                  setBuildOpen(true);
                }}
              >
                {activeJob ? "构建中…" : "构建缺失镜像"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={importBusy}
                onClick={() => {
                  setImportOpen(true);
                  setImportFile(null);
                  setImportProgress(0);
                  setImportResult(null);
                  setImportError(null);
                }}
              >
                导入镜像
              </Button>
            </div>
          }
        />

        {job ? (
          <div className="space-y-3 border-b border-line bg-[#101013]/60 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="hud-kicker">build job</span>
                <Badge tone={jobTones[job.status]}>{jobLabels[job.status]}</Badge>
                <span className="font-mono text-[11px] text-mist-500">{job.id}</span>
                <span className="font-mono text-[11px] text-mist-600">
                  {job.imageIds.length} 个镜像 · {job.sceneKeys.length} 个场景
                </span>
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px] text-mist-500">
                <span>进度 {job.progress}%</span>
                <span>耗时 {formatElapsed(job.elapsedMs)}</span>
                <span>提交 {formatDateTime(job.submittedAt)}</span>
                {!activeJob ? (
                  <button
                    className="text-mist-500 transition-colors hover:text-mist-100"
                    onClick={() => {
                      setJob(null);
                      setPollError(null);
                    }}
                  >
                    关闭
                  </button>
                ) : null}
              </div>
            </div>
            <div className="h-1.5 w-full bg-ink-800">
              <div
                className={cn(
                  "h-full transition-all duration-500",
                  job.status === "failed" ? "bg-rose-400" : job.status === "succeeded" ? "bg-jade-400" : "bg-cyber-400",
                )}
                style={{ width: `${job.progress}%` }}
              />
            </div>
            {job.message ? (
              <p className={cn("font-mono text-[11px]", job.status === "failed" ? "text-rose-400" : "text-mist-500")}>
                {job.message}
              </p>
            ) : null}
            {job.logs.length > 0 ? (
              <pre className="max-h-32 overflow-auto border border-line bg-[#0b0b0d] px-3 py-2 font-mono text-[11px] leading-6 text-mist-400">
                {job.logs.slice(-6).join("\n")}
              </pre>
            ) : null}
            {pollError ? (
              <ErrorNote>构建任务查询失败：{pollError}</ErrorNote>
            ) : null}
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-3 border-b border-line p-5 lg:grid-cols-4">
          <Stat label="已就绪" value={summary.ready} hint="可直接开局" tone="jade" />
          <Stat label="缺失" value={summary.missing} hint="本地运行时未找到镜像" tone="rose" />
          <Stat label="构建中" value={summary.building} hint="等待构建任务完成" tone="cyan" />
          <Stat label="失败" value={summary.failed} hint="需重新构建或导入" tone="amber" />
        </div>

        <div className="flex flex-wrap items-end gap-3 border-b border-line px-5 py-3">
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">场景</span>
            <Select
              value={sceneFilter}
              onChange={(event) => setSceneFilter(event.target.value)}
              className="h-9 w-[240px] text-[13px]"
            >
              <option value="all">全部场景</option>
              {sceneGroups.map((group) => (
                <option key={group.key} value={group.key}>
                  {group.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">状态</span>
            <Select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as TargetImageStatus | "all")}
              className="h-9 w-[160px] text-[13px]"
            >
              <option value="all">全部状态</option>
              {(Object.keys(statusLabels) as TargetImageStatus[]).map((status) => (
                <option key={status} value={status}>
                  {statusLabels[status]}
                </option>
              ))}
            </Select>
          </label>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] text-mist-600">
              共 {visible.length} 个 · 已选 {selectedImages.length} 个
            </span>
            <Button size="sm" variant="ghost" disabled={busyBuild || buildable.length === 0} onClick={selectAllBuildable}>
              全选缺失 / 失败
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={selectedImages.length === 0}
              onClick={() => setSelected(new Set())}
            >
              清空选择
            </Button>
          </div>
        </div>

        <div className="border-b border-line px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="hud-kicker">按场景选择</p>
            <span className="font-mono text-[10px] text-mist-600">勾选场景即选中该场景下全部缺失或失败的镜像</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {sceneGroups.map((group) => {
              const allSelected = group.buildableIds.length > 0 && group.buildableIds.every((id) => selected.has(id));
              return (
                <label
                  key={group.key}
                  className={cn(
                    "flex items-center gap-2 border px-2.5 py-1.5 text-[12px] transition-colors",
                    group.buildableIds.length === 0
                      ? "cursor-default border-line bg-[#0f0f12]/60 text-mist-600"
                      : busyBuild
                        ? "cursor-not-allowed border-line text-mist-500"
                        : "cursor-pointer border-line-strong text-mist-300 hover:border-cyber-400/45 hover:text-mist-100",
                    allSelected ? "border-cyber-400/50 bg-cyber-500/10 text-cyber-300" : "",
                  )}
                >
                  <input
                    type="checkbox"
                    className="accent-cyber-400"
                    checked={allSelected}
                    disabled={group.buildableIds.length === 0 || busyBuild}
                    onChange={() => toggleScene(group.key)}
                  />
                  <span>{group.name}</span>
                  <span className="font-mono text-[10px] text-mist-600">
                    {group.buildableIds.length === 0
                      ? "全部就绪"
                      : `缺失 ${group.missing} / 失败 ${group.failed}`}
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        {error ? (
          <div className="border-b border-line px-5 py-3">
            <ErrorNote>靶标镜像接口不可用：{error}</ErrorNote>
          </div>
        ) : null}

        {visible.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-[#0f0f12]/80 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
                  <th className="w-10 px-5 py-2.5 font-normal">选择</th>
                  <th className="px-4 py-2.5 font-normal">镜像名</th>
                  <th className="px-4 py-2.5 font-normal">固定标签</th>
                  <th className="px-4 py-2.5 font-normal">状态</th>
                  <th className="px-4 py-2.5 font-normal">大小</th>
                  <th className="px-4 py-2.5 font-normal">镜像 ID</th>
                  <th className="px-5 py-2.5 font-normal">所属场景版本</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((image) => {
                  const buildableRow = isBuildable(image.status);
                  return (
                    <tr key={image.id} className="border-b border-line last:border-0 hover:bg-[#101013]/60">
                      <td className="px-5 py-3">
                        <input
                          type="checkbox"
                          className="accent-cyber-400"
                          checked={selected.has(image.id)}
                          disabled={!buildableRow || busyBuild}
                          title={buildableRow ? "选中后加入构建任务" : "已就绪或构建中的镜像无需构建"}
                          onChange={() => toggleImage(image)}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-[12px] text-mist-100">{image.image}</p>
                        <p className="mt-0.5 text-[11px] text-mist-600">
                          {image.targetName} · <span className="font-mono">{image.targetKey}</span>
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-[11px] text-mist-300">{image.tag}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-mist-600">{image.reference}</p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1">
                          <Badge tone={statusTones[image.status]}>{statusLabels[image.status]}</Badge>
                          <span className="max-w-[240px] font-mono text-[10px] leading-5 text-mist-600">
                            {image.message || "—"}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-mist-400">{formatBytes(image.sizeBytes)}</td>
                      <td className="px-4 py-3">
                        {image.imageId ? (
                          <span className="font-mono text-[11px] text-mist-400" title={image.imageId}>
                            {image.imageId.slice(0, 19)}…
                          </span>
                        ) : (
                          <span className="font-mono text-[11px] text-mist-600">—</span>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        <p className="text-[12.5px] text-mist-300">{image.sceneName}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-mist-600">
                          {image.sceneKey} · v{image.sceneVersion}
                        </p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-5">
            <Empty
              title={loading ? "正在读取靶标镜像…" : "没有匹配的靶标镜像"}
              description={loading ? undefined : "调整场景或状态筛选；新场景上架后镜像会自动登记在这里。"}
            />
          </div>
        )}
      </Panel>

      <p className="font-mono text-[11px] leading-7 tracking-wide text-mist-600">
        构建任务通过 GET /api/v1/target-images/jobs/{"{id}"} 轮询进度与日志；同一时间仅允许一个活动任务，构建中禁用重复提交。
        导入使用 POST /api/v1/target-images/import（multipart 字段 package，支持 .tar / .tar.gz / .tgz）。
      </p>

      {buildOpen ? (
        <Modal
          title="构建缺失镜像"
          description="按场景或镜像提交构建任务；构建中不可重复提交，任务进度与日志在镜像页实时展示。"
          onClose={() => setBuildOpen(false)}
          width="max-w-2xl"
        >
          <div className="space-y-3">
            <div className="border border-line bg-[#101013]/70 px-3 py-2.5 font-mono text-[11px] leading-6 text-mist-500">
              已选 {selectedImages.length} 个镜像 · 覆盖 {selectedScenes.length} 个场景
              <br />
              {selectedScenes.map((key) => sceneGroups.find((group) => group.key === key)?.name ?? key).join("、")}
            </div>
            <div className="max-h-56 space-y-1 overflow-y-auto border border-line bg-[#0f0f12]/60 p-2">
              {selectedImages.map((image) => (
                <div key={image.id} className="flex items-center justify-between gap-3 px-2 py-1 font-mono text-[11px]">
                  <span className="truncate text-mist-300">{image.reference}</span>
                  <Badge tone={statusTones[image.status]}>{statusLabels[image.status]}</Badge>
                </div>
              ))}
            </div>
            {activeJob ? (
              <p className="border border-amber-400/40 bg-amber-400/[0.07] px-3 py-2 text-[12px] leading-6 text-amber-400">
                任务 {job?.id} 仍在进行中，完成前不能提交新的构建。
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={buildSubmitting || activeJob || selectedImages.length === 0} onClick={submitBuild}>
                {buildSubmitting ? "提交中…" : "提交构建"}
              </Button>
              <Button variant="ghost" disabled={buildSubmitting} onClick={() => setBuildOpen(false)}>
                取消
              </Button>
              <span className="font-mono text-[11px] text-mist-600">提交后自动跳转到任务进度与日志。</span>
            </div>
          </div>
        </Modal>
      ) : null}

      {importOpen ? (
        <Modal
          title="导入镜像"
          description="上传离线镜像包（.tar / .tar.gz / .tgz），导入完成后自动刷新镜像列表。"
          onClose={closeImport}
          width="max-w-xl"
        >
          <div className="space-y-3">
            <label
              className={cn(
                "flex h-11 cursor-pointer items-center justify-center border border-dashed px-4 font-mono text-[12px] uppercase tracking-[0.12em] transition-colors",
                importBusy
                  ? "cursor-not-allowed border-line text-mist-600"
                  : "border-line-strong text-mist-300 hover:border-cyber-400/45 hover:text-mist-100",
              )}
            >
              {importFile ? `已选择 ${importFile.name}` : "选择镜像包"}
              <input
                type="file"
                accept=".tar,.tar.gz,.tgz"
                className="hidden"
                disabled={importBusy}
                onChange={(event) => {
                  const next = event.target.files?.[0] ?? null;
                  event.target.value = "";
                  if (!next) return;
                  if (!/\.(tar|tar\.gz|tgz)$/i.test(next.name)) {
                    setImportError("镜像包需为 .tar、.tar.gz 或 .tgz");
                    setImportFile(null);
                    return;
                  }
                  setImportFile(next);
                  setImportError(null);
                  setImportResult(null);
                  setImportProgress(0);
                }}
              />
            </label>

            {importFile ? (
              <div className="flex items-center justify-between border border-line bg-[#101013]/70 px-3 py-2 font-mono text-[11px] text-mist-500">
                <span className="truncate">{importFile.name}</span>
                <span>{(importFile.size / 1024 / 1024).toFixed(2)} MB</span>
              </div>
            ) : null}

            {importBusy || importProgress > 0 ? (
              <div className="space-y-1.5">
                <div className="h-1.5 w-full bg-ink-800">
                  <div
                    className="h-full bg-cyber-400 transition-all duration-300"
                    style={{ width: `${importProgress}%` }}
                  />
                </div>
                <p className="text-right font-mono text-[11px] text-mist-500">{importProgress}%</p>
              </div>
            ) : null}

            {importError ? <ErrorNote>{importError}</ErrorNote> : null}

            {importResult ? (
              <div className="space-y-1.5 border border-jade-400/30 bg-jade-400/[0.06] px-3 py-2.5">
                <p className="font-mono text-[11px] text-jade-400">{importResult.message || "导入完成"}</p>
                <p className="font-mono text-[11px] leading-6 text-mist-400">
                  导入 {importResult.imported} 个 · 跳过 {importResult.skipped} 个 · {(importResult.sizeBytes / 1024 / 1024).toFixed(2)} MB
                </p>
                <p className="break-all font-mono text-[10px] text-mist-600">sha256 {importResult.sha256}</p>
                {importResult.images.length > 0 ? (
                  <p className="break-all font-mono text-[10px] leading-5 text-mist-600">
                    {importResult.images.join("、")}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={!importFile || importBusy} onClick={submitImport}>
                {importBusy ? `导入中 ${importProgress}%` : importResult ? "重新导入" : "开始导入"}
              </Button>
              <Button variant="ghost" disabled={importBusy} onClick={closeImport}>
                {importResult ? "完成" : "取消"}
              </Button>
              <span className="font-mono text-[11px] text-mist-600">
                mock 适配层按文件名匹配靶标：&lt;sceneKey&gt;.tar.gz 或 &lt;sceneKey&gt;-&lt;targetKey&gt;.tar.gz
              </span>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
