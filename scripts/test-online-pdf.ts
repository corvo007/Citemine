/**
 * Quick test: Online query with OA-rich biomedical topic
 * Usage: npx tsx scripts/test-online-pdf.ts
 */

import { executeQuery } from "@/Services/Query/QueryExecutor";
import type { SseWriter } from "@/Lib/SSE";
import type { SseEventType } from "@/Types/Query";

const queryId = `test-pdf-${Date.now()}`;
const start = Date.now();
const events: Array<{ event: SseEventType; data: unknown }> = [];

const write: SseWriter = (event, data) => {
  events.push({ event, data });
  if (event === "status") {
    const d = data as { step: string; detail: string; elapsedMs?: number };
    const ts = d.elapsedMs !== undefined ? `${(d.elapsedMs / 1000).toFixed(1)}s` : "---";
    process.stdout.write(`  [${ts}] ${d.step}: ${d.detail}\n`);
  }
};

async function main(): Promise<void> {
  console.log("── Online Test: CRISPR (OA-rich topic) ──\n");

  try {
    await executeQuery(
      queryId,
      "What are the molecular mechanisms of CRISPR-Cas9 gene editing and its off-target effects?",
      "online",
      { minYear: 2023 },
      undefined,
      write,
    );
    const dur = ((Date.now() - start) / 1000).toFixed(1);
    const evCount = events.filter((e) => e.event === "evidence").length;
    const ans = events.find((e) => e.event === "answer");
    const ansLen = ans !== undefined ? (ans.data as { text: string }).text.length : 0;
    console.log(`\n✓ Done in ${dur}s | Evidence: ${evCount} | Answer: ${ansLen} chars`);
  } catch (err) {
    const dur = ((Date.now() - start) / 1000).toFixed(1);
    console.error(`\n✗ Failed in ${dur}s:`, (err as Error).message);
  }
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
