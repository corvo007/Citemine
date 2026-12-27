import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as SentryBrowser from "@sentry/browser";
import { i18n } from "@/Lib/I18n";
import { ErrorNotice } from "@/Components/ErrorNotice";
import { api } from "@/Lib/Api/Client";
import type { TelemetryStatus } from "@/Types/Telemetry";
import { flushClientEvents, trackClientEvent, useTelemetryStore } from "./Telemetry";
import { TelemetrySetting } from "./TelemetrySetting";
import { usePageTelemetry } from "./usePageTelemetry";

const sentryMock = vi.hoisted(() => ({
  init: vi.fn(),
  close: vi.fn(() => Promise.resolve(true)),
}));

vi.mock("@sentry/browser", async (importOriginal) => {
  const actual = await importOriginal<typeof SentryBrowser>();
  return {
    ...actual,
    init: sentryMock.init,
    close: sentryMock.close,
  };
});

const SENTRY_CONFIG: NonNullable<TelemetryStatus["sentry"]> = {
  dsn: "https://public@example.ingest.sentry.io/1",
  release: "citemine@0.1.0",
  environment: "production",
  installId: "00000000-0000-4000-8000-000000000001",
  sessionId: "00000000-0000-4000-8000-000000000002",
};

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
  sentryMock.init.mockClear();
  sentryMock.close.mockClear();
});

