import "dotenv/config";
/** Load a preset into DB settings. Usage: npx tsx scripts/load-preset.ts <preset> */

import { updateSettings } from "@/Services/Settings";
import { loadAndMergePreset } from "@/Lib/PresetLoader";

const presetName = process.argv[2] ?? "high_quality";
const after = updateSettings(loadAndMergePreset(presetName));

console.log(`Loaded preset: ${presetName} (merged with providers.json)`);
console.log(`  LLM answer model: ${after.llm.answer.model}`);
console.log(`  LLM maxTokens: ${after.llm.answer.maxTokens}`);
console.log(`  Reranker topN: ${after.reranker.topN}`);
console.log(`  Retrieval maxCandidates: ${after.retrieval.maxCandidates}`);
console.log(`  Online maxResults: ${after.onlineSearch.maxResults}`);
console.log(`  OCR mode: ${after.ocr.ocrMode}, providers: ${after.ocr.providers.map((p) => p.provider).join(" → ")}`);
console.log(`  PDF sources: ${after.onlineSearch.pdfSourceProviders.map((p) => p.provider).join(" → ")}`);
console.log(`  Search: ${after.onlineSearch.searchProviders.map((p) => p.provider).join(", ")}`);
const uw = after.onlineSearch.pdfSourceProviders.find((p) => p.provider === "unpaywall");
console.log(`  Unpaywall email: ${uw?.email ?? "N/A"}`);
