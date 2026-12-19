import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import type { ScenePackagePreview } from "../lib/types";
import { Button, Modal, StatusDot, cn } from "./ui";

// 场景包上传：先调用仅校验接口生成预览，确认后才写入注册表。
// 契约：POST /api/v1/scenes/packages/validate（multipart，字段 package）
//      → { valid, stored, package: {key,name,semver,sha256,size,files,targets,objectives}, manifest }
//      POST /api/v1/scenes/packages（multipart）→ 上传并入库
export function SceneUpload({
  label = "上传场景包",
  disabled = false,
  className,
  onUploaded,
}: {
  label?: string;
  disabled?: boolean;
  className?: string;
  onUploaded: (message: string) => void | Promise<void>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ScenePackagePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(next: File) {
    setFile(next);
    setPreview(null);
    setError(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append("package", next);
      const data = await api.postForm<ScenePackagePreview>("/api/v1/scenes/packages/validate", form);
      setPreview(data);
    } catch (pickError) {
      setError(errorMessage(pickError));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("package", file);
      const result = await api.postForm<{
        sceneKey: string;
        semver: string;
        state: string;
        targets?: number;
        objectives?: number;
      }>("/api/v1/scenes/packages", form);
      setFile(null);
      setPreview(null);
      await onUploaded(
        `上传并校验通过：${result.sceneKey} v${result.semver}（${result.state}），靶标 ${result.targets ?? "—"} / 关卡 ${result.objectives ?? "—"}`,
      );
    } catch (confirmError) {
      setError(errorMessage(confirmError));
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (busy) return;
    setFile(null);
    setPreview(null);
    setError(null);
  }

  const pkg = preview?.package;
  const checks = pkg
    ? [
        { key: "package", label: "场景包可读取", passed: file instanceof File && file.size > 0, detail: `${pkg.files} 个文件 · ${(pkg.size / 1024).toFixed(1)} KiB` },
        { key: "manifest", label: "scene.yaml 可解析", passed: Boolean(preview?.valid), detail: `${pkg.key} · ${pkg.name}` },
        { key: "targets", label: "靶标声明", passed: pkg.targets > 0, detail: `${pkg.targets} 个靶标` },
        { key: "objectives", label: "关卡声明", passed: pkg.objectives > 0, detail: `${pkg.objectives} 个关卡` },
        { key: "semver", label: "语义化版本", passed: true, detail: `v${pkg.semver}` },
        { key: "sha256", label: "包校验和", passed: true, detail: `${pkg.sha256.slice(0, 16)}…` },
      ]
    : [];
  const passed = Boolean(preview?.valid) && checks.every((item) => item.passed);

  return (
    <>
      <label
        className={cn(
          "inline-flex h-10 cursor-pointer items-center justify-center border px-4 font-mono text-xs font-semibold uppercase tracking-[0.12em] transition-all",
          disabled || busy
            ? "cursor-not-allowed border-line bg-ink-800 text-mist-600"
            : "border-cyber-400/60 bg-cyber-500 text-mist-100 hover:border-cyber-400 hover:bg-cyber-400",
          className,
        )}
      >
        {busy && !file ? "校验中…" : label}
        <input
          type="file"
          accept=".hyslpkg,.tar.gz,.tgz"
          className="hidden"
          disabled={disabled || busy}
          onChange={(event) => {
            const next = event.target.files?.[0];
            if (next) void pick(next);
            event.target.value = "";
          }}
        />
      </label>

      {file ? (
        <Modal
          title={`场景包校验预览 · ${file.name}`}
          description="仅校验不写入注册表；确认靶标、关卡与版本无误后再上架。"
          onClose={close}
          width="max-w-2xl"
        >
          {error ? (
            <p className="border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-[12.5px] leading-6 text-rose-400">{error}</p>
          ) : null}

          {!preview && !error ? (
            <div className="flex items-center gap-3 border border-line bg-[#101013]/60 px-3 py-4">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-cyber-400" />
              <span className="font-mono text-[12px] text-mist-500">正在解析清单、计算校验和…</span>
            </div>
          ) : null}

          {preview ? (
            <div className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-3">
                {[
                  ["场景", preview.package.name],
                  ["场景 key", preview.package.key],
                  ["目标版本", `v${preview.package.semver}`],
                  ["靶标", `${preview.package.targets} 个`],
                  ["关卡", `${preview.package.objectives} 个`],
                  ["包大小", `${(preview.package.size / 1024).toFixed(1)} KiB`],
                ].map(([labelText, value]) => (
                  <div key={labelText} className="border border-line bg-[#101013]/70 px-3 py-2.5">
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">{labelText}</p>
                    <p className="mt-1.5 truncate text-[13px] text-mist-200">{value}</p>
                  </div>
                ))}
              </div>

              <div className="border border-line bg-[#0f0f12]/60 p-3">
                <div className="flex items-center justify-between">
                  <p className="hud-kicker">validation checks</p>
                  <span className={cn("font-mono text-[11px]", passed ? "text-jade-400" : "text-rose-400")}>
                    {passed ? "校验通过（未入库）" : "存在阻断项"}
                  </span>
                </div>
                <div className="mt-2 space-y-1.5">
                  {checks.map((check) => (
                    <div key={check.key} className="flex items-start gap-2 text-[12.5px] leading-6">
                      <StatusDot tone={check.passed ? "jade" : "rose"} />
                      <span className="text-mist-300">{check.label}</span>
                      <span className="ml-auto text-right font-mono text-[11px] text-mist-600">{check.detail}</span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 break-all border-t border-line pt-2 font-mono text-[10px] leading-6 tracking-wide text-mist-600">
                  sha256 {preview.package.sha256}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={busy || !passed} onClick={confirm}>
                  {busy ? "上传中…" : "确认上传并入库"}
                </Button>
                <Button variant="ghost" disabled={busy} onClick={close}>
                  取消
                </Button>
                <span className="font-mono text-[11px] text-mist-600">
                  {passed ? "确认后进入待试跑，可在版本记录中继续灰度与上架。" : "请修正清单后重新打包上传。"}
                </span>
              </div>
            </div>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}
