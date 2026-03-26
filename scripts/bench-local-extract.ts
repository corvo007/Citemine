/**
 * Phase 1 验证脚本：Docling ONNX 模型在 Node.js 中的可行性
 *
 * 验证项：
 * 1. Layout Heron ONNX 推理（精度 + 速度）
 * 2. pdfjs-dist 按 bbox 提取 PDF 文字层
 * 3. TableFormer ONNX 推理（输入/输出格式）
 * 4. 完整管线对比
 */

import * as ort from "onnxruntime-node";
import sharp from "sharp";
import { execSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

// ── Config ──────────────────────────────────────────────────

const HOME = process.env.USERPROFILE ?? process.env.HOME ?? ".";
const HF_CACHE = join(HOME, ".cache/huggingface/hub");
const PYMUPDF = join(".", ".venv-bench/Scripts/python.exe");
const TMP = process.env.TEMP ?? "/tmp";

const LAYOUT_MODEL = join(
  HF_CACHE,
  "models--docling-project--docling-layout-heron-onnx",
  "snapshots/0bc952a13f24af60d595c08350cd069f563cb735/model.onnx",
);

const TABLE_MODEL = join(
  HF_CACHE,
  "models--asmud--ds4sd-docling-models-onnx",
  "snapshots/253a9b01cc2ff04bb171e0a07d2362516f7534ba/tableformer_accurate.onnx",
);

const LABEL_MAP: Record<number, string> = {
  0: "Caption",
  1: "Footnote",
  2: "Formula",
  3: "List-item",
  4: "Page-footer",
  5: "Page-header",
  6: "Picture",
  7: "Section-header",
  8: "Table",
  9: "Text",
  10: "Title",
  11: "Document Index",
  12: "Code",
  13: "Checkbox-Selected",
  14: "Checkbox-Unselected",
  15: "Form",
  16: "Key-Value Region",
};

const TEST_PDFS: Record<string, { file: string; pages: number }> = {
  physics_math: { file: "4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf", pages: 13 },
  chinese_bio: { file: "29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf", pages: 7 },
  medical_img: { file: "866fb1c41013227c468cd857265b6eaaf83df0d1832f663b702530ec676a28cd.pdf", pages: 11 },
  protein_tbl: { file: "17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf", pages: 16 },
  review_long: { file: "ff27336290b45a8c546fe467773667942ead7f45b4c9da46c8f8fa335da174e1.pdf", pages: 26 },
};

// ── PDF → PNG (via PyMuPDF subprocess) ──────────────────────

function renderPdfPageToPng(pdfPath: string, pageNum: number): Buffer {
  const tmpPng = join(TMP, `_onnx_bench_p${pageNum}.png`);
  const absPath = join(process.cwd(), pdfPath).replace(/\\/g, "/");
  const outPath = tmpPng.replace(/\\/g, "/");
  execSync(
    `"${PYMUPDF}" -c "import fitz; doc=fitz.open('${absPath}'); page=doc[${pageNum}]; pix=page.get_pixmap(matrix=fitz.Matrix(2,2)); pix.save('${outPath}'); doc.close()"`,
    { encoding: "utf-8", stdio: "pipe" },
  );
  return readFileSync(tmpPng);
}

// ── Image Preprocessing ─────────────────────────────────────

async function preprocessForLayout(pngBuffer: Buffer): Promise<{
  tensor: ort.Tensor;
  origWidth: number;
  origHeight: number;
}> {
  const meta = await sharp(pngBuffer).metadata();
  const origWidth = meta.width!;
  const origHeight = meta.height!;

  const rawBuf = await sharp(pngBuffer).resize(640, 640, { fit: "fill" }).removeAlpha().raw().toBuffer();

  // Float32, ÷255, HWC→CHW
  const float32 = new Float32Array(3 * 640 * 640);
  for (let c = 0; c < 3; c++) {
    for (let h = 0; h < 640; h++) {
      for (let w = 0; w < 640; w++) {
        float32[c * 640 * 640 + h * 640 + w] = rawBuf[(h * 640 + w) * 3 + c]! / 255.0;
      }
    }
  }

  return {
    tensor: new ort.Tensor("float32", float32, [1, 3, 640, 640]),
    origWidth,
    origHeight,
  };
}

// ── Layout Inference ────────────────────────────────────────

interface Detection {
  label: string;
  labelId: number;
  score: number;
  box: [number, number, number, number]; // x1, y1, x2, y2 in original image coords
}

async function runLayout(
  session: ort.InferenceSession,
  pngBuffer: Buffer,
  threshold = 0.25,
): Promise<{ detections: Detection[]; inferenceMs: number; origWidth: number; origHeight: number }> {
  const { tensor, origWidth, origHeight } = await preprocessForLayout(pngBuffer);
  const origSizes = new ort.Tensor("int64", BigInt64Array.from([BigInt(origHeight), BigInt(origWidth)]), [1, 2]);

  const t0 = performance.now();
  const results = await session.run({ images: tensor, orig_target_sizes: origSizes });
  const inferenceMs = performance.now() - t0;

  const labels = results["labels"]!.data as BigInt64Array;
  const boxes = results["boxes"]!.data as Float32Array;
  const scores = results["scores"]!.data as Float32Array;

  const detections: Detection[] = [];
  for (let i = 0; i < scores.length; i++) {
    if (scores[i]! < threshold) continue;
    const labelId = Number(labels[i]!);
    detections.push({
      label: LABEL_MAP[labelId] ?? `class_${labelId}`,
      labelId,
      score: scores[i]!,
      box: [boxes[i * 4]!, boxes[i * 4 + 1]!, boxes[i * 4 + 2]!, boxes[i * 4 + 3]!],
    });
  }

  detections.sort((a, b) => a.box[1] - b.box[1]);
  return { detections, inferenceMs, origWidth, origHeight };
}

// ── Text Extraction via pdfjs-dist ──────────────────────────

async function extractTextInBox(
  pdfPath: string,
  pageNum: number, // 0-based
  box: [number, number, number, number], // x1,y1,x2,y2 in image coords (2x zoom)
  imgWidth: number,
  imgHeight: number,
): Promise<string> {
  // Dynamic import to avoid ESM/CJS issues
  const pdfjsLib = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const absPath = join(process.cwd(), pdfPath).replace(/\\/g, "/");
  const doc = await pdfjsLib.getDocument(absPath).promise;
  const page = await doc.getPage(pageNum + 1);
  const vp = page.getViewport({ scale: 1 });
  const textContent = await page.getTextContent();

  // Convert image coords (2x zoom) → PDF coords
  const sx = vp.width / (imgWidth / 2);
  const sy = vp.height / (imgHeight / 2);
  const pdfBox = { x1: (box[0] / 2) * sx, y1: (box[1] / 2) * sy, x2: (box[2] / 2) * sx, y2: (box[3] / 2) * sy };

  const texts: string[] = [];
  for (const item of textContent.items) {
    if (!("str" in item) || !(item as { str: string }).str) continue;
    const ti = item as { str: string; transform: number[] };
    const tx = ti.transform[4]!;
    const ty = vp.height - ti.transform[5]!; // flip y (PDF bottom-up → top-down)
    if (tx >= pdfBox.x1 && tx <= pdfBox.x2 && ty >= pdfBox.y1 && ty <= pdfBox.y2) {
      texts.push(ti.str);
    }
  }

  await doc.destroy();
  return texts.join("");
}

// ── Main ────────────────────────────────────────────────────

async function main() {
  // Preflight checks
  if (!existsSync(LAYOUT_MODEL)) {
    console.error(`Layout model not found: ${LAYOUT_MODEL}`);
    process.exit(1);
  }
  if (!existsSync(TABLE_MODEL)) {
    console.error(`TableFormer model not found: ${TABLE_MODEL}`);
    process.exit(1);
  }

  // ══════════════════════════════════════════════════════════
  // Part 1: Layout ONNX 推理
  // ══════════════════════════════════════════════════════════

  console.log("═══ Part 1: Layout Heron ONNX Inference ═══\n");

  const t0 = performance.now();
  const layoutSession = await ort.InferenceSession.create(LAYOUT_MODEL, {
    executionProviders: ["cpu"],
    graphOptimizationLevel: "all",
    intraOpNumThreads: 4,
  });
  console.log(`Model loaded in ${(performance.now() - t0).toFixed(0)}ms\n`);

  // Test on page 2 of each PDF (page 1 is often title page, less interesting)
  for (const [label, info] of Object.entries(TEST_PDFS)) {
    const pdfPath = join("data/papers", info.file);
    const testPage = Math.min(1, info.pages - 1); // page index 1 (second page)

    console.log(`--- ${label} (page ${testPage + 1}/${info.pages}) ---`);
    const png = renderPdfPageToPng(pdfPath, testPage);
    const { detections, inferenceMs, origWidth, origHeight } = await runLayout(layoutSession, png);

    console.log(`  Image: ${origWidth}x${origHeight}  Inference: ${inferenceMs.toFixed(0)}ms  Detections: ${detections.length}`);

    // Count by type
    const counts = new Map<string, number>();
    for (const d of detections) counts.set(d.label, (counts.get(d.label) ?? 0) + 1);
    const summary = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${v}x${k}`)
      .join(", ");
    console.log(`  Types: ${summary}`);

    // Print top detections
    for (const d of detections.slice(0, 5)) {
      console.log(`  [${d.score.toFixed(2)}] ${d.label.padEnd(18)} (${d.box.map((v) => v.toFixed(0)).join(", ")})`);
    }
    console.log();
  }

  // ══════════════════════════════════════════════════════════
  // Part 2: Text extraction by bbox
  // ══════════════════════════════════════════════════════════

  console.log("═══ Part 2: Text Extraction by BBox ═══\n");

  // chinese_bio page 2 — double column stress test
  {
    const pdfPath = join("data/papers", TEST_PDFS["chinese_bio"]!.file);
    const png = renderPdfPageToPng(pdfPath, 1);
    const { detections, origWidth, origHeight } = await runLayout(layoutSession, png);

    const textRegions = detections.filter((d) => d.label === "Text" || d.label === "Section-header" || d.label === "Title");
    console.log(`chinese_bio page 2: ${textRegions.length} text regions`);

    for (let i = 0; i < Math.min(textRegions.length, 6); i++) {
      const d = textRegions[i]!;
      const text = await extractTextInBox(pdfPath, 1, d.box, origWidth, origHeight);
      const preview = text.slice(0, 80).replace(/\n/g, " ");
      console.log(`  [${d.label.padEnd(16)}] "${preview}${text.length > 80 ? "..." : ""}"`);
    }
    console.log();
  }

  // physics_math page 3 — formulas
  {
    const pdfPath = join("data/papers", TEST_PDFS["physics_math"]!.file);
    const png = renderPdfPageToPng(pdfPath, 2);
    const { detections, origWidth, origHeight } = await runLayout(layoutSession, png);

    const formulaRegions = detections.filter((d) => d.label === "Formula");
    const textRegions = detections.filter((d) => d.label === "Text");
    console.log(`physics_math page 3: ${formulaRegions.length} formulas, ${textRegions.length} text regions`);

    for (const d of formulaRegions.slice(0, 3)) {
      const text = await extractTextInBox(pdfPath, 2, d.box, origWidth, origHeight);
      console.log(`  [Formula] "${text.slice(0, 100).replace(/\n/g, " ")}"`);
    }
    for (const d of textRegions.slice(0, 2)) {
      const text = await extractTextInBox(pdfPath, 2, d.box, origWidth, origHeight);
      console.log(`  [Text   ] "${text.slice(0, 100).replace(/\n/g, " ")}"`);
    }
    console.log();
  }

  // ══════════════════════════════════════════════════════════
  // Part 3: TableFormer ONNX
  // ══════════════════════════════════════════════════════════

  console.log("═══ Part 3: TableFormer ONNX ═══\n");

  const tableSession = await ort.InferenceSession.create(TABLE_MODEL, {
    executionProviders: ["cpu"],
  });

  console.log("TableFormer inputs:");
  for (const name of tableSession.inputNames) {
    const meta = tableSession.inputNames;
    console.log(`  ${name}`);
  }
  console.log("TableFormer outputs:");
  for (const name of tableSession.outputNames) {
    console.log(`  ${name}`);
  }

  // Try to get input shape info by inspecting the session
  // We'll do a dummy inference to see what happens
  console.log("\nAttempting dummy inference to determine input format...");
  try {
    // Common TableFormer input: [1, 3, 448, 448]
    const dummy = new ort.Tensor("float32", new Float32Array(1 * 3 * 448 * 448), [1, 3, 448, 448]);
    const inputName = tableSession.inputNames[0]!;
    const tableResult = await tableSession.run({ [inputName]: dummy });
    console.log("Dummy inference succeeded! Output tensors:");
    for (const [name, tensor] of Object.entries(tableResult)) {
      const t = tensor as ort.Tensor;
      console.log(`  ${name}: shape=[${t.dims}] dtype=${t.type} sample=${Array.from((t.data as Float32Array).slice(0, 10)).map((v) => typeof v === "number" ? v.toFixed(3) : String(v)).join(", ")}`);
    }
  } catch (err) {
    console.log(`Dummy inference failed: ${(err as Error).message.slice(0, 200)}`);
    console.log("Will try other input shapes or inspect with Python...");

    // Fallback: use Python to inspect
    try {
      const pyOut = execSync(
        `"${PYMUPDF}" -c "
import onnxruntime as ort
sess = ort.InferenceSession(r'${TABLE_MODEL.replace(/\\/g, "\\\\")}')
for inp in sess.get_inputs():
    print(f'Input: {inp.name} shape={inp.shape} type={inp.type}')
for out in sess.get_outputs():
    print(f'Output: {out.name} shape={out.shape} type={out.type}')
"`,
        { encoding: "utf-8", stdio: "pipe" },
      );
      console.log("Python onnxruntime inspection:");
      console.log(pyOut);
    } catch {
      console.log("Python fallback also failed");
    }
  }

  // ══════════════════════════════════════════════════════════
  // Part 4: Full Pipeline Speed Benchmark
  // ══════════════════════════════════════════════════════════

  console.log("\n═══ Part 4: Full Pipeline Speed ═══\n");
  console.log(`${"Paper".padEnd(20)} ${"Pages".padStart(5)} ${"Total".padStart(8)} ${"Per-pg".padStart(8)}`);
  console.log("─".repeat(45));

  for (const [label, info] of Object.entries(TEST_PDFS)) {
    const pdfPath = join("data/papers", info.file);
    let totalMs = 0;

    for (let p = 0; p < info.pages; p++) {
      const png = renderPdfPageToPng(pdfPath, p);
      const { inferenceMs } = await runLayout(layoutSession, png);
      totalMs += inferenceMs;
    }

    const perPage = totalMs / info.pages;
    console.log(`${label.padEnd(20)} ${String(info.pages).padStart(5)} ${(totalMs / 1000).toFixed(1).padStart(7)}s ${perPage.toFixed(0).padStart(6)}ms`);
  }

  console.log("\nDone.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
