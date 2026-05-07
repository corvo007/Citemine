/**
 * Dump full markdown + all views for manual quality review
 */
import { extractHtmlViaHttp } from "@/Providers/FullText/HtmlContentExtractor";
import { extractFromApi } from "@/Providers/FullText/ApiExtractor";
import { markdownToRegions } from "@/Providers/OCR/MarkdownToRegions";
import { projectRegions } from "@/Lib/ObjectProjection";
import { writeFileSync } from "fs";

async function dumpTest(name: string, markdown: string, title: string) {
  const outBase = `data/${name}`;
  writeFileSync(`${outBase}-markdown.md`, markdown);

  const regions = markdownToRegions(markdown, new Map());
  const projected = projectRegions(regions, title);

  const lines: string[] = [];
  lines.push(`=== ${name} ===`);
  lines.push(`Title: ${title}`);
  lines.push(`Regions: ${regions.length}`);
  lines.push(`Projected: ${projected.length}`);
  lines.push("");

  for (const [i, p] of projected.entries()) {
    lines.push(`--- Object #${i + 1} (${p.objectType}) page=${p.pageNum} ---`);
    if (p.caption) lines.push(`Caption: ${p.caption}`);
    for (const v of p.views) {
      lines.push(`  [${v.viewType}] ${v.content}`);
    }
    lines.push("");
  }

  writeFileSync(`${outBase}-views.txt`, lines.join("\n"));
  console.log(`Written: ${outBase}-markdown.md + ${outBase}-views.txt`);
}

async function main() {
  // Defuddle
  const httpResult = await extractHtmlViaHttp("https://pmc.ncbi.nlm.nih.gov/articles/PMC10802175/");
  if (httpResult) await dumpTest("defuddle", httpResult.markdown, httpResult.title);

  // Springer
  const sResult = await extractFromApi({
    doi: "10.1186/s13321-024-00807-2",
    providerConfig: { provider: "springer_api", apiKey: process.env.SPRINGER_API_KEY ?? "", enabled: true, timeoutMs: 30000 },
    endpoint: "https://api.springernature.com/openaccess/jats",
    timeoutMs: 30000,
  });
  if (sResult.success && sResult.content.markdown) await dumpTest("springer", sResult.content.markdown, sResult.content.title);

  // Elsevier
  const eResult = await extractFromApi({
    doi: "10.1016/j.jconrel.2023.12.054",
    providerConfig: {
      provider: "elsevier_api",
      apiKey: process.env.ELSEVIER_API_KEY ?? "",
      insttoken: process.env.ELSEVIER_INSTTOKEN ?? "",
      enabled: true,
      timeoutMs: 30000,
    },
    endpoint: "https://api.elsevier.com/content/article",
    timeoutMs: 30000,
  });
  if (eResult.success && eResult.content.markdown) await dumpTest("elsevier", eResult.content.markdown, eResult.content.title);
}

main().catch(console.error);
