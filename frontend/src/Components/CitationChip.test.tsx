import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CitationChip } from "./CitationChip";

afterEach(cleanup);

it("renders citation chip with number and opens directly on mouse click", () => {
  const onOpen = vi.fn();
  render(
    <CitationChip
      label="1"
      title="Molica 2025 · BTK inhibitors"
      ariaLabel="1 Molica 2025"
      preview={{
        refNum: 1,
        name: "Molica 2025",
        title: "BTK inhibitors in CLL",
        journal: "Lancet Oncol",
        year: 2025,
        quartile: "Q1",
        snippet: "Efficacy outcomes of continuous therapy",
      }}
      onOpen={onOpen}
    />,
  );

  const chip = screen.getByRole("button", { name: "1 Molica 2025" });
  expect(chip).toBeInTheDocument();
  fireEvent.click(chip);
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it("shows preview popover on hover after delay", async () => {
  vi.useFakeTimers();
  render(
    <CitationChip
      label="2"
      title="Kawabata 2010"
      ariaLabel="2 Kawabata 2010"
      preview={{
        refNum: 2,
        name: "Kawabata 2010",
        title: "Convection enhanced delivery",
        journal: "J Neurosurg",
        year: 2010,
        snippet: "Delivery method findings",
      }}
    />,
  );

  const chip = screen.getByRole("button", { name: "2 Kawabata 2010" });
  expect(chip.parentElement).not.toBeNull();
  if (chip.parentElement != null) {
    fireEvent.mouseEnter(chip.parentElement);
  }

  // Before timer, no tooltip
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

  // Fast-forward 150ms
  act(() => {
    vi.advanceTimersByTime(200);
  });

  const tooltip = screen.getByRole("tooltip");
  expect(tooltip).toBeInTheDocument();
  expect(tooltip).toHaveTextContent("Kawabata 2010");
  expect(tooltip).toHaveTextContent("Convection enhanced delivery");

  vi.useRealTimers();
});
