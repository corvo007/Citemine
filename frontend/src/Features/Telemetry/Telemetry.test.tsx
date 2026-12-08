import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/Lib/I18n";
import { api } from "@/Lib/Api/Client";
import type { TelemetryStatus } from "@/Types/Telemetry";
import { flushClientEvents, trackClientEvent, useTelemetryStore } from "./Telemetry";
import { TelemetrySetting } from "./TelemetrySetting";
import { usePageTelemetry } from "./usePageTelemetry";

const ACTIVE: TelemetryStatus = {
  enabled: true,
  disabledByEnv: null,
  configured: true,
  active: true,
  sentry: null,
};

function PageTelemetryHost() {
  usePageTelemetry();
  return null;
}

beforeEach(async () => {
  await i18n.changeLanguage("zh");
  useTelemetryStore.setState({ status: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("usePageTelemetry", () => {
  it("loads telemetry status on mount so page reporting initializes without a banner", async () => {
    const status = vi.spyOn(api, "telemetryStatus").mockResolvedValue(ACTIVE);
    render(
      <MemoryRouter initialEntries={["/search"]}>
        <PageTelemetryHost />
      </MemoryRouter>,
    );
    await waitFor(() => expect(status).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(useTelemetryStore.getState().status).toEqual(ACTIVE));
  });
});

describe("TelemetrySetting", () => {
  it("turns telemetry off from the About page", async () => {
    vi.spyOn(api, "telemetryStatus").mockResolvedValue(ACTIVE);
    const action = vi.spyOn(api, "telemetryAction").mockResolvedValue({ ...ACTIVE, enabled: false, active: false });
    render(<TelemetrySetting onError={vi.fn()} />);

    const box = await screen.findByRole("checkbox", { name: /协助改进 CiteMine/u });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() => expect(action).toHaveBeenCalledWith({ action: "set", enabled: false }));
    await waitFor(() => expect(box).not.toBeChecked());
  });

  it("says which environment variable turned it off and locks the switch", async () => {
    vi.spyOn(api, "telemetryStatus").mockResolvedValue({ ...ACTIVE, disabledByEnv: "CITEMINE_TELEMETRY_DISABLED", active: false });
    render(<TelemetrySetting onError={vi.fn()} />);
    expect(await screen.findByText("已由环境变量 CITEMINE_TELEMETRY_DISABLED 禁用。")).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeDisabled();
  });
});

describe("trackClientEvent", () => {
  it("sends nothing while telemetry is not active", () => {
    const action = vi.spyOn(api, "telemetryAction");
    useTelemetryStore.setState({ status: { ...ACTIVE, enabled: false, active: false } });
    trackClientEvent("export_completed", { format: "word", surface: "report" });
    flushClientEvents();
    expect(action).not.toHaveBeenCalled();
  });

  it("batches page events and sends them with the page's properties", () => {
    const action = vi.spyOn(api, "telemetryAction").mockResolvedValue(ACTIVE);
    useTelemetryStore.setState({ status: ACTIVE });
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

  it("sends the queued page events before turning telemetry off", async () => {
    const action = vi.spyOn(api, "telemetryAction").mockResolvedValue({ ...ACTIVE, enabled: false, active: false });
    useTelemetryStore.setState({ status: ACTIVE });
    trackClientEvent("ui_clicked", { label: "关于" });
    await useTelemetryStore.getState().act({ action: "set", enabled: false });
    expect(action.mock.calls.map((call) => call[0].action)).toEqual(["track", "set"]);
  });
});
