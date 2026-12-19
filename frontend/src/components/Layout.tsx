import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useApiMode } from "../lib/api";
import { BRAND, PLATFORM_VERSION } from "../lib/brand";
import { ROLE_DUTIES } from "../lib/roles";
import { cn, DataTicker } from "./ui";

const navigation = [
  {
    group: "OPERATIONS",
    label: "演练",
    items: [
      { to: "/console", label: "演练大厅", code: "HALL", permission: "exercise:read" },
      { to: "/screen", label: "态势大屏", code: "SCREEN", permission: "metrics:read" },
    ],
  },
  {
    group: "GOVERNANCE",
    label: "治理",
    items: [
      { to: "/audit", label: "审计日志", code: "AUDIT", permission: "audit:read" },
      { to: "/studio", label: "场景工作室", code: "STUDIO", permission: "scene:publish" },
    ],
  },
];

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export function Layout() {
  const { user, logout, can } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const mode = useApiMode();
  const now = useClock();
  const clock = now.toLocaleTimeString("zh-CN", { hour12: false });

  return (
    <div className="relative flex min-h-screen overflow-x-hidden">
      <div key={location.pathname} className="route-sweep no-print" aria-hidden="true" />
      <aside className="no-print relative hidden w-[264px] shrink-0 flex-col border-r border-cyber-400/15 bg-[#0b0b0d]/92 px-4 py-5 lg:flex">
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.022)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.022)_1px,transparent_1px)] bg-[size:32px_32px]" />
        <NavLink to="/" className="relative flex items-center gap-3">
          <span className="relative grid h-11 w-11 place-items-center border border-cyber-400/50 bg-cyber-500/10 font-mono text-sm font-bold tracking-wider text-cyber-300 shadow-[0_0_24px_-8px_rgba(176,37,54,0.4)]">
            HY
            <span className="absolute -right-1 -top-1 h-2 w-2 border-r border-t border-cyber-300" />
            <span className="absolute -bottom-1 -left-1 h-2 w-2 border-b border-l border-cyber-300" />
          </span>
          <span className="leading-tight">
            <span className="block text-[13px] font-semibold tracking-[0.08em] text-mist-100">{BRAND.nameZh}</span>
            <span className="mt-1 block font-mono text-[8px] uppercase tracking-[0.22em] text-cyber-400/45">{BRAND.nameEn}</span>
          </span>
        </NavLink>

        <div className="relative mt-5 flex items-center justify-between border-y border-cyber-400/10 py-2 font-mono text-[9px] uppercase tracking-[0.2em] text-mist-600">
          <span>command node</span>
          <span className="flex items-center gap-1.5 text-jade-400">
            <span className="pulse-live h-1.5 w-1.5 rounded-full bg-jade-400" />
            online
          </span>
        </div>

        <nav className="relative mt-6 flex flex-1 flex-col gap-7">
          {navigation.map((section, sectionIndex) => {
            const items = section.items.filter((item) => can(item.permission));
            if (items.length === 0) return null;
            return (
              <div key={section.group}>
                <div className="flex items-center gap-2 px-2">
                  <span className="font-mono text-[9px] uppercase tracking-[0.26em] text-cyber-400/35">0{sectionIndex + 1}</span>
                  <p className="font-mono text-[9px] uppercase tracking-[0.26em] text-mist-600">{section.group}</p>
                  <span className="h-px flex-1 bg-gradient-to-r from-cyber-400/20 to-transparent" />
                </div>
                <div className="mt-2.5 flex flex-col gap-1">
                  {items.map((item, index) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={({ isActive }) =>
                        cn(
                          "group relative flex items-center justify-between border border-transparent px-3 py-2.5 transition-all",
                          isActive
                            ? "border-cyber-400/25 bg-cyber-500/[0.08] text-cyber-300 shadow-[inset_2px_0_0_0_var(--color-cyber-400),0_0_26px_-16px_rgba(176,37,54,0.4)]"
                            : "text-mist-300 hover:border-cyber-400/15 hover:bg-ink-900/70 hover:text-mist-100",
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <span className="flex items-center gap-3">
                            <span className={cn("font-mono text-[9px]", isActive ? "text-cyber-400/80" : "text-mist-600")}>
                              {String(index + 1).padStart(2, "0")}
                            </span>
                            <span className="text-[13px] tracking-[0.04em]">{item.label}</span>
                          </span>
                          <span className="font-mono text-[8px] tracking-[0.18em] text-mist-600 group-hover:text-cyber-400/50">{item.code}</span>
                          {isActive ? <span className="absolute -left-px top-1/2 h-5 w-px -translate-y-1/2 bg-cyber-300 shadow-[0_0_10px_rgba(176,37,54,0.45)]" /> : null}
                        </>
                      )}
                    </NavLink>
                  ))}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="relative mt-6 border border-cyber-400/15 bg-[#101013] px-3 py-3">
          <div className="flex items-center justify-between">
            <span className="hud-kicker text-cyber-400/40">operator</span>
            <span className="border border-cyber-400/30 bg-cyber-500/10 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.18em] text-cyber-300">
              {user?.role.toUpperCase()}
            </span>
          </div>
          <p className="mt-2 text-[13px] font-medium text-mist-100">{user?.displayName || user?.username}</p>
          <p className="mt-0.5 font-mono text-[10px] text-mist-500">
            {user?.roleLabel} / {user?.username}
          </p>
          <p className="mt-2 line-clamp-2 text-[10px] leading-5 text-mist-600">{user ? ROLE_DUTIES[user.role] : ""}</p>
          <button
            className="mt-3 w-full border border-line-strong px-2 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-mist-400 transition-colors hover:border-rose-400/50 hover:text-rose-400"
            onClick={async () => {
              await logout();
              navigate("/login");
            }}
          >
            退出登录 / sign out
          </button>
        </div>

        <div className="relative mt-4 flex items-center justify-between px-1 font-mono text-[9px] tracking-wide text-mist-600">
          <span>{PLATFORM_VERSION}</span>
          <span className={cn("flex items-center gap-1.5", mode === "mock" ? "text-amber-400" : "text-jade-400")}>
            <span className={cn("h-1.5 w-1.5", mode === "mock" ? "bg-amber-400" : "bg-jade-400")} />
            {mode === "mock" ? "MOCK LINK" : "LIVE LINK"}
          </span>
        </div>
      </aside>

      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-cyber-400/15 bg-[#08080a]/92 px-4 py-2.5 backdrop-blur-xl lg:px-7">
          <div className="flex items-center gap-3 lg:hidden">
            <span className="grid h-8 w-8 place-items-center border border-cyber-400/40 bg-cyber-500/10 font-mono text-[10px] font-bold text-cyber-300">
              HY
            </span>
            <span className="text-sm font-semibold text-mist-100">{BRAND.shortZh}</span>
          </div>
          <div className="hidden items-center gap-3 font-mono text-[10px] uppercase tracking-[0.24em] text-mist-600 lg:flex">
            <span className="text-cyber-400/60">{BRAND.shortEn}</span>
            <span className="text-cyber-400/25">//</span>
            <span>authorized range only</span>
            <span className="text-cyber-400/25">//</span>
            <span className="text-jade-400/70">all sessions audited</span>
          </div>
          <div className="flex items-center gap-3">
            <div className="hidden items-center gap-2 border-r border-line pr-3 font-mono text-[10px] text-mist-500 sm:flex">
              <span className="text-cyber-400/40">CST</span>
              <span className="hud-readout text-[13px] text-mist-200">{clock}</span>
            </div>
            {mode === "mock" ? (
              <span className="border border-amber-400/40 bg-amber-400/10 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.18em] text-amber-400">
                mock
              </span>
            ) : null}
            <NavLink
              to="/"
              className="border border-line-strong px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-mist-500 transition-colors hover:border-cyber-400/40 hover:text-cyber-300"
            >
              门户
            </NavLink>
            <button
              className="border border-line-strong px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-mist-500 transition-colors hover:border-rose-400/40 hover:text-rose-400 lg:hidden"
              onClick={async () => {
                await logout();
                navigate("/login");
              }}
            >
              退出
            </button>
          </div>
        </header>

        <DataTicker
          className="no-print"
          items={[
            "RED TEAM RANGE ONLINE",
            "AUTHORIZED TARGET 10.60.0.0/16",
            "ALL SESSIONS AUDITED",
            "ATTACK PATH TELEMETRY ACTIVE",
            "ARCHIVE IMMUTABLE",
            "HYSL / OFFENSIVE OPERATIONS",
          ]}
        />

        <nav className="no-print flex gap-1 overflow-x-auto border-b border-cyber-400/10 px-4 py-2 lg:hidden">
          {navigation
            .flatMap((section) => section.items)
            .filter((item) => can(item.permission))
            .map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    "shrink-0 border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] transition-colors",
                    isActive
                      ? "border-cyber-400/30 bg-cyber-500/10 text-cyber-300"
                      : "border-transparent text-mist-500 hover:text-mist-100",
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
        </nav>

        <main className="relative min-w-0 flex-1 px-4 py-6 lg:px-7">
          <div key={location.pathname} className="page-enter">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
