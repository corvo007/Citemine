import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SUSPEND_SUSPECT_MS, useRunRecovery } from "./useRunRecovery";

let visibility: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function hideFor(ms: number) {
  visibility.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(ms);
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
}

it("leaves a live stream alone on a brief tab switch", () => {
  const recover = vi.fn();
  renderHook(() => useRunRecovery(true, null, false, recover));
  act(() => {
    hideFor(5000);
    window.dispatchEvent(new Event("online"));
    vi.runOnlyPendingTimers();
  });
  expect(recover).not.toHaveBeenCalled();
});

it("follows a run again once after a suspension, however many return events arrive", () => {
  const recover = vi.fn();
  renderHook(() => useRunRecovery(true, null, false, recover));
  act(() => {
    hideFor(SUSPEND_SUSPECT_MS);
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    vi.runOnlyPendingTimers();
  });
  expect(recover).toHaveBeenCalledTimes(1);
  act(() => {
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
    vi.runOnlyPendingTimers();
  });
  expect(recover).toHaveBeenCalledTimes(2);
});

it("backs off repeated network failures, starts over after a recovery and stops on unmount", () => {
  const recover = vi.fn();
  const unreachable = () => ({ key: "errors.unreachable" });
  const { rerender, unmount } = renderHook(({ error }) => useRunRecovery(true, error, true, recover), {
    initialProps: { error: unreachable() as { key: string } | null },
  });
  act(() => vi.advanceTimersByTime(1000));
  expect(recover).toHaveBeenCalledTimes(1);
  rerender({ error: unreachable() });
  act(() => vi.advanceTimersByTime(1999));
  expect(recover).toHaveBeenCalledTimes(1);
  act(() => vi.advanceTimersByTime(1));
  expect(recover).toHaveBeenCalledTimes(2);
  rerender({ error: null });
  rerender({ error: unreachable() });
  act(() => vi.advanceTimersByTime(1000));
  expect(recover).toHaveBeenCalledTimes(3);
  rerender({ error: unreachable() });
  unmount();
  act(() => vi.runOnlyPendingTimers());
  expect(recover).toHaveBeenCalledTimes(3);
});

it("waits while hidden, wakes on return, and leaves finished runs and other failures alone", () => {
  const recover = vi.fn();
  visibility.mockReturnValue("hidden");
  const { rerender } = renderHook(
    ({ enabled, error, retryable }) => useRunRecovery(enabled, error, retryable, recover),
    { initialProps: { enabled: true, error: { key: "errors.unreachable" }, retryable: true } },
  );
  act(() => vi.advanceTimersByTime(5000));
  expect(recover).not.toHaveBeenCalled();
  visibility.mockReturnValue("visible");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    vi.runOnlyPendingTimers();
  });
  expect(recover).toHaveBeenCalledTimes(1);
  rerender({ enabled: true, error: { key: "errors.notFound" }, retryable: false });
  act(() => {
    hideFor(1000);
    vi.advanceTimersByTime(60_000);
  });
  expect(recover).toHaveBeenCalledTimes(1);
  rerender({ enabled: false, error: { key: "errors.unreachable" }, retryable: true });
  act(() => {
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    hideFor(SUSPEND_SUSPECT_MS);
    vi.advanceTimersByTime(60_000);
  });
  expect(recover).toHaveBeenCalledTimes(1);
});
