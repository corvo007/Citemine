import { toSiteUrl } from "@/lib/shared";
import { source } from "@/lib/source";

export const revalidate = false;

export function GET() {
  const zhPages = source.getPages("zh");
  const enPages = source.getPages("en");

  const formatList = (pages: typeof zhPages) =>
    pages
      .map((page) => {
        const desc = page.data.description ? `: ${page.data.description}` : "";
        return `- [${page.data.title}](${toSiteUrl(page.url)})${desc}`;
      })
      .join("\n");

  const body = [
    "# CiteMine Documentation",
    "",
    "> Open-source, local-first literature search and Deep Research engine. Search into body text and tables, cross-check clinical trials and regulatory records, and trace every claim to its source passage.",
    "",
    `Full text for LLMs: ${toSiteUrl("/llms-full.txt")}`,
    "",
    "## 中文文档",
    "",
    formatList(zhPages),
    "",
    "## English Documentation",
    "",
    formatList(enPages),
    "",
  ].join("\n");

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}
