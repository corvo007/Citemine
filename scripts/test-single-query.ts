import "dotenv/config";
import { executeQuery } from "@/Services/Query/QueryExecutor";
import { initializeDatabase } from "@/DB/Seed";
import { registerAllProviders } from "@/Lib/ProviderRegistry";
import { getCurrentLibraryId } from "@/Services/Library";
import { db } from "@/DB/Client";
import { queries } from "@/DB/Schema";
import type { SseWriter } from "@/Lib/SSE";

await initializeDatabase();
registerAllProviders();
const libraryId = getCurrentLibraryId();
const queryId = "test-single-" + Date.now();
const question = process.argv[2] ?? "大语言模型的安全对齐技术有哪些主要方法？RLHF、DPO、Constitutional AI 等方法各有什么优缺点？";
const mode = (process.argv[3] ?? "online") as "online" | "local" | "hybrid";

console.log(`[Query] ${question}\n[Mode] ${mode}\n`);

db.insert(queries).values({ id: queryId, question, searchMode: mode, libraryId, status: "queued" }).run();

let answer = "";
const write: SseWriter = (event, data) => {
  if (event === "status") {
    const d = data as { step: string; detail: unknown; elapsedMs?: number };
    const ts = d.elapsedMs != null ? `[${(d.elapsedMs / 1000).toFixed(1)}s]` : "";
    process.stdout.write(`  ${ts} ${d.step}: ${String(d.detail).slice(0, 100)}\n`);
  }
  if (event === "answer") answer = (data as { text: string }).text;
};

const start = Date.now();
await executeQuery(queryId, question, mode, { minYear: 2023 }, undefined, write, libraryId);
const elapsed = ((Date.now() - start) / 1000).toFixed(1);

const citations = answer.match(/\[(?:ctx|meta)-[^\]]+\]/g);
const citationCount = citations != null ? new Set(citations).size : 0;
console.log(`\n=== ANSWER (${elapsed}s | ${answer.length} chars | ${citationCount} citations) ===\n`);
console.log(answer);
