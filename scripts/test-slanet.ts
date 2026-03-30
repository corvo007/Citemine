/**
 * Exp 2: SLANet+ vs TATR table structure recognition.
 *
 * Tests on the same PDFs as baseline, compares:
 * - Table quality (column duplication rate, cell coverage)
 * - Speed per table
 * - Markdown output
 */

import * as ort from "onnxruntime-node";
import sharp from "sharp";
import { getLayoutSession, getTatrSession } from "@/Lib/OnnxSessionManager";
import { detectLayout, type Detection } from "@/Providers/OCR/LayoutDetector";
import { recognizeTableTatr } from "@/Providers/OCR/TatrTableRecognizer";
import { getRenderPool, type PageRenderResult } from "@/Lib/PdfRenderPool";
import { getPageCount } from "@/Lib/PdfTextExtractor";
import { PDF_RENDER_ZOOM } from "@/Lib/PipelineConstants";
import type { BBox } from "@/Lib/ImagePreprocess";
import { join } from "node:path";

// ── SLANet Constants ──

const SLANET_INPUT_SIZE = 488;
const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

// ── SLANet+ Vocabulary ──
// Read from model metadata via Python: 48 raw tokens + "sos" (prepend) + "eos" (append) = 50 total
const SLANET_VOCAB = [
  "sos",           // 0 - start token (ignored)
  "<thead>",       // 1
  "</thead>",      // 2
  "<tbody>",       // 3
  "</tbody>",      // 4
  "<tr>",          // 5
  "</tr>",         // 6
  "<td",           // 7 - partial tag, expects attributes + ">"
  ">",             // 8
  "</td>",         // 9
  ' colspan="2"',  // 10
  ' colspan="3"',  // 11
  ' colspan="4"',  // 12
  ' colspan="5"',  // 13
  ' colspan="6"',  // 14
  ' colspan="7"',  // 15
  ' colspan="8"',  // 16
  ' colspan="9"',  // 17
  ' colspan="10"', // 18
  ' colspan="11"', // 19
  ' colspan="12"', // 20
  ' colspan="13"', // 21
  ' colspan="14"', // 22
  ' colspan="15"', // 23
  ' colspan="16"', // 24
  ' colspan="17"', // 25
  ' colspan="18"', // 26
  ' colspan="19"', // 27
  ' colspan="20"', // 28
  ' rowspan="2"',  // 29
  ' rowspan="3"',  // 30
  ' rowspan="4"',  // 31
  ' rowspan="5"',  // 32
  ' rowspan="6"',  // 33
  ' rowspan="7"',  // 34
  ' rowspan="8"',  // 35
  ' rowspan="9"',  // 36
  ' rowspan="10"', // 37
  ' rowspan="11"', // 38
  ' rowspan="12"', // 39
  ' rowspan="13"', // 40
  ' rowspan="14"', // 41
  ' rowspan="15"', // 42
  ' rowspan="16"', // 43
  ' rowspan="17"', // 44
  ' rowspan="18"', // 45
  ' rowspan="19"', // 46
  ' rowspan="20"', // 47
  "<td></td>",     // 48 - simple cell (no attributes)
  "eos",           // 49 - end token
];

// ── SLANet Preprocessing ──

async function preprocessSlanet(pngBuffer: Buffer, cropBox: BBox): Promise<{
  tensor: ort.Tensor;
  ratioH: number;
  ratioW: number;
  origH: number;
  origW: number;
}> {
  const meta = await sharp(pngBuffer).metadata();
  const imgW = meta.width ?? 1;
  const imgH = meta.height ?? 1;

  // Crop table region
  const left = Math.max(0, Math.min(Math.round(cropBox.x1), imgW - 1));
  const top = Math.max(0, Math.min(Math.round(cropBox.y1), imgH - 1));
  const width = Math.max(1, Math.min(Math.round(cropBox.x2) - left, imgW - left));
  const height = Math.max(1, Math.min(Math.round(cropBox.y2) - top, imgH - top));

  // Resize keeping aspect ratio, longest side = 488
  const ratio = SLANET_INPUT_SIZE / Math.max(height, width);
  const newW = Math.round(width * ratio);
  const newH = Math.round(height * ratio);

  // Crop + resize
  const resizedRaw = await sharp(pngBuffer)
    .extract({ left, top, width, height })
    .resize(newW, newH, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  // Normalize + pad to 488x488
  const f32 = new Float32Array(3 * SLANET_INPUT_SIZE * SLANET_INPUT_SIZE); // zero-padded
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < newH; y++) {
      for (let x = 0; x < newW; x++) {
        const srcIdx = (y * newW + x) * 3 + c;
        const dstIdx = c * SLANET_INPUT_SIZE * SLANET_INPUT_SIZE + y * SLANET_INPUT_SIZE + x;
        f32[dstIdx] = (resizedRaw[srcIdx]! / 255.0 - IMAGENET_MEAN[c]!) / IMAGENET_STD[c]!;
      }
    }
  }

  return {
    tensor: new ort.Tensor("float32", f32, [1, 3, SLANET_INPUT_SIZE, SLANET_INPUT_SIZE]),
    ratioH: newH / height,
    ratioW: newW / width,
    origH: height,
    origW: width,
  };
}

