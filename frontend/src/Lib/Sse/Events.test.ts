import { describe, expect, it } from "vitest";
import { normalizeSseMessage, parseSseData } from "@/Lib/Sse/Events";

describe("SSE event helpers", () => {
  it("parses JSON payloads", () => {
    expect(parseSseData('{"step":"planning"}')).toEqual({ step: "planning" });
  });

  it("normalizes empty event names to message", () => {
    expect(normalizeSseMessage("", '{"ok":true}')).toEqual({ type: "message", data: { ok: true } });
  });
});
