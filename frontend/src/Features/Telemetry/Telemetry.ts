import * as Sentry from "@sentry/browser";
import { create } from "zustand";
import { api } from "@/Lib/Api/Client";
import { apiUrl, authHeaders } from "@/Lib/Api/Base";
import { isDesktopApp } from "@/Lib/Platform";
import type { ClientEvent, TelemetryAction, TelemetryStatus } from "@/Types/Telemetry";

/**
 * The page's side of telemetry. The daemon owns the switch and the sending: the page shows the notice,
 * reports what happens only in the browser (copy, Word export), and sends its own crash reports through
 * the daemon (/api/telemetry/sentry), which forwards them only while telemetry is on.
 */

interface TelemetryState {
  status: TelemetryStatus | null;
  load: () => Promise<void>;
  act: (action: Exclude<TelemetryAction, { action: "track" }>) => Promise<void>;
}

export const useTelemetryStore = create<TelemetryState>((set) => ({
  status: null,
  load: async () => {
    const status = await api.telemetryStatus();
    set({ status });
    applyCrashReporting(status);
  },
  act: async (action) => {
    const status = await api.telemetryAction(action);
    set({ status });
    applyCrashReporting(status);
  },
}));

/** The notice is for a build that sends something and a user who has not turned it off. */
export function needsTelemetryNotice(status: TelemetryStatus | null): boolean {
  return status != null && !status.noticeShown && status.configured && status.enabled && status.disabledByEnv == null;
}

let crashReportingOn = false;

function applyCrashReporting(status: TelemetryStatus): void {
  if (status.sentry != null && !crashReportingOn) {
    Sentry.init({
      dsn: status.sentry.dsn,
      release: status.sentry.release,
      environment: status.sentry.environment,
      tunnel: apiUrl("/api/telemetry/sentry"),
      transportOptions: { headers: authHeaders(), fetchOptions: { credentials: "omit" } },
      defaultIntegrations: false,
      integrations: [Sentry.globalHandlersIntegration(), Sentry.linkedErrorsIntegration(), Sentry.dedupeIntegration()],
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, urlQueryParams: false },
      sendClientReports: false,
      beforeBreadcrumb: () => null,
      // The page's address names the run or paper open in it; only the route's shape is kept.
      beforeSend: (event) => {
        const { request: _request, user: _user, extra: _extra, breadcrumbs: _breadcrumbs, ...rest } = event;
        return { ...rest, tags: { ...rest.tags, client: isDesktopApp() ? "desktop" : "web", page: pageShape() } };
      },
    });
    crashReportingOn = true;
  } else if (status.sentry == null && crashReportingOn) {
    void Sentry.close();
    crashReportingOn = false;
  }
}

/** `/search/:id` for `/search/q-…`: the page, not the run it shows. */
function pageShape(): string {
  const [first, second] = window.location.pathname.split("/").filter(Boolean);
  if (first == null) return "/";
  return second == null ? `/${first}` : `/${first}/:id`;
}

/** A render failure caught by an error boundary (React does not pass it to the global handlers). */
export function reportRenderError(error: Error): void {
  if (crashReportingOn) Sentry.captureException(error, { tags: { area: "render" } });
}

/** An event that happens only in the page; sent only while telemetry is on, never awaited. */
export function trackClientEvent(payload: ClientEvent): void {
  if (useTelemetryStore.getState().status?.active !== true) return;
  void api.telemetryAction({ action: "track", payload }).catch((err: unknown) => {
    console.debug("Telemetry event not delivered", err);
  });
}

export function clientKind(): "web" | "desktop" {
  return isDesktopApp() ? "desktop" : "web";
}

/** Where a copy or Word export was made from. */
export type ExportSurface = Extract<ClientEvent, { event: "export_completed" }>["properties"]["surface"];
