import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { cn } from "./ui";

const navigation = [
  { to: "/console", label: "靶场控制台", code: "CONSOLE", permission: "exercise:read" },
  { to: "/screen", label: "态势大屏", code: "SCREEN", permission: "metrics:read" },
  { to: "/studio", label: "场景工作室", code: "STUDIO", permission: "scene:publish" },
  { to: "/audit", label: "审计日志", code: "AUDIT", permission: "audit:read" },
];

export function Layout() {
  const { user, logout, can } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-screen bg-ink-950">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-ink-900/80 px-4 py-6 lg:flex">
        <NavLink to="/" className="flex items-center gap-3 px-2">
          <span className="grid h-9 w-9 place-items-center rounded-lg border border-cyber-500/40 bg-cyber-500/10 font-mono text-sm font-bold text-cyber-300">
            HY
          </span>
          <span className="leading-tight">
            <span className="block text-sm font-semibold tracking-wide text-mist-100">浩宇攻防实验室</span>
            <span className="block font-mono text-[10px] uppercase tracking-[0.2em] text-mist-600">security lab</span>
          </span>
        </NavLink>

        <nav className="mt-8 flex flex-1 flex-col gap-1">
          {navigation
            .filter((item) => can(item.permission))
            .map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    "group flex items-center justify-between rounded-lg px-3 py-2.5 text-sm transition-colors",
                    isActive
                      ? "bg-cyber-500/10 text-cyber-300 shadow-[inset_2px_0_0_0_var(--color-cyber-400)]"
                      : "text-mist-300 hover:bg-ink-800 hover:text-mist-100",
                  )
                }
              >
                <span>{item.label}</span>
                <span className="font-mono text-[10px] tracking-widest text-mist-600 group-hover:text-mist-500">{item.code}</span>
              </NavLink>
            ))}
        </nav>

        <div className="mt-6 rounded-xl border border-line bg-ink-850 px-3 py-3">
          <p className="text-sm font-medium text-mist-100">{user?.displayName || user?.username}</p>
          <p className="mt-0.5 text-[11px] text-mist-500">
            {user?.roleLabel} · <span className="font-mono">{user?.username}</span>
          </p>
          <button
            className="mt-3 w-full rounded-md border border-line-strong px-2 py-1.5 text-xs text-mist-300 transition-colors hover:border-rose-400/40 hover:text-rose-400"
            onClick={async () => {
              await logout();
              navigate("/login");
            }}
          >
            退出登录
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-line bg-ink-950/80 px-6 py-3.5 backdrop-blur lg:hidden">
          <span className="text-sm font-semibold text-mist-100">浩宇攻防实验室</span>
          <button
            className="rounded-md border border-line-strong px-2 py-1 text-xs text-mist-300"
            onClick={async () => {
              await logout();
              navigate("/login");
            }}
          >
            退出
          </button>
        </header>
        <main className="min-w-0 flex-1 px-5 py-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
