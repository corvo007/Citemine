/**
 * Debug SLANet 1-column collapse: check what the model sees vs text coordinates.
 */
import { getSlanetSession } from "@/Lib/OnnxSessionManager";
import { recognizeTableSlanet } from "@/Providers/OCR/SlanetTableRecognizer";
import { getRenderPool } from "@/Lib/PdfRenderPool";
import { getLayoutSession } from "@/Lib/OnnxSessionManager";
import { detectLayout } from "@/Providers/OCR/LayoutDetector";

const cases = [
  { name: "1b64-p5 (baseline chars, 3-col)", file: "data/papers/1b6405a782356b5b00ffc715f771b045cc978a48e67c3c5caeab3b9185f6e40d.pdf", page: 4 },
  { name: "2aa8-p11 (ESC recs, 3-col)", file: "data/papers/2aa84b15ed211067381a75316bfb879d88523f960285c4f952687956892c65d2.pdf", page: 10 },
  { name: "faf7-p23 (Key Resources, 3-col)", file: "data/papers/faf7b6601e164a78935cfdf473a214345e3f4c5850594e3344fe8ac169cae121.pdf", page: 22 },
  { name: "b014-p10 (adverse events, 4-col)", file: "data/papers/b014b6dbdad6d4888c7010e84483a379919a3bd7dae7aeaca38e5e9b4707d690.pdf", page: 9 },
];

const pool = getRenderPool();
const layoutSession = await getLayoutSession();

for (const c of cases) {
  console.log("\n" + "=".repeat(50));
  console.log(c.name);

  let pageData;
  try {
    const absPath = process.cwd().replace(/\\/g, "/") + "/" + c.file;
    pageData = await pool.renderPage(absPath, c.page);
  } catch {
    console.log("  SKIP (file not found)");
    continue;
  }

  const { detections } = await detectLayout(layoutSession, pageData.pngBuffer, 0.25);
  const tableDets = detections.filter((d) => d.label === "Table");

  for (const det of tableDets) {
    const box = det.box;
    const w = box[2] - box[0],
      h = box[3] - box[1];
    console.log(`\nDetection: ${Math.round(w)}x${Math.round(h)} aspect=${(w / h).toFixed(2)}`);

    // SLANet input: crop size after preprocessing
    const maxDim = Math.max(w, h);
    const ratio = 488 / maxDim;
    console.log(`SLANet input: ${Math.round(w * ratio)}x${Math.round(h * ratio)} (488 max)`);

    // Text line analysis
    const z = 2.0;
    const pdfBox = { x1: box[0] / z, y1: box[1] / z, x2: box[2] / z, y2: box[3] / z };
    const lines = pageData.textLines.filter(
      (l) => l.x < pdfBox.x2 && l.x + l.w > pdfBox.x1 && l.y < pdfBox.y2 && l.y + l.h > pdfBox.y1,
    );

    // X-position clustering: find column boundaries
    const xStarts = lines.map((l) => Math.round(l.x));
    const hist = new Map<number, number>();
    for (const x of xStarts) {
      const bucket = Math.round(x / 5) * 5; // 5pt buckets
      hist.set(bucket, (hist.get(bucket) ?? 0) + 1);
    }
    const sorted = [...hist.entries()].sort((a, b) => a[0] - b[0]);
    console.log(`Text lines: ${lines.length}`);
    console.log(`X-position histogram (5pt buckets):`);
    for (const [x, count] of sorted) {
      if (count >= 2) console.log(`  x=${x}: ${"█".repeat(count)} (${count})`);
    }

    // SLANet output
    const slanet = await getSlanetSession();
    const md = await recognizeTableSlanet(slanet, pageData.pngBuffer, { x1: box[0], y1: box[1], x2: box[2], y2: box[3] }, pageData.textLines);
    const mdRows = md.split("\n").filter((l) => l.startsWith("|") && !l.includes("---"));
    const cols = (mdRows[0] ?? "").split("|").filter((c) => c.trim().length > 0).length;
    console.log(`SLANet output: ${mdRows.length} rows x ${cols} cols`);
    console.log(`First row: ${(mdRows[0] ?? "").slice(0, 120)}`);
  }
}

process.exit(0);
