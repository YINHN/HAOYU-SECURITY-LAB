import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Empty, Field, Input, Panel, PanelHeader, Select, Stat, cn } from "../components/ui";
import { api, downloadFile, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDateTime } from "../lib/format";
import { useToast } from "../lib/toast";
import type { ArchiveBundle, ArchiveEntry, ArchiveFile, ArchivePage, SceneRow } from "../lib/types";

// 归档检索：按时间范围、场景、参与人与归档编号筛选；支持分页、单条 HTML/PDF 下载与批量 zip 导出。
// 契约：GET /api/v1/archives?from&to&sceneKey&participant&archiveNo&page&pageSize
//      GET /api/v1/archives/{archiveNo}/export?format=html|pdf
//      POST /api/v1/archives/export { archiveNos }
const PAGE_SIZE = 10;

type FilterState = {
  from: string;
  to: string;
  sceneKey: string;
  participant: string;
  archiveNo: string;
};

const emptyFilters: FilterState = { from: "", to: "", sceneKey: "", participant: "", archiveNo: "" };

export default function ArchivesPage() {
  const { user } = useAuth();
  const [filters, setFilters] = useState<FilterState>(emptyFilters);
  const [applied, setApplied] = useState<FilterState>(emptyFilters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ArchivePage | null>(null);
  const [scenes, setScenes] = useState<SceneRow[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (applied.from) params.set("from", applied.from);
      if (applied.to) params.set("to", applied.to);
      if (applied.sceneKey) params.set("sceneKey", applied.sceneKey);
      if (applied.participant.trim()) params.set("participant", applied.participant.trim());
      if (applied.archiveNo.trim()) params.set("archiveNo", applied.archiveNo.trim());
      params.set("page", String(page));
      params.set("pageSize", String(PAGE_SIZE));
      const result = await api.get<ArchivePage>(`/api/v1/archives?${params.toString()}`);
      setData(result);
      if (result.page !== page) setPage(result.page);
    } catch (loadError) {
      setError(errorMessage(loadError));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [applied, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    api
      .get<{ scenes: SceneRow[] }>("/api/v1/scenes")
      .then((result) => setScenes(result.scenes ?? []))
      .catch(() => undefined);
  }, []);

  // 检索与导出结果统一用顶部 toast，列表滚动到底部也能看到。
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

  const items = data?.items ?? [];
  const totalPages = data?.totalPages ?? 1;
  const pageSelected = items.length > 0 && items.every((item) => selected.includes(item.archiveNo));
  const pageNumbers = useMemo(() => {
    const numbers: number[] = [];
    const start = Math.max(1, Math.min(page - 2, totalPages - 4));
    for (let index = start; index < start + 5 && index <= totalPages; index += 1) numbers.push(index);
    return numbers;
  }, [page, totalPages]);

  function submitFilters() {
    setSelected([]);
    setPage(1);
    setApplied(filters);
  }

  function resetFilters() {
    setFilters(emptyFilters);
    setApplied(emptyFilters);
    setSelected([]);
    setPage(1);
  }

  function toggle(archiveNo: string) {
    setSelected((current) =>
      current.includes(archiveNo) ? current.filter((item) => item !== archiveNo) : [...current, archiveNo],
    );
  }

  function togglePage() {
    if (pageSelected) {
      setSelected((current) => current.filter((item) => !items.some((row) => row.archiveNo === item)));
    } else {
      setSelected((current) => [...new Set([...current, ...items.map((item) => item.archiveNo)])]);
    }
  }

  async function downloadOne(entry: ArchiveEntry, format: "html" | "pdf") {
    setDownloading(`${entry.archiveNo}:${format}`);
    setError(null);
    setNotice(null);
    try {
      const result = await api.get<{ export: ArchiveFile }>(
        `/api/v1/archives/${encodeURIComponent(entry.archiveNo)}/export?format=${format}`,
      );
      await downloadFile(result.export.downloadUrl, result.export.filename);
      setNotice(`归档 ${entry.archiveNo} 的 ${format.toUpperCase()} 已开始下载`);
    } catch (downloadError) {
      setError(errorMessage(downloadError));
    } finally {
      setDownloading(null);
    }
  }

  async function exportSelected() {
    if (selected.length === 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.post<{ export: ArchiveBundle }>("/api/v1/archives/export", { archiveNos: selected });
      await downloadFile(result.export.downloadUrl, result.export.filename);
      setNotice(`已打包 ${result.export.count} 份归档：${result.export.filename}`);
    } catch (exportError) {
      setError(errorMessage(exportError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-enter stagger space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="animate-rise">
          <div className="flex items-center gap-3">
            <span className="h-px w-10 bg-cyber-400/70" />
            <p className="hud-kicker">archive retrieval / 归档检索</p>
          </div>
          <h1 className="title-gradient mt-3 text-[clamp(1.8rem,3.2vw,2.6rem)] font-bold tracking-[0.02em]">归档检索</h1>
          <p className="mt-1.5 font-mono text-[12px] tracking-[0.08em] text-mist-600">
            {user?.displayName} · {user?.roleLabel} · 归档编号由服务端分配，检索结果只读
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" disabled={busy} onClick={load}>
            刷新
          </Button>
          <Button disabled={busy || selected.length === 0} onClick={exportSelected}>
            {busy ? "打包中…" : `导出所选 ZIP${selected.length > 0 ? `（${selected.length}）` : ""}`}
          </Button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="命中归档" value={data?.total ?? 0} hint="按当前筛选条件" tone="jade" />
        <Stat label="当前页" value={`${data?.page ?? 1} / ${totalPages}`} hint={`每页 ${PAGE_SIZE} 条`} />
        <Stat label="本页已选" value={items.filter((item) => selected.includes(item.archiveNo)).length} hint="可跨页累计勾选" tone="amber" />
        <Stat label="待导出" value={selected.length} hint="批量打包为 zip" />
      </div>

      <Panel>
        <PanelHeader title="检索条件" description="时间按归档日期过滤；参与人支持用户名或姓名模糊匹配。" />
        <div className="grid gap-3 p-5 md:grid-cols-2 xl:grid-cols-[1fr_1fr_1.1fr_1.1fr_1.1fr_auto]">
          <Field label="归档起始日">
            <Input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} />
          </Field>
          <Field label="归档截止日">
            <Input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} />
          </Field>
          <Field label="场景">
            <Select value={filters.sceneKey} onChange={(event) => setFilters({ ...filters, sceneKey: event.target.value })}>
              <option value="">全部场景</option>
              {scenes.map((scene) => (
                <option key={scene.key} value={scene.key}>
                  {scene.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="参与人">
            <Input
              value={filters.participant}
              onChange={(event) => setFilters({ ...filters, participant: event.target.value })}
              placeholder="用户名或姓名"
            />
          </Field>
          <Field label="归档编号">
            <Input
              value={filters.archiveNo}
              onChange={(event) => setFilters({ ...filters, archiveNo: event.target.value })}
              placeholder="HYSL-AR-…"
            />
          </Field>
          <div className="flex items-end gap-2">
            <Button disabled={loading} onClick={submitFilters}>
              查询
            </Button>
            <Button variant="ghost" disabled={loading} onClick={resetFilters}>
              重置
            </Button>
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title="归档列表"
          description="勾选后可批量导出 zip；单条支持下载 HTML / PDF，文件由服务端按归档编号生成。"
          actions={
            <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-mist-600">
              {selected.length > 0 ? `selected ${selected.length}` : "no selection"}
            </span>
          }
        />
        {loading ? (
          <div className="grid place-items-center py-14">
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-line-strong border-t-cyber-400" />
          </div>
        ) : items.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-[#0f0f12]/80 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
                  <th className="w-12 px-4 py-2.5 font-normal">
                    <input
                      type="checkbox"
                      checked={pageSelected}
                      onChange={togglePage}
                      aria-label="选择本页归档"
                      className="h-3.5 w-3.5 accent-[#b02536]"
                    />
                  </th>
                  <th className="px-4 py-2.5 font-normal">归档编号</th>
                  <th className="px-4 py-2.5 font-normal">场景 / 演练</th>
                  <th className="px-4 py-2.5 font-normal">参与人</th>
                  <th className="px-4 py-2.5 font-normal">归档时间</th>
                  <th className="px-4 py-2.5 font-normal">评分</th>
                  <th className="px-5 py-2.5 text-right font-normal">操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((entry) => {
                  const checked = selected.includes(entry.archiveNo);
                  return (
                    <tr
                      key={entry.archiveNo}
                      className={cn("border-b border-line transition-colors last:border-0 hover:bg-[#101013]/60", checked && "bg-cyber-500/[0.04]")}
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(entry.archiveNo)}
                          aria-label={`选择归档 ${entry.archiveNo}`}
                          className="h-3.5 w-3.5 accent-[#b02536]"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-[12px] text-mist-200">{entry.archiveNo}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-mist-600">{entry.instanceId.slice(0, 8)}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-[13px] text-mist-200">{entry.sceneName}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-mist-600">
                          {entry.sceneKey} · {entry.exerciseCode}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {entry.participants.slice(0, 3).map((participant) => (
                            <span
                              key={participant.username}
                              className="border border-line bg-[#0f0f12] px-1.5 py-0.5 font-mono text-[10px] text-mist-400"
                              title={participant.username}
                            >
                              {participant.displayName}
                            </span>
                          ))}
                          {entry.participants.length > 3 ? (
                            <span className="px-1 py-0.5 font-mono text-[10px] text-mist-600">+{entry.participants.length - 3}</span>
                          ) : null}
                          {entry.participants.length === 0 ? <span className="font-mono text-[11px] text-mist-600">—</span> : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-[11px] text-mist-400">{formatDateTime(entry.archivedAt)}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-mist-600">提交 {formatDateTime(entry.submittedAt)}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-[12px] text-mist-200">{entry.score == null ? "—" : entry.score.toFixed(2)}</p>
                        <p className="mt-0.5 font-mono text-[10px] text-mist-600">
                          复核 {entry.reviewScore == null ? "待复核" : entry.reviewScore}
                        </p>
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy || downloading === `${entry.archiveNo}:html`}
                            onClick={() => downloadOne(entry, "html")}
                          >
                            {downloading === `${entry.archiveNo}:html` ? "下载中…" : "HTML"}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy || downloading === `${entry.archiveNo}:pdf`}
                            onClick={() => downloadOne(entry, "pdf")}
                          >
                            {downloading === `${entry.archiveNo}:pdf` ? "下载中…" : "PDF"}
                          </Button>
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
            <Empty title="没有匹配的归档" description="调整时间范围、场景、参与人或归档编号后重新查询。" />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
          <span className="font-mono text-[11px] text-mist-600">
            共 {data?.total ?? 0} 条 · 第 {data?.page ?? 1} / {totalPages} 页
          </span>
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="ghost" disabled={loading || page <= 1} onClick={() => setPage(1)}>
              首页
            </Button>
            <Button size="sm" variant="ghost" disabled={loading || page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>
              上一页
            </Button>
            {pageNumbers.map((number) => (
              <button
                key={number}
                onClick={() => setPage(number)}
                disabled={loading}
                className={cn(
                  "h-8 min-w-8 border px-2 font-mono text-[12px] transition-colors disabled:cursor-not-allowed",
                  number === page
                    ? "border-cyber-400/40 bg-cyber-500/10 text-cyber-300"
                    : "border-line text-mist-500 hover:border-line-strong hover:text-mist-100",
                )}
              >
                {number}
              </button>
            ))}
            <Button
              size="sm"
              variant="ghost"
              disabled={loading || page >= totalPages}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              下一页
            </Button>
            <Button size="sm" variant="ghost" disabled={loading || page >= totalPages} onClick={() => setPage(totalPages)}>
              末页
            </Button>
          </div>
        </div>
      </Panel>

      <p className="text-center font-mono text-[11px] uppercase leading-8 tracking-[0.14em] text-mist-600">
        归档索引只读 · 批量导出仅打包所选归档 · 全部检索与下载行为写入审计
      </p>
    </div>
  );
}
