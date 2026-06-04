import { type ReactNode, useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./Layout";
import { DrPage } from "./pages/DrPage";
import { OnboardingPage } from "./pages/OnboardingPage";
import { PapersPage } from "./pages/PapersPage";
import { SearchPage } from "./pages/SearchPage";
import { SettingsPage } from "./pages/SettingsPage";
import { isDemoMode } from "@/lib/demo";
import { isSettingsConfigured, useSettingsStore } from "@/stores/settingsStore";

export default function App() {
  return (
    <Routes>
      <Route path="/onboarding" element={<OnboardingPage />} />
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/search" replace />} />
        <Route
          path="/search"
          element={
            <RequireConfigured>
              <SearchPage />
            </RequireConfigured>
          }
        />
        <Route
          path="/search/:id"
          element={
            <RequireConfigured>
              <SearchPage />
            </RequireConfigured>
          }
        />
        <Route
          path="/dr"
          element={
            <RequireConfigured>
              <DrPage />
            </RequireConfigured>
          }
        />
        <Route
          path="/dr/:id"
          element={
            <RequireConfigured>
              <DrPage />
            </RequireConfigured>
          }
        />
        <Route
          path="/papers"
          element={
            <RequireConfigured>
              <PapersPage />
            </RequireConfigured>
          }
        />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>
    </Routes>
  );
}

function RequireConfigured({ children }: { children: ReactNode }) {
  const { settings, loading, error, load } = useSettingsStore();

  useEffect(() => {
    if (settings == null && !loading) void load();
  }, [load, loading, settings]);

  if (isDemoMode()) return <>{children}</>;
  if (settings == null && loading) return <div className="p-6 text-sm text-slate-500">正在加载配置...</div>;
  if (error != null) return <div className="p-6 text-sm text-red-600">{error}</div>;
  if (!isSettingsConfigured(settings)) return <Navigate to="/onboarding" replace />;
  return <>{children}</>;
}
