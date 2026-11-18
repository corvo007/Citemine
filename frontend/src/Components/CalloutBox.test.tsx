import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "@/Lib/I18n";
import { Markdown, type ReportReferences } from "./Markdown";
import { markdownToHtml } from "@/Features/Export/Render";
import { scrollRangeIntoView } from "@/Features/Find/Scroll";

afterEach(cleanup);

const reportRefs = (onOpen = vi.fn()): ReportReferences => ({
  byNumber: new Map([
    [3, { refNum: 3, label: "Kawabata 2010", title: "Boron neutron capture therapy" }],
    [5, { refNum: 5, label: "Hirose 2021", title: "Steboronine Phase II trial" }],
  ]),
  onOpen,
});

it("renders a callout box card with citation chips and supports collapsing and expanding", () => {
  const onOpen = vi.fn();
  const markdown = [
    "正文段落。",
    "",
    "> **专栏 1. 生物加权剂量（Gy-Eq）口径边界**",
    ">",
    "> BNCT 总剂量由四类辐射分量加权合成 [3]。",
    "> - 固定 CBE 假设微观分布均匀 [5]",
    "> - 跨平台不可将 Gy-Eq 当作等价物理剂量",
  ].join("\n");

  const { container } = render(<Markdown content={markdown} references={reportRefs(onOpen)} />);
  const details = container.querySelector<HTMLDetailsElement>("details[data-callout-box]");
  expect(details).not.toBeNull();
  expect(details?.open).toBe(true);
  expect(container.querySelector("blockquote")).toBeNull();
  expect(screen.getByText("专栏 1")).toBeInTheDocument();
  expect(screen.getByText("生物加权剂量（Gy-Eq）口径边界")).toBeInTheDocument();

  const chip3 = screen.getByRole("button", { name: "3 Kawabata 2010" });
  fireEvent.click(chip3);
  expect(onOpen).toHaveBeenCalledWith(3);

  const summary = details?.querySelector("summary");
  if (details == null || summary == null) throw new Error("missing summary");

  // Toggle closed and open via the details element's native toggle flow
  details.open = false;
  fireEvent(details, new Event("toggle"));
  expect(details.open).toBe(false);

  details.open = true;
  fireEvent(details, new Event("toggle"));
  expect(details.open).toBe(true);
});

it("supports single-newline English Box headers while keeping ordinary blockquotes intact", () => {
  const markdown = [
    "> **Box 2: Estimand Boundary**",
    "> Treatment-policy estimands retain events after rescue medication [3].",
    "",
    "> Ordinary quotation that must remain a blockquote.",
  ].join("\n");

  const { container } = render(<Markdown content={markdown} references={reportRefs()} />);
  expect(screen.getByText("BOX 2")).toBeInTheDocument();
  expect(screen.getByText("Estimand Boundary")).toBeInTheDocument();
  const blockquotes = container.querySelectorAll("blockquote");
  expect(blockquotes).toHaveLength(1);
  expect(blockquotes[0]?.textContent).toContain("Ordinary quotation");
});

it("auto-opens a collapsed callout box when page find scrolls to a match inside it", () => {
  const markdown = ["> **专栏 1. 剂量边界**", ">", "> 仅适用于均质载体假设 [3]。"].join("\n");

  const { container } = render(<Markdown content={markdown} references={reportRefs()} />);
  const details = container.querySelector<HTMLDetailsElement>("details[data-callout-box]");
  if (details == null) throw new Error("missing details");
  details.open = false;
  fireEvent(details, new Event("toggle"));
  expect(details.open).toBe(false);

  const walker = document.createTreeWalker(details, NodeFilter.SHOW_TEXT);
  let targetNode: Text | null = null;
  for (let node = walker.nextNode(); node != null; node = walker.nextNode()) {
    if (node instanceof Text && node.data.includes("均质载体")) {
      targetNode = node;
      break;
    }
  }
  if (targetNode == null) throw new Error("missing target text node");
  const range = document.createRange();
  range.setStart(targetNode, 0);
  range.setEnd(targetNode, 4);
  scrollRangeIntoView(range);
  expect(details.open).toBe(true);
});

it("adds shaded callout box inline styles in exported HTML while leaving normal quotes plain", () => {
  const html = markdownToHtml(["> **专栏 1. 简明标题**", ">", "> 框内说明。", "", "> 普通引用段落。"].join("\n"));
  expect(html).toContain('blockquote style="border:1px solid #cbc7bc;border-left:3px solid #0d7a73');
  expect(html).toContain("<blockquote>\n<p>普通引用段落。</p>\n</blockquote>");
});

it("handles unnumbered N placeholders and keeps closing sentences outside bullet lists when separated by >", () => {
  const markdown = [
    "> **专栏 N. 阈值不是一条线**",
    ">",
    "> - 第一条判据 [3]",
    "> - 第二条判据 [5]",
    ">",
    "> 结论句作为独立段落呈现 [3]。",
    "",
    "> **Box** plots show medians across cohorts.",
  ].join("\n");

  const { container } = render(<Markdown content={markdown} references={reportRefs()} />);
  const details = container.querySelector<HTMLDetailsElement>("details[data-callout-box]");
  expect(details).not.toBeNull();
  expect(screen.getByText("专栏")).toBeInTheDocument();
  expect(details?.querySelectorAll("ul li")).toHaveLength(2);
  expect(details?.querySelector("p")?.textContent).toContain("结论句作为独立段落呈现");
  expect(container.querySelectorAll("blockquote")).toHaveLength(1);
});
