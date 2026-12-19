import { lazy, Suspense } from "react";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { useAuth } from "./lib/auth";
import LoginPage from "./pages/Login";
import PortalPage from "./pages/Portal";

// 大屏（ECharts）与控制台（终端）按需加载，保证门户首屏轻量。
const ScreenPage = lazy(() => import("./pages/Screen"));
const ConsolePage = lazy(() => import("./pages/Console"));
const StudioPage = lazy(() => import("./pages/Studio"));
const AuditPage = lazy(() => import("./pages/Audit"));

function PageFallback() {
  return (
    <div className="grid min-h-[40vh] place-items-center">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-line-strong border-t-cyber-400" />
    </div>
  );
}

function Guard() {
  const { user, loading } = useAuth();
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
  if (!user) return <Navigate to="/login" replace />;
  return <Outlet />;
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
              <Suspense fallback={<PageFallback />}>
                <ConsolePage />
              </Suspense>
            }
          />
          <Route
            path="/screen"
            element={
              <Suspense fallback={<PageFallback />}>
                <ScreenPage />
              </Suspense>
            }
          />
          <Route
            path="/studio"
            element={
              <Suspense fallback={<PageFallback />}>
                <StudioPage />
              </Suspense>
            }
          />
          <Route
            path="/audit"
            element={
              <Suspense fallback={<PageFallback />}>
                <AuditPage />
              </Suspense>
            }
          />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
