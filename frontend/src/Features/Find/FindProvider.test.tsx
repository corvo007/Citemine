import { useRef, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FindProvider } from "./FindProvider";
import { useFindReveal, useFindSurface } from "./Context";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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
      <BlankRegion />
    </FindProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(pressFind()).toBe(true);
  expect(screen.queryByRole("search")).not.toBeInTheDocument();
});

/** A page region with nothing to search yet, like the blank new-search page. */
function BlankRegion() {
  useFindSurface(null);
  return <p>Ask a question</p>;
}

/** A region whose reveal moves asynchronously (as a virtual list's scroll does) and can remount its text. */
function HeldRegion({ release }: { release: { current: (() => void) | null } }) {
  const root = useRef<HTMLDivElement>(null);
  const [mount, setMount] = useState(0);
  useFindSurface({ id: "held", order: 0, root, segments: () => [{ key: "held-a", text: "gamma ray", path: ["a"] }] });
  useFindReveal(
    (target) => target.path[0] === "a",
    (target) => {
      release.current = target.hold();
    },
  );
  return (
    <div ref={root}>
      <button type="button" onClick={() => setMount((value) => value + 1)}>
        remount
      </button>
      <p key={mount} data-find-key="held-a">
        gamma ray
      </p>
    </div>
  );
}

const frames = (count: number) =>
  act(async () => {
    for (let index = 0; index < count; index++) await new Promise((resolve) => requestAnimationFrame(resolve));
  });

it("waits for a held reveal before showing the match, and shows it again after its text remounts", async () => {
  const release: { current: (() => void) | null } = { current: null };
  render(
    <FindProvider>
      <HeldRegion release={release} />
    </FindProvider>,
  );
  pressFind();
  const input = await screen.findByRole("textbox", { name: /页内查找|Find in page/ });
  fireEvent.change(input, { target: { value: "gamma" } });
  await waitFor(() => expect(release.current).not.toBeNull());
  await frames(4);
  expect(screen.getByText("gamma ray")).not.toHaveAttribute("data-find-open");

  act(() => release.current?.());
  await waitFor(() => expect(screen.getByText("gamma ray")).toHaveAttribute("data-find-open"));

  fireEvent.click(screen.getByRole("button", { name: "remount" }));
  await waitFor(() => expect(screen.getByText("gamma ray")).toHaveAttribute("data-find-open"));
});

it("closes on Escape from its buttons, gives focus back, and closes when the page has nothing to search", async () => {
  const page = (regions: boolean) => (
    <FindProvider>
      <button type="button">before</button>
      {regions && <VirtualRegion />}
    </FindProvider>
  );
  const { rerender } = render(page(true));
  const before = screen.getByRole("button", { name: "before" });
  before.focus();
  pressFind();
  const input = await screen.findByRole("textbox", { name: /页内查找|Find in page/ });
  await waitFor(() => expect(input).toHaveFocus());
  const close = screen.getByRole("button", { name: /关闭|Close/ });
  close.focus();
  fireEvent.keyDown(close, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("search")).not.toBeInTheDocument());
  expect(before).toHaveFocus();

  pressFind();
  await screen.findByRole("search");
  rerender(page(false));
  await waitFor(() => expect(screen.queryByRole("search")).not.toBeInTheDocument());
});

it("does not step on the Enter that confirms an input-method candidate", async () => {
  render(
    <FindProvider>
      <VirtualRegion />
    </FindProvider>,
  );
  pressFind();
  const input = await screen.findByRole("textbox", { name: /页内查找|Find in page/ });
  fireEvent.change(input, { target: { value: "beta" } });
  await waitFor(() => expect(screen.getByText("1 / 2")).toBeInTheDocument());
  // Safari: after compositionend, not composing any more, but keyCode 229.
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  await frames(2);
  expect(screen.getByText("1 / 2")).toBeInTheDocument();
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(screen.getByText("2 / 2")).toBeInTheDocument());
});

it("keeps the bar on a second ⌘F in the desktop app, which has no browser find", async () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) CiteMine/0.1.0 Chrome/138.0 Electron/37.2.0 Safari/537.36",
  );
  render(
    <FindProvider>
      <VirtualRegion />
    </FindProvider>,
  );
  pressFind();
  const input = await screen.findByRole("textbox", { name: /页内查找|Find in page/ });
  if (!(input instanceof HTMLInputElement)) throw new Error("no input");
  await waitFor(() => expect(input).toHaveFocus());
  expect(input.getAttribute("title")).not.toMatch(/浏览器|browser/);
  fireEvent.change(input, { target: { value: "beta" } });
  input.setSelectionRange(4, 4);
  expect(pressFind()).toBe(false);
  expect(screen.getByRole("search")).toBeInTheDocument();
  expect(input).toHaveProperty("selectionStart", 0);
  expect(input).toHaveProperty("selectionEnd", 4);
});
