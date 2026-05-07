/**
 * Test SLANet+ raw inference (no text matching) on table crops.
 * Directly calls ONNX session to verify the model produces correct structure tokens.
 */
import * as ort from "onnxruntime-node";
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SLANET_INPUT_SIZE = 488;
const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

const VOCAB = [
  "sos", "<thead>", "</thead>", "<tbody>", "</tbody>",
  "<tr>", "</tr>", "<td", ">", "</td>",
  ' colspan="2"', ' colspan="3"', ' colspan="4"', ' colspan="5"', ' colspan="6"',
  ' colspan="7"', ' colspan="8"', ' colspan="9"', ' colspan="10"', ' colspan="11"',
  ' colspan="12"', ' colspan="13"', ' colspan="14"', ' colspan="15"', ' colspan="16"',
  ' rowspan="2"', ' rowspan="3"', ' rowspan="4"', ' rowspan="5"', ' rowspan="6"',
  ' rowspan="7"', ' rowspan="8"', ' rowspan="9"', ' rowspan="10"', ' rowspan="11"',
  ' rowspan="12"', ' rowspan="13"', ' rowspan="14"', ' rowspan="15"', ' rowspan="16"',
  ' rowspan="17"', ' rowspan="18"', ' rowspan="19"', ' rowspan="20"', ' rowspan="21"',
  ' rowspan="22"', ' rowspan="23"', ' rowspan="24"', ' rowspan="25"', "eos",
];

interface Box { x1: number; y1: number; x2: number; y2: number }

async function preprocessAndRun(session: ort.InferenceSession, pngPath: string, box: Box) {
  const pngBuffer = readFileSync(pngPath);
  const meta = await sharp(pngBuffer).metadata();
  const imgW = meta.width!;
  const imgH = meta.height!;

  const left = Math.max(0, Math.min(Math.round(box.x1), imgW - 1));
  const top = Math.max(0, Math.min(Math.round(box.y1), imgH - 1));
  const width = Math.max(1, Math.min(Math.round(box.x2) - left, imgW - left));
  const height = Math.max(1, Math.min(Math.round(box.y2) - top, imgH - top));

  const isTall = height > width * 1.5;
  let newW: number, newH: number, resizedRaw: Buffer;

  if (isTall) {
    newW = SLANET_INPUT_SIZE;
    newH = SLANET_INPUT_SIZE;
    resizedRaw = await sharp(pngBuffer)
      .extract({ left, top, width, height })
      .resize(SLANET_INPUT_SIZE, SLANET_INPUT_SIZE, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer();
  } else {
    const ratio = SLANET_INPUT_SIZE / Math.max(height, width);
    newW = Math.round(width * ratio);
    newH = Math.round(height * ratio);
    resizedRaw = await sharp(pngBuffer)
      .extract({ left, top, width, height })
      .resize(newW, newH, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer();
  }

  // ImageNet normalize + zero-pad
  const f32 = new Float32Array(3 * SLANET_INPUT_SIZE * SLANET_INPUT_SIZE);
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < newH; y++) {
      for (let x = 0; x < newW; x++) {
        const srcIdx = (y * newW + x) * 3 + c;
        const dstIdx = c * SLANET_INPUT_SIZE * SLANET_INPUT_SIZE + y * SLANET_INPUT_SIZE + x;
        f32[dstIdx] = (resizedRaw[srcIdx]! / 255.0 - IMAGENET_MEAN[c]!) / IMAGENET_STD[c]!;
      }
    }
  }

  const tensor = new ort.Tensor("float32", f32, [1, 3, SLANET_INPUT_SIZE, SLANET_INPUT_SIZE]);
  const t0 = performance.now();
  const outputs = await session.run({ x: tensor });
  const ms = performance.now() - t0;

  const structKey = Object.keys(outputs).find(k => k.includes("scale_1"))!;
  const structData = outputs[structKey]!.data as Float32Array;
  const structDims = outputs[structKey]!.dims as number[];
  const seqLen = structDims[1]!;
  const vocabSize = structDims[2]!;

  console.log(`  crop=${width}x${height} resized=${newW}x${newH} struct=[${structDims}] time=${ms.toFixed(0)}ms`);

  // Decode
  const tokens: string[] = [];
  for (let i = 0; i < seqLen; i++) {
    let bestIdx = 0, bestProb = -Infinity;
    const offset = i * vocabSize;
    for (let v = 0; v < vocabSize; v++) {
      const prob = structData[offset + v]!;
      if (prob > bestProb) { bestProb = prob; bestIdx = v; }
    }
    if (i > 0 && bestIdx === 49) break; // eos
    if (bestIdx === 0) continue; // sos
    tokens.push(VOCAB[bestIdx] ?? `[${bestIdx}]`);
  }

  console.log(`  tokens (${tokens.length}): ${tokens.join("").slice(0, 200)}`);
}

const BENCH_DIR = join(process.cwd(), "data", "bench-pages");
const TESTS = [
  { page: "68220a5aa20d_p3.png", box: { x1: 217, y1: 841, x2: 952, y2: 1368 }, desc: "Circulation baseline" },
  { page: "68220a5aa20d_p4.png", box: { x1: 111, y1: 507, x2: 1056, y2: 684 }, desc: "Circulation data" },
  { page: "76418d6e82bc_p2.png", box: { x1: 88, y1: 112, x2: 1099, y2: 595 }, desc: "Protein Table 1" },
  { page: "fd30c71ccd8d_p1.png", box: { x1: 67, y1: 165, x2: 720, y2: 731 }, desc: "JCI Table 1" },
];

async function main() {
  const session = await ort.InferenceSession.create(
    join(process.cwd(), "models", "slanet-plus.onnx"),
    { executionProviders: ["cpu"] },
  );
  console.log("SLANet+ loaded\n");

  for (const { page, box, desc } of TESTS) {
    console.log(`=== ${desc} ===`);
    await preprocessAndRun(session, join(BENCH_DIR, page), box);
    console.log();
  }
}

main().catch(console.error);
