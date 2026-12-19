import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Empty, ErrorNote, Panel, PanelHeader, cn } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { sceneStatusLabels, statusTone } from "../lib/format";

type SceneRow = {
  key: string;
  name: string;
  type: string;
  knowledgeDomain: string;
  depth: string;
  status: string;
  summary: string;
  liveSemver?: string;
  graySemver?: string;
  grayPercent?: number;
  manifest?: { targets?: unknown[]; objectives?: unknown[] };
};

type VersionRow = {
  id: string;
  semver: string;
  state: string;
  grayPercent: number;
  sha256: string;
  size: number;
  uploadedAt: string;
};

export default function StudioPage() {
  const [scenes, setScenes] = useState<SceneRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadScenes = useCallback(async () => {
    try {
      const data = await api.get<{ scenes: SceneRow[] }>("/api/v1/scenes");
      setScenes(data.scenes ?? []);
      setSelected((previous) => previous ?? data.scenes?.[0]?.key ?? null);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, []);

  const loadVersions = useCallback(async (key: string) => {
    try {
      const data = await api.get<{ versions: VersionRow[] }>(`/api/v1/scenes/${key}`);
      setVersions(data.versions ?? []);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, []);

  useEffect(() => {
    loadScenes();
  }, [loadScenes]);

  useEffect(() => {
    if (selected) loadVersions(selected);
  }, [selected, loadVersions]);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await action();
      setNotice(message);
      await loadScenes();
      if (selected) await loadVersions(selected);
    } catch (actionError) {
      setError(errorMessage(actionError));
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File) {
    const form = new FormData();
    form.append("package", file);
    await run(async () => {
      const result = await api.postForm<{ sceneKey: string; semver: string; state: string }>("/api/v1/scenes/packages", form);
      return `上传成功：${result.sceneKey} ${result.semver}（${result.state}），下一步试跑或灰度`;
    });
  }

  return (
    <div className="page-enter stagger space-y-6">
      <header>
        <p className="font-mono text-[13px] uppercase tracking-[0.3em] text-mist-600">scene studio</p>
        <h1 className="mt-2 text-2xl font-semibold text-mist-100">场景工作室</h1>
        <p className="mt-1 text-xs text-mist-500">
          流程：创建场景包 → 定义靶标 → 声明元数据 → 自测 → 沙箱试跑 → 评审 → 灰度上架 → 迭代下线；上架零停机，版本 semver 只增不减。
        </p>
      </header>

      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {notice ? <div className="rounded-lg border border-jade-400/30 bg-jade-400/10 px-3 py-2 text-xs text-jade-400">{notice}</div> : null}

      <Panel>
        <PanelHeader
          title="上传场景包"
          description="离线导入 .hyslpkg（tar.gz + scene.yaml）。上传即校验清单、语义化版本与包校验和。"
          actions={
            <label className="cursor-pointer rounded-lg bg-cyber-500 px-3 py-2 text-xs font-medium text-ink-950 hover:bg-cyber-400">
              选择文件
              <input
                type="file"
                accept=".hyslpkg,.tar.gz,.tgz"
                className="hidden"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) upload(file);
                  event.target.value = "";
                }}
              />
            </label>
          }
        />
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
        <Panel>
          <PanelHeader title="场景" description="线上版本与灰度状态由内存注册表提供。" />
          <div className="divide-y divide-line">
            {scenes.map((scene) => (
              <button
                key={scene.key}
                onClick={() => setSelected(scene.key)}
                className={cn(
                  "flex w-full flex-col gap-2 px-5 py-4 text-left transition-colors",
                  selected === scene.key ? "bg-cyber-500/5" : "hover:bg-ink-800/60",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-mist-100">{scene.name}</span>
                  <Badge tone={statusTone(scene.status)}>{sceneStatusLabels[scene.status] ?? scene.status}</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-mist-600">
                  <span className="font-mono">{scene.key}</span>
                  <span>· {scene.type} / {scene.knowledgeDomain} / {scene.depth}</span>
                  {scene.liveSemver ? <span className="text-jade-400">live {scene.liveSemver}</span> : null}
                  {scene.graySemver ? <span className="text-cyber-300">gray {scene.graySemver} ({scene.grayPercent}%)</span> : null}
                </div>
              </button>
            ))}
            {scenes.length === 0 ? (
              <div className="p-5">
                <Empty title="暂无场景" description="使用 hysl pack 打包后上传，或执行 hysl-server seed-demo 导入示例。" />
              </div>
            ) : null}
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title="版本"
            description="灰度按用户稳定分桶，命中新版本的实例立即生效，无需重启。"
            actions={
              selected ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api.post(`/api/v1/scenes/${selected}/offline`);
                      return `场景 ${selected} 已下线`;
                    })
                  }
                >
                  下线场景
                </Button>
              ) : null
            }
          />
          <div className="divide-y divide-line">
            {versions.map((version) => (
              <div key={version.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm text-mist-100">v{version.semver}</span>
                    <Badge tone={statusTone(version.state)}>{sceneStatusLabels[version.state] ?? version.state}</Badge>
                    {version.grayPercent > 0 ? <span className="text-[13px] text-mist-500">{version.grayPercent}% 灰度</span> : null}
                  </div>
                  <p className="mt-1 font-mono text-[12px] text-mist-600">
                    sha256 {version.sha256.slice(0, 16)}… · {(version.size / 1024).toFixed(1)} KiB
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || !["uploaded", "trial", "gray"].includes(version.state)}
                    onClick={() =>
                      run(async () => {
                        await api.post(`/api/v1/scenes/versions/${version.id}/trial`);
                        return `v${version.semver} 已进入沙箱试跑`;
                      })
                    }
                  >
                    试跑
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || !["uploaded", "trial", "gray"].includes(version.state)}
                    onClick={() =>
                      run(async () => {
                        const raw = window.prompt("灰度比例（0-100）", "20");
                        if (!raw) return "已取消";
                        await api.post(`/api/v1/scenes/versions/${version.id}/gray`, { percent: Number(raw) });
                        return `v${version.semver} 灰度 ${raw}%`;
                      })
                    }
                  >
                    灰度
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy || version.state === "published"}
                    onClick={() =>
                      run(async () => {
                        await api.post(`/api/v1/scenes/versions/${version.id}/publish`);
                        return `v${version.semver} 已上架，流量原子切换`;
                      })
                    }
                  >
                    上架
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || version.state !== "deprecated"}
                    title="仅曾上架且已下架的历史版本可回滚"
                    onClick={() =>
                      run(async () => {
                        await api.post(`/api/v1/scenes/versions/${version.id}/rollback`);
                        return `v${version.semver} 已回滚上架，流量原子切换`;
                      })
                    }
                  >
                    回滚
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy || version.state === "deprecated"}
                    onClick={() =>
                      run(async () => {
                        await api.post(`/api/v1/scenes/versions/${version.id}/deprecate`);
                        return `v${version.semver} 已下线`;
                      })
                    }
                  >
                    下线
                  </Button>
                </div>
              </div>
            ))}
            {versions.length === 0 ? <div className="p-5"><Empty title="暂无版本" description="上传场景包后在此进行试跑、灰度与上架。" /></div> : null}
          </div>
        </Panel>
      </div>
    </div>
  );
}
