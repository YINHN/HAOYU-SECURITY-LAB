import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Button, ErrorNote, Field, Input } from "../components/ui";

const demoAccounts = [
  { username: "commander1", password: "Hysl@Dev2026", label: "演练负责人" },
  { username: "trainee1", password: "Hysl@Dev2026", label: "演练队员" },
  { username: "auditor1", password: "Hysl@Dev2026", label: "合规审计员" },
  { username: "admin", password: "Hysl@Admin2026", label: "靶场管理员" },
];

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
      navigate("/console");
    } catch (loginError) {
      setError(errorMessage(loginError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative grid min-h-screen place-items-center overflow-hidden bg-ink-950 px-4">
      <div className="pointer-events-none absolute inset-0 grid-backdrop opacity-30" />
      <div className="pointer-events-none absolute left-1/2 top-0 h-[28rem] w-[28rem] -translate-x-1/2 rounded-full bg-cyber-500/10 blur-[120px]" />

      <div className="relative z-10 grid w-full max-w-4xl overflow-hidden rounded-3xl border border-line bg-ink-900/80 backdrop-blur md:grid-cols-[1fr_1fr]">
        <div className="hidden flex-col justify-between border-r border-line bg-ink-900/60 p-8 md:flex">
          <div>
            <span className="grid h-10 w-10 place-items-center rounded-xl border border-cyber-500/40 bg-cyber-500/10 font-mono text-sm font-bold text-cyber-300">
              HY
            </span>
            <h1 className="mt-6 text-2xl font-semibold leading-snug text-mist-100">浩宇攻防实验室</h1>
            <p className="mt-3 text-sm leading-7 text-mist-400">
              授权范围内的真实攻防演练。登录后按角色获得演练、指挥、审计或平台管理能力。
            </p>
          </div>
          <div className="space-y-2 font-mono text-[11px] uppercase tracking-[0.2em] text-mist-600">
            <p>K1–K10 / L1–L4</p>
            <p>repro · chain · ir</p>
            <p className="text-cyber-400/70">audit chain enabled</p>
          </div>
        </div>

        <div className="p-8">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-mist-100">登录</h2>
            <Link to="/" className="text-xs text-mist-500 transition-colors hover:text-cyber-300">
              返回门户
            </Link>
          </div>

          <form className="mt-6 space-y-4" onSubmit={submit}>
            <Field label="用户名">
              <Input
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="如 trainee1"
                required
              />
            </Field>
            <Field label="口令">
              <Input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="请输入口令"
                required
              />
            </Field>
            {error ? <ErrorNote>{error}</ErrorNote> : null}
            <Button className="w-full" disabled={busy} type="submit">
              {busy ? "登录中…" : "登录"}
            </Button>
          </form>

          <div className="mt-6 border-t border-line pt-4">
            <p className="text-[11px] uppercase tracking-[0.2em] text-mist-600">本地演示账号</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {demoAccounts.map((account) => (
                <button
                  key={account.username}
                  type="button"
                  onClick={() => {
                    setUsername(account.username);
                    setPassword(account.password);
                  }}
                  className="rounded-lg border border-line px-2.5 py-2 text-left text-[11px] text-mist-400 transition-colors hover:border-cyber-500/40 hover:text-mist-100"
                >
                  <span className="block font-mono text-mist-300">{account.username}</span>
                  <span>{account.label}</span>
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-mist-600">
              演示账号仅在 bootstrap.dev_seed=true 的本地环境创建，生产环境必须关闭。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
