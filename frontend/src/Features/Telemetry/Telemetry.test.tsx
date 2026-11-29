import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/Lib/I18n";
import { api } from "@/Lib/Api/Client";
import type { TelemetryStatus } from "@/Types/Telemetry";
import { flushClientEvents, trackClientEvent, useTelemetryStore } from "./Telemetry";
import { TelemetryNotice } from "./TelemetryNotice";
import { TelemetrySetting } from "./TelemetrySetting";
import { scrubPageText } from "./Scrub";

const FRESH: TelemetryStatus = {
  enabled: true,
  disabledByEnv: null,
  noticeShown: false,
  configured: true,
  // On from the first start: the notice only tells the user.
  active: true,
  sentry: null,
};

beforeEach(async () => {
  await i18n.changeLanguage("zh");
  useTelemetryStore.setState({ status: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("TelemetryNotice", () => {
  it("tells once, and OK marks the notice as shown", async () => {
    vi.spyOn(api, "telemetryStatus").mockResolvedValue(FRESH);
    const action = vi.spyOn(api, "telemetryAction").mockResolvedValue({ ...FRESH, noticeShown: true, active: true });
    render(<TelemetryNotice />);

    fireEvent.click(await screen.findByRole("button", { name: "知道了" }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ action: "acknowledge" }));
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });

  it("turns telemetry off before acknowledging when declined", async () => {
    vi.spyOn(api, "telemetryStatus").mockResolvedValue(FRESH);
    const action = vi
      .spyOn(api, "telemetryAction")
      .mockResolvedValueOnce({ ...FRESH, enabled: false })
      .mockResolvedValueOnce({ ...FRESH, enabled: false, noticeShown: true });
    render(<TelemetryNotice />);

    fireEvent.click(await screen.findByRole("button", { name: "关闭" }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(action.mock.calls.map(([body]) => body)).toEqual([
      { action: "set", enabled: false },
      { action: "acknowledge" },
    ]);
  });

  it("stays hidden for a build without keys or with DO_NOT_TRACK", async () => {
    const status = vi
      .spyOn(api, "telemetryStatus")
      .mockResolvedValueOnce({ ...FRESH, configured: false })
      .mockResolvedValueOnce({ ...FRESH, disabledByEnv: "DO_NOT_TRACK" });
    const { unmount } = render(<TelemetryNotice />);
    await waitFor(() => expect(status).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    unmount();

    useTelemetryStore.setState({ status: null });
    render(<TelemetryNotice />);
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("TelemetrySetting", () => {
  it("turns telemetry off from the About page", async () => {
    vi.spyOn(api, "telemetryStatus").mockResolvedValue({ ...FRESH, noticeShown: true, active: true });
    const action = vi.spyOn(api, "telemetryAction").mockResolvedValue({ ...FRESH, enabled: false, noticeShown: true });
    render(<TelemetrySetting onError={vi.fn()} />);

    const box = await screen.findByRole("checkbox", { name: /发送匿名诊断数据及错误报告/u });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() => expect(action).toHaveBeenCalledWith({ action: "set", enabled: false }));
    await waitFor(() => expect(box).not.toBeChecked());
  });

  it("says which environment variable turned it off and locks the switch", async () => {
    vi.spyOn(api, "telemetryStatus").mockResolvedValue({ ...FRESH, disabledByEnv: "DO_NOT_TRACK" });
    render(<TelemetrySetting onError={vi.fn()} />);
    expect(await screen.findByText("已被环境变量 DO_NOT_TRACK 关闭。")).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeDisabled();
  });
});

describe("scrubPageText", () => {
  it("removes credentials and keeps paths, URLs and text", () => {
    expect(
      scrubPageText(
        "at /Users/alice/x.pdf sk-abcdefghijklmnopqrstu https://www.nature.com/articles/s41586?api_key=abc123 https://u:p@proxy.example.com/",
      ),
    ).toBe(
      "at /Users/alice/x.pdf <redacted> https://www.nature.com/articles/s41586?api_key=<redacted> https://<redacted>proxy.example.com/",
    );
  });
});

describe("trackClientEvent", () => {
  it("sends nothing while telemetry is not active", () => {
    const action = vi.spyOn(api, "telemetryAction");
    useTelemetryStore.setState({ status: { ...FRESH, enabled: false, active: false } });
    trackClientEvent("export_completed", { format: "word", surface: "report" });
    flushClientEvents();
    expect(action).not.toHaveBeenCalled();
  });

  it("batches page events and sends them with the page's properties", () => {
    const action = vi.spyOn(api, "telemetryAction").mockResolvedValue({ ...FRESH, noticeShown: true, active: true });
    useTelemetryStore.setState({ status: { ...FRESH, noticeShown: true, active: true } });
    trackClientEvent("export_completed", { format: "word", surface: "report" });
    trackClientEvent("ui_clicked", { label: "导出 Word" });
    expect(action).not.toHaveBeenCalled();
    flushClientEvents();
    expect(action).toHaveBeenCalledTimes(1);
    const body = action.mock.calls[0]?.[0];
    expect(body?.action).toBe("track");
    const events = body?.action === "track" ? body.events : [];
    expect(events.map((e) => e.event)).toEqual(["export_completed", "ui_clicked"]);
    expect(events[0]?.properties).toMatchObject({ format: "word", surface: "report", client: "web" });
  });
});
