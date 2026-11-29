import * as Sentry from "@sentry/browser";
import { create } from "zustand";
import { api } from "@/Lib/Api/Client";
import { apiUrl, authHeaders } from "@/Lib/Api/Base";
import { isDesktopApp } from "@/Lib/Platform";
import type { ClientEvent, EventProperties, TelemetryAction, TelemetryStatus } from "@/Types/Telemetry";
import { scrubPageEvent } from "./Scrub";

/**
 * The page's side of telemetry. The daemon owns the switch and the sending: the page shows the notice,
 * reports what happens in it (pages opened, clicks, exports, failed requests) in batches, and sends its
 * own crash reports, with breadcrumbs of what the user did, through the daemon (/api/telemetry/sentry),
 * which forwards them only while telemetry is on.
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
      maxBreadcrumbs: 200,
      integrations: (defaults) => [
        ...defaults.filter((integration) => integration.name !== "BrowserSession"),
        Sentry.httpClientIntegration({ failedRequestStatusCodes: [[500, 599]] }),
        Sentry.extraErrorDataIntegration({ depth: 5 }),
      ],
      dataCollection: { userInfo: true, httpHeaders: true, urlQueryParams: true },
      initialScope: { user: { id: status.sentry.installId } },
      beforeSend: (event) => {
        const clean = scrubPageEvent(event);
        return { ...clean, tags: { ...clean.tags, client: clientKind(), route: routeShape() } };
      },
    });
    crashReportingOn = true;
  } else if (status.sentry == null && crashReportingOn) {
    void Sentry.close();
    crashReportingOn = false;
  }
  if (status.active) startBatching();
  else stopBatching();
}

/** `/search/:id` for `/search/q-…`: the route, for grouping; the full address is in the event too. */
export function routeShape(path = window.location.pathname): string {
  const [first, second] = path.split("/").filter(Boolean);
  if (first == null) return "/";
  return second == null ? `/${first}` : `/${first}/:id`;
}

/** A render failure caught by an error boundary (React does not pass it to the global handlers). */
export function reportRenderError(error: Error, componentStack?: string | null): void {
  if (!crashReportingOn) return;
  Sentry.withScope((scope) => {
    scope.setTag("area", "render");
    if (componentStack != null) scope.setContext("react", { componentStack });
    Sentry.captureException(error);
  });
}

/** A failure the page showed the user (an error notice), as a breadcrumb and an event. */
export function reportShownError(where: string, message: string): void {
  if (crashReportingOn) Sentry.addBreadcrumb({ category: "ui.error", level: "error", message: `${where}: ${message}` });
  trackClientEvent("error_shown", { where, message });
}

// ── Page events, batched ──

const FLUSH_MS = 15_000;
const MAX_BATCH = 50;
let pending: ClientEvent[] = [];
let timer: number | null = null;

function startBatching(): void {
  if (timer != null) return;
  timer = window.setInterval(flushClientEvents, FLUSH_MS);
  window.addEventListener("pagehide", flushClientEvents);
}

function stopBatching(): void {
  if (timer != null) window.clearInterval(timer);
  timer = null;
  window.removeEventListener("pagehide", flushClientEvents);
  pending = [];
}

export function flushClientEvents(): void {
  if (pending.length === 0) return;
  const events = pending;
  pending = [];
  void api.telemetryAction({ action: "track", events }).catch((err: unknown) => {
    console.debug("Telemetry events not delivered", err);
  });
}

/** Properties every page event carries: which client, route and window size, and the UI language. */
function pageProperties(): EventProperties {
  return {
    client: clientKind(),
    route: routeShape(),
    path: window.location.pathname,
    language: document.documentElement.lang || navigator.language,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    theme: document.documentElement.dataset["theme"] ?? null,
  };
}

/**
 * An event in the page; queued while telemetry is on, sent in a batch, never awaited. Before the status
 * has loaded (the first page view) it is queued too, and dropped if the status says telemetry is off.
 */
export function trackClientEvent(event: string, properties: EventProperties = {}): void {
  const status = useTelemetryStore.getState().status;
  if (status != null && !status.active) return;
  if (status == null && pending.length >= MAX_BATCH) return;
  pending.push({ event, properties: { ...pageProperties(), ...properties } });
  if (status != null && pending.length >= MAX_BATCH) flushClientEvents();
}

export function clientKind(): "web" | "desktop" {
  return isDesktopApp() ? "desktop" : "web";
}

/** Where a copy or Word export was made from. */
export type ExportSurface = "answer" | "report" | "follow_up";
