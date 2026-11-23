import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LastExitNotice } from "@/Features/Backend/LastExitNotice";

const apiMock = vi.hoisted(() => ({ lastDaemonExit: vi.fn(), dismissDaemonExit: vi.fn() }));
vi.mock("@/Lib/Api/Client", () => ({ api: apiMock }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { language: "en" },
    t: (key: string, values?: Record<string, string>) => (values == null ? key : `${key} ${JSON.stringify(values)}`),
  }),
}));

const crash = {
  exitCode: 3228369022,
  signal: null,
  startedAt: "2026-11-22T12:31:04.000Z",
  exitedAt: "2026-11-22T12:39:41.000Z",
  stderrTail: "ORT init failed",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LastExitNotice", () => {
  it("shows nothing after a clean exit", async () => {
    apiMock.lastDaemonExit.mockResolvedValue(null);
    const { container } = render(<LastExitNotice />);
    await waitFor(() => expect(apiMock.lastDaemonExit).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("names a Windows exception code in hex, opens the stderr and is dismissed", async () => {
    apiMock.lastDaemonExit.mockResolvedValue(crash);
    apiMock.dismissDaemonExit.mockResolvedValue({ ok: true });
    render(<LastExitNotice />);
    expect(await screen.findByText(/0xC06D007E/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "backendExit.showDetails" }));
    expect(screen.getByText("ORT init failed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "backendExit.dismiss" }));
    expect(apiMock.dismissDaemonExit).toHaveBeenCalledOnce();
    expect(screen.queryByText("backendExit.title")).toBeNull();
  });
});
