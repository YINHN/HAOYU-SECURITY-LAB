import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Empty, ErrorNote, Input, Panel, PanelHeader, Select, Stat } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { formatDateTime } from "../lib/format";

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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

      {error ? <ErrorNote>{error}</ErrorNote> : null}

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
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.seq} className="border-b border-line/60 align-top hover:bg-ink-800/40">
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
    </div>
  );
}
