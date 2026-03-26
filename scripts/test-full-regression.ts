/* eslint-disable @typescript-eslint/no-non-null-assertion */
/**
 * Full regression test: run extractWithLocalDocling on all 5 test papers.
 * Reports: region counts, text quality, table rendering, speed.
 */

import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import type { ContentRegion } from "@/Types/Retrieval";

const TEST_PDFS: Record<string, { file: string; expectedMinChars: number; description: string }> = {
  physics_math: { file: "data/papers/4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf", expectedMinChars: 5000, description: "13p, PhysRevA, formulas" },
  chinese_bio: { file: "data/papers/29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf", expectedMinChars: 5000, description: "7p, Chinese protein science" },
  medical_img: { file: "data/papers/866fb1c41013227c468cd857265b6eaaf83df0d1832f663b702530ec676a28cd.pdf", expectedMinChars: 5000, description: "11p, medical RCT, many images" },
  protein_tbl: { file: "data/papers/17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf", expectedMinChars: 5000, description: "16p, protein design, many tables" },
  review_long: { file: "data/papers/ff27336290b45a8c546fe467773667942ead7f45b4c9da46c8f8fa335da174e1.pdf", expectedMinChars: 10000, description: "26p, multimodal review" },
};

function summarizeRegions(regions: ContentRegion[]): { text: number; table: number; image: number; totalChars: number; tableMarkdowns: string[] } {
  let text = 0, table = 0, image = 0, totalChars = 0;
  const tableMarkdowns: string[] = [];
  for (const r of regions) {
    totalChars += r.content.length;
    if (r.type === "text") text++;
    else if (r.type === "table") { table++; tableMarkdowns.push(r.content); }
    else if (r.type === "image") image++;
  }
  return { text, table, image, totalChars, tableMarkdowns };
}

async function main() {
  console.log("═══ Full Regression Test ═══\n");

  const results: Array<{ label: string; ok: boolean; time: number; regions: number; chars: number; tables: number; errors: string[] }> = [];

  for (const [label, info] of Object.entries(TEST_PDFS)) {
    console.log(`--- ${label} (${info.description}) ---`);
    const errors: string[] = [];

    const t0 = performance.now();
    let regions: ContentRegion[] = [];
    try {
      regions = await extractWithLocalDocling(info.file, {
        enableTableRecognition: true,
        confidenceThreshold: 0.25,
      });
    } catch (err) {
      const msg = `FATAL: ${(err as Error).message.slice(0, 200)}`;
      console.log(`  ${msg}`);
      errors.push(msg);
      results.push({ label, ok: false, time: 0, regions: 0, chars: 0, tables: 0, errors });
      continue;
    }
    const elapsed = performance.now() - t0;

    const summary = summarizeRegions(regions);

    // Quality checks
    if (summary.totalChars < info.expectedMinChars) {
      errors.push(`Low char count: ${summary.totalChars} < ${info.expectedMinChars}`);
    }
    if (summary.text === 0) {
      errors.push("No text regions detected");
    }

    // Check for empty text regions
    const emptyTexts = regions.filter((r) => r.type === "text" && r.content.trim().length === 0);
    if (emptyTexts.length > regions.filter((r) => r.type === "text").length * 0.3) {
      errors.push(`Too many empty text regions: ${emptyTexts.length}/${summary.text}`);
    }

    // Check tables have content
    for (let i = 0; i < summary.tableMarkdowns.length; i++) {
      const md = summary.tableMarkdowns[i]!;
      if (md.includes("|") && !md.replace(/[\s|\\-]/g, "").trim()) {
        errors.push(`Table ${i + 1} has no text content`);
      }
    }

    const ok = errors.length === 0;
    console.log(`  Time: ${(elapsed / 1000).toFixed(1)}s  Regions: ${regions.length} (${summary.text}T + ${summary.table}tbl + ${summary.image}img)  Chars: ${summary.totalChars}`);

    if (summary.tableMarkdowns.length > 0) {
      console.log(`  Tables found: ${summary.tableMarkdowns.length}`);
      for (let i = 0; i < Math.min(summary.tableMarkdowns.length, 2); i++) {
        const preview = summary.tableMarkdowns[i]!.split("\n").slice(0, 4).map((l) => `    ${l.slice(0, 100)}`).join("\n");
        console.log(`  Table ${i + 1} preview:\n${preview}`);
      }
    }

    // Show first text region content
    const firstText = regions.find((r) => r.type === "text" && r.content.length > 20);
    if (firstText != null) {
      console.log(`  First text: "${firstText.content.slice(0, 80).replace(/\n/g, " ")}..."`);
    }

    if (errors.length > 0) {
      console.log(`  ISSUES: ${errors.join("; ")}`);
    } else {
      console.log("  ✓ OK");
    }

    results.push({ label, ok, time: elapsed, regions: regions.length, chars: summary.totalChars, tables: summary.table, errors });
    console.log();
  }

  // Summary table
  console.log("═══ Summary ═══\n");
  console.log(`${"Paper".padEnd(15)} ${"Status".padEnd(8)} ${"Time".padStart(7)} ${"Regions".padStart(8)} ${"Chars".padStart(7)} ${"Tables".padStart(7)}`);
  console.log("─".repeat(60));
  for (const r of results) {
    console.log(
      `${r.label.padEnd(15)} ${(r.ok ? "✓ OK" : "✗ FAIL").padEnd(8)} ${(r.time / 1000).toFixed(1).padStart(6)}s ${String(r.regions).padStart(8)} ${String(r.chars).padStart(7)} ${String(r.tables).padStart(7)}`,
    );
  }

  const allOk = results.every((r) => r.ok);
  console.log(`\n${allOk ? "✓ ALL TESTS PASSED" : "✗ SOME TESTS FAILED"}`);

  if (!allOk) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
