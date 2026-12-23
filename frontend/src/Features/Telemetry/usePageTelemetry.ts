import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { flushClientEvents, routeShape, trackClientEvent, useTelemetryStore } from "./Telemetry";

/**
 * Page usage for the shell (Layout): loads telemetry status on mount (starting browser crash reporting
 * when `status.sentry` is present and usage event batching when `status.active`), tracks `page_viewed`
 * on each pathname change, and tracks `ui_clicked` for controls annotated with `data-telemetry-id`.
 */
export function usePageTelemetry(): void {
  const location = useLocation();
  const loadTelemetry = useTelemetryStore((state) => state.load);
  const opened = useRef<{ path: string; at: number } | null>(null);

  useEffect(() => {
    loadTelemetry().catch((err: unknown) => console.warn("Could not read the telemetry status", err));
  }, [loadTelemetry]);

  useEffect(() => {
    const now = Date.now();
    const previous = opened.current;
    if (previous?.path === location.pathname) return;
    trackClientEvent("page_viewed", {
      from_route: previous != null ? routeShape(previous.path) : null,
      previous_ms: previous != null ? now - previous.at : null,
    });
    opened.current = { path: location.pathname, at: now };
  }, [location.pathname]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest("[data-telemetry-id]");
      if (control == null) return;
      const actionId = control.getAttribute("data-telemetry-id");
      if (actionId == null || actionId.length === 0) return;
      const sectionEl = control.closest("[data-telemetry-section], section, aside, header, nav, main");
      const sectionAttr = sectionEl?.getAttribute("data-telemetry-section");
      const section =
        sectionAttr != null && sectionAttr.length > 0 ? sectionAttr : (sectionEl?.tagName.toLowerCase() ?? null);
      trackClientEvent("ui_clicked", {
        action_id: actionId,
        section,
        disabled: control.hasAttribute("disabled"),
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushClientEvents();
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}
