import { lazy, Suspense, type ReactNode } from "react";
import { Link, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { Layout } from "./components/Layout";
import { useAuth } from "./lib/auth";
import { BRAND } from "./lib/brand";
import LoginPage from "./pages/Login";
import PortalPage from "./pages/Portal";

// 大屏（ECharts）、工作台（xterm）等按需加载，保证门户首屏轻量。
const ScreenPage = lazy(() => import("./pages/Screen"));
const ConsolePage = lazy(() => import("./pages/Console"));
const StudioPage = lazy(() => import("./pages/Studio"));
const AuditPage = lazy(() => import("./pages/Audit"));
const SceneDetailPage = lazy(() => import("./pages/SceneDetail"));
const WorkbenchPage = lazy(() => import("./pages/Workbench"));
const ReviewPage = lazy(() => import("./pages/Review"));

function PageFallback() {
  return (
    <div className="grid min-h-[40vh] place-items-center">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-line-strong border-t-cyber-400" />
    </div>
  );
}

function Guard() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-ink-950">
        <div className="flex flex-col items-center gap-3">
          <span className="h-8 w-8 animate-spin rounded-full border-2 border-line-strong border-t-cyber-400" />
          <span className="font-mono text-xs uppercase tracking-[0.3em] text-mist-600">loading</span>
        </div>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

// 路由级权限：任一权限点满足即可进入，否则回到 403 提示页。
function Permit({ anyOf, children }: { anyOf: string[]; children: ReactNode }) {
  const { can } = useAuth();
  if (!anyOf.some((permission) => can(permission))) return <Navigate to="/403" replace />;
  return <>{children}</>;
}

function Forbidden() {
  const { user, landing } = useAuth();
  return (
    <div className="mx-auto max-w-xl py-16 text-center">
      <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-mist-600">access denied</p>
      <h1 className="mt-4 text-2xl font-semibold text-mist-100">当前角色无权访问该页面</h1>
      <p className="mt-3 text-sm leading-7 text-mist-500">
        {user ? `${user.displayName}（${user.roleLabel}）的路由与菜单由权限点驱动。` : "请先登录。"}
        如需调整职责，请联系演练负责人与靶场管理员，权限变更会写入审计。
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <Link to={landing} className="rounded-lg bg-cyber-500 px-4 py-2 text-sm font-medium text-ink-950 hover:bg-cyber-400">
          返回我的工作区
        </Link>
        <Link to="/" className="rounded-lg border border-line-strong px-4 py-2 text-sm text-mist-300 hover:text-cyber-300">
          返回门户
        </Link>
      </div>
      <p className="mt-10 font-mono text-[10px] uppercase tracking-[0.25em] text-mist-600">
        {BRAND.shortEn} / role-based access control
      </p>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<PortalPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route element={<Guard />}>
        <Route
          element={
            <Suspense fallback={<PageFallback />}>
              <Layout />
            </Suspense>
          }
        >
          <Route
            path="/console"
            element={
              <Permit anyOf={["exercise:read"]}>
                <Suspense fallback={<PageFallback />}>
                  <ConsolePage />
                </Suspense>
              </Permit>
            }
          />
          <Route
            path="/scenes/:key"
            element={
              <Permit anyOf={["scene:read"]}>
                <Suspense fallback={<PageFallback />}>
                  <SceneDetailPage />
                </Suspense>
              </Permit>
            }
          />
          <Route
            path="/workbench/:instanceId"
            element={
              <Permit anyOf={["terminal:attach"]}>
                <Suspense fallback={<PageFallback />}>
                  <WorkbenchPage />
                </Suspense>
              </Permit>
            }
          />
          <Route
            path="/review/:instanceId"
            element={
              <Permit anyOf={["score:read:self", "score:read:all"]}>
                <Suspense fallback={<PageFallback />}>
                  <ReviewPage />
                </Suspense>
              </Permit>
            }
          />
          <Route
            path="/screen"
            element={
              <Permit anyOf={["metrics:read"]}>
                <Suspense fallback={<PageFallback />}>
                  <ScreenPage />
                </Suspense>
              </Permit>
            }
          />
          <Route
            path="/studio"
            element={
              <Permit anyOf={["scene:publish"]}>
                <Suspense fallback={<PageFallback />}>
                  <StudioPage />
                </Suspense>
              </Permit>
            }
          />
          <Route
            path="/audit"
            element={
              <Permit anyOf={["audit:read"]}>
                <Suspense fallback={<PageFallback />}>
                  <AuditPage />
                </Suspense>
              </Permit>
            }
          />
          <Route path="/403" element={<Forbidden />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
