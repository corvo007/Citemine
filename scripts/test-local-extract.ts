/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * End-to-end test for LocalExtractor.
 * Tests: Layout detection → text extraction → table recognition → ContentRegion[] output.
 */

import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { getLayoutSession, getTableEncoderSession, getTableDecoderFirstSession, getTableDecoderNextSession } from "@/Lib/OnnxSessionManager";
import { detectLayout } from "@/Providers/OCR/LayoutDetector";
import { recognizeTable } from "@/Providers/OCR/TableRecognizer";
import { parseOtslGrid, gridToMarkdown, TOKEN_MAP } from "@/Providers/OCR/OtslDecoder";
import { preprocessForTable, type BBox } from "@/Lib/ImagePreprocess";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const TMP = (process.env["TEMP"] ?? "/tmp").replace(/\\/g, "/");

const PYTHON = join(process.cwd(), ".venv-bench", "Scripts", "python.exe").replace(/\\/g, "/");

function renderPage(pdfPath: string, pageNum: number): Buffer {
  const absPath = join(process.cwd(), pdfPath).replace(/\\/g, "/");
  const tmpPng = `${TMP}/_e2e_test_p${pageNum}.png`;
  execSync(
    `"${PYTHON}" -c "import fitz; doc=fitz.open('${absPath}'); page=doc[${pageNum}]; pix=page.get_pixmap(matrix=fitz.Matrix(2,2)); pix.save('${tmpPng}'); doc.close()"`,
    { stdio: "pipe" },
  );
  return readFileSync(tmpPng);
}

const TEST_PDFS = {
  physics_math: "data/papers/4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf",
  chinese_bio: "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf",
  protein_tbl: "data/papers/17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf",
  review_long: "data/papers/ff27336290b45a8c546fe467773667942ead7f45b4c9da46c8f8fa335da174e1.pdf",
};

