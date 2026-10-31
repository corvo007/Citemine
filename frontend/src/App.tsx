import { type ReactNode, useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Layout } from "./Layout";
import { DrPage } from "./Pages/DrPage";
import { OnboardingPage } from "./Pages/OnboardingPage";
import { PapersPage } from "./Pages/PapersPage";
import { SearchPage } from "./Pages/SearchPage";
import { SettingsPage } from "./Pages/SettingsPage";
import { ErrorNotice } from "@/Components/ErrorNotice";
import { Button } from "@/Components/Ui";
import { clearDemoMode, useDemoMode } from "@/Lib/Demo";
import { isSettingsConfigured, useSettingsStore } from "@/Stores/SettingsStore";
import { apiUrl } from "@/Lib/Api/Base";

export default function App() {
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      void fetch(apiUrl("/health"), {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) console.debug("CiteMine heartbeat failed", error);
      });
    }, 120_000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, []);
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
  const demo = useDemoMode();
  const { t } = useTranslation();
  const configured = isSettingsConfigured(settings);

  // Loads once; after a failure it waits for "Retry" rather than asking again in a loop.
  useEffect(() => {
    if (settings == null && !loading && error == null) void load();
  }, [error, load, loading, settings]);

  useEffect(() => {
    if (configured && demo) clearDemoMode();
  }, [configured, demo]);

  if (demo && !configured) return <>{children}</>;
  if (settings == null && error != null) {
    return (
      <ErrorNotice className="m-6 max-w-2xl" title={t("errors.settingsTitle")} message={error}>
        <Button variant="soft" icon={RefreshCw} onClick={() => void load()}>
          {t("common.retry")}
        </Button>
      </ErrorNotice>
    );
  }
  if (settings == null) return <div className="p-6 text-sm text-muted">{t("common.loadingConfig")}</div>;
  if (!configured) return <Navigate to="/onboarding" replace />;
  return <>{children}</>;
}
