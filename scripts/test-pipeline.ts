/**
 * End-to-end test + phase timers for the LocalExtractor pipeline.
 * Usage: npx tsx scripts/test-pipeline.ts [--timers]
 */
import {
  initNativeModels,
  detectLayout as nativeDetectLayout,
  detectTableFromPage as nativeDetectTableFromPage,
  extractPage as nativeExtractPage,
  getPageCount as nativeGetPageCount,
  disposeNativeModels,
} from "@/Providers/OCR/NativeAddonManager";
import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { PDF_RENDER_ZOOM } from "@/Lib/Pipeline/PipelineConstants";

const PDF_DIR = "data/papers";
const TARGET = "68220a5aa20d1260a2e70171d89cac4a9c482aac8adef5b857993f4946cdd791.pdf";
const pdfPath = `${PDF_DIR}/${TARGET}`;
const showTimers = process.argv.includes("--timers");

if (showTimers) {
  console.log("=== Phase Timers ===\n");
  await initNativeModels();

  const absPath = `${process.cwd()}/${pdfPath}`.replace(/\\/g, "/");
  const pageCount = nativeGetPageCount(absPath);
  console.log(`Pages: ${pageCount}\n`);

  const phases: Record<string, number[]> = {
    extractPage: [],
    detectLayout: [],
    tsPostProcess: [],
    detectTable: [],
  };

  // Warm up models (first inference has shader compilation overhead)
  console.log("Warming up...");
  const tw0 = performance.now();
  const warmPage = nativeExtractPage(absPath, 0, PDF_RENDER_ZOOM);
  await nativeDetectLayout(warmPage.rgbBuffer, warmPage.width, warmPage.height, 0.3);
  await nativeDetectTableFromPage(warmPage.rgbBuffer, warmPage.width, warmPage.height, 100, 100, 500, 500);
  console.log(`Warm-up: ${(performance.now() - tw0).toFixed(0)}ms\n`);

  // GPU info
  const { default: addonReq } = await import("module");
  const req = addonReq.createRequire(import.meta.url);
  const addon = req("../native/build/Release/citemine_native.node");
  const gpuInfo = addon.getGpuInfo();
  console.log(`GPU: ${gpuInfo.vulkanGpuCount} Vulkan device(s)\n`);

  for (let p = 0; p < pageCount; p++) {
    const t0 = performance.now();
    const page = nativeExtractPage(absPath, p, PDF_RENDER_ZOOM);
    const tExtract = performance.now();

    const dets = await nativeDetectLayout(page.rgbBuffer, page.width, page.height, 0.3);
    const tLayout = performance.now();

    // Simulate TS post-processing (classify detections, match text)
    const tables = dets.filter((d) => d.label === "table" && d.score > 0.5);
    const textBlocks = page.blocks.length;
    const tTs = performance.now();

    phases.extractPage.push(tExtract - t0);
    phases.detectLayout.push(tLayout - tExtract);
    phases.tsPostProcess.push(tTs - tLayout);

    let tableStr = "";
    for (const tbl of tables) {
      const tt0 = performance.now();
      await nativeDetectTableFromPage(
        page.rgbBuffer, page.width, page.height,
        tbl.box[0], tbl.box[1], tbl.box[2], tbl.box[3],
      );
      phases.detectTable.push(performance.now() - tt0);
      tableStr = ` +${tables.length}tbl`;
    }

    console.log(
      `  p${p}: extract=${(tExtract - t0).toFixed(0)}ms  layout=${(tLayout - tExtract).toFixed(0)}ms  ` +
      `ts=${(tTs - tLayout).toFixed(0)}ms${tableStr}  blocks=${textBlocks}  dets=${dets.length}`,
    );
  }

  console.log("\n=== Summary ===");
  for (const [name, times] of Object.entries(phases)) {
    if (times.length === 0) continue;
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const total = times.reduce((a, b) => a + b, 0);
    const p50 = [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]!;
    console.log(`  ${name.padEnd(15)} avg=${avg.toFixed(0)}ms  p50=${p50.toFixed(0)}ms  total=${total.toFixed(0)}ms  (${times.length} calls)`);
  }
  const grandTotal = Object.values(phases).flat().reduce((a, b) => a + b, 0);
  console.log(`  ${"TOTAL".padEnd(15)} ${grandTotal.toFixed(0)}ms`);

  disposeNativeModels();
} else {
  console.log("Testing full pipeline on:", TARGET.slice(0, 16) + "...");
  const t0 = performance.now();

  const regions = await extractWithLocalDocling(pdfPath, {
    confidenceThreshold: 0.3,
    enableTableRecognition: true,
    skipImages: false,
  });

  const elapsed = performance.now() - t0;
  console.log(`\nExtracted ${regions.length} regions in ${(elapsed / 1000).toFixed(1)}s\n`);

  const byType: Record<string, number> = {};
  const byLabel: Record<string, number> = {};
  for (const r of regions) {
    byType[r.type] = (byType[r.type] ?? 0) + 1;
    byLabel[r.layoutLabel] = (byLabel[r.layoutLabel] ?? 0) + 1;
  }
  console.log("By type:", JSON.stringify(byType));
  console.log("By label:", JSON.stringify(byLabel));

  const tables = regions.filter((r) => r.type === "table");
  for (const t of tables) {
    const rows = t.content.split("\n").filter((l) => l.startsWith("|") && !l.includes("---")).length;
    const cols = (t.content.split("\n").find((l) => l.startsWith("|"))?.split("|").length ?? 2) - 2;
    console.log(`\nTable p${t.pageNum} (${rows}r × ${cols}c): ${t.caption?.slice(0, 60) ?? "(no caption)"}`);
    console.log(t.content.split("\n").slice(0, 4).join("\n"));
    if (rows > 3) console.log("  ...");
  }

  disposeNativeModels();
  console.log("\nDone");
}
