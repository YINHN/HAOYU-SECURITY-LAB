import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useApiMode } from "../lib/api";
import { BRAND, PLATFORM_VERSION } from "../lib/brand";
import { ROLE_DUTIES } from "../lib/roles";
import type { User } from "../lib/types";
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
  {
    group: "SYSTEM",
    label: "系统管理",
    items: [{ to: "/users", label: "用户管理", code: "USERS", permission: "user:manage" }],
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

function NavSections({ can, onNavigate }: { can: (permission: string) => boolean; onNavigate?: () => void }) {
  return (
    <>
      {navigation.map((section, sectionIndex) => {
        const items = section.items.filter((item) => can(item.permission));
        if (items.length === 0) return null;
        return (
          <div key={section.group}>
            <div className="flex items-center gap-2 px-2">
              <span className="font-mono text-[11px] uppercase tracking-[0.26em] text-cyber-400/35">0{sectionIndex + 1}</span>
              <p className="font-mono text-[11px] uppercase tracking-[0.26em] text-mist-600">{section.group}</p>
              <span className="h-px flex-1 bg-gradient-to-r from-cyber-400/20 to-transparent" />
            </div>
            <div className="mt-2.5 flex flex-col gap-1">
              {items.map((item, index) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      "group relative flex items-center justify-between border border-transparent px-3 py-2.5 transition-all",
                      isActive
                        ? "border-line-strong bg-cyber-500/[0.08] text-cyber-300 shadow-[inset_2px_0_0_0_var(--color-cyber-400)]"
                        : "text-mist-300 hover:border-line-strong hover:bg-ink-900/70 hover:text-mist-100",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span className="flex items-center gap-3">
                        <span className={cn("font-mono text-[11px]", isActive ? "text-cyber-400/80" : "text-mist-600")}>
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="text-[14px] tracking-[0.04em]">{item.label}</span>
                      </span>
                      <span className="font-mono text-[10px] tracking-[0.18em] text-mist-600 group-hover:text-cyber-400/50">{item.code}</span>
                      {isActive ? <span className="absolute -left-px top-1/2 h-5 w-px -translate-y-1/2 bg-cyber-300 shadow-[0_0_10px_rgba(176,37,54,0.45)]" /> : null}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}

function OperatorCard({ user, onLogout }: { user: User | null; onLogout: () => void }) {
  return (
    <div className="relative border border-line bg-[#101013] px-3 py-3">
      <div className="flex items-center justify-between">
        <span className="hud-kicker text-cyber-400/40">operator</span>
        <span className="border border-cyber-400/30 bg-cyber-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.18em] text-cyber-300">
          {user?.role.toUpperCase()}
        </span>
      </div>
      <p className="mt-2 text-[14px] font-medium text-mist-100">{user?.displayName || user?.username}</p>
      <p className="mt-0.5 font-mono text-[12px] text-mist-500">
        {user?.roleLabel} / {user?.username}
      </p>
      <p className="mt-2 line-clamp-2 text-[12px] leading-8 text-mist-600">{user ? ROLE_DUTIES[user.role] : ""}</p>
      <button
        className="mt-3 w-full border border-line-strong px-2 py-1.5 font-mono text-[12px] uppercase tracking-[0.14em] text-mist-400 transition-colors hover:border-rose-400/50 hover:text-rose-400"
        onClick={onLogout}
      >
        退出登录 / sign out
      </button>
    </div>
  );
}

export function Layout() {
  const { user, logout, can } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const mode = useApiMode();
  const now = useClock();
  const clock = now.toLocaleTimeString("zh-CN", { hour12: false });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);

  // 内容区独立滚动：切换路由时回到顶部，避免新页面沿用上一个页面的滚动位置。
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [location.pathname]);

  // 路由变化后收起抽屉，避免窄屏切换页面时遮住内容。
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const signOut = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <div className="relative flex h-[100dvh] overflow-hidden">
      <div key={location.pathname} className="route-sweep no-print" aria-hidden="true" />

      {/* 桌面侧栏：整体固定，导航区内部滚动，操作员卡片常驻底部 */}
      <aside className="no-print relative hidden h-full w-[264px] shrink-0 flex-col border-r border-line bg-[#0b0b0d]/92 px-4 py-5 lg:flex">
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.022)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.022)_1px,transparent_1px)] bg-[size:32px_32px]" />
        <NavLink to="/" className="relative flex shrink-0 items-center gap-3">
          <span className="relative grid h-11 w-11 place-items-center border border-cyber-400/50 bg-cyber-500/10 font-mono text-sm font-bold tracking-wider text-cyber-300">
            HY
            <span className="absolute -right-1 -top-1 h-2 w-2 border-r border-t border-cyber-300" />
            <span className="absolute -bottom-1 -left-1 h-2 w-2 border-b border-l border-cyber-300" />
          </span>
          <span className="leading-tight">
            <span className="block text-[14px] font-semibold tracking-[0.08em] text-mist-100">{BRAND.nameZh}</span>
            <span className="mt-1 block font-mono text-[10px] uppercase tracking-[0.22em] text-cyber-400/45">{BRAND.nameEn}</span>
          </span>
        </NavLink>

        <div className="relative mt-5 flex shrink-0 items-center justify-between border-y border-line py-2 font-mono text-[11px] uppercase tracking-[0.2em] text-mist-600">
          <span>command node</span>
          <span className="flex items-center gap-1.5 text-jade-400">
            <span className="pulse-live h-1.5 w-1.5 rounded-full bg-jade-400" />
            online
          </span>
        </div>

        <nav className="relative mt-6 flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto overscroll-contain pr-1">
          <NavSections can={can} />
        </nav>

        <div className="relative mt-4 shrink-0">
          <OperatorCard user={user} onLogout={signOut} />
          <div className="relative mt-4 flex items-center justify-between px-1 font-mono text-[11px] tracking-wide text-mist-600">
            <span>{PLATFORM_VERSION}</span>
            <span className={cn("flex items-center gap-1.5", mode === "mock" ? "text-amber-400" : "text-jade-400")}>
              <span className={cn("h-1.5 w-1.5", mode === "mock" ? "bg-amber-400" : "bg-jade-400")} />
              {mode === "mock" ? "MOCK LINK" : "LIVE LINK"}
            </span>
          </div>
        </div>
      </aside>

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="no-print z-30 flex shrink-0 items-center justify-between gap-4 border-b border-line bg-[#08080a]/92 px-4 py-2.5 backdrop-blur-xl lg:px-7">
          <div className="flex items-center gap-2.5 lg:hidden">
            <button
              onClick={() => setDrawerOpen(true)}
              aria-label="打开导航菜单"
              aria-expanded={drawerOpen}
              className="grid h-9 w-9 place-items-center border border-line-strong text-mist-400 transition-colors hover:border-cyber-400/50 hover:text-cyber-300"
            >
              <span className="flex flex-col gap-[3px]">
                <span className="block h-px w-4 bg-current" />
                <span className="block h-px w-4 bg-current" />
                <span className="block h-px w-4 bg-current" />
              </span>
            </button>
            <span className="grid h-8 w-8 place-items-center border border-cyber-400/40 bg-cyber-500/10 font-mono text-[12px] font-bold text-cyber-300">
              HY
            </span>
            <span className="text-sm font-semibold text-mist-100">{BRAND.shortZh}</span>
          </div>
          <div className="hidden items-center gap-3 font-mono text-[12px] uppercase tracking-[0.24em] text-mist-600 lg:flex">
            <span className="text-cyber-400/60">{BRAND.shortEn}</span>
            <span className="text-cyber-400/25">//</span>
            <span>authorized range only</span>
            <span className="text-cyber-400/25">//</span>
            <span className="text-jade-400/70">all sessions audited</span>
          </div>
          <div className="flex items-center gap-3">
            <div className="hidden items-center gap-2 border-r border-line pr-3 font-mono text-[12px] text-mist-500 sm:flex">
              <span className="text-cyber-400/40">CST</span>
              <span className="hud-readout text-[14px] text-mist-200">{clock}</span>
            </div>
            {mode === "mock" ? (
              <span className="border border-amber-400/40 bg-amber-400/10 px-2 py-1 font-mono text-[11px] uppercase tracking-[0.18em] text-amber-400">
                mock
              </span>
            ) : null}
            <NavLink
              to="/"
              className="border border-line-strong px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-mist-500 transition-colors hover:border-line-strong hover:text-cyber-300"
            >
              门户
            </NavLink>
            <button
              className="border border-line-strong px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-mist-500 transition-colors hover:border-rose-400/40 hover:text-rose-400 sm:hidden"
              onClick={signOut}
            >
              退出
            </button>
          </div>
        </header>

        <DataTicker
          className="no-print shrink-0"
          items={[
            "RED TEAM RANGE ONLINE",
            "AUTHORIZED TARGET 10.60.0.0/16",
            "ALL SESSIONS AUDITED",
            "ATTACK PATH TELEMETRY ACTIVE",
            "ARCHIVE IMMUTABLE",
            "HYSL / OFFENSIVE OPERATIONS",
          ]}
        />

        {/* 只有内容区滚动，侧栏与顶栏保持不动 */}
        <main ref={mainRef} className="relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-6 lg:px-7">
          <div key={location.pathname} className="page-enter">
            <Outlet />
          </div>
        </main>
      </div>

      {/* 窄屏抽屉：导航不再挤占内容宽度 */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
            className="drawer-backdrop absolute inset-0 bg-[#050507]/82 backdrop-blur-sm"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="导航菜单"
            className="drawer-panel absolute left-0 top-0 flex h-[100dvh] w-[286px] max-w-[86vw] flex-col border-r border-line bg-[#0b0b0d] px-4 py-4 shadow-[24px_0_80px_-40px_rgba(0,0,0,1)]"
          >
          <div className="flex shrink-0 items-center justify-between">
            <NavLink to="/" onClick={() => setDrawerOpen(false)} className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center border border-cyber-400/50 bg-cyber-500/10 font-mono text-[12px] font-bold tracking-wider text-cyber-300">
                HY
              </span>
              <span className="leading-tight">
                <span className="block text-[14px] font-semibold tracking-[0.08em] text-mist-100">{BRAND.nameZh}</span>
                <span className="mt-1 block font-mono text-[10px] uppercase tracking-[0.22em] text-cyber-400/45">{BRAND.nameEn}</span>
              </span>
            </NavLink>
            <button
              onClick={() => setDrawerOpen(false)}
              aria-label="关闭导航菜单"
              className="border border-line-strong px-2 py-1 font-mono text-[11px] uppercase tracking-[0.14em] text-mist-500 transition-colors hover:border-rose-400/40 hover:text-rose-400"
            >
              esc
            </button>
          </div>

          <div className="mt-4 flex shrink-0 items-center justify-between border-y border-line py-2 font-mono text-[11px] uppercase tracking-[0.2em] text-mist-600">
            <span>command node</span>
            <span className="flex items-center gap-1.5 text-jade-400">
              <span className="pulse-live h-1.5 w-1.5 rounded-full bg-jade-400" />
              online
            </span>
          </div>

          <nav className="mt-5 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain pb-2 pr-1">
            <NavSections can={can} onNavigate={() => setDrawerOpen(false)} />
          </nav>

          <div className="mt-2 shrink-0">
            <OperatorCard user={user} onLogout={signOut} />
            <div className="mt-3 flex items-center justify-between px-1 font-mono text-[11px] tracking-wide text-mist-600">
              <span>{PLATFORM_VERSION}</span>
              <span className={cn("flex items-center gap-1.5", mode === "mock" ? "text-amber-400" : "text-jade-400")}>
                <span className={cn("h-1.5 w-1.5", mode === "mock" ? "bg-amber-400" : "bg-jade-400")} />
                {mode === "mock" ? "MOCK LINK" : "LIVE LINK"}
              </span>
            </div>
          </div>
        </aside>
        </div>
      ) : null}
    </div>
  );
}
