import { afterEach, expect, it } from "vitest";
import { scrollRangeIntoView } from "./Scroll";

afterEach(() => {
  document.body.innerHTML = "";
});

const rect = (top: number, height: number): DOMRect => ({
  x: 0,
  y: top,
  top,
  bottom: top + height,
  left: 0,
  right: 60,
  width: 60,
  height,
  toJSON: () => ({}),
});

it("centres the match itself, not its paragraph, and leaves a match already in view alone", () => {
  // A 400px scroller at the top of the viewport and a paragraph thousands of pixels tall in it.
  document.body.innerHTML = `<div style="overflow-y: auto"><p>${"filler ".repeat(500)}needle</p></div>`;
  const scroller = document.querySelector("div");
  const text = document.querySelector("p")?.firstChild;
  if (scroller == null || text == null) throw new Error("no fixture");
  let scrollTop = 0;
  Object.defineProperties(scroller, {
    scrollHeight: { value: 6000 },
    clientHeight: { value: 400 },
    scrollTop: { get: () => scrollTop, set: (value: number) => (scrollTop = value) },
  });
  scroller.getBoundingClientRect = () => rect(0, 400);
  const range = document.createRange();
  range.setStart(text, 3500);
  range.setEnd(text, 3506);
  // The match sits 3000px down the scroller's content.
  range.getBoundingClientRect = () => rect(3000 - scrollTop, 20);

  scrollRangeIntoView(range);
  expect(scrollTop).toBe(3000 + 10 - 200);

  scrollTop += 120;
  scrollRangeIntoView(range);
  expect(scrollTop).toBe(2930);
});
