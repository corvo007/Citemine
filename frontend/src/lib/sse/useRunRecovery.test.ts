import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRunRecovery } from "./useRunRecovery";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("replaces a suspended observer once when foreground and online events arrive together", () => {
  const recover = vi.fn();
  renderHook(() => useRunRecovery(true, null, recover));
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    vi.runOnlyPendingTimers();
  });
  expect(recover).toHaveBeenCalledTimes(1);
});

it("backs off repeated network failures and stops after recovery or unmount", () => {
  const recover = vi.fn();
  const unreachable = () => ({ key: "errors.unreachable" });
  const { rerender, unmount } = renderHook(
    ({ error }) => useRunRecovery(true, error, recover), { initialProps: { error: unreachable() } },
  );
  act(() => vi.advanceTimersByTime(1000));
  expect(recover).toHaveBeenCalledTimes(1);
  rerender({ error: unreachable() });
  act(() => vi.advanceTimersByTime(1999));
  expect(recover).toHaveBeenCalledTimes(1);
  act(() => vi.advanceTimersByTime(1));
  expect(recover).toHaveBeenCalledTimes(2);
  rerender({ error: unreachable() });
  unmount();
  act(() => vi.runOnlyPendingTimers());
  expect(recover).toHaveBeenCalledTimes(2);
});

it("waits while hidden, wakes on return, and leaves finished runs and application errors alone", () => {
  const recover = vi.fn();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const { rerender } = renderHook(
    ({ enabled, error }) => useRunRecovery(enabled, error, recover),
    { initialProps: { enabled: true, error: { key: "errors.unreachable" } } },
  );
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(5000);
  });
  expect(recover).not.toHaveBeenCalled();
  visibility.mockReturnValue("visible");
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    vi.runOnlyPendingTimers();
  });
  expect(recover).toHaveBeenCalledTimes(1);
  rerender({ enabled: true, error: { key: "errors.requestFailed" } });
  act(() => vi.advanceTimersByTime(60_000));
  expect(recover).toHaveBeenCalledTimes(1);
  rerender({ enabled: false, error: { key: "errors.unreachable" } });
  act(() => {
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(60_000);
  });
  expect(recover).toHaveBeenCalledTimes(1);
});
