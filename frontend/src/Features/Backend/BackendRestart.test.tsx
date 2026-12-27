import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackendRestart, isBackendUnreachable } from "@/Features/Backend/BackendRestart";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const platform = vi.hoisted(() => ({ desktop: false }));
vi.mock("@/Lib/Platform", () => ({ isDesktopApp: () => platform.desktop }));

const unreachable = { key: "errors.unreachable" };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BackendRestart", () => {
  it("tells only an unanswered request apart", () => {
    expect(isBackendUnreachable(unreachable)).toBe(true);
    expect(isBackendUnreachable({ key: "errors.requestFailed", values: { status: 500 } })).toBe(false);
    expect(isBackendUnreachable("errors.unreachable")).toBe(false);
    expect(isBackendUnreachable(null)).toBe(false);
  });

  it("shows nothing for other errors", () => {
    platform.desktop = true;
    const { container } = render(<BackendRestart message={{ key: "errors.requestFailed" }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("restarts through a reload in the desktop app", () => {
    platform.desktop = true;
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    render(<BackendRestart message={unreachable} />);
    fireEvent.click(screen.getByRole("button", { name: "errors.restartBackend" }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("says how to start the backend in a browser", () => {
    platform.desktop = false;
    render(<BackendRestart message={unreachable} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("errors.startBackendHint")).toBeInTheDocument();
  });
});
