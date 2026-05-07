/**
 * Quick test: run SLANet+ on specific table regions from test pages
 * to verify the Node.js pipeline works, then compare with Rust.
 */
import { recognizeTableSlanet } from "@/Providers/OCR/SlanetTableRecognizer";
import { getSlanetSession } from "@/Providers/OCR/OnnxSessionManager";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const BENCH_DIR = join(process.cwd(), "data", "bench-pages");

// Table regions detected by PPV3 (from Rust benchmark)
const TESTS = [
  { page: "68220a5aa20d_p3.png", box: { x1: 217, y1: 841, x2: 952, y2: 1368 }, desc: "Circulation baseline table" },
  { page: "68220a5aa20d_p4.png", box: { x1: 111, y1: 507, x2: 1056, y2: 684 }, desc: "Circulation data table" },
  { page: "76418d6e82bc_p2.png", box: { x1: 88, y1: 112, x2: 1099, y2: 595 }, desc: "Protein structure Table 1" },
  { page: "fd30c71ccd8d_p1.png", box: { x1: 67, y1: 165, x2: 720, y2: 731 }, desc: "JCI Table 1" },
];

async function main() {
  const session = await getSlanetSession();

  for (const { page, box: b, desc } of TESTS) {
    const png = readFileSync(join(BENCH_DIR, page));
    console.log(`\n=== ${desc} (${page}) ===`);
    console.log(`  Box: (${b.x1},${b.y1})->(${b.x2},${b.y2})`);

    try {
      const t0 = performance.now();
      const markdown = await recognizeTableSlanet(session, png, b);
      const ms = performance.now() - t0;
      const lines = markdown.split("\n");
      console.log(`  Time: ${ms.toFixed(0)}ms | ${lines.length} lines`);
      for (const line of lines.slice(0, 8)) {
        console.log(`  ${line}`);
      }
      if (lines.length > 8) console.log(`  ... (${lines.length - 8} more lines)`);
    } catch (err) {
      console.log(`  ERROR: ${(err as Error).message.slice(0, 120)}`);
    }
  }
}

main().catch(console.error);
