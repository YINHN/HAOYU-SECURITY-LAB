import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useApiMode } from "../lib/api";
import { BRAND, PLATFORM_VERSION } from "../lib/brand";
import { ROLE_DUTIES } from "../lib/roles";
import { cn } from "./ui";

const navigation = [
  {
    group: "演练",
    items: [
      { to: "/console", label: "演练大厅", code: "HALL", permission: "exercise:read" },
      { to: "/screen", label: "态势大屏", code: "SCREEN", permission: "metrics:read" },
    ],
  },
  {
    group: "治理",
    items: [
      { to: "/audit", label: "审计日志", code: "AUDIT", permission: "audit:read" },
      { to: "/studio", label: "场景工作室", code: "STUDIO", permission: "scene:publish" },
    ],
  },
];

export function Layout() {
  const { user, logout, can } = useAuth();
  const navigate = useNavigate();
  const mode = useApiMode();

  return (
    <div className="flex min-h-screen bg-ink-950">
      <aside className="no-print hidden w-60 shrink-0 flex-col border-r border-line bg-ink-900/80 px-4 py-6 lg:flex">
        <NavLink to="/" className="flex items-center gap-3 px-2">
          <span className="grid h-9 w-9 place-items-center rounded-lg border border-cyber-500/40 bg-cyber-500/10 font-mono text-xs font-bold tracking-wider text-cyber-300">
            HY
          </span>
          <span className="leading-tight">
            <span className="block text-sm font-semibold tracking-wide text-mist-100">{BRAND.nameZh}</span>
            <span className="block font-mono text-[9px] uppercase tracking-[0.16em] text-mist-600">{BRAND.nameEn}</span>
          </span>
        </NavLink>

        <nav className="mt-8 flex flex-1 flex-col gap-6">
          {navigation.map((section) => {
            const items = section.items.filter((item) => can(item.permission));
            if (items.length === 0) return null;
            return (
              <div key={section.group}>
                <p className="px-3 font-mono text-[10px] uppercase tracking-[0.3em] text-mist-600">{section.group}</p>
                <div className="mt-2 flex flex-col gap-1">
                  {items.map((item) => (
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
                </div>
              </div>
            );
          })}
        </nav>

        <div className="mt-6 rounded-xl border border-line bg-ink-850 px-3 py-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-mist-100">{user?.displayName || user?.username}</p>
            <span className="rounded border border-cyber-500/30 bg-cyber-500/10 px-1.5 py-0.5 font-mono text-[9px] text-cyber-300">
              {user?.role.toUpperCase()}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-mist-500">
            {user?.roleLabel} · <span className="font-mono">{user?.username}</span>
          </p>
          <p className="mt-2 text-[10px] leading-5 text-mist-600">{user ? ROLE_DUTIES[user.role] : ""}</p>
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

        <div className="mt-4 flex items-center justify-between px-1 font-mono text-[10px] text-mist-600">
          <span>{PLATFORM_VERSION}</span>
          <span className={cn("flex items-center gap-1", mode === "mock" ? "text-amber-400" : "text-jade-400")}>
            <span className={cn("h-1.5 w-1.5 rounded-full", mode === "mock" ? "bg-amber-400" : "bg-jade-400")} />
            {mode === "mock" ? "MOCK 适配层" : "实时接口"}
          </span>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print flex items-center justify-between gap-4 border-b border-line bg-ink-950/80 px-5 py-3 backdrop-blur lg:px-8">
          <div className="flex items-center gap-3 lg:hidden">
            <span className="grid h-8 w-8 place-items-center rounded-lg border border-cyber-500/40 bg-cyber-500/10 font-mono text-[10px] font-bold text-cyber-300">
              HY
            </span>
            <span className="text-sm font-semibold text-mist-100">{BRAND.shortZh}</span>
          </div>
          <div className="hidden items-center gap-2 text-[11px] text-mist-600 lg:flex">
            <span className="font-mono uppercase tracking-[0.3em]">{BRAND.shortEn}</span>
            <span className="text-line-strong">/</span>
            <span>{BRAND.slogan}</span>
          </div>
          <div className="flex items-center gap-2">
            {mode === "mock" ? (
              <span className="rounded border border-amber-400/40 bg-amber-400/10 px-2 py-1 font-mono text-[10px] text-amber-400">
                MOCK
              </span>
            ) : null}
            <NavLink to="/" className="rounded-md border border-line-strong px-2.5 py-1.5 text-[11px] text-mist-400 transition-colors hover:text-mist-100">
              门户
            </NavLink>
            <button
              className="rounded-md border border-line-strong px-2.5 py-1.5 text-[11px] text-mist-400 transition-colors hover:border-rose-400/40 hover:text-rose-400 lg:hidden"
              onClick={async () => {
                await logout();
                navigate("/login");
              }}
            >
              退出
            </button>
          </div>
        </header>
        <nav className="no-print flex gap-1 overflow-x-auto border-b border-line px-4 py-2 lg:hidden">
          {navigation
            .flatMap((section) => section.items)
            .filter((item) => can(item.permission))
            .map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    "shrink-0 rounded-md px-3 py-1.5 text-xs transition-colors",
                    isActive ? "bg-cyber-500/10 text-cyber-300" : "text-mist-400 hover:text-mist-100",
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
        </nav>
        <main className="min-w-0 flex-1 px-5 py-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
