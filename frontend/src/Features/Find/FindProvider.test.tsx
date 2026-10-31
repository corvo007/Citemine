import { useRef, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { FindProvider } from "./FindProvider";
import { useFindReveal, useFindSurface } from "./Context";

afterEach(cleanup);

/** A region whose second text renders only once page find reveals it, as a virtual row would. */
function VirtualRegion() {
  const root = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState(false);
  useFindSurface({
    id: "rows",
    order: 1,
    root,
    segments: () => [
      { key: "row-a", text: "alpha beta", path: [] },
      { key: "row-b", text: "hidden beta", path: ["b"] },
    ],
  });
  useFindReveal(
    (target) => target.path[0] === "b",
    () => setRevealed(true),
  );
  return (
    <div ref={root}>
      <p data-find-key="row-a">alpha beta</p>
      {revealed && <p data-find-key="row-b">hidden beta</p>}
    </div>
  );
}

function RenderedRegion() {
  const root = useRef<HTMLElement>(null);
  useFindSurface({ id: "answer", order: 0, root });
  return (
    <article ref={root}>
      <p>beta comes first</p>
    </article>
  );
}

const pressFind = () => fireEvent.keyDown(window, { key: "f", metaKey: true });

it("counts what is not rendered, reveals it when reached, and gives ⌘F back when pressed again", async () => {
  render(
    <FindProvider>
      <RenderedRegion />
      <VirtualRegion />
    </FindProvider>,
  );
  // fireEvent returns false when the handler called preventDefault: the browser's find stays closed.
  expect(pressFind()).toBe(false);
  const input = await screen.findByRole("textbox", { name: /页内查找|Find in page/ });
  await waitFor(() => expect(input).toHaveFocus());
  fireEvent.change(input, { target: { value: "BETA" } });
  await waitFor(() => expect(screen.getByText("1 / 3")).toBeInTheDocument());
  expect(screen.queryByText("hidden beta")).not.toBeInTheDocument();

  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(screen.getByText("3 / 3")).toBeInTheDocument());
  const hidden = await screen.findByText("hidden beta");
  await waitFor(() => expect(hidden).toHaveAttribute("data-find-open"));

  fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
  await waitFor(() => expect(screen.getByText("2 / 3")).toBeInTheDocument());
  await waitFor(() => expect(hidden).not.toHaveAttribute("data-find-open"));

  fireEvent.change(input, { target: { value: "nothing like it" } });
  await waitFor(() => expect(screen.getByText(/无结果|No results/)).toBeInTheDocument());

  // Pressed again in the bar: not prevented, so the browser opens its own find; ours closes.
  expect(pressFind()).toBe(true);
  await waitFor(() => expect(screen.queryByRole("search")).not.toBeInTheDocument());
});

it("closes on Escape and leaves ⌘F to the browser on a page with nothing to search", async () => {
  const { unmount } = render(
    <FindProvider>
      <VirtualRegion />
    </FindProvider>,
  );
  pressFind();
  const input = await screen.findByRole("textbox", { name: /页内查找|Find in page/ });
  fireEvent.keyDown(input, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("search")).not.toBeInTheDocument());
  unmount();

  render(
    <FindProvider>
      <p>Nothing registered</p>
    </FindProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(pressFind()).toBe(true);
  expect(screen.queryByRole("search")).not.toBeInTheDocument();
});
