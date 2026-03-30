/**
 * Model Comparison Benchmark
 *
 * Tests Layout Detection and Table Recognition models on diverse PDFs.
 * Outputs speed + quality metrics for comparison between:
 *   - Baseline: Layout Heron (RT-DETR v2) + TATR
 *   - Exp 1: DocLayout-YOLO + TATR
 *   - Exp 2: Layout Heron + SLANet
 *   - Exp 3: PP-OCRv5 Mobile (scanned PDF OCR)
 *
 * Usage: npx tsx scripts/bench-model-comparison.ts [baseline|doclayout-yolo|slanet|ppocr]
 */

import * as ort from "onnxruntime-node";
import sharp from "sharp";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getLayoutSession, getSlanetSession } from "@/Lib/OnnxSessionManager";
import { detectLayout } from "@/Providers/OCR/LayoutDetector";
import { recognizeTableSlanet } from "@/Providers/OCR/SlanetTableRecognizer";
import { getRenderPool } from "@/Lib/PdfRenderPool";
import { getPageCount } from "@/Lib/PdfTextExtractor";
import { PDF_RENDER_ZOOM } from "@/Lib/PipelineConstants";
import type { BBox } from "@/Lib/ImagePreprocess";

// ── Test PDFs (diverse: formulas, tables, images, Chinese, long) ──

const TEST_PDFS: Record<string, { file: string; description: string }> = {
  physics_math: {
    file: "4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf",
    description: "Physics/math (13p, formula-dense)",
  },
  chinese_bio: {
    file: "29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf",
    description: "Chinese bilingual (7p, dual-column)",
  },
  medical_img: {
    file: "866fb1c41013227c468cd857265b6eaaf83df0d1832f663b702530ec676a28cd.pdf",
    description: "Medical imaging (11p, image-heavy)",
  },
  protein_tbl: {
    file: "17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf",
    description: "Protein/bio (16p, table-heavy)",
  },
  review_long: {
    file: "ff27336290b45a8c546fe467773667942ead7f45b4c9da46c8f8fa335da174e1.pdf",
    description: "Review/survey (26p, long doc)",
  },
};

// ── Text matching ──

interface TextLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function matchTextInBox(textLines: TextLine[], imageBox: BBox): string {
  const z = PDF_RENDER_ZOOM;
  const pdfBox = { x1: imageBox.x1 / z, y1: imageBox.y1 / z, x2: imageBox.x2 / z, y2: imageBox.y2 / z };
  const matched: Array<{ text: string; x: number; y: number }> = [];
  for (const line of textLines) {
    const lineRight = line.x + line.w;
    const lineBottom = line.y + line.h;
    if (line.x < pdfBox.x2 && lineRight > pdfBox.x1 && line.y < pdfBox.y2 && lineBottom > pdfBox.y1) {
      matched.push(line);
    }
  }
  matched.sort((a, b) => {
    const dy = a.y - b.y;
    if (Math.abs(dy) > 3) return dy;
    return a.x - b.x;
  });
  return matched.map((t) => t.text).join("");
}

// ── Table quality analysis ──

interface TableMetrics {
  rows: number;
  cols: number;
  hasHeaderSep: boolean;
  /** Detect column duplication: > 50% cell content repeated in adjacent column */
  duplicatedCols: number;
  totalCells: number;
  emptyCells: number;
  markdown: string;
}

function analyzeTable(markdown: string): TableMetrics {
  const lines = markdown.split("\n").filter((l) => l.startsWith("|"));
  const dataLines = lines.filter((l) => !l.includes("---"));
  const hasHeaderSep = lines.some((l) => l.includes("---"));

  const rows = dataLines.length;
  const cols = rows > 0 ? (dataLines[0]!.split("|").length - 2) : 0; // -2 for leading/trailing |

  // Parse cells
  const grid: string[][] = dataLines.map((line) =>
    line
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim()),
  );

  let totalCells = 0;
  let emptyCells = 0;
  let duplicatedCols = 0;

  for (const row of grid) {
    for (const cell of row) {
      totalCells++;
      if (cell === "") emptyCells++;
    }
  }

  // Check column duplication (adjacent columns with >50% identical content)
  if (cols >= 2 && rows > 1) {
    for (let c = 0; c < cols - 1; c++) {
      let matches = 0;
      let compared = 0;
      for (const row of grid) {
        if (row[c] && row[c + 1]) {
          compared++;
          if (row[c] === row[c + 1] && row[c]!.length > 0) matches++;
        }
      }
      if (compared > 0 && matches / compared > 0.5) duplicatedCols++;
    }
  }

  return { rows, cols, hasHeaderSep, duplicatedCols, totalCells, emptyCells, markdown };
}

