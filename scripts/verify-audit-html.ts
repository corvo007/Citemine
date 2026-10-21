/**
 * Replay original audit sources through extraction → regions → retrieval views without a database.
 * Usage: node --import tsx scripts/verify-audit-html.ts AUDIT_ROOT OUTPUT_JSON
 * Sources stay in the audit workspace; no third-party full text is copied into the repository.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { extractHtmlContent } from "../src/Providers/FullText/HtmlContentExtractor";
import { parsePmcXml } from "../src/Providers/FullText/ApiExtractor";
import { markdownToRegions } from "../src/Providers/OCR/MarkdownToRegions";
import { projectRegions } from "../src/Lib/ObjectProjection";
import type { SourceSnapshot } from "../src/Types/SourceProvenance";
import { parseHTML } from "linkedom";

const MIN_ARTICLE_WORDS = 1000;
const [auditRoot, output] = process.argv.slice(2);
assert.ok(auditRoot && output, "Pass the existing audit workspace and an output JSON path");
const sources = [
  {
    id: "frontiers-citations",
    file: "work/source-cache/ca209509d0f4143c6861582c037a9798d0c04a90246a076b338b7cb57c2f7b1e.body",
    url: "https://www.frontiersin.org/journals/genome-editing/articles/10.3389/fgeed.2022.1037290/full",
    selector: ".ArticleContent",
    expected: ["Hacein-Bey-Abina et al., 2003a", "Genovese et al., 2014", "Sürün et al., 2018"],
    forbidden: [/\(;;;;/, /\(;;;/],
    link: "#B41",
  },
  {
    id: "frontiers-author-subject",
    file: "work/code-fix-validation/frontiers-973326.html",
    url: "https://www.frontiersin.org/journals/bioengineering-and-biotechnology/articles/10.3389/fbioe.2022.973326/full",
    selector: ".ArticleContent",
    expected: ["Noureddine et al. (2020) reports", "Liu et al. (2019b) reported", "Pan et al. (2019) synthesized"],
    forbidden: [/\(;;;/],
    link: "#B101",
  },
  {
    id: "enigma-reading-order",
    file: "work/source-cache/a8a3138df3e34b55b9e2b9c6329ec20456f81bd5a3c0b9ff9c81159ae714a4b9.body",
    url: "https://www.nature.com/articles/s41398-020-0705-1",
    selector: "article",
    expected: ["ENIGMA (Enhancing NeuroImaging Genetics through Meta Analysis)"],
    forbidden: [/E nhancing|N euro I maging/],
  },
  {
    id: "tex-source",
    file: "work/source-cache/d7cbfde5a0efe8d76a6089bf5d3ef20c49a3d5038618604ca2f27017687b7eef.body",
    pmcid: "PMC10665309",
    expected: ["$kT$", "${C}_{\\mathrm{B}}$", "$\\phi$", "7.69\\times"],
    forbidden: [/\\documentclass|\\usepackage|\\begin\{document\}/],
  },
  {
    id: "svg-private-character",
    file: "work/agent-07/recovered-021.body",
    pmcid: "PMC11973571",
    expected: ["–N=C=S", "10^(3) cells", "mg mL^(−1)"],
    forbidden: [/<svg|potrace|viewBox|preserveAspectRatio/],
  },
  {
    id: "xml-author-subject",
    file: "work/source-cache/4290dcc5cbfde38b05bf44a235ed6200cf06f839ab2b7ec72164c66c011e6340.body",
    pmcid: "PMC13047143",
    expected: ["Takeo et al. (2025) used", "Esteves et al. (2025) reported", "Hsu et al. (2022) showed"],
    forbidden: [],
  },
];
const results = [];
for (const source of sources) {
  const input = readFileSync(resolve(auditRoot, source.file), "utf8");
  let markdown = "",
    title = "",
    snapshot: SourceSnapshot | undefined;
  if (source.pmcid != null) {
    const result = parsePmcXml(input, source.pmcid);
    assert.ok(result.success, `${source.id}: XML extraction failed`);
    markdown = result.content.markdown ?? "";
    title = result.content.title;
    snapshot = result.content.sourceSnapshot;
  } else {
    const result = await extractHtmlContent(input, source.url!, MIN_ARTICLE_WORDS, source.selector);
    assert.ok(result, `${source.id}: HTML extraction failed`);
    markdown = result.markdown;
    title = result.title;
  }
  const regions = markdownToRegions(markdown, new Map());
  const objects = projectRegions(regions, title, snapshot);
  const text = objects
    .flatMap((object) => object.views.filter((view) => view.viewType === "lexical_text").map((view) => view.content))
    .join("\n\n");
  for (const expected of source.expected) assert.ok(text.includes(expected), `${source.id}: missing ${expected}`);
  for (const forbidden of source.forbidden) assert.doesNotMatch(text, forbidden, source.id);
  assert.doesNotMatch(text, /CITEMINEINLINE|CITEMINETABLE/, `${source.id}: internal placeholder leaked`);
  assert.ok(
    objects.every((object) => object.sourcePage == null),
    `${source.id}: invented PDF page`,
  );
  if (source.link != null)
    assert.ok(
      objects.some((object) => object.rawPayload.includes(source.link!)),
      `${source.id}: lost citation target`,
    );
  results.push({
    id: source.id,
    file: source.file,
    url: source.url ?? `https://www.ebi.ac.uk/europepmc/webservices/rest/${source.pmcid}/fullTextXML`,
    sourceSha256: createHash("sha256").update(input).digest("hex"),
    regionCount: regions.length,
    objectCount: objects.length,
    checkedPhrases: source.expected,
    excerpts: source.expected.map((expected) => {
      const at = text.indexOf(expected);
      return text.slice(Math.max(0, at - 80), at + expected.length + 180);
    }),
    passed: true,
  });
}
// Controlled scientific-link fixture carried through the same full publisher document and extraction gate.
const carrier = sources[0]!;
const { document } = parseHTML(readFileSync(resolve(auditRoot, carrier.file), "utf8"));
const body = document.querySelector(".ArticleContent");
assert.ok(body);
const fixture = document.createElement("section");
fixture.innerHTML = `<h2>Scientific link regression</h2>
<p>Linked exponent <a href="#audit-exponent" class="ArticleReference">10<sup>4</sup></a> cells.
Linked formula <a href="#audit-formula" class="ArticleReference"><math><mfrac><msup><mi>x</mi><mn>2</mn></msup><mi>y</mi></mfrac></math></a>.
The linked chemical is <a href="#audit-chemical" class="ArticleReference">H<sub>2</sub>O</a>.</p>
<table><caption>Table 99. Scientific linked values.</caption><tr><th>Measurement</th><th>Value</th></tr>
<tr><td>Linked density</td><td><a href="#audit-table-exponent">10<sup>4</sup></a></td></tr>
<tr><td>Linked chemical</td><td><a href="#audit-table-chemical">H<sub>2</sub>O</a></td></tr></table>`;
const introduction = [...body.querySelectorAll("h2")].find((heading) => heading.textContent === "Introduction");
assert.ok(introduction?.parentElement);
introduction.parentElement.appendChild(fixture);
const extracted = await extractHtmlContent(document.toString(), carrier.url!, MIN_ARTICLE_WORDS, carrier.selector);
assert.ok(extracted);
const projected = projectRegions(markdownToRegions(extracted.markdown, new Map()), extracted.title);
const linkedText = projected.flatMap((object) => object.views.map((view) => view.content)).join("\n\n");
assert.match(linkedText, /Linked exponent 10\^\(4\) cells/);
assert.match(linkedText, /Linked formula \(x\^\(2\)\)\/\(y\)/);
assert.match(linkedText, /linked chemical is H_\(2\)O/);
const table = projected.find(
  (object) => object.objectType === "table" && object.views.some((view) => view.content.includes("Linked density")),
);
assert.ok(table);
assert.ok(table.views.some((view) => /\| Linked density \| 10\^\(4\) \|/.test(view.content)));
assert.ok(table.views.some((view) => /\| Linked chemical \| H_\(2\)O \|/.test(view.content)));
assert.ok(table.rawPayload.includes(`${carrier.url}#audit-table-exponent`));
assert.ok(table.rawPayload.includes(`${carrier.url}#audit-table-chemical`));
assert.doesNotMatch(linkedText, /\[104\]\(\)|CITEMINEINLINE|CITEMINETABLE/);
const scientificLinkFixture = { passed: true, tableViews: table.views, tablePayload: table.rawPayload };
writeFileSync(
  output,
  JSON.stringify({ sources: results.length, passed: true, results, scientificLinkFixture }, null, 2),
);
console.log(`Passed ${results.length} real-source replays and the linked scientific-content pipeline fixture`);
