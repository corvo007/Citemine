import { useEffect, useRef } from "react";
import type { UiMessage } from "@/Lib/I18n/Message";

/** A page hidden this long may have been suspended, its stream dead without an error. */
export const SUSPEND_SUSPECT_MS = 30_000;

/**
 * Recover an existing run through its GET observer; never retry its creating POST. A stream lost
 * because the backend never answered is followed again with backoff and on return to the page or the
 * network; other failures (a missing run, a refused request) wait for the page's Reconnect. A live
 * stream is left alone unless the page may have been suspended: hidden for a long while, offline, or
 * restored from the back/forward cache.
 */
export function useRunRecovery(
  enabled: boolean,
  error: UiMessage | null,
  retryable: boolean,
  recover: () => void,
) {
  const attempts = useRef(0);
  // The listeners stay attached for the run; they read the latest failure and recovery through refs.
  const lost = useRef(false);
  const recoverRef = useRef(recover);
  useEffect(() => {
    lost.current = error != null && retryable;
    recoverRef.current = recover;
  });

  useEffect(() => {
    if (!enabled) {
      attempts.current = 0;
      return;
    }
    let pending: ReturnType<typeof setTimeout> | undefined;
    let hiddenAt = document.visibilityState === "hidden" ? Date.now() : null;
    let suspect = false;
    const schedule = () => {
      suspect = false;
      // Returning from suspension can emit pageshow, online and visibilitychange together.
      clearTimeout(pending);
      pending = setTimeout(() => recoverRef.current(), 0);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt ??= Date.now();
        return;
      }
      if (hiddenAt != null && Date.now() - hiddenAt >= SUSPEND_SUSPECT_MS) suspect = true;
      hiddenAt = null;
      if (lost.current || suspect) schedule();
    };
    const onOffline = () => {
      suspect = true;
    };
    const onOnline = () => {
      if (document.visibilityState !== "hidden" && (lost.current || suspect)) schedule();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      suspect = true;
      if (document.visibilityState !== "hidden") schedule();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      clearTimeout(pending);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [enabled]);

  useEffect(() => {
    // A stream followed again starts its backoff afresh.
    if (error == null) {
      attempts.current = 0;
      return;
    }
    if (!enabled || !retryable) return;
    const delay = Math.min(1000 * 2 ** Math.min(attempts.current++, 5), 30_000);
    const timer = setTimeout(() => {
      if (document.visibilityState !== "hidden" && navigator.onLine !== false) recoverRef.current();
    }, delay);
    return () => clearTimeout(timer);
  }, [enabled, error, retryable]);
}