// ── Benchmark Result Types ──

interface PageResult {
  pageNum: number;
  layoutMs: number;
  detections: Record<string, number>; // label → count
  totalDetections: number;
  textChars: number;
  tables: TableMetrics[];
  tableMs: number;
  images: number;
}

interface PdfResult {
  name: string;
  description: string;
  pageCount: number;
  totalMs: number;
  layoutMs: number;
  tableMs: number;
  perPageMs: number;
  pages: PageResult[];
  summary: {
    totalDetections: number;
    totalChars: number;
    totalTables: number;
    totalImages: number;
    duplicatedColTables: number;
    emptyRatio: number;
  };
}

interface BenchmarkResult {
  model: string;
  timestamp: string;
  pdfs: PdfResult[];
  aggregate: {
    totalPages: number;
    avgLayoutMs: number;
    avgTableMs: number;
    avgPerPageMs: number;
    totalTables: number;
    duplicatedColRate: number;
  };
}

// ── Baseline Benchmark ──

async function runBaseline(): Promise<BenchmarkResult> {
  console.log("═══ Current: Layout Heron + SLANet ═══\n");

  const layoutSession = await getLayoutSession();
  const pool = getRenderPool();
  const pdfs: PdfResult[] = [];

  let totalLayoutMs = 0;
  let totalTableMs = 0;
  let totalPages = 0;
  let totalTables = 0;
  let totalDupColTables = 0;

  for (const [name, info] of Object.entries(TEST_PDFS)) {
    const pdfPath = join("data/papers", info.file);
    if (!existsSync(pdfPath)) {
      console.warn(`  SKIP: ${name} — file not found`);
      continue;
    }

    const absPath = join(process.cwd(), pdfPath).replace(/\\/g, "/");
    const pageCount = getPageCount(absPath);
    console.log(`── ${name}: ${info.description} (${pageCount}p) ──`);

    const pages: PageResult[] = [];
    let pdfLayoutMs = 0;
    let pdfTableMs = 0;
    const pdfT0 = performance.now();

    for (let p = 0; p < pageCount; p++) {
      const pageData = await pool.renderPage(absPath, p);
      const layoutT0 = performance.now();
      const { detections } = await detectLayout(layoutSession, pageData.pngBuffer, 0.25);
      const layoutMs = performance.now() - layoutT0;
      pdfLayoutMs += layoutMs;

      // Count detections by label
      const detCounts: Record<string, number> = {};
      let textChars = 0;
      let imageCount = 0;
      const tables: TableMetrics[] = [];
      let pageTableMs = 0;

      for (const det of detections) {
        detCounts[det.label] = (detCounts[det.label] ?? 0) + 1;

        const box: BBox = { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] };

        if (det.label === "Text" || det.label === "Section-header" || det.label === "Title" ||
            det.label === "Formula" || det.label === "List-item" || det.label === "Footnote") {
          const text = matchTextInBox(pageData.textLines, box);
          textChars += text.length;
        } else if (det.label === "Table") {
          const tableT0 = performance.now();
          try {
            const slanet = await getSlanetSession();
            const md = await recognizeTableSlanet(slanet, pageData.pngBuffer, box, pageData.textLines);
            pageTableMs += performance.now() - tableT0;
            if (md.includes("|") && md.includes("---")) {
              tables.push(analyzeTable(md));
            }
          } catch {
            pageTableMs += performance.now() - tableT0;
          }
        } else if (det.label === "Picture") {
          imageCount++;
        }
      }

      pdfTableMs += pageTableMs;
      pages.push({
        pageNum: p,
        layoutMs,
        detections: detCounts,
        totalDetections: detections.length,
        textChars,
        tables,
        tableMs: pageTableMs,
        images: imageCount,
      });

      // Print progress for pages with tables
      if (tables.length > 0) {
        for (const t of tables) {
          const dupFlag = t.duplicatedCols > 0 ? ` ⚠️ ${t.duplicatedCols} dup cols` : "";
          console.log(`  p${p}: Table ${t.rows}×${t.cols}${dupFlag} | empty=${t.emptyCells}/${t.totalCells}`);
        }
      }
    }

    const totalMs = performance.now() - pdfT0;
    const allTables = pages.flatMap((p) => p.tables);
    const dupTables = allTables.filter((t) => t.duplicatedCols > 0).length;

    const result: PdfResult = {
      name,
      description: info.description,
      pageCount,
      totalMs,
      layoutMs: pdfLayoutMs,
      tableMs: pdfTableMs,
      perPageMs: totalMs / pageCount,
      pages,
      summary: {
        totalDetections: pages.reduce((s, p) => s + p.totalDetections, 0),
        totalChars: pages.reduce((s, p) => s + p.textChars, 0),
        totalTables: allTables.length,
        totalImages: pages.reduce((s, p) => s + p.images, 0),
        duplicatedColTables: dupTables,
        emptyRatio: allTables.length > 0
          ? allTables.reduce((s, t) => s + t.emptyCells, 0) / Math.max(1, allTables.reduce((s, t) => s + t.totalCells, 0))
          : 0,
      },
    };

    pdfs.push(result);
    totalLayoutMs += pdfLayoutMs;
    totalTableMs += pdfTableMs;
    totalPages += pageCount;
    totalTables += allTables.length;
    totalDupColTables += dupTables;

    console.log(
      `  Total: ${(totalMs / 1000).toFixed(1)}s | Layout: ${(pdfLayoutMs / 1000).toFixed(1)}s ` +
        `(${(pdfLayoutMs / pageCount).toFixed(0)}ms/p) | Tables: ${allTables.length} (${dupTables} dup) | ` +
        `Chars: ${result.summary.totalChars} | Images: ${result.summary.totalImages}\n`,
    );
  }

  // Aggregate
  const aggregate = {
    totalPages,
    avgLayoutMs: totalLayoutMs / totalPages,
    avgTableMs: totalTables > 0 ? totalTableMs / totalTables : 0,
    avgPerPageMs: pdfs.reduce((s, p) => s + p.totalMs, 0) / totalPages,
    totalTables,
    duplicatedColRate: totalTables > 0 ? totalDupColTables / totalTables : 0,
  };

  console.log("═══ Aggregate ═══");
  console.log(`  Pages: ${totalPages} | Layout: ${aggregate.avgLayoutMs.toFixed(0)}ms/p | Table: ${aggregate.avgTableMs.toFixed(0)}ms/t`);
  console.log(`  Total pipeline: ${aggregate.avgPerPageMs.toFixed(0)}ms/p`);
  console.log(`  Tables: ${totalTables} total, ${totalDupColTables} with dup cols (${(aggregate.duplicatedColRate * 100).toFixed(0)}%)`);

  return {
    model: "current (Layout Heron + SLANet)",
    timestamp: new Date().toISOString(),
    pdfs,
    aggregate,
  };
}

// ── Main ──

async function main() {
  const mode = process.argv[2] ?? "baseline";

  let result: BenchmarkResult;

  switch (mode) {
    case "baseline":
      result = await runBaseline();
      break;
    default:
      console.error(`Unknown mode: ${mode}. Available: baseline, doclayout-yolo, slanet, ppocr`);
      process.exit(1);
  }

  // Save results
  const outPath = join("data", `bench-${mode}-${Date.now()}.json`);
  writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(`\nResults saved to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
