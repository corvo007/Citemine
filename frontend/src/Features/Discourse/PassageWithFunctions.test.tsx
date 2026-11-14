import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/Lib/Api/Client";
import type { DiscourseSpansResponse } from "@/Types/Discourse";
import { PassageWithFunctions } from "./PassageWithFunctions";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TEXT = "Uptake rose threefold. Why it rose remains unknown. Larger cohorts are needed. Data are in Table S1.";
const at = (sentence: string) => ({ start: TEXT.indexOf(sentence), end: TEXT.indexOf(sentence) + sentence.length });

function labels(overrides: Partial<DiscourseSpansResponse> = {}): DiscourseSpansResponse {
  return {
    textLength: TEXT.length,
    // Results pass precision too but start off, so marks stay sparse; "other" gets no switch and no mark.
    highlightByDefault: ["GAP", "RESULT", "LIMITATION", "FUTURE", "OTHER"],
    spans: [
      { ...at("Uptake rose threefold."), label: "RESULT", confident: true },
      { ...at("Why it rose remains unknown."), label: "GAP", confident: true },
      { ...at("Larger cohorts are needed."), label: "FUTURE", confident: false },
      { ...at("Data are in Table S1."), label: "OTHER", confident: true },
    ],
    ...overrides,
  };
}

const marked = (container: HTMLElement): string[] =>
  [...container.querySelectorAll("mark")].map((mark) => mark.textContent ?? "");

it("marks the accepted functions at first, offers the others as switches, and never marks an unsure sentence", async () => {
  vi.spyOn(api, "discourseSpans").mockResolvedValue(labels());
  const { container } = render(<PassageWithFunctions contextId="ctx-1" content={TEXT} />);
  const row = await screen.findByTestId("passage-functions");
  // The unsure "future work" sentence gets no switch; the result does, switched off.
  expect(
    within(row)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["研究空白1", "本文结果1"]);
  expect(within(row).getByRole("button", { name: /研究空白/u })).toHaveAttribute("aria-pressed", "true");
  expect(within(row).getByRole("button", { name: /本文结果/u })).toHaveAttribute("aria-pressed", "false");
  expect(marked(container)).toEqual(["Why it rose remains unknown."]);

  fireEvent.click(within(row).getByRole("button", { name: /本文结果/u }));
  expect(marked(container)).toEqual(["Uptake rose threefold.", "Why it rose remains unknown."]);
  fireEvent.click(within(row).getByRole("button", { name: /研究空白/u }));
  expect(marked(container)).toEqual(["Uptake rose threefold."]);
});

it("applies no label to a text other than the one that was labelled", async () => {
  const read = vi.spyOn(api, "discourseSpans").mockResolvedValue(labels({ textLength: TEXT.length + 5 }));
  const { container } = render(<PassageWithFunctions contextId="ctx-1" content={TEXT} />);
  await vi.waitFor(() => expect(read).toHaveBeenCalled());
  await Promise.resolve();
  expect(screen.queryByTestId("passage-functions")).not.toBeInTheDocument();
  expect(marked(container)).toEqual([]);
  expect(container).toHaveTextContent(TEXT);
});

it("asks for nothing without a context id and says so when reading the labels fails", async () => {
  const read = vi.spyOn(api, "discourseSpans").mockRejectedValue(new Error("offline"));
  const plain = render(<PassageWithFunctions contextId={null} content={TEXT} />);
  expect(read).not.toHaveBeenCalled();
  expect(plain.container).toHaveTextContent(TEXT);
  cleanup();
  render(<PassageWithFunctions contextId="ctx-1" content={TEXT} />);
  expect(await screen.findByText(/句子标注读取失败/u)).toBeInTheDocument();
});
