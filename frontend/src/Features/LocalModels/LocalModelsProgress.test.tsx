import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocalModelsProgress } from "@/Features/LocalModels/LocalModelsProgress";
import type { LocalModelsStatus } from "@/Types/LocalModels";

const apiMock = vi.hoisted(() => ({ localModels: vi.fn(), downloadLocalModels: vi.fn() }));
vi.mock("@/Lib/Api/Client", () => ({ api: apiMock }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, values?: Record<string, number>) => `${key} ${JSON.stringify(values ?? {})}` }),
}));

function status(overrides: Partial<LocalModelsStatus>): LocalModelsStatus {
  return {
    source: "downloaded",
    dir: "/data/models",
    state: "missing",
    extractionReady: false,
    discourseReady: false,
    totalBytes: 308_000_000,
    receivedBytes: 0,
    endpoint: null,
    error: null,
    ...overrides,
  };
}

beforeEach(() => {
  apiMock.localModels.mockReset();
  apiMock.downloadLocalModels.mockReset();
});
afterEach(cleanup);

it("starts the download on mount when asked, and shows its progress", async () => {
  apiMock.downloadLocalModels.mockResolvedValue(status({ state: "downloading", receivedBytes: 154_000_000 }));
  apiMock.localModels.mockResolvedValue(status({ state: "downloading", receivedBytes: 154_000_000 }));
  render(<LocalModelsProgress start />);
  expect(await screen.findByText(/localModels.downloading .*"received":154,"total":308/)).toBeInTheDocument();
  expect(apiMock.downloadLocalModels).toHaveBeenCalledTimes(1);
});

it("only reads the state without start, and offers to start a download that has not begun", async () => {
  apiMock.localModels.mockResolvedValue(status({ state: "missing" }));
  apiMock.downloadLocalModels.mockResolvedValue(status({ state: "downloading" }));
  render(<LocalModelsProgress />);
  fireEvent.click(await screen.findByText(/localModels.start/));
  await waitFor(() => expect(apiMock.downloadLocalModels).toHaveBeenCalledTimes(1));
});

it("says why a download failed and retries it", async () => {
  apiMock.localModels.mockResolvedValue(status({ state: "failed", error: "Could not download pp_doclayoutv3.onnx" }));
  apiMock.downloadLocalModels.mockResolvedValue(status({ state: "downloading" }));
  render(<LocalModelsProgress />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not download pp_doclayoutv3.onnx");
  fireEvent.click(screen.getByText(/localModels.retry/));
  await waitFor(() => expect(apiMock.downloadLocalModels).toHaveBeenCalledTimes(1));
});

it("shows nothing for a models directory the environment names, or once the models are in place", async () => {
  apiMock.localModels.mockResolvedValueOnce(status({ source: "override", state: "ready" }));
  const named = render(<LocalModelsProgress />);
  await waitFor(() => expect(apiMock.localModels).toHaveBeenCalledTimes(1));
  expect(named.container).toBeEmptyDOMElement();
  named.unmount();

  apiMock.localModels.mockResolvedValue(status({ state: "ready", receivedBytes: 308_000_000 }));
  const ready = render(<LocalModelsProgress />);
  await waitFor(() => expect(apiMock.localModels).toHaveBeenCalledTimes(2));
  expect(ready.container).toBeEmptyDOMElement();
  ready.unmount();
  render(<LocalModelsProgress showReady />);
  expect(await screen.findByText(/localModels.ready/)).toBeInTheDocument();
});
