import { lazy, Suspense, type ReactNode } from "react";
import { Link, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { Layout } from "./components/Layout";
import { useAuth } from "./lib/auth";
import { BRAND } from "./lib/brand";
import LoginPage from "./pages/Login";
import PortalPage from "./pages/Portal";
import TutorialPage from "./pages/Tutorial";

// 大屏（ECharts）、工作台（xterm）等按需加载，保证门户首屏轻量。
const ScreenPage = lazy(() => import("./pages/Screen"));
const ConsolePage = lazy(() => import("./pages/Console"));
const NewExercisePage = lazy(() => import("./pages/NewExercise"));
const ExerciseDetailPage = lazy(() => import("./pages/ExerciseDetail"));
const StudioPage = lazy(() => import("./pages/Studio"));
const AuditPage = lazy(() => import("./pages/Audit"));
const SceneDetailPage = lazy(() => import("./pages/SceneDetail"));
const WorkbenchPage = lazy(() => import("./pages/Workbench"));
const ReviewPage = lazy(() => import("./pages/Review"));
const UsersPage = lazy(() => import("./pages/Users"));
const RangePage = lazy(() => import("./pages/Range"));
const ArchivesPage = lazy(() => import("./pages/Archives"));

function PageFallback() {
  return (
    <div className="grid min-h-[40vh] place-items-center">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-line-strong border-t-cyber-400" />
    </div>
  );
}

function Booting() {
  return (
    <div className="grid min-h-screen place-items-center bg-ink-950">
      <div className="flex flex-col items-center gap-3">
        <span className="h-8 w-8 animate-spin rounded-full border-2 border-line-strong border-t-cyber-400" />
        <span className="font-mono text-xs uppercase tracking-[0.3em] text-mist-600">loading</span>
      </div>
    </div>
  );
}

function Guard() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Booting />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

// 仅未登录可见：已登录访问 /login 直接回到本角色的落地页。
function PublicOnly({ children }: { children: ReactNode }) {
  const { user, loading, landing } = useAuth();
  if (loading) return <Booting />;
  if (user) return <Navigate to={landing} replace />;
  return <>{children}</>;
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
    <div className="relative mx-auto max-w-2xl px-4 py-16 text-center">
      <div className="pointer-events-none absolute inset-x-10 top-8 h-40 bg-[radial-gradient(ellipse,rgba(192,57,43,0.12),transparent_65%)]" />
      <div className="relative">
        <p className="hud-kicker text-rose-400/60">access denied / 403</p>
        <p className="hud-readout mt-3 text-[clamp(3.5rem,9vw,6rem)] font-bold leading-none text-rose-400/80">403</p>
        <h1 className="mt-4 text-2xl font-semibold tracking-wide text-mist-100">当前角色无权访问该页面</h1>
        <p className="mx-auto mt-3 max-w-lg text-[13px] leading-8 text-mist-500">
          {user ? `${user.displayName}（${user.roleLabel}）的路由与菜单由权限点驱动。` : "请先登录。"}
          如需调整职责，请联系演练负责人与靶场管理员，权限变更会写入审计。
        </p>
        <div className="mt-7 flex justify-center gap-3">
          <Link
            to={landing}
            className="border border-cyber-400/45 bg-cyber-500/10 px-5 py-2.5 font-mono text-[12px] uppercase tracking-[0.14em] text-cyber-300 transition-colors hover:border-cyber-400 hover:bg-cyber-500/20 hover:text-mist-100"
          >
            返回我的工作区
          </Link>
          <Link to="/" className="border border-line-strong px-5 py-2.5 font-mono text-[12px] uppercase tracking-[0.14em] text-mist-400 transition-colors hover:border-line-strong hover:text-cyber-300">
            返回门户
          </Link>
        </div>
        <p className="mt-10 font-mono text-[11px] uppercase tracking-[0.26em] text-mist-600">
          {BRAND.shortEn} / role-based access control / attempt recorded
        </p>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<PortalPage />} />
      <Route
        path="/login"
        element={
          <PublicOnly>
            <LoginPage />
          </PublicOnly>
        }
      />
      <Route path="/tutorial" element={<TutorialPage />} />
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
            path="/console/new"
            element={
              <Permit anyOf={["exercise:manage"]}>
                <Suspense fallback={<PageFallback />}>
                  <NewExercisePage />
                </Suspense>
              </Permit>
            }
          />
          <Route
            path="/exercises/:id"
            element={
              <Permit anyOf={["exercise:read"]}>
                <Suspense fallback={<PageFallback />}>
                  <ExerciseDetailPage />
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
          <Route
            path="/users"
            element={
              <Permit anyOf={["user:manage"]}>
                <Suspense fallback={<PageFallback />}>
                  <UsersPage />
                </Suspense>
              </Permit>
            }
          />
          <Route
            path="/range"
            element={
              <Permit anyOf={["scene:publish"]}>
                <Suspense fallback={<PageFallback />}>
                  <RangePage />
                </Suspense>
              </Permit>
            }
          />
          <Route
            path="/archives"
            element={
              <Permit anyOf={["report:archive:read"]}>
                <Suspense fallback={<PageFallback />}>
                  <ArchivesPage />
                </Suspense>
              </Permit>
            }
          />
          <Route path="/403" element={<Forbidden />} />
        </Route>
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
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
