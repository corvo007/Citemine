import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseRecordView } from "./DatabaseRecordView";
import { ExpansionScope, LazyDetails } from "./LazyDetails";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("does not construct hidden content and preserves expansion across row unmounts", async () => {
  const build = vi.fn(() => <p>Full retained content</p>);
  const view = (visible: boolean) => (
    <ExpansionScope id="list">
      {visible && (
        <LazyDetails id="row" summary="Open">
          {build}
        </LazyDetails>
      )}
    </ExpansionScope>
  );
  const page = render(view(true));
  expect(build).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Open"));
  await screen.findByText("Full retained content");
  page.rerender(view(false));
  expect(screen.queryByText("Full retained content")).not.toBeInTheDocument();
  page.rerender(view(true));
  expect(screen.getByText("Full retained content")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Open"));
  await waitFor(() => expect(screen.queryByText("Full retained content")).not.toBeInTheDocument());
});

it("defers large JSON parsing and mounts the complete field when opened", async () => {
  const text = JSON.stringify({ finding: "Complete finding. ".repeat(900) + "FINAL_MARKER" });
  const parse = vi.spyOn(JSON, "parse");
  const page = render(<DatabaseRecordView sections={[{ id: "large", title: "Large", text }]} />);
  expect(parse.mock.calls.some(([value]) => value === text)).toBe(false);
  const summary = page.container.querySelector("summary");
  if (summary == null) throw new Error("Missing field disclosure");
  fireEvent.click(summary);
  await screen.findByText(/FINAL_MARKER/u);
  expect(parse.mock.calls.filter(([value]) => value === text)).toHaveLength(1);
});

it("does not parse compact fields hidden under more fields", async () => {
  const text = JSON.stringify({ unique: "Hidden ninth field" });
  const parse = vi.spyOn(JSON, "parse");
  const sections = Array.from({ length: 9 }, (_, i) => ({
    id: String(i),
    title: `Field ${i}`,
    text: i === 8 ? text : '"shown"',
  }));
  const page = render(<DatabaseRecordView sections={sections} compact />);
  expect(parse.mock.calls.some(([value]) => value === text)).toBe(false);
  const summary = page.container.querySelector("summary");
  if (summary == null) throw new Error("Missing more fields disclosure");
  fireEvent.click(summary);
  await screen.findByText("Hidden ninth field");
});
