/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Detailed quality comparison: Local GPU vs CPU vs each online OCR API.
 * Checks: regions, chars, images, tables, empty ratio, sample content.
 */

import { join } from "node:path";
import type { ContentRegion } from "@/Types/Retrieval";

const PDF_FILE = "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf";
const PDF_ABS = join(process.cwd(), PDF_FILE);
const LABEL = "chinese_bio (7p)";

interface Result {
  name: string;
  time: number;
  regions: ContentRegion[];
}

function analyze(name: string, regions: ContentRegion[]) {
  let text = 0, table = 0, image = 0, chart = 0, chars = 0, empty = 0;
  const types = new Map<string, number>();
  for (const r of regions) {
    types.set(r.type, (types.get(r.type) ?? 0) + 1);
    chars += r.content.length;
    if (r.type === "text") { text++; if (r.content.trim().length === 0) empty++; }
    else if (r.type === "table") table++;
    else if (r.type === "image") image++;
    else if (r.type === "chart") chart++;
  }

  console.log(`\n═══ ${name} ═══`);
  console.log(`  Regions: ${regions.length}  Chars: ${chars}`);
  console.log(`  Types: ${[...types.entries()].map(([k, v]) => `${v}x${k}`).join(", ")}`);
  console.log(`  Text: ${text} (empty: ${empty})  Tables: ${table}  Images: ${image}  Charts: ${chart}`);

  // Page 0 content
  const p0 = regions.filter((r) => r.pageNum === 0);
  console.log(`  Page 0: ${p0.length} regions`);
  for (const r of p0.slice(0, 5)) {
    const preview = r.content.slice(0, 60).replace(/\n/g, " ");
    console.log(`    [${r.type.padEnd(5)}] caption=${(r.caption ?? "null").slice(0, 20).padEnd(20)} "${preview}${r.content.length > 60 ? "..." : ""}"`);
  }

  // Check for images with content
  const imgWithContent = regions.filter((r) => r.type === "image" && r.imagePath != null && r.imagePath.length > 0);
  const imgWithCaption = regions.filter((r) => r.type === "image" && r.caption != null && r.caption.length > 0);
  console.log(`  Images with path: ${imgWithContent.length}  Images with caption: ${imgWithCaption.length}`);

  // Middle page sample
  const midPage = regions.filter((r) => r.pageNum === 3 && r.type === "text");
  if (midPage.length > 0) {
    console.log(`  Page 3 sample: "${midPage[0]!.content.slice(0, 80).replace(/\n/g, " ")}..."`);
  }
}

async function main() {
  console.log(`═══ Detailed Quality Comparison on ${LABEL} ═══\n`);

  const results: Result[] = [];

  // 1. Local GPU
  {
    const { extractWithLocalDocling } = await import("@/Providers/OCR/LocalExtractor");
    const t0 = performance.now();
    const regions = await extractWithLocalDocling(PDF_FILE, { enableTableRecognition: false });
    results.push({ name: "Local GPU (DML)", time: performance.now() - t0, regions });
  }

  // 2. Local CPU
  {
    const { disposeModels } = await import("@/Lib/OnnxSessionManager");
    const ort = await import("onnxruntime-node");
    disposeModels();
    const origCreate = ort.InferenceSession.create.bind(ort.InferenceSession);
    (ort.InferenceSession as unknown as { create: typeof origCreate }).create = async (path: any, options?: any) => {
      return origCreate(path, { ...options, executionProviders: ["cpu"] });
    };

    const { extractWithLocalDocling } = await import("@/Providers/OCR/LocalExtractor");
    const t0 = performance.now();
    const regions = await extractWithLocalDocling(PDF_FILE, { enableTableRecognition: false });
    results.push({ name: "Local CPU", time: performance.now() - t0, regions });

    (ort.InferenceSession as unknown as { create: typeof origCreate }).create = origCreate;
    disposeModels();
  }

  // 3. Online APIs
  const { registerAllProviders, getOcrProvider } = await import("@/Lib/ProviderRegistry");
  const { getSettings } = await import("@/Services/Settings");
  registerAllProviders();
  const settings = getSettings();

  for (const config of settings.ocr.providers.filter((p) => p.enabled && p.provider !== "local_docling")) {
    const factory = getOcrProvider(config.provider);
    const t0 = performance.now();
    try {
      const regions = await factory(config, PDF_ABS);
      results.push({ name: `Online: ${config.provider}`, time: performance.now() - t0, regions });
    } catch (err) {
      console.log(`\n═══ Online: ${config.provider} ═══`);
      console.log(`  FAILED (${((performance.now() - t0) / 1000).toFixed(1)}s): ${(err as Error).message.slice(0, 100)}`);
    }
  }

  // Analyze all
  for (const r of results) {
    analyze(`${r.name} (${(r.time / 1000).toFixed(1)}s)`, r.regions);
  }

  // Summary table
  console.log("\n═══ Summary ═══\n");
  console.log(`${"Mode".padEnd(25)} ${"Time".padStart(7)} ${"Regions".padStart(7)} ${"Chars".padStart(7)} ${"Text".padStart(5)} ${"Img".padStart(4)} ${"Tbl".padStart(4)} ${"Empty".padStart(5)}`);
  console.log("─".repeat(70));
  for (const r of results) {
    let text = 0, img = 0, tbl = 0, chars = 0, empty = 0;
    for (const reg of r.regions) {
      chars += reg.content.length;
      if (reg.type === "text") { text++; if (reg.content.trim().length === 0) empty++; }
      else if (reg.type === "image") img++;
      else if (reg.type === "table") tbl++;
    }
    console.log(`${r.name.padEnd(25)} ${(r.time / 1000).toFixed(1).padStart(6)}s ${String(r.regions.length).padStart(7)} ${String(chars).padStart(7)} ${String(text).padStart(5)} ${String(img).padStart(4)} ${String(tbl).padStart(4)} ${String(empty).padStart(5)}`);
  }

  const { shutdownRenderPool } = await import("@/Lib/PdfRenderPool");
  await shutdownRenderPool();
}

main().catch(console.error);
