import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLanguage } from "@/Lib/I18n";
import { AddedTime } from "./AddedTime";

describe("AddedTime", () => {
  beforeEach(async () => {
    await setLanguage("zh");
  });

  afterEach(() => {
    cleanup();
  });

  it("renders nothing when value is undefined", () => {
    const { container } = render(<AddedTime value={undefined} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders fallback when value is null or invalid", () => {
    const { unmount } = render(<AddedTime value={null} />);
    expect(screen.getByText("加入时间未知")).toBeInTheDocument();
    unmount();

    render(<AddedTime value="not-a-valid-date" />);
    expect(screen.getByText("加入时间未知")).toBeInTheDocument();
  });

  it("renders time tag with formatted local date for SQLite timestamp", () => {
    const { container } = render(<AddedTime value="2026-11-06 09:20:00" />);
    const timeEl = container.querySelector("time");
    expect(timeEl).not.toBeNull();
    expect(timeEl?.getAttribute("dateTime")).toBe("2026-11-06T09:20:00.000Z");
    expect(timeEl?.textContent).toContain("加入于");
  });
});
