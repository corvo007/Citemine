import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Markdown } from "@/Components/Markdown";

afterEach(cleanup);

const marks = (container: HTMLElement): string[] =>
  [...container.querySelectorAll("mark")].map((mark) => mark.textContent ?? "");

it("marks a stretch of plain text by its offsets and leaves the rest alone", () => {
  const content = "First sentence here. Second one follows. Third ends it.";
  const start = content.indexOf("Second");
  const end = content.indexOf(" Third");
  const { container } = render(
    <Markdown content={content} highlights={[{ start, end, className: "role", title: "Gap" }]} />,
  );
  expect(marks(container)).toEqual(["Second one follows."]);
  const mark = container.querySelector("mark");
  expect(mark).toHaveClass("role");
  expect(mark).toHaveAttribute("title", "Gap");
  expect(container.textContent).toBe(content);
});

it("keeps the markdown inside a marked stretch: the stretch is marked on both sides of an emphasis and inside it", () => {
  const content = "Before. The **strong** claim holds. After.";
  const start = content.indexOf("The");
  const end = content.indexOf(" After");
  const { container } = render(<Markdown content={content} highlights={[{ start, end, className: "role" }]} />);
  expect(marks(container)).toEqual(["The ", "strong", " claim holds."]);
  expect(container.querySelector("strong mark")).not.toBeNull();
  expect(container.textContent).toBe("Before. The strong claim holds. After.");
});

it("wraps a formula whole and marks adjacent stretches separately", () => {
  const content = "Dose was $x^2$ units. Next sentence.";
  const firstEnd = content.indexOf(" Next");
  const { container } = render(
    <Markdown
      content={content}
      highlights={[
        { start: 0, end: firstEnd, className: "a" },
        { start: firstEnd + 1, end: content.length, className: "b" },
      ]}
    />,
  );
  expect(container.querySelector("mark.a .katex")).not.toBeNull();
  expect(container.querySelector("mark.b")).toHaveTextContent("Next sentence.");
});

it("marks text spelled with an escape only when the stretch covers all of it", () => {
  const content = "Value 5 \\* 3 here.";
  const whole = render(
    <Markdown content={content} highlights={[{ start: 0, end: content.length, className: "role" }]} />,
  );
  expect(marks(whole.container)).toEqual(["Value 5 * 3 here."]);
  cleanup();
  const partial = render(<Markdown content={content} highlights={[{ start: 0, end: 7, className: "role" }]} />);
  expect(marks(partial.container)).toEqual([]);
});
