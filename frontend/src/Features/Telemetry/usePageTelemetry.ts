import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { flushClientEvents, routeShape, trackClientEvent, useTelemetryStore } from "./Telemetry";

/**
 * Page usage for the shell (Layout): loads telemetry status on mount (starting browser crash reporting
 * and event batching when active), tracks `page_viewed` on each route change, and tracks `ui_clicked`
 * for each button, link, tab or menu item clicked, named by its visible label or aria-label.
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
    trackClientEvent("page_viewed", {
      search: location.search,
      from: previous?.path ?? document.referrer,
      from_route: previous != null ? routeShape(previous.path) : null,
      previous_ms: previous != null ? now - previous.at : null,
    });
    opened.current = { path: location.pathname, at: now };
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest(
        "button, a, [role='button'], [role='tab'], [role='menuitem'], [role='switch'], [role='checkbox'], summary",
      );
      if (control == null) return;
      const label =
        control.getAttribute("aria-label") ?? control.getAttribute("title") ?? control.textContent?.trim() ?? "";
      trackClientEvent("ui_clicked", {
        label: label.replace(/\s+/g, " ").slice(0, 200),
        element: control.tagName.toLowerCase(),
        role: control.getAttribute("role"),
        href: control instanceof HTMLAnchorElement ? control.href : null,
        section:
          control.closest("[data-telemetry-section], section, aside, header, nav, main")?.tagName.toLowerCase() ?? null,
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
