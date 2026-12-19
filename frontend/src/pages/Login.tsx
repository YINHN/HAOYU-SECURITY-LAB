import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { errorMessage, useApiMode } from "../lib/api";
import { useAuth } from "../lib/auth";
import { BRAND, PLATFORM_VERSION } from "../lib/brand";
import { ROLE_DUTIES, ROLE_GRANTS, ROLE_LABELS, ROLE_LANDING, ROLE_ORDER, PERMISSION_LABELS } from "../lib/roles";
import { Button, ErrorNote, Field, Input, cn } from "../components/ui";
import type { Role } from "../lib/types";

const accounts: Record<Role, { username: string; password: string }> = {
  commander: { username: "commander1", password: "Hysl@Dev2026" },
  trainee: { username: "trainee1", password: "Hysl@Dev2026" },
  auditor: { username: "auditor1", password: "Hysl@Dev2026" },
  admin: { username: "admin", password: "Hysl@Admin2026" },
  observer: { username: "observer1", password: "Hysl@Dev2026" },
};

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const mode = useApiMode();
  const [role, setRole] = useState<Role>("trainee");
  const [username, setUsername] = useState("trainee1");
  const [password, setPassword] = useState("Hysl@Dev2026");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function selectRole(next: Role) {
    setRole(next);
    setUsername(accounts[next].username);
    setPassword(accounts[next].password);
    setError(null);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = await login(username.trim(), password);
      const fallback = ROLE_LANDING[user.role] ?? "/console";
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== "/login" ? from : fallback, { replace: true });
    } catch (loginError) {
      setError(errorMessage(loginError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative grid min-h-screen place-items-center overflow-hidden bg-ink-950 px-4 py-10">
      <div className="pointer-events-none absolute inset-0 grid-backdrop opacity-30" />
      <div className="pointer-events-none absolute left-1/2 top-0 h-[30rem] w-[30rem] -translate-x-1/2 rounded-full bg-cyber-500/10 blur-[130px]" />

      <div className="relative z-10 grid w-full max-w-5xl overflow-hidden rounded-3xl border border-line bg-ink-900/80 backdrop-blur lg:grid-cols-[1.05fr_0.95fr]">
        <div className="flex flex-col justify-between border-b border-line bg-ink-900/60 p-7 lg:border-b-0 lg:border-r">
          <div>
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl border border-cyber-500/40 bg-cyber-500/10 font-mono text-xs font-bold tracking-widest text-cyber-300">
                HY
              </span>
              <div className="leading-tight">
                <p className="text-sm font-semibold text-mist-100">{BRAND.nameZh}</p>
                <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-mist-600">{BRAND.nameEn}</p>
              </div>
            </div>
            <p className="mt-6 text-2xl font-semibold leading-snug text-mist-100">「{BRAND.slogan}」</p>
            <p className="mt-3 text-xs leading-6 text-mist-400">
              登录后按角色获得演练、指挥、审计或平台管理能力。路由与菜单由权限点驱动，越权访问会被拒绝并留痕。
            </p>

            <div className="mt-6">
              <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-mist-600">five roles</p>
              <div className="mt-2 grid gap-2">
                {ROLE_ORDER.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => selectRole(item)}
                    className={cn(
                      "rounded-xl border px-3 py-2.5 text-left transition-colors",
                      role === item
                        ? "border-cyber-500/50 bg-cyber-500/10"
                        : "border-line bg-ink-850/60 hover:border-cyber-500/30",
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className={cn("text-xs font-medium", role === item ? "text-cyber-300" : "text-mist-200")}>
                        {ROLE_LABELS[item]}
                      </span>
                      <span className="font-mono text-[9px] text-mist-600">{accounts[item].username}</span>
                    </div>
                    <p className="mt-1 text-[10px] leading-4 text-mist-600">{ROLE_DUTIES[item]}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-6 border-t border-line pt-4">
            <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-mist-600">
              {ROLE_LABELS[role]} 权限点
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ROLE_GRANTS[role].map((permission) => (
                <span key={permission} className="rounded border border-line-strong bg-ink-850 px-1.5 py-0.5 font-mono text-[9px] text-mist-400">
                  {PERMISSION_LABELS[permission] ?? permission}
                </span>
              ))}
            </div>
            <p className="mt-3 font-mono text-[9px] uppercase tracking-[0.2em] text-mist-600">
              {BRAND.shortEn} / role-based access control
            </p>
          </div>
        </div>

        <div className="p-7">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-lg font-semibold text-mist-100">登录</h1>
              <p className="mt-1 text-[11px] text-mist-600">
                当前角色 · {ROLE_LABELS[role]} · 登录后进入 {ROLE_LANDING[role]}
              </p>
            </div>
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
              {busy ? "登录中…" : `以${ROLE_LABELS[role]}身份登录`}
            </Button>
          </form>

          <div className="mt-5 rounded-xl border border-line bg-ink-850/70 p-3">
            <div className="flex items-center justify-between">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-mist-600">environment</p>
              <span
                className={cn(
                  "rounded border px-1.5 py-0.5 font-mono text-[9px]",
                  mode === "mock"
                    ? "border-amber-400/40 bg-amber-400/10 text-amber-400"
                    : "border-jade-400/30 bg-jade-400/10 text-jade-400",
                )}
              >
                {mode === "mock" ? "MOCK 适配层" : "实时接口"}
              </span>
            </div>
            <p className="mt-2 text-[10px] leading-5 text-mist-600">
              演示账号仅在 <span className="font-mono">bootstrap.dev_seed=true</span> 的本地环境创建；后端未连接时由统一 mock 适配层接管，生产环境必须关闭。
            </p>
          </div>

          <p className="mt-5 text-center font-mono text-[9px] uppercase tracking-[0.2em] text-mist-600">
            {BRAND.vendor} · {PLATFORM_VERSION}
          </p>
        </div>
      </div>
    </div>
  );
}
