import { Blob as NodeBlob } from "node:buffer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderMermaid } from "@/Lib/Mermaid";
import { imageToPng } from "@/Lib/ImagePng";
import { copyExportDocument, writePngImage } from "./Clipboard";
import type { ExportDocument } from "./Document";

vi.mock("@/Lib/Mermaid", () => ({ renderMermaid: vi.fn() }));
vi.mock("@/Lib/ImagePng", () => ({ imageToPng: vi.fn() }));
class TestClipboardItem {
  constructor(readonly data: Record<string, Blob | Promise<Blob>>) {}
}
const write = vi.fn(async (items: TestClipboardItem[]) => {
  await Promise.all(items.flatMap((item) => Object.values(item.data)));
});
const doc = (markdown: string): ExportDocument => ({
  title: "Report",
  meta: null,
  question: null,
  sections: [{ heading: null, quote: null, markdown }],
  referencesPreamble: null,
  references: [],
});
const png = "data:image/png;base64,iVBORw0KGgo=";
beforeEach(() => {
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("ClipboardItem", TestClipboardItem);
  vi.stubGlobal("navigator", { clipboard: { write } });
  vi.mocked(renderMermaid).mockResolvedValue({ svg: '<svg viewBox="0 0 100 50"/>', diagramType: "flowchart" });
  vi.mocked(imageToPng).mockResolvedValue({ src: png, width: 100, height: 50 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("copies rendered PNGs in both rich HTML and Markdown, preserving prose, captions and code", async () => {
  await copyExportDocument(
    doc(
      "Before\n\n```mermaid\nflowchart LR\n A-->B\n```\n\nFigure 1. Caption\n\n```ts\nconst a = 1\n```\n\n~~~mermaid\nflowchart LR\n B-->C\n~~~\n\nAfter",
    ),
    { references: "References" },
  );
  const data = write.mock.calls[0][0][0].data;
  const html = await (await data["text/html"]).text();
  const markdown = await (await data["text/plain"]).text();
  expect(html.match(/<img /gu)).toHaveLength(2);
  expect(html).toContain(`src="${png}"`);
  expect(html).toContain("Figure 1. Caption");
  expect(html).toContain('class="language-ts"');
  expect(markdown).toContain(`![Figure 2](${png})`);
  expect(markdown).toContain("After");
  expect(html + markdown).not.toContain("mermaid");
  expect(html + markdown).not.toContain("A-->B");
});

it("starts writing during the gesture before a diagram finishes rendering", async () => {
  let finish: ((value: Awaited<ReturnType<typeof imageToPng>>) => void) | undefined;
  vi.mocked(imageToPng).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const copying = copyExportDocument(doc("```mermaid\nflowchart LR\n A-->B\n```"), { references: "References" });
  expect(write).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(finish).toBeDefined());
  finish?.({ src: png, width: 100, height: 50 });
  await copying;
});

it("copies a diagram that cannot be drawn as its source, keeps the others as PNG and says so", async () => {
  vi.mocked(renderMermaid).mockRejectedValueOnce(new Error("Invalid diagram"));
  const result = await copyExportDocument(
    doc("```mermaid\nbad diagram\n```\n\nBetween\n\n```mermaid\nflowchart LR\n A-->B\n```"),
    { references: "References" },
  );
  const data = write.mock.calls[0][0][0].data;
  const html = await (await data["text/html"]).text();
  const markdown = await (await data["text/plain"]).text();
  expect(html.match(/<img /gu)).toHaveLength(1);
  expect(markdown).toContain("```mermaid\nbad diagram\n```");
  expect(markdown).toContain(`![Figure 2](${png})`);
  expect(markdown).not.toContain("A-->B");
  expect(result.notice).toEqual({ key: "export.figuresKeptAsSource", values: { count: 1 } });
});

it("writes an image/png clipboard item while conversion is pending", async () => {
  let finish: ((src: string) => void) | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ blob: () => Promise.resolve(new Blob(["png"], { type: "image/png" })) }),
  );
  const copying = writePngImage(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  expect(write).toHaveBeenCalledTimes(1);
  expect(Object.keys(write.mock.calls[0][0][0].data)).toEqual(["image/png"]);
  finish?.(png);
  await copying;
  expect((await write.mock.calls[0][0][0].data["image/png"]).type).toBe("image/png");
});

it("preserves PNGs in the copy-event fallback on an HTTP LAN page", async () => {
  vi.stubGlobal("ClipboardItem", undefined);
  const setData = vi.fn();
  document.execCommand = vi.fn(() => {
    const event = new Event("copy", { cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { setData } });
    document.dispatchEvent(event);
    return true;
  });
  await copyExportDocument(doc("```mermaid\nflowchart LR\n A-->B\n```"), { references: "References" });
  expect(setData).toHaveBeenCalledWith("text/html", expect.stringContaining(`src="${png}"`));
  expect(setData).toHaveBeenCalledWith("text/plain", expect.stringContaining(`![Figure 1](${png})`));
});
