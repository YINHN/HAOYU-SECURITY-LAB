import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { errorMessage, useApiMode } from "../lib/api";
import { useAuth } from "../lib/auth";
import { BRAND, PLATFORM_VERSION } from "../lib/brand";
import { ROLE_DUTIES, ROLE_GRANTS, ROLE_LABELS, ROLE_LANDING, ROLE_ORDER, PERMISSION_LABELS } from "../lib/roles";
import { Button, DataTicker, ErrorNote, Field, Input, cn } from "../components/ui";
import type { Role } from "../lib/types";

const accounts: Record<Role, { username: string; password: string }> = {
  commander: { username: "commander1", password: "Hysl@Dev2026" },
  trainee: { username: "trainee1", password: "Hysl@Dev2026" },
  auditor: { username: "auditor1", password: "Hysl@Dev2026" },
  admin: { username: "admin", password: "Hysl@Admin2026" },
  observer: { username: "observer1", password: "Hysl@Dev2026" },
};

const roleCodes: Record<Role, string> = {
  trainee: "OPR",
  commander: "CMD",
  auditor: "AUD",
  admin: "ADM",
  observer: "OBS",
};

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const mode = useApiMode();
  const [role, setRole] = useState<Role>("trainee");
  // 真实环境不预填演示口令；只有 mock 模式才自动带出演示账号。
  const [username, setUsername] = useState(mode === "mock" ? "trainee1" : "");
  const [password, setPassword] = useState(mode === "mock" ? "Hysl@Dev2026" : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function selectRole(next: Role) {
    setRole(next);
    if (mode === "mock") {
      setUsername(accounts[next].username);
      setPassword(accounts[next].password);
    }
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
    <div className="page-enter stagger relative min-h-screen overflow-hidden">
      <div className="pointer-events-none absolute inset-0 z-0">
        <div className="absolute inset-0 bg-[radial-gradient(1200px_800px_at_0%_0%,rgba(125,21,34,0.1),transparent_58%),radial-gradient(900px_700px_at_100%_100%,rgba(125,21,34,0.06),transparent_60%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:72px_72px] [mask-image:radial-gradient(900px_700px_at_40%_45%,#000_30%,transparent_80%)]" />
        <div className="absolute left-[-18%] top-[30%] h-[22rem] w-[80rem] -rotate-[16deg] bg-[linear-gradient(90deg,transparent,rgba(176,37,54,0.04),rgba(255,255,255,0.05),rgba(176,37,54,0.03),transparent)] blur-3xl" />
      </div>

      <header className="relative z-20 flex items-center justify-between px-5 py-4 lg:px-8">
        <Link to="/" className="flex items-center gap-3">
          <span className="relative grid h-9 w-9 place-items-center border border-cyber-400/50 bg-cyber-500/10 font-mono text-[13px] font-bold text-cyber-300">
            HY
            <span className="absolute -left-1 -top-1 h-2 w-2 border-l border-t border-cyber-300" />
            <span className="absolute -bottom-1 -right-1 h-2 w-2 border-b border-r border-cyber-300" />
          </span>
          <span className="leading-tight">
            <span className="block text-[13px] font-semibold tracking-[0.1em] text-mist-100">{BRAND.nameZh}</span>
            <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-[0.24em] text-cyber-400/45">{BRAND.nameEn}</span>
          </span>
        </Link>
        <div className="flex items-center gap-3">
          <span className="hidden font-mono text-[11px] uppercase tracking-[0.22em] text-mist-600 sm:block">
            restricted access / authorized personnel only
          </span>
          <Link to="/" className="border border-line-strong px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-500 transition-colors hover:border-line-strong hover:text-cyber-300">
            返回门户
          </Link>
        </div>
      </header>

      <DataTicker
        className="relative z-10"
        items={[
          "RESTRICTED ACCESS / AUTHORIZED PERSONNEL ONLY",
          "OPERATOR AUTHENTICATION ACTIVE",
          "RBAC ENFORCED",
          "ALL ATTEMPTS AUDITED",
          "HYSL / RED TEAM",
        ]}
      />

      <div className="relative z-10 mx-auto grid min-h-[calc(100vh-96px)] max-w-[1500px] items-stretch gap-0 px-4 pb-6 lg:grid-cols-[1.12fr_0.88fr] lg:px-8">
        <section className="relative flex flex-col justify-between overflow-hidden border border-line bg-[#0a0a0c]/55 px-6 py-10 lg:px-12 lg:py-14">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(700px_500px_at_18%_20%,rgba(125,21,34,0.07),transparent_65%)]" />
          <div className="relative">
            <div className="flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.3em] text-cyber-400/55">
              <span className="h-px w-10 bg-cyber-400/60" />
              command access terminal
            </div>
            <h1 className="title-gradient glitch-text mt-6 text-[clamp(2.8rem,5.2vw,4.8rem)] font-bold leading-[1.02] tracking-[0.02em]">
              浩宇攻防
              <br />
              实验室
            </h1>
            <p className="mt-5 text-xl font-medium text-cyber-300 sm:text-2xl">「{BRAND.slogan}」</p>
            <p className="mt-3 font-mono text-[11px] uppercase tracking-[0.24em] text-mist-600">
              {BRAND.vendor} · {BRAND.nameEn}
            </p>
            <p className="mt-6 max-w-xl text-[13px] leading-8 text-mist-300">
              登录后按角色获得演练、指挥、审计或平台管理能力。路由与菜单由权限点驱动，越权访问会被拒绝并留痕。
            </p>
          </div>

          <div className="relative mt-10 grid gap-4 sm:grid-cols-[auto_1fr] sm:items-center">
            <div className="relative mx-auto h-36 w-36 shrink-0 sm:mx-0">
              <div className="absolute inset-0 rounded-full border border-line-strong" />
              <div className="absolute inset-[20%] rounded-full border border-line" />
              <div className="radar-grid absolute inset-0 rounded-full opacity-60" />
              <div className="radar-sweep" />
              <span className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-jade-400 shadow-[0_0_18px_rgba(216,169,42,1)]" />
              <span className="absolute left-[70%] top-[32%] h-1.5 w-1.5 rounded-full bg-cyber-300 shadow-[0_0_12px_rgba(176,37,54,0.45)]" />
            </div>
            <div className="border border-line bg-[#0e0e11]/70 p-4 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
              <div className="grid grid-cols-2 gap-3">
                {[
                  ["knowledge", "K1–K10"],
                  ["depth", "L1–L4"],
                  ["channels", "WEB / SSH"],
                  ["audit", "IMMUTABLE"],
                  ["authz", "SIGNED ONLY"],
                  ["scope", "10.60.0.0/16"],
                ].map(([label, value]) => (
                  <div key={label}>
                    <p className="text-mist-600">{label}</p>
                    <p className="mt-1 text-cyber-300">{value}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="relative mt-8 flex flex-wrap items-center gap-4 border-t border-line pt-4 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
            <span className="text-jade-400">system ready</span>
            <span className="h-3 w-px bg-line-strong" />
            <span>authorized range only</span>
            <span className="h-3 w-px bg-line-strong" />
            <span>all sessions audited</span>
          </div>
        </section>

        <section className="relative flex flex-col border border-line-strong border-l-0 bg-[#0b0b0d]/85 p-6 lg:p-8">
          <div className="scanline-strip pointer-events-none absolute inset-x-0 top-0 h-16 opacity-30" />
          <div className="relative flex items-start justify-between">
            <div>
              <p className="hud-kicker">operator authentication</p>
              <h2 className="mt-2 text-xl font-semibold tracking-[0.06em] text-mist-100">身份接入</h2>
              <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-600">
                selected role · {roleCodes[role]} / {ROLE_LABELS[role]}
              </p>
            </div>
            <span
              className={cn(
                "border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.14em]",
                mode === "mock"
                  ? "border-amber-400/40 bg-amber-400/10 text-amber-400"
                  : "border-jade-400/30 bg-jade-400/10 text-jade-400",
              )}
            >
              {mode === "mock" ? "mock link" : "live link"}
            </span>
          </div>

          <div className="relative mt-5">
            <div className="flex items-center justify-between">
              <p className="hud-kicker text-cyber-400/45">role matrix</p>
              <span className="font-mono text-[10px] text-mist-600">5 ROLES / RBAC</span>
            </div>
            <div className="mt-2 grid gap-1.5">
              {ROLE_ORDER.map((item, index) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => selectRole(item)}
                  className={cn(
                    "group relative flex items-center gap-3 border px-3 py-2 text-left transition-all",
                    role === item
                      ? "border-line-strong bg-cyber-500/[0.09] shadow-[inset_2px_0_0_0_var(--color-cyber-400)]"
                      : "border-line bg-[#0a0a0c]/60 hover:border-line-strong hover:bg-[#101013]",
                  )}
                >
                  <span className={cn("font-mono text-[11px]", role === item ? "text-cyber-300" : "text-mist-600")}>
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className={cn("font-mono text-[11px] tracking-[0.16em]", role === item ? "text-cyber-400/80" : "text-mist-600")}>
                    {roleCodes[item]}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-[13px] font-medium tracking-wide", role === item ? "text-cyber-300" : "text-mist-200")}>
                      {ROLE_LABELS[item]}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-mist-600">{ROLE_DUTIES[item]}</span>
                  </span>
                  <span className={cn("h-1.5 w-1.5 shrink-0", role === item ? "bg-cyber-400 shadow-[0_0_10px_rgba(176,37,54,0.4)]" : "bg-line-strong")} />
                </button>
              ))}
            </div>
          </div>

          <form className="relative mt-5 space-y-3.5" onSubmit={submit}>
            <Field label="OPERATOR ID / 用户名">
              <Input
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="如 admin"
                required
              />
            </Field>
            <Field label="PASSPHRASE / 口令">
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
              {busy ? "验证中…" : `以${ROLE_LABELS[role]}身份接入 →`}
            </Button>
          </form>

          <div className="relative mt-4 border border-line bg-[#0a0a0c]/60 p-3">
            <div className="flex items-center justify-between">
              <p className="hud-kicker text-cyber-400/40">granted permissions</p>
              <span className="font-mono text-[10px] text-mist-600">{ROLE_GRANTS[role].length} SCOPES</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {ROLE_GRANTS[role].map((permission) => (
                <span key={permission} className="border border-line-strong bg-[#101013] px-1.5 py-0.5 font-mono text-[10px] text-mist-400">
                  {PERMISSION_LABELS[permission] ?? permission}
                </span>
              ))}
            </div>
            <p className="mt-3 text-[11px] leading-8 text-mist-600">
              演示账号仅在 <span className="font-mono text-mist-500">bootstrap.dev_seed=true</span> 的本地环境创建；后端未连接时由统一 mock 适配层接管。
            </p>
          </div>

          <p className="relative mt-auto pt-4 text-center font-mono text-[10px] uppercase tracking-[0.2em] text-mist-600">
            {BRAND.vendor} · {PLATFORM_VERSION} · role-based access control
          </p>
        </section>
      </div>
    </div>
  );
}
