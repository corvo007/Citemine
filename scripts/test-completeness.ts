/**
 * Completeness test: compare old pipeline (no filtering) vs new pipeline.
 * Shows exactly what was filtered and what remains, to check for false positives.
 */
import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
import { initializeDatabase } from "@/DB/Seed";
import { getSettings } from "@/Services/Settings";
import { markdownToRegions } from "@/Lib/MarkdownToRegions";
import { isReferenceContent, isNonEvidenceSection, isLikelyHeading } from "@/Lib/ChunkFilter";
import { projectRegions } from "@/Lib/ObjectProjection";
import type { ContentRegion } from "@/Types/Retrieval";

initializeDatabase();
const s = getSettings();

const PDF = process.argv[2] ?? "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf";
const provider = process.argv[3] ?? "paddleocr";
console.log(`PDF: ${PDF}`);
console.log(`Provider: ${provider}\n`);

// Run the provider to get regions
let regions: ContentRegion[];
if (provider === "paddleocr") {
  const { adapter } = await import("@/Providers/OCR/PaddleOCR");
  const config = s.ocr.providers.find(p => p.provider === "paddleocr")!;
  regions = await adapter.parse(config, PDF, {});
} else if (provider === "mineru") {
  const { adapter } = await import("@/Providers/OCR/MinerU");
  const config = s.ocr.providers.find(p => p.provider === "mineru")!;
  regions = await adapter.parse(config, PDF, {});
} else if (provider === "glm_ocr") {
  const { adapter } = await import("@/Providers/OCR/GlmOcr");
  const config = s.ocr.providers.find(p => p.provider === "glm_ocr")!;
  regions = await adapter.parse(config, PDF, {});
} else {
  const { extractWithLocalDocling } = await import("@/Providers/OCR/LocalExtractor");
  regions = await extractWithLocalDocling(PDF, { enableTableRecognition: false });
}

console.log(`Raw regions from provider: ${regions.length}`);
console.log(`  text=${regions.filter(r => r.type === "text").length} table=${regions.filter(r => r.type === "table").length} image=${regions.filter(r => r.type === "image").length}\n`);

// Run projection to see what gets filtered
const projected = projectRegions(regions, "Test Paper Title");
const withViews = projected.filter(p => p.views.length > 0);
const noViews = projected.filter(p => p.views.length === 0);

console.log(`Projected: ${projected.length} objects → ${withViews.length} with views, ${noViews.length} filtered out\n`);

// Show what was filtered and WHY
if (noViews.length > 0) {
  console.log("=== FILTERED REGIONS (no views created) ===\n");
  for (const p of noViews) {
    const raw = JSON.parse(p.rawPayload) as { content: string };
    const content = raw.content;
    const reasons: string[] = [];
    if (p.objectType === "text") {
      if (content.length < 80) reasons.push(`short (${content.length} chars)`);
      if (isLikelyHeading(content)) reasons.push("heading");
      if (isNonEvidenceSection(content)) reasons.push("non-evidence section");
      if (isReferenceContent(content)) reasons.push("reference content");
    }
    console.log(`[${p.objectType}] p.${p.pageNum} | reason: ${reasons.join(" + ") || "unknown"} | ${content.slice(0, 120)}`);
  }
}

// Show all surviving text regions with their content preview
console.log("\n=== SURVIVING TEXT REGIONS ===\n");
let totalChars = 0;
for (const p of withViews) {
  if (p.objectType !== "text") continue;
  const raw = JSON.parse(p.rawPayload) as { content: string };
  totalChars += raw.content.length;
  const lexView = p.views.find(v => v.viewType === "lexical_text");
  if (lexView) {
    // Strip the prefix to show actual content
    const prefixEnd = lexView.content.indexOf(": ");
    const body = prefixEnd >= 0 ? lexView.content.slice(prefixEnd + 2) : lexView.content;
    console.log(`p.${p.pageNum} | ${body.length}c | ${body.slice(0, 100)}${body.length > 100 ? "..." : ""}`);
  }
}

console.log(`\nTotal surviving text: ${totalChars} chars across ${withViews.filter(p => p.objectType === "text").length} regions`);
console.log(`Total filtered: ${noViews.length} regions`);

// Also test HTML extraction path if we have a Nature paper in the DB
import Database from "better-sqlite3";
const db = new Database("data/app.db");
const htmlPaper = db.prepare(`
  SELECT w.id, w.title, w.landing_page_url, w.publisher_domain,
    (SELECT COUNT(*) FROM retrieval_views rv WHERE rv.work_id = w.id) as views
  FROM works w
  WHERE w.fulltext_source = 'html_api' AND w.publisher_domain LIKE '%nature%'
  ORDER BY views DESC LIMIT 1
`).get() as { id: string; title: string; landing_page_url: string; publisher_domain: string; views: number } | undefined;

if (htmlPaper) {
  console.log(`\n\n=== HTML PAPER (existing in DB) ===`);
  console.log(`${htmlPaper.publisher_domain} | ${htmlPaper.views} views | ${htmlPaper.title?.slice(0, 80)}`);

  // Check existing views for HTML pollution
  const existingViews = db.prepare(`
    SELECT rv.content, rv.view_type, rv.object_type
    FROM retrieval_views rv
    WHERE rv.work_id = ? AND rv.view_type = 'lexical_text'
  `).all(htmlPaper.id) as Array<{ content: string; view_type: string; object_type: string }>;

  const polluted = existingViews.filter(v => /<(?:style|script|section\s+data-title)/i.test(v.content));
  const refLike = existingViews.filter(v => {
    const body = v.content.includes("> ") ? v.content.slice(v.content.lastIndexOf("> ") + 2) : v.content;
    return isReferenceContent(body);
  });

  console.log(`Existing views: ${existingViews.length}`);
  console.log(`HTML pollution: ${polluted.length === 0 ? "✅ none" : `⚠ ${polluted.length}`}`);
  console.log(`Reference content (would be filtered on re-ingest): ${refLike.length}`);
  if (refLike.length > 0) {
    for (const v of refLike.slice(0, 3)) {
      console.log(`  ${v.content.slice(0, 150)}`);
    }
  }
}

process.exit(0);