// ── SLANet Decoding ──

interface CellInfo {
  html: string;
  bbox: BBox | null; // in original crop coordinates
}

function decodeSlanet(
  structureProbs: Float32Array,
  bboxPreds: Float32Array,
  seqLen: number,
  vocabSize: number,
  locRegNum: number,
  ratioH: number,
  ratioW: number,
): { html: string; cells: CellInfo[] } {
  const eosIdx = SLANET_VOCAB.indexOf("eos");
  const sosIdx = 0;

  const tokens: string[] = [];
  const cells: CellInfo[] = [];

  for (let i = 0; i < seqLen; i++) {
    // Argmax over vocabulary
    let bestIdx = 0;
    let bestProb = -Infinity;
    for (let v = 0; v < vocabSize; v++) {
      const prob = structureProbs[i * vocabSize + v]!;
      if (prob > bestProb) {
        bestProb = prob;
        bestIdx = v;
      }
    }

    // Stop at eos (skip first position)
    if (i > 0 && bestIdx === eosIdx) break;

    // Skip sos and eos
    if (bestIdx === sosIdx || bestIdx === eosIdx) continue;

    const token = SLANET_VOCAB[bestIdx];
    if (token == null) continue;

    tokens.push(token);

    // Extract bbox for td-type tokens
    if (token === "<td></td>" || token === "<td" || token === "<td>") {
      // Decode bbox: coordinates are normalized [0,1] relative to padded 488x488
      const bboxOffset = i * locRegNum;
      if (locRegNum >= 4) {
        // For SLANet+: 8 values = 4 corner points (x1,y1,x2,y2,x3,y3,x4,y4)
        // We use the bounding rectangle of the 4 corners
        const xs: number[] = [];
        const ys: number[] = [];
        for (let k = 0; k < locRegNum; k += 2) {
          xs.push((bboxPreds[bboxOffset + k]! * SLANET_INPUT_SIZE) / ratioW);
          ys.push((bboxPreds[bboxOffset + k + 1]! * SLANET_INPUT_SIZE) / ratioH);
        }
        cells.push({
          html: token,
          bbox: {
            x1: Math.min(...xs),
            y1: Math.min(...ys),
            x2: Math.max(...xs),
            y2: Math.max(...ys),
          },
        });
      }
    }
  }

  const html = "<table>" + tokens.join("") + "</table>";
  return { html, cells };
}

// ── HTML table → Markdown ──