afterEach(async () => {
  cleanup();
  vi.spyOn(api, "telemetryStatus").mockResolvedValue({ ...ACTIVE, active: false, sentry: null });
  await useTelemetryStore.getState().load();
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
    vi.spyOn(api, "telemetryStatus").mockResolvedValue({
      ...ACTIVE,
      disabledByEnv: "CITEMINE_TELEMETRY_DISABLED",
      active: false,
    });
    render(<TelemetrySetting onError={vi.fn()} />);
    expect(await screen.findByText("已由环境变量 CITEMINE_TELEMETRY_DISABLED 禁用。")).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeDisabled();
  });

  it("does not retry in a loop when loading status fails and the parent re-renders with a fresh onError", async () => {
    const status = vi.spyOn(api, "telemetryStatus").mockRejectedValue(new Error("daemon unavailable"));
    const errors: unknown[] = [];

    function Host() {
      const [, setCount] = useState(0);
      return (
        <TelemetrySetting
          onError={(msg) => {
            errors.push(msg);
            setCount((n) => n + 1);
          }}
        />
      );
    }

    render(<Host />);
    await waitFor(() => expect(errors).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(status).toHaveBeenCalledTimes(1);
    expect(errors).toHaveLength(1);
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
    document.documentElement.classList.remove("dark");
    trackClientEvent("export_completed", { format: "word", surface: "report" });
    document.documentElement.classList.add("dark");
    trackClientEvent("ui_clicked", { action_id: "export_word_report", section: "main", disabled: false });
    document.documentElement.classList.remove("dark");
    expect(action).not.toHaveBeenCalled();
    flushClientEvents();
    expect(action).toHaveBeenCalledTimes(1);
    const body = action.mock.calls[0]?.[0];
    expect(body?.action).toBe("track");
    const events = body?.action === "track" ? body.events : [];
    expect(events.map((e) => e.event)).toEqual(["export_completed", "ui_clicked"]);
    expect(events[0]?.properties).toMatchObject({ format: "word", surface: "report", client: "web", theme: "light" });
    expect(events[1]?.properties).toMatchObject({ action_id: "export_word_report", theme: "dark" });
    expect(events[0]?.properties).not.toHaveProperty("path");
  });

  it("sends the queued page events before turning telemetry off", async () => {
    const action = vi.spyOn(api, "telemetryAction").mockResolvedValue({ ...ACTIVE, enabled: false, active: false });
    useTelemetryStore.setState({ status: ACTIVE });
    trackClientEvent("ui_clicked", { action_id: "open_about" });
    await useTelemetryStore.getState().act({ action: "set", enabled: false });
    expect(action.mock.calls.map((call) => call[0].action)).toEqual(["track", "set"]);
  });

  it("initializes browser Sentry on mount even when usage telemetry is off", async () => {
    const action = vi.spyOn(api, "telemetryAction");
    vi.spyOn(api, "telemetryStatus").mockResolvedValue({
      ...ACTIVE,
      enabled: false,
      active: false,
      sentry: SENTRY_CONFIG,
    });

    render(
      <MemoryRouter initialEntries={["/search"]}>
        <PageTelemetryHost />
      </MemoryRouter>,
    );

    await waitFor(() => expect(sentryMock.init).toHaveBeenCalledTimes(1));
    expect(sentryMock.init).toHaveBeenCalledWith(
      expect.objectContaining({
        initialScope: expect.objectContaining({
          tags: expect.objectContaining({ session_id: SENTRY_CONFIG.sessionId }),
        }),
      }),
    );
    expect(sentryMock.close).not.toHaveBeenCalled();
    trackClientEvent("ui_clicked", { action_id: "open_about" });
    flushClientEvents();
    expect(action).not.toHaveBeenCalled();
  });

  it("keeps browser Sentry active when turning usage telemetry off", async () => {
    vi.spyOn(api, "telemetryStatus").mockResolvedValue({ ...ACTIVE, sentry: SENTRY_CONFIG });
    vi.spyOn(api, "telemetryAction").mockResolvedValue({
      ...ACTIVE,
      enabled: false,
      active: false,
      sentry: SENTRY_CONFIG,
    });

    await useTelemetryStore.getState().load();
    expect(sentryMock.init).toHaveBeenCalledTimes(1);

    await useTelemetryStore.getState().act({ action: "set", enabled: false });
    expect(sentryMock.close).not.toHaveBeenCalled();
  });

  it("only tracks clicks on controls with static data-telemetry-id and strips path/search/label", async () => {
    const action = vi.spyOn(api, "telemetryAction").mockResolvedValue(ACTIVE);
    vi.spyOn(api, "telemetryStatus").mockResolvedValue(ACTIVE);
    useTelemetryStore.setState({ status: ACTIVE });
    window.history.replaceState({}, "", "/search/q-123?secret=abc");

    try {
      render(
        <MemoryRouter initialEntries={["/search/q-123?secret=abc"]}>
          <PageTelemetryHost />
          <main>
            <button type="button">Private Question Text</button>
            <button type="button" data-telemetry-id="copy_answer">
              Private Answer Text
            </button>
          </main>
        </MemoryRouter>,
      );

      await waitFor(() => expect(useTelemetryStore.getState().status?.active).toBe(true));
      fireEvent.click(screen.getByText("Private Question Text"));
      fireEvent.click(screen.getByText("Private Answer Text"));
      flushClientEvents();

      const calls = action.mock.calls.filter((call) => call[0].action === "track");
      const events = calls.flatMap((call) => (call[0].action === "track" ? call[0].events : []));
      const pageViewed = events.find((e) => e.event === "page_viewed");
      expect(pageViewed?.properties).toMatchObject({ route: "/search/:id" });
      expect(pageViewed?.properties).not.toHaveProperty("path");
      expect(pageViewed?.properties).not.toHaveProperty("search");
      expect(pageViewed?.properties).not.toHaveProperty("from");

      const clicks = events.filter((e) => e.event === "ui_clicked");
      expect(clicks).toHaveLength(1);
      expect(clicks[0]?.properties).toMatchObject({ action_id: "copy_answer", section: "main", disabled: false });
      expect(clicks[0]?.properties).not.toHaveProperty("label");
      expect(clicks[0]?.properties).not.toHaveProperty("href");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("reads data-telemetry-section value and skips duplicate page_viewed on search-only changes", async () => {
    const action = vi.spyOn(api, "telemetryAction").mockResolvedValue(ACTIVE);
    vi.spyOn(api, "telemetryStatus").mockResolvedValue(ACTIVE);
    useTelemetryStore.setState({ status: ACTIVE });

    function NavControls() {
      const navigate = useNavigate();
      return (
        <section data-telemetry-section="settings_panel">
          <button type="button" data-telemetry-id="switch_tab" onClick={() => navigate("/settings?tab=b")}>
            Switch Tab
          </button>
          <button type="button" onClick={() => navigate("/papers")}>
            Go Papers
          </button>
        </section>
      );
    }

    render(
      <MemoryRouter initialEntries={["/settings?tab=a"]}>
        <PageTelemetryHost />
        <NavControls />
      </MemoryRouter>,
    );

    await waitFor(() => expect(useTelemetryStore.getState().status?.active).toBe(true));
    fireEvent.click(screen.getByText("Switch Tab"));
    fireEvent.click(screen.getByText("Go Papers"));
    flushClientEvents();

    const events = action.mock.calls
      .filter((call) => call[0].action === "track")
      .flatMap((call) => (call[0].action === "track" ? call[0].events : []));

    const pageEvents = events.filter((e) => e.event === "page_viewed");
    expect(pageEvents).toHaveLength(2);
    expect(pageEvents[0]?.properties).toMatchObject({ from_route: null });
    expect(pageEvents[1]?.properties).toMatchObject({ from_route: "/settings" });

    const clicks = events.filter((e) => e.event === "ui_clicked");
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.properties).toMatchObject({
      action_id: "switch_tab",
      section: "settings_panel",
      disabled: false,
    });
  });

  it("uses stable ErrorNotice where key and optional errorCode in error_shown events", async () => {
    const action = vi.spyOn(api, "telemetryAction").mockResolvedValue(ACTIVE);
    useTelemetryStore.setState({ status: ACTIVE });

    render(<ErrorNotice title="中文标题" where="search_stream" message="raw crash text" />);
    render(<ErrorNotice title="中文标题2" where="search_stream" errorCode="NOT_FOUND" message="Query missing" />);
    flushClientEvents();

    const calls = action.mock.calls.filter((call) => call[0].action === "track");
    const events = calls.flatMap((call) => (call[0].action === "track" ? call[0].events : []));
    const shown = events.filter((e) => e.event === "error_shown");
    expect(shown[0]?.properties).toMatchObject({
      where: "search_stream",
      error_code: "custom",
    });
    expect(shown[1]?.properties).toMatchObject({
      where: "search_stream",
      error_code: "NOT_FOUND",
    });
  });
});
