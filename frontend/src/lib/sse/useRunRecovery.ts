import { useEffect, useRef } from "react";
import type { UiMessage } from "@/lib/i18n/message";

/** Recover an existing run through its GET observer; never retry its creating POST. */
export function useRunRecovery(enabled: boolean, error: UiMessage | null, recover: () => void) {
  const attempts = useRef(0);

  useEffect(() => {
    if (!enabled) {
      attempts.current = 0;
      return;
    }
    let pending: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (document.visibilityState === "hidden") return;
      // Returning from suspension can emit pageshow, online and visibilitychange together.
      clearTimeout(pending);
      pending = setTimeout(recover, 0);
    };
    const pageShow = (event: PageTransitionEvent) => {
      if (event.persisted) schedule();
    };
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("online", schedule);
    window.addEventListener("pageshow", pageShow);
    return () => {
      clearTimeout(pending);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("online", schedule);
      window.removeEventListener("pageshow", pageShow);
    };
  }, [enabled, recover]);

  useEffect(() => {
    // Authentication, missing runs and invalid data need their actual error shown.
    if (!enabled || error == null || typeof error === "string" || error.key !== "errors.unreachable") return;
    const delay = Math.min(1000 * 2 ** Math.min(attempts.current++, 5), 30_000);
    const timer = setTimeout(() => {
      if (document.visibilityState !== "hidden" && navigator.onLine !== false) recover();
    }, delay);
    return () => clearTimeout(timer);
  }, [enabled, error, recover]);
}