function htmlTableToMarkdown(
  html: string,
  cells: CellInfo[],
  textLines: PageRenderResult["textLines"],
  cropOffset: BBox,
): string {
  // Parse the HTML structure to figure out rows and cell positions
  const rows: Array<Array<{ text: string; colspan: number; rowspan: number }>> = [];
  let currentRow: Array<{ text: string; colspan: number; rowspan: number }> = [];
  let cellIdx = 0;
  let inThead = false;
  let headerRowCount = 0;

  // Tokenize the HTML structure
  const tokenRegex = /<\/?[^>]+>|[^<]+/g;
  const htmlTokens = html.match(tokenRegex) ?? [];

  let pendingColspan = 1;
  let pendingRowspan = 1;

  for (const tok of htmlTokens) {
    if (tok === "<thead>") inThead = true;
    else if (tok === "</thead>") inThead = false;
    else if (tok === "<tr>") {
      currentRow = [];
    } else if (tok === "</tr>") {
      rows.push(currentRow);
      if (inThead) headerRowCount = rows.length;
    } else if (tok === "<td></td>") {
      // Simple cell — match text from bbox
      const cell = cells[cellIdx++];
      const text = cell?.bbox ? matchTextInCropBox(textLines, cell.bbox, cropOffset) : "";
      currentRow.push({ text, colspan: 1, rowspan: 1 });
    } else if (tok.startsWith("<td")) {
      // Complex cell with attributes — parse colspan/rowspan from subsequent tokens
      pendingColspan = 1;
      pendingRowspan = 1;
      if (tok.includes("colspan=")) {
        const m = tok.match(/colspan="(\d+)"/);
        if (m) pendingColspan = parseInt(m[1]!);
      }
      if (tok.includes("rowspan=")) {
        const m = tok.match(/rowspan="(\d+)"/);
        if (m) pendingRowspan = parseInt(m[1]!);
      }
    } else if (tok === ">") {
      // Closing of <td ... > — nothing to do here, wait for </td>
    } else if (tok === "</td>") {
      const cell = cells[cellIdx++];
      const text = cell?.bbox ? matchTextInCropBox(textLines, cell.bbox, cropOffset) : "";
      currentRow.push({ text, colspan: pendingColspan, rowspan: pendingRowspan });
      pendingColspan = 1;
      pendingRowspan = 1;
    }
  }

  if (rows.length === 0) return "";

  // Build Markdown (simplified — ignoring colspan/rowspan for now)
  const numCols = Math.max(...rows.map((r) => r.reduce((s, c) => s + c.colspan, 0)));
  const mdLines: string[] = [];

  for (let r = 0; r < rows.length; r++) {
    const cells: string[] = [];
    for (const cell of rows[r]!) {
      cells.push(cell.text.trim());
      // Fill colspan with empty cells
      for (let i = 1; i < cell.colspan; i++) cells.push("");
    }
    // Pad to numCols
    while (cells.length < numCols) cells.push("");
    mdLines.push("| " + cells.join(" | ") + " |");

    // Header separator after header rows
    if (r === (headerRowCount > 0 ? headerRowCount - 1 : 0)) {
      mdLines.push("| " + cells.map(() => "---").join(" | ") + " |");
    }
  }

  return mdLines.join("\n");
}

function matchTextInCropBox(
  textLines: PageRenderResult["textLines"],
  cellBox: BBox,
  cropOffset: BBox,
): string {
  // cellBox is relative to crop origin — convert to page coordinates
  const z = PDF_RENDER_ZOOM;
  const pdfBox = {
    x1: (cellBox.x1 + cropOffset.x1) / z,
    y1: (cellBox.y1 + cropOffset.y1) / z,
    x2: (cellBox.x2 + cropOffset.x1) / z,
    y2: (cellBox.y2 + cropOffset.y1) / z,
  };

  const matched: Array<{ text: string; x: number; y: number }> = [];
  for (const line of textLines) {
    const lr = line.x + line.w;
    const lb = line.y + line.h;
    if (line.x < pdfBox.x2 && lr > pdfBox.x1 && line.y < pdfBox.y2 && lb > pdfBox.y1) {
      matched.push(line);
    }
  }
  matched.sort((a, b) => {
    const dy = a.y - b.y;
    if (Math.abs(dy) > 2) return dy;
    return a.x - b.x;
  });
  return matched.map((t) => t.text).join(" ");
}

// ── Table quality metrics ──

