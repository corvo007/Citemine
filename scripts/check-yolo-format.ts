import * as ort from "onnxruntime-node";
import sharp from "sharp";
import { readFileSync } from "fs";
import * as mupdf from "mupdf";

async function main() {
  // Load model
  const session = await ort.InferenceSession.create("models/doclayout_yolo_docstructbench.onnx", {
    executionProviders: ["dml", "cpu"],
  });

  console.log("=== Model Info ===");
  for (const inp of session.inputNames) {
    const meta = session.inputNames;
    console.log(`Input: ${inp}`);
  }
  for (const out of session.outputNames) {
    console.log(`Output: ${out}`);
  }

  // Render a test page
  const pdfBuf = readFileSync("data/papers/4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf");
  const doc = mupdf.Document.openDocument(pdfBuf, "application/pdf") as mupdf.PDFDocument;
  const page = doc.loadPage(0);
  const pixmap = page.toPixmap(mupdf.Matrix.scale(2, 2), mupdf.ColorSpace.DeviceRGB, false, true);
  const pngBuffer = Buffer.from(pixmap.asPNG());
  const imgW = pixmap.getWidth();
  const imgH = pixmap.getHeight();
  console.log(`\nPage image: ${imgW}x${imgH}`);

  // Preprocess: resize to 1024x1024, normalize to [0,1], CHW format
  const targetSize = 1024;
  const resized = await sharp(pngBuffer)
    .resize(targetSize, targetSize, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  // Convert to float32 CHW
  const float32 = new Float32Array(3 * targetSize * targetSize);
  for (let i = 0; i < targetSize * targetSize; i++) {
    float32[i] = resized[i * 3]! / 255.0;                          // R
    float32[targetSize * targetSize + i] = resized[i * 3 + 1]! / 255.0;  // G
    float32[2 * targetSize * targetSize + i] = resized[i * 3 + 2]! / 255.0; // B
  }

  const inputTensor = new ort.Tensor("float32", float32, [1, 3, targetSize, targetSize]);
  const results = await session.run({ images: inputTensor });

  const output = results["output0"]!;
  console.log(`\nOutput shape: [${output.dims}]`);
  console.log(`Output type: ${output.type}`);

  // Parse detections
  const data = output.data as Float32Array;
  const numDetections = output.dims[1]!;
  const detSize = output.dims[2]!;
  console.log(`Detections: ${numDetections}, each ${detSize} values`);

  // Show first few detections
  const LABELS: Record<number, string> = {
    0: "title", 1: "plain text", 2: "abandon", 3: "figure",
    4: "figure_caption", 5: "table", 6: "table_caption",
    7: "table_footnote", 8: "isolate_formula", 9: "formula_caption",
  };

  // YOLOv10 output format: [batch, num_preds, 6] where 6 = [x1, y1, x2, y2, confidence, class]
  // or [batch, 4+num_classes, num_preds] transposed
  console.log(`\nFirst 5 raw detections (each ${detSize} values):`);
  for (let i = 0; i < Math.min(5, numDetections); i++) {
    const vals: number[] = [];
    for (let j = 0; j < Math.min(detSize, 20); j++) {
      vals.push(data[i * detSize + j]!);
    }
    console.log(`  [${i}]: ${vals.map(v => v.toFixed(3)).join(", ")}`);
  }

  // Try interpreting as [x1, y1, x2, y2, conf, class]
  if (detSize === 6) {
    console.log("\nInterpreted as [x1, y1, x2, y2, conf, class]:");
    let count = 0;
    for (let i = 0; i < numDetections; i++) {
      const x1 = data[i * 6]!;
      const y1 = data[i * 6 + 1]!;
      const x2 = data[i * 6 + 2]!;
      const y2 = data[i * 6 + 3]!;
      const conf = data[i * 6 + 4]!;
      const cls = Math.round(data[i * 6 + 5]!);
      if (conf > 0.25) {
        const label = LABELS[cls] ?? `class_${cls}`;
        // Scale back to image coords
        const sx = imgW / targetSize;
        const sy = imgH / targetSize;
        console.log(`  ${label.padEnd(16)} conf=${conf.toFixed(3)} box=[${(x1*sx).toFixed(0)}, ${(y1*sy).toFixed(0)}, ${(x2*sx).toFixed(0)}, ${(y2*sy).toFixed(0)}]`);
        count++;
      }
    }
    console.log(`Total detections (conf>0.25): ${count}`);
  }

  // Also try transposed format [batch, 14, num_preds] (4 bbox + 10 classes)
  if (detSize !== 6) {
    console.log("\nTrying transposed format [batch, values, num_anchors]:");
    const numAnchors = output.dims[2]!;
    const numValues = output.dims[1]!;
    console.log(`  ${numValues} values x ${numAnchors} anchors`);
    // First anchor
    for (let j = 0; j < Math.min(numValues, 20); j++) {
      console.log(`  val[${j}] = ${data[j * numAnchors]!.toFixed(4)}`);
    }
  }

  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
