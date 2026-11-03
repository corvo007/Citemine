import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { readOutline } from "@/Lib/Outline";
import { Markdown } from "./Markdown";

afterEach(cleanup);

it("renders the BNCT isotopes and alpha particle from the reported paragraph", () => {
  const { container } = render(
    <Markdown content={String.raw`硼-10（$^{10}\text{B}$）核产生 $\alpha$ 粒子和 $^{7}\text{Li}$ 反冲核。`} />,
  );
  expect(container.querySelectorAll(".katex")).toHaveLength(3);
  expect(container.querySelectorAll("msup")).toHaveLength(2);
  expect(container.querySelector(".katex-html")).toHaveTextContent("10B");
  expect(container.querySelectorAll("annotation")[1]).toHaveTextContent(String.raw`\alpha`);
  expect(container.querySelector(".katex-error")).toBeNull();
});

it("renders block equations and math fences, and keeps ordinary code and escaped dollars literal", () => {
  const { container } = render(
    <Markdown content={"$$\n\\frac{a}{b} = x_1^2\n$$\n\n```math\nE=mc^2\n```\n\n`$x$`\n\n```tex\n$x$\n```\n\n\\$5"} />,
  );
  expect(container.querySelectorAll(".katex-display")).toHaveLength(2);
  expect(container.querySelectorAll("code")).toHaveLength(2);
  expect(container.querySelector("pre code")).toHaveTextContent("$x$");
  expect(container).toHaveTextContent("$5");
});

it("keeps equation indices and code intact while adjacent references still open their source", () => {
  const onOpen = vi.fn();
  const references = { byNumber: new Map([[1, { refNum: 1, label: "Source", title: "Paper" }]]), onOpen };
  const { container } = render(
    <Markdown content={"$x[1]+\\text{[1]}$ [1] and `[1]`"} references={references} />,
  );
  expect(container.querySelector(".katex button")).toBeNull();
  expect(container.querySelector("code")).toHaveTextContent("[1]");
  expect(screen.getAllByRole("button")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "1 Source" }));
  expect(onOpen).toHaveBeenCalledWith(1);
});

it("renders math in tables and keeps formula headings linked to the report outline", () => {
  const content = String.raw`## Reaction $^{10}\text{B}$` + "\n\n| Isotope |\n|---|\n| $^{7}\\text{Li}$ |";
  const { container } = render(<Markdown content={content} />);
  expect(container.querySelector("td .katex")).not.toBeNull();
  expect(container.querySelector("h2")?.id).toBe(readOutline(content)[0]?.id);
});

it("survives incomplete streamed math and invalid TeX, then renders the completed equation", () => {
  const page = render(<Markdown content={"Before $\\frac{a}"} />);
  expect(page.container).toHaveTextContent("Before");
  page.rerender(<Markdown content={"Before $\\frac{a}$ after"} />);
  expect(page.container.querySelector(".katex-error")).not.toBeNull();
  expect(page.container).toHaveTextContent("after");
  page.rerender(<Markdown content={"Before $\\frac{a}{b}$ after"} />);
  expect(page.container.querySelector(".katex-error")).toBeNull();
  expect(page.container.querySelector(".katex")).not.toBeNull();
});