function analyzeMarkdown(md: string): {
  rows: number;
  cols: number;
  duplicatedCols: number;
  emptyCells: number;
  totalCells: number;
} {
  const lines = md.split("\n").filter((l) => l.startsWith("|"));
  const dataLines = lines.filter((l) => !l.includes("---"));
  const rows = dataLines.length;
  const cols = rows > 0 ? dataLines[0]!.split("|").length - 2 : 0;

  const grid = dataLines.map((line) =>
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

  return { rows, cols, duplicatedCols, emptyCells, totalCells };
}

// ── Main ──

const TEST_PDFS = [
  { name: "protein_tbl", file: "17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf", desc: "table-heavy" },
  { name: "medical_img", file: "866fb1c41013227c468cd857265b6eaaf83df0d1832f663b702530ec676a28cd.pdf", desc: "1 table with dup cols in baseline" },
  { name: "review_long", file: "ff27336290b45a8c546fe467773667942ead7f45b4c9da46c8f8fa335da174e1.pdf", desc: "2 tables" },
  { name: "physics_math", file: "4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf", desc: "no tables (control)" },
];

async function main() {
  console.log("═══ SLANet+ vs TATR Table Recognition ═══\n");

  // Load models
  const layoutSession = await getLayoutSession();
  const tatrSession = await getTatrSession();
  const slanetSession = await ort.InferenceSession.create("models/slanet-plus.onnx", {
    executionProviders: ["cpu"], // SLANet is small, CPU is fine
    graphOptimizationLevel: "all",
  });
  console.log("Models loaded.\n");

  // Read vocabulary from model metadata
  let vocab = SLANET_VOCAB;
  try {
    const metadata = slanetSession.handler?.metadata;
    console.log("SLANet metadata keys:", Object.keys(metadata ?? {}));
  } catch {
    console.log("Could not read model metadata, using built-in vocabulary");
  }

  const pool = getRenderPool();

  for (const pdf of TEST_PDFS) {
    const absPath = join(process.cwd(), "data/papers", pdf.file).replace(/\\/g, "/");
    const pageCount = getPageCount(absPath);
    console.log(`── ${pdf.name}: ${pdf.desc} (${pageCount}p) ──`);

    for (let p = 0; p < pageCount; p++) {
      const pageData = await pool.renderPage(absPath, p);
      const { detections } = await detectLayout(layoutSession, pageData.pngBuffer, 0.25);

      const tableDets = detections.filter((d) => d.label === "Table");
      if (tableDets.length === 0) continue;

      for (let t = 0; t < tableDets.length; t++) {
        const det = tableDets[t]!;
        const tableBox: BBox = { x1: det.box[0], y1: det.box[1], x2: det.box[2], y2: det.box[3] };

        // ── TATR ──
        const tatrT0 = performance.now();
        let tatrMd = "";
        try {
          tatrMd = await recognizeTableTatr(tatrSession, pageData.pngBuffer, tableBox, pageData.textLines);
        } catch (err) {
          tatrMd = `ERROR: ${(err as Error).message.slice(0, 80)}`;
        }
        const tatrMs = performance.now() - tatrT0;
        const tatrMetrics = tatrMd.includes("|") ? analyzeMarkdown(tatrMd) : null;

        // ── SLANet ──
        const slanetT0 = performance.now();
        let slanetMd = "";
        try {
          const { tensor, ratioH, ratioW } = await preprocessSlanet(pageData.pngBuffer, tableBox);
          const result = await slanetSession.run({ x: tensor });
          const bboxPreds = result["save_infer_model/scale_0.tmp_0"]!.data as Float32Array;
          const structProbs = result["save_infer_model/scale_1.tmp_0"]!.data as Float32Array;
          const seqLen = result["save_infer_model/scale_1.tmp_0"]!.dims[1]!;
          const vocabSize = result["save_infer_model/scale_1.tmp_0"]!.dims[2]!;
          const locRegNum = result["save_infer_model/scale_0.tmp_0"]!.dims[2]!;

          const { html, cells } = decodeSlanet(structProbs, bboxPreds, seqLen, vocabSize, locRegNum, ratioH, ratioW);
          slanetMd = htmlTableToMarkdown(html, cells, pageData.textLines, tableBox);
        } catch (err) {
          slanetMd = `ERROR: ${(err as Error).message.slice(0, 80)}`;
        }
        const slanetMs = performance.now() - slanetT0;
        const slanetMetrics = slanetMd.includes("|") ? analyzeMarkdown(slanetMd) : null;

        // ── Compare ──
        console.log(`\n  p${p} table ${t}:`);

        const tatrDup = tatrMetrics?.duplicatedCols ?? 0;
        const slanetDup = slanetMetrics?.duplicatedCols ?? 0;

        console.log(
          `    TATR:   ${tatrMs.toFixed(0).padStart(5)}ms | ` +
            `${tatrMetrics ? `${tatrMetrics.rows}×${tatrMetrics.cols}` : "FAIL"} | ` +
            `empty=${tatrMetrics?.emptyCells ?? "?"}/${tatrMetrics?.totalCells ?? "?"} | ` +
            `dup_cols=${tatrDup}${tatrDup > 0 ? " ⚠️" : ""}`,
        );
        console.log(
          `    SLANet: ${slanetMs.toFixed(0).padStart(5)}ms | ` +
            `${slanetMetrics ? `${slanetMetrics.rows}×${slanetMetrics.cols}` : "FAIL"} | ` +
            `empty=${slanetMetrics?.emptyCells ?? "?"}/${slanetMetrics?.totalCells ?? "?"} | ` +
            `dup_cols=${slanetDup}${slanetDup > 0 ? " ⚠️" : ""}`,
        );

        // Print first few rows of each for visual comparison
        if (tatrMd.includes("|")) {
          const rows = tatrMd.split("\n").slice(0, 3);
          console.log("    TATR sample:");
          for (const r of rows) console.log(`      ${r.slice(0, 120)}`);
        }
        if (slanetMd.includes("|")) {
          const rows = slanetMd.split("\n").slice(0, 3);
          console.log("    SLANet sample:");
          for (const r of rows) console.log(`      ${r.slice(0, 120)}`);
        }
      }
    }
    console.log();
  }

  console.log("Done.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
