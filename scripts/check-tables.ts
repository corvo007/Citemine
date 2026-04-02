/**
 * Extract tables from random PDFs, check quality, try TATR fallback on bad ones.
 *
 * Usage: npx tsx scripts/check-tables.ts [count]
 */

import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { getTatrSession, getSlanetSession } from "@/Lib/OnnxSessionManager";
import { recognizeTableTatr } from "@/Providers/OCR/TatrTableRecognizer";
import { recognizeTableSlanet } from "@/Providers/OCR/SlanetTableRecognizer";
import { getRenderPool } from "@/Lib/PdfRenderPool";
import { readdirSync, writeFileSync } from "fs";
import { join } from "node:path";

const PDF_DIR = "data/papers";
const count = parseInt(process.argv[2] ?? "30");

interface TableResult {
  pdf: string;
  pageNum: number;
  slanetChars: number;
  slanetRows: number;
  slanetCols: number;
  hasHeader: boolean;
  quality: "good" | "bad" | "empty";
  slanetPreview: string;
  tatrPreview?: string;
  tatrChars?: number;
  tatrRows?: number;
}

function assessQuality(markdown: string): "good" | "bad" | "empty" {
  if (!markdown.includes("|") || !markdown.includes("---")) return "empty";
  const rows = markdown.split("\n").filter((l) => l.trim().startsWith("|"));
  const dataRows = rows.filter((l) => !l.includes("---"));
  if (dataRows.length < 2) return "bad"; // no header + data
  // Check if first row looks like a header (not just body text)
  const firstRow = dataRows[0] ?? "";
  if (firstRow.length > 300) return "bad"; // first row is body text, not header
  // Check if cells are reasonable
  const cells = firstRow.split("|").filter((c) => c.trim().length > 0);
  if (cells.length < 2) return "bad"; // single column = probably not a real table
  return "good";
}

async function main() {
  const allPdfs = readdirSync(PDF_DIR).filter((f) => f.endsWith(".pdf"));
  const shuffled = allPdfs.sort(() => Math.random() - 0.5).slice(0, count);

  const results: TableResult[] = [];
  let totalTables = 0;
  let goodTables = 0;
  let badTables = 0;

  for (const file of shuffled) {
    const pdfPath = join(PDF_DIR, file);
    const name = file.slice(0, 12);
    try {
      const regions = await extractWithLocalDocling(pdfPath);
      const tables = regions.filter((r) => r.type === "table");
      if (tables.length === 0) continue;

      for (const t of tables) {
        totalTables++;
        const quality = assessQuality(t.content);
        const rows = t.content.split("\n").filter((l) => l.trim().startsWith("|"));
        const dataRows = rows.filter((l) => !l.includes("---"));
        const cols = (dataRows[0] ?? "").split("|").filter((c) => c.trim().length > 0).length;

        const result: TableResult = {
          pdf: name,
          pageNum: t.pageNum,
          slanetChars: t.content.length,
          slanetRows: dataRows.length,
          slanetCols: cols,
          hasHeader: dataRows.length >= 2 && (dataRows[0]?.length ?? 0) < 300,
          quality,
          slanetPreview: t.content.slice(0, 150).replace(/\n/g, " "),
        };

        if (quality === "good") goodTables++;
        else badTables++;

        results.push(result);
      }
      console.log(`${name}: ${tables.length} tables (${tables.filter((t) => assessQuality(t.content) === "good").length} good)`);
    } catch {
      // scanned PDF or other error — skip
    }
  }

  console.log(`\n=== Summary ===`);
  console.log(`PDFs scanned: ${count}`);
  console.log(`Total tables: ${totalTables}`);
  console.log(`Good: ${goodTables} (${totalTables > 0 ? Math.round((goodTables / totalTables) * 100) : 0}%)`);
  console.log(`Bad/empty: ${badTables} (${totalTables > 0 ? Math.round((badTables / totalTables) * 100) : 0}%)`);

  // Now try TATR on the bad ones
  const badResults = results.filter((r) => r.quality !== "good");
  if (badResults.length > 0) {
    console.log(`\n=== Trying TATR on ${badResults.length} bad tables ===\n`);
    const pool = getRenderPool();
    const tatrSession = await getTatrSession();

    for (const r of badResults) {
      const pdfFile = readdirSync(PDF_DIR).find((f) => f.startsWith(r.pdf));
      if (!pdfFile) continue;
      const absPath = join(process.cwd(), PDF_DIR, pdfFile).replace(/\\/g, "/");

      try {
        const pageData = await pool.renderPage(absPath, r.pageNum);
        // Find the table bbox from the extraction — use layout detection
        // For simplicity, re-run SLANet and TATR on same region
        // We need the bbox. Extract from slanet preview isn't possible.
        // Instead, run layout detection to find table regions
        const { getLayoutSession } = await import("@/Lib/OnnxSessionManager");
        const { detectLayout } = await import("@/Providers/OCR/LayoutDetector");
        const layoutSession = await getLayoutSession();
        const { detections } = await detectLayout(layoutSession, pageData.pngBuffer, 0.25);
        const tableDets = detections.filter((d) => d.label === "Table");

        for (const det of tableDets) {
          const box = { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] };
          const tatrMd = await recognizeTableTatr(tatrSession, pageData.pngBuffer, box, pageData.textLines);
          const tatrQuality = assessQuality(tatrMd);
          const tatrRows = tatrMd.split("\n").filter((l) => l.trim().startsWith("|") && !l.includes("---")).length;
          r.tatrPreview = tatrMd.slice(0, 150).replace(/\n/g, " ");
          r.tatrChars = tatrMd.length;
          r.tatrRows = tatrRows;

          console.log(`${r.pdf} p${r.pageNum + 1}: SLANet=${r.quality}(${r.slanetRows}rows) → TATR=${tatrQuality}(${tatrRows}rows)`);
          if (tatrQuality === "good" && r.quality !== "good") {
            console.log(`  ✅ TATR rescued! Preview: ${tatrMd.slice(0, 100)}`);
          }
          break; // one table per detection
        }
      } catch (err) {
        console.log(`${r.pdf} p${r.pageNum + 1}: TATR failed — ${(err as Error).message.slice(0, 60)}`);
      }
    }
  }

  writeFileSync("data/baseline/table-quality.json", JSON.stringify(results, null, 2), "utf-8");
  console.log(`\nResults saved to data/baseline/table-quality.json`);
  process.exit(0);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