async function main() {
  // ═══════════════════════════════════════════════════════
  // Test 1: Layout + Text extraction quality
  // ═══════════════════════════════════════════════════════
  console.log("═══ Test 1: Layout + Text Extraction ═══\n");

  const layoutSession = await getLayoutSession();

  // Chinese double-column (page 2)
  {
    console.log("--- chinese_bio page 2 (double-column stress test) ---");
    const png = renderPage(TEST_PDFS.chinese_bio, 1);
    const { detections, origWidth, origHeight } = await detectLayout(layoutSession, png);
    console.log(`  Detections: ${detections.length}`);

    const typeCounts = new Map<string, number>();
    for (const d of detections) typeCounts.set(d.label, (typeCounts.get(d.label) ?? 0) + 1);
    console.log(`  Types: ${[...typeCounts.entries()].map(([k, v]) => `${v}x${k}`).join(", ")}`);
    console.log(`  Reading order (first 6):`);
    for (const d of detections.slice(0, 6)) {
      console.log(`    [${d.score.toFixed(2)}] ${d.label.padEnd(16)} box=(${d.box.map((v) => v.toFixed(0)).join(",")})`);
    }
    console.log();
  }

  // Physics formulas (page 3)
  {
    console.log("--- physics_math page 3 (formulas) ---");
    const png = renderPage(TEST_PDFS.physics_math, 2);
    const { detections } = await detectLayout(layoutSession, png);
    const formulas = detections.filter((d) => d.label === "Formula");
    const texts = detections.filter((d) => d.label === "Text");
    console.log(`  Formulas: ${formulas.length}, Text regions: ${texts.length}`);
    console.log();
  }

  // ═══════════════════════════════════════════════════════
  // Test 2: TableFormer on real tables
  // ═══════════════════════════════════════════════════════
  console.log("═══ Test 2: Table Recognition ═══\n");

  const encSession = await getTableEncoderSession();
  const decFirstSession = await getTableDecoderFirstSession();
  const decNextSession = await getTableDecoderNextSession();

  // Find a page with a Table detection in protein_tbl
  for (let pageNum = 6; pageNum < 12; pageNum++) {
    const png = renderPage(TEST_PDFS.protein_tbl, pageNum);
    const { detections, origWidth, origHeight } = await detectLayout(layoutSession, png);
    const tables = detections.filter((d) => d.label === "Table" && d.score > 0.5);

    if (tables.length === 0) continue;

    console.log(`--- protein_tbl page ${pageNum + 1}: ${tables.length} table(s) ---`);

    for (let ti = 0; ti < tables.length; ti++) {
      const tableBox: BBox = {
        x1: tables[ti]!.box[0],
        y1: tables[ti]!.box[1],
        x2: tables[ti]!.box[2],
        y2: tables[ti]!.box[3],
      };
      console.log(`  Table ${ti + 1} bbox: (${Object.values(tableBox).map((v) => v.toFixed(0)).join(",")})`);

      try {
        const t0 = performance.now();
        const absPdf = join(process.cwd(), TEST_PDFS.protein_tbl).replace(/\\/g, "/");
        const markdown = await recognizeTable(encSession, decFirstSession, decNextSession, png, tableBox, absPdf, pageNum);
        const elapsed = performance.now() - t0;
        console.log(`  Time: ${elapsed.toFixed(0)}ms`);
        console.log(`  Markdown output:`);
        for (const line of markdown.split("\n").slice(0, 10)) {
          console.log(`    ${line}`);
        }
        if (markdown.split("\n").length > 10) {
          console.log(`    ... (${markdown.split("\n").length - 10} more lines)`);
        }
      } catch (err) {
        console.log(`  ERROR: ${(err as Error).message.slice(0, 200)}`);
      }
      console.log();
    }
    break; // only test first page with tables
  }

  // Also try review_long (different table style)
  for (let pageNum = 0; pageNum < 26; pageNum++) {
    const png = renderPage(TEST_PDFS.review_long, pageNum);
    const { detections } = await detectLayout(layoutSession, png);
    const tables = detections.filter((d) => d.label === "Table" && d.score > 0.5);

    if (tables.length === 0) continue;

    console.log(`--- review_long page ${pageNum + 1}: ${tables.length} table(s) ---`);

    const tableBox: BBox = {
      x1: tables[0]!.box[0],
      y1: tables[0]!.box[1],
      x2: tables[0]!.box[2],
      y2: tables[0]!.box[3],
    };

    try {
      const absPdf = join(process.cwd(), TEST_PDFS.review_long).replace(/\\/g, "/");
      const markdown = await recognizeTable(encSession, decFirstSession, decNextSession, png, tableBox, absPdf, pageNum);
      console.log(`  Markdown output:`);
      for (const line of markdown.split("\n").slice(0, 10)) {
        console.log(`    ${line}`);
      }
    } catch (err) {
      console.log(`  ERROR: ${(err as Error).message.slice(0, 200)}`);
    }
    console.log();
    break;
  }

  // ═══════════════════════════════════════════════════════
  // Test 3: OTSL decoder with known inputs
  // ═══════════════════════════════════════════════════════
  console.log("═══ Test 3: OTSL Decoder Unit Tests ═══\n");

  // Simple 3x3 table: header row + 2 data rows
  {
    // <start> ched ched ched nl fcel fcel fcel nl fcel fcel fcel nl <end>
    const tokens = [2, 10, 10, 10, 9, 5, 5, 5, 9, 5, 5, 5, 9, 3];
    const grid = parseOtslGrid(tokens);
    console.log("Simple 3x3 (header + 2 rows):");
    // Fill fake text
    let cellIdx = 0;
    const fakeTexts = ["Name", "Age", "City", "Alice", "30", "NYC", "Bob", "25", "LA"];
    for (const row of grid) {
      for (const cell of row) {
        if (cell.type === "ched" || cell.type === "fcel") {
          cell.text = fakeTexts[cellIdx++] ?? "";
        }
      }
    }
    console.log(gridToMarkdown(grid));
    console.log();
  }

  // Table with colspan: header spans 2 columns
  {
    // <start> ched lcel ched nl fcel fcel fcel nl fcel fcel fcel nl <end>
    const tokens = [2, 10, 6, 10, 9, 5, 5, 5, 9, 5, 5, 5, 9, 3];
    const grid = parseOtslGrid(tokens);
    console.log("Colspan test (first header spans 2 cols):");
    let cellIdx = 0;
    const fakeTexts = ["Name & Age", "City", "Alice", "30", "NYC", "Bob", "25", "LA"];
    for (const row of grid) {
      for (const cell of row) {
        if (cell.type === "ched" || cell.type === "fcel") {
          cell.text = fakeTexts[cellIdx++] ?? "";
        }
      }
    }
    console.log(`  Grid: ${grid.length} rows x ${grid[0]?.length} cols`);
    console.log(`  Row 0 cell 0: colspan=${grid[0]![0]!.colspan}`);
    console.log(gridToMarkdown(grid));
    console.log();
  }

  // Table with rowspan
  {
    // <start> ched ched nl fcel fcel nl ucel fcel nl <end>
    const tokens = [2, 10, 10, 9, 5, 5, 9, 7, 5, 9, 3];
    const grid = parseOtslGrid(tokens);
    console.log("Rowspan test (first col row 2 merges up):");
    let cellIdx = 0;
    const fakeTexts = ["Category", "Value", "A", "10", "20"];
    for (const row of grid) {
      for (const cell of row) {
        if (cell.type === "ched" || cell.type === "fcel") {
          cell.text = fakeTexts[cellIdx++] ?? "";
        }
      }
    }
    console.log(`  Row 1 cell 0: rowspan=${grid[1]![0]!.rowspan}`);
    console.log(gridToMarkdown(grid));
    console.log();
  }

  // ═══════════════════════════════════════════════════════
  // Test 4: Full extractWithLocalDocling on one paper
  // ═══════════════════════════════════════════════════════
  console.log("═══ Test 4: Full Pipeline (extractWithLocalDocling) ═══\n");

  console.log("Running on chinese_bio (7 pages)...");
  const t0 = performance.now();
  try {
    const regions = await extractWithLocalDocling(TEST_PDFS.chinese_bio, {
      enableTableRecognition: false, // skip tables for speed
    });
    const elapsed = performance.now() - t0;
    console.log(`  Time: ${(elapsed / 1000).toFixed(1)}s`);
    console.log(`  Regions: ${regions.length}`);

    const typeCounts = new Map<string, number>();
    for (const r of regions) typeCounts.set(r.type, (typeCounts.get(r.type) ?? 0) + 1);
    console.log(`  Types: ${[...typeCounts.entries()].map(([k, v]) => `${v}x${k}`).join(", ")}`);

    // Show first 5 regions
    console.log(`  First 5 regions:`);
    for (const r of regions.slice(0, 5)) {
      const preview = r.content.slice(0, 80).replace(/\n/g, " ");
      console.log(`    [${r.type}] p${r.pageNum} caption=${r.caption?.slice(0, 30) ?? "null"} "${preview}..."`);
    }

    // Check total chars
    const totalChars = regions.reduce((sum, r) => sum + r.content.length, 0);
    console.log(`  Total chars: ${totalChars}`);
  } catch (err) {
    console.log(`  ERROR: ${(err as Error).message}`);
  }

  console.log("\nDone.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
