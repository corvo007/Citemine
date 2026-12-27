import { type ReactNode, useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { RefreshCw, Server } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Layout } from "./Layout";
import { DrPage } from "./Pages/DrPage";
import { OnboardingPage } from "./Pages/OnboardingPage";
import { PapersPage } from "./Pages/PapersPage";
import { SearchPage } from "./Pages/SearchPage";
import { SettingsPage } from "./Pages/SettingsPage";
import { ErrorNotice } from "@/Components/ErrorNotice";
import { Button } from "@/Components/Ui";
import { needsOnboarding, useSettingsStore } from "@/Stores/SettingsStore";
import { useAuthStore } from "@/Stores/AuthStore";
import { ConnectionGate, isJsonResponse } from "@/Features/Auth/ConnectionGate";
import { apiUrl, hasCustomConnection } from "@/Lib/Api/Base";
import { isDesktopApp } from "@/Lib/Platform";
import { isAbortLike } from "@/Lib/Errors";
import { daemonHealthSchema } from "@/Types/Daemon";

export default function App() {
  const { authRequired, sessionGeneration } = useAuthStore();
  useEffect(() => {
    if (authRequired) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      // Not AbortSignal.any: it needs Safari 17.4, and the build targets Safari 16.4.
      const request = new AbortController();
      const stop = () => request.abort();
      const timeout = window.setTimeout(stop, 10_000);
      controller.signal.addEventListener("abort", stop);
      void fetch(apiUrl("/health"), { cache: "no-store", signal: request.signal })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) console.debug("CiteMine heartbeat failed", error);
        })
        .finally(() => {
          window.clearTimeout(timeout);
          controller.signal.removeEventListener("abort", stop);
        });
    }, 120_000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [authRequired, sessionGeneration]);
  return (
    <>
      <ConnectionGate />
      <Routes key={sessionGeneration}>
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
    </>
  );
}

function RequireConfigured({ children }: { children: ReactNode }) {
  const { settings, loading, error, load } = useSettingsStore();
  const { t } = useTranslation();
  const fresh = settings == null || needsOnboarding(settings);

  // Loads once; after a failure it waits for "Retry" rather than asking again in a loop.
  useEffect(() => {
    if (settings == null && !loading && error == null) void load();
  }, [error, load, loading, settings]);

  // On a separately hosted static frontend with no backend at the current origin, `/api/settings`
  // fails with 404 or non-JSON rather than 401; detect that `/health` is not CiteMine and open the
  // server connection dialog automatically so users can enter their backend URL and token.
  useEffect(() => {
    if (settings != null || error == null || isDesktopApp() || hasCustomConnection()) return;
    if (useAuthStore.getState().authRequired || useAuthStore.getState().dialogOpen) return;
    const controller = new AbortController();
    void fetch(apiUrl("/health"), { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (controller.signal.aborted) return;
        if (response.status === 404) {
          useAuthStore.getState().openDialog();
          return;
        }
        if (response.ok) {
          const parsed = isJsonResponse(response) ? daemonHealthSchema.safeParse(await response.json()) : null;
          if (parsed?.success !== true) useAuthStore.getState().openDialog();
        }
      })
      .catch((err: unknown) => {
        // Backend offline: the error notice stays, with its "Configure server" button.
        if (!isAbortLike(err)) console.warn("CiteMine /health check failed", err);
      });
    return () => controller.abort();
  }, [error, settings]);

  if (settings == null && error != null) {
    return (
      <ErrorNotice className="m-6 max-w-2xl" title={t("errors.settingsTitle")} where="settings_load" message={error}>
        <div className="flex flex-wrap gap-2">
          <Button variant="soft" icon={RefreshCw} onClick={() => void load()}>
            {t("common.retry")}
          </Button>
          {!isDesktopApp() && (
            <Button variant="primary" icon={Server} onClick={() => useAuthStore.getState().openDialog()}>
              {t("auth.configureServer")}
            </Button>
          )}
        </div>
      </ErrorNotice>
    );
  }
  if (settings == null) return <div className="p-6 text-sm text-muted">{t("common.loadingConfig")}</div>;
  if (fresh) return <Navigate to="/onboarding" replace />;
  return <>{children}</>;
}
