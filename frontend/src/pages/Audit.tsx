import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Empty, Input, Modal, Panel, PanelHeader, Select, Stat } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { ROLE_LABELS } from "../lib/roles";
import { useToast } from "../lib/toast";

type AuditLog = {
  seq: number;
  occurredAt: string;
  actorName: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  result: "success" | "failure" | "denied";
  clientIp: string;
  requestId: string;
  userAgent?: string;
  detail?: Record<string, unknown>;
  prevHash: string;
  hash: string;
};

type VerifyResult = {
  checked: number;
  valid: boolean;
  brokenSeq?: number;
  headHash: string;
  verifiedAt: string;
};

export default function AuditPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");
  const [result, setResult] = useState("");
  const [verify, setVerify] = useState<VerifyResult | null>(null);
  const [selected, setSelected] = useState<AuditLog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  // 检索与哈希链校验的失败提示固定顶部展示，避免长列表滚动后看不到。
  useEffect(() => {
    if (!error) return;
    toast.error(error);
    setError(null);
  }, [error, toast]);

  const load = useCallback(async () => {
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: "20" });
      if (action) query.set("action", action);
      if (result) query.set("result", result);
      const data = await api.get<{ logs: AuditLog[]; total: number }>(`/api/v1/audit?${query.toString()}`);
      setLogs(data.logs ?? []);
      setTotal(data.total ?? 0);
      setError(null);
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [page, action, result]);

  useEffect(() => {
    load();
  }, [load]);

  async function runVerify() {
    setBusy(true);
    try {
      const data = await api.get<{ verify: VerifyResult }>("/api/v1/audit/verify");
      setVerify(data.verify);
      await load();
    } catch (verifyError) {
      setError(errorMessage(verifyError));
    } finally {
      setBusy(false);
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / 20));

  return (
    <div className="page-enter stagger space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[13px] uppercase tracking-[0.3em] text-mist-600">read-only audit trail</p>
          <h1 className="mt-2 text-2xl font-semibold text-mist-100">审计日志</h1>
          <p className="mt-1 text-xs text-mist-500">
            仅追加写入，哈希链逐条串联；任何角色（含靶场管理员）均只读，无修改与删除接口。
          </p>
        </div>
        <Button variant="ghost" disabled={busy} onClick={runVerify}>
          {busy ? "校验中…" : "校验哈希链"}
        </Button>
      </header>

      {verify ? (
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat label="校验条目" value={verify.checked} hint="从头顺序重算" />
          <Stat label="链完整性" value={verify.valid ? "VALID" : `BROKEN@${verify.brokenSeq}`} tone={verify.valid ? "jade" : "rose"} />
          <Stat label="链头哈希" value={<span className="font-mono text-xs">{verify.headHash.slice(0, 12)}…</span>} />
          <Stat label="校验时间" value={<span className="font-mono text-xs">{formatDateTime(verify.verifiedAt)}</span>} />
        </div>
      ) : null}

      <Panel>
        <PanelHeader
          title="事件"
          description="按动作与结果过滤；success / failure / denied 三态覆盖授权拒绝。"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="h-8 w-40 text-xs"
                placeholder="action 精确匹配"
                value={action}
                onChange={(event) => {
                  setPage(1);
                  setAction(event.target.value.trim());
                }}
              />
              <Select
                className="h-8 text-xs"
                value={result}
                onChange={(event) => {
                  setPage(1);
                  setResult(event.target.value);
                }}
              >
                <option value="">全部结果</option>
                <option value="success">success</option>
                <option value="failure">failure</option>
                <option value="denied">denied</option>
              </Select>
            </div>
          }
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line text-[13px] uppercase tracking-widest text-mist-600">
                <th className="px-4 py-3 font-normal">seq</th>
                <th className="px-4 py-3 font-normal">时间</th>
                <th className="px-4 py-3 font-normal">主体</th>
                <th className="px-4 py-3 font-normal">动作</th>
                <th className="px-4 py-3 font-normal">资源</th>
                <th className="px-4 py-3 font-normal">结果</th>
                <th className="px-4 py-3 font-normal">来源</th>
                <th className="px-4 py-3 font-normal">哈希</th>
                <th className="px-4 py-3 text-right font-normal">详情</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr
                  key={log.seq}
                  onClick={() => setSelected(log)}
                  className="cursor-pointer border-b border-line/60 align-top transition-colors hover:bg-ink-800/40"
                >
                  <td className="px-4 py-3 font-mono text-mist-500">{log.seq}</td>
                  <td className="px-4 py-3 font-mono text-mist-400">{formatDateTime(log.occurredAt)}</td>
                  <td className="px-4 py-3">
                    <span className="text-mist-200">{log.actorName || "system"}</span>
                    <span className="ml-1 text-mist-600">{log.actorRole}</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-cyber-300/80">{log.action}</td>
                  <td className="px-4 py-3 text-mist-400">
                    {log.resourceType}
                    <span className="ml-1 font-mono text-mist-600">{log.resourceId.slice(0, 8)}</span>
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={log.result === "success" ? "jade" : log.result === "denied" ? "amber" : "rose"}>{log.result}</Badge>
                  </td>
                  <td className="px-4 py-3 font-mono text-mist-500">{log.clientIp || "—"}</td>
                  <td className="px-4 py-3 font-mono text-[12px] text-mist-600" title={log.hash}>
                    {log.hash.slice(0, 10)}…
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelected(log);
                      }}
                      className="font-mono text-[11px] text-cyber-400 transition-colors hover:text-cyber-300"
                    >
                      查看
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {logs.length === 0 ? (
          <div className="p-5">
            <Empty title="暂无审计事件" description="登录、开局、终端会话、关卡提交等操作都会写入审计链。" />
          </div>
        ) : null}
        <div className="flex items-center justify-between border-t border-line px-5 py-3 text-xs text-mist-500">
          <span>共 {total} 条 · 第 {page} / {pageCount} 页</span>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>
              上一页
            </Button>
            <Button variant="ghost" size="sm" disabled={page >= pageCount} onClick={() => setPage((value) => value + 1)}>
              下一页
            </Button>
          </div>
        </div>
      </Panel>

      <div className="border border-line bg-[#0f0f12]/60 px-4 py-3">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-mist-600">字段缺口 / gaps</p>
        <ul className="mt-2 space-y-1 text-[12px] leading-6 text-mist-500">
          <li>· 用户角色/状态、授权签署/撤销、场景版本流转已记录变更前后快照。</li>
          <li>· 演练与实例生命周期事件目前只记录动作、结果与上下文，未写入完整对象快照。</li>
          <li>· 终端命令内容不进入审计明细，仅在实例过程事件中留痕；审计记录会话建立与关闭。</li>
        </ul>
      </div>

      {selected ? <AuditDetail log={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function Snapshot({ label, value }: { label: string; value: Record<string, unknown> | null }) {
  return (
    <div className="border border-line bg-[#101013]/60 p-3">
      <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">{label}</p>
      {value ? (
        <dl className="mt-2 space-y-1">
          {Object.entries(value).map(([key, item]) => (
            <div key={key} className="flex justify-between gap-3 text-[12px]">
              <dt className="font-mono text-mist-600">{key}</dt>
              <dd className="text-right font-mono text-mist-300">{typeof item === "string" ? item : JSON.stringify(item)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-2 text-[12px] text-mist-600">未记录</p>
      )}
    </div>
  );
}

function AuditDetail({ log, onClose }: { log: AuditLog; onClose: () => void }) {
  const detail = log.detail ?? {};
  const before = asRecord(detail.before);
  const after = asRecord(detail.after);
  const from = detail.from;
  const to = detail.to;
  const hasSnapshot = Boolean(before || after);
  const resultLabels: Record<string, string> = { success: "成功", failure: "失败", denied: "拒绝" };
  const roleLabel = ROLE_LABELS[log.actorRole as keyof typeof ROLE_LABELS] ?? log.actorRole;
  const context = Object.fromEntries(
    Object.entries(detail).filter(([key]) => !["before", "after"].includes(key)),
  );

  return (
    <Modal
      title={`审计事件 #${log.seq}`}
      description={`${log.action} · ${log.result}`}
      onClose={onClose}
      width="max-w-3xl"
    >
      <div className="space-y-4">
        <dl className="grid gap-2 sm:grid-cols-2">
          {[
            ["操作人", `${log.actorName || "system"}（${roleLabel}）`],
            ["时间", formatDateTime(log.occurredAt)],
            ["对象", `${log.resourceType} / ${log.resourceId || "—"}`],
            ["结果", resultLabels[log.result] ?? log.result],
            ["来源 IP", log.clientIp || "—"],
            ["Request ID", log.requestId || "—"],
            ["User Agent", log.userAgent || "—"],
            ["动作", log.action],
          ].map(([label, value]) => (
            <div key={label} className="border border-line bg-[#101013]/50 px-3 py-2">
              <dt className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">{label}</dt>
              <dd className="mt-1 break-all text-[12.5px] leading-6 text-mist-300">{value}</dd>
            </div>
          ))}
        </dl>

        <div>
          <p className="mb-2 font-mono text-[11px] uppercase tracking-[0.18em] text-mist-500">变更前后 / before-after</p>
          {hasSnapshot ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <Snapshot label="before" value={before} />
              <Snapshot label="after" value={after} />
            </div>
          ) : from !== undefined || to !== undefined ? (
            <div className="border border-line bg-[#101013]/60 px-3 py-2 font-mono text-[12px] text-mist-300">
              {String(from ?? "—")} → {String(to ?? "—")}
            </div>
          ) : (
            <p className="border border-dashed border-line px-3 py-3 text-[12px] leading-6 text-mist-600">
              该事件未记录变更前后快照，下方为调用上下文。
            </p>
          )}
        </div>

        <div>
          <p className="mb-2 font-mono text-[11px] uppercase tracking-[0.18em] text-mist-500">上下文 / context</p>
          <pre className="max-h-56 overflow-auto border border-line bg-[#0b0b0d] p-3 font-mono text-[11px] leading-6 text-mist-400">
{JSON.stringify(context, null, 2)}
          </pre>
        </div>

        <div className="grid gap-2 border-t border-line pt-3 sm:grid-cols-2">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">prev hash</p>
            <p className="mt-1 break-all font-mono text-[11px] text-mist-500">{log.prevHash || "genesis"}</p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-mist-600">hash</p>
            <p className="mt-1 break-all font-mono text-[11px] text-cyber-300/80">{log.hash}</p>
          </div>
        </div>
      </div>
    </Modal>
  );
}
