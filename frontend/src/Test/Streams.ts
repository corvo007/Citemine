import { act } from "@testing-library/react";
import type { vi } from "vitest";
import type { SseHandlers } from "@/Lib/Sse/Stream";

/**
 * Drive a mocked stream function (`(target, handlers) => Promise<void>`): every call opens a stream
 * that stays open until `finish`, and `emit` pushes events through the handlers of the last one.
 */
export function controlStream(mock: ReturnType<typeof vi.fn>) {
  let current: { handlers: SseHandlers; finish: () => void } | null = null;
  mock.mockImplementation(
    (_target: unknown, handlers: SseHandlers) =>
      new Promise<void>((resolve) => {
        current = { handlers, finish: resolve };
      }),
  );
  const opened = () => {
    if (current == null) throw new Error("no stream was opened");
    return current;
  };
  return {
    emit: (...events: Array<{ type: string; data: unknown }>) =>
      act(() => {
        for (const event of events) opened().handlers.onEvent(event);
      }),
    finish: () => act(() => opened().finish()),
  };
}
