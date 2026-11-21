/**
 * Mechanical smoke test for the DR short-tag citation transform (Phase 0).
 * Run: npx tsx scripts/test-citation-shorttags.ts
 *
 * Verifies the pure pipeline without a full DR run: formatEvidenceBlocks assigns section-stable
 * [E#] tags, remapShortCitations converts them back to canonical ids, invented tags are dropped,
 * and the no-registry path is unchanged (backward compatible).
 */

import { extractCanonicalCitationIds, remapShortCitations } from "@/Lib/Report/CitationRepair";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { formatEvidenceBlocks } from "@/Lib/Evidence/EvidenceBlocks";
import type { RetrieveResult } from "@/Types/Library";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}${detail != null ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`  ✗ ${name}${detail != null ? ` — ${detail}` : ""}`);
  }
}

function fake(objectId: string, i: number): RetrieveResult {
  return {
    objectId,
    paperId: `paper-${i}`,
    chunkIndex: i,
    content: `Evidence content ${i}`,
    score: 0.9 - i * 0.01,
    paperTitle: `Study ${i}`,
    authors: [`Author${i}`, `Coauthor${i}`],
    journal: "Journal of Testing",
    year: 2020 + i,
    doi: `10.1/${i}`,
    impactFactor: 5,
    quartile: "Q1",
    chunkType: "text",
    pageNumber: i,
    fullTextAvailable: true,
    fulltextSource: null,
  };
}

console.log("=== 1. Short-tag assignment (with registry) ===");
const registry = new ShortTagRegistry();
const call1 = formatEvidenceBlocks([fake("ctx-aaa", 1), fake("ctx-bbb", 2)], registry);
check("call1 labels are [E1]/[E2]", call1.includes("[E1]") && call1.includes("[E2]"));
check("long objectId hidden when short tags active", !call1.includes("objectId: ctx-"));
check("footer instructs the model to cite [E#]", call1.includes("[E#] tag"));

console.log("\n=== 2. Section-stable across calls (the key property vs quick-search) ===");
// ctx-aaa reappears (must reuse E1), ctx-ccc is new (next counter = E3)
const call2 = formatEvidenceBlocks([fake("ctx-aaa", 1), fake("ctx-ccc", 3)], registry);
check("repeated ctx-aaa reuses [E1]", call2.includes("[E1]"), "stable objectId→tag");
check("new ctx-ccc gets [E3] (counter continues)", call2.includes("[E3]"));
check("registry tracked 3 distinct objects", registry.size === 3, `size=${registry.size}`);

console.log("\n=== 3. Remap [E#] → canonical + drop invented ===");
const prose = "Finding X held [E1]; a later study confirmed Y [E3]. An invented tag [E9] appears too.";
const remapped = remapShortCitations(prose, registry.toCanonicalMap()).replace(/\[E\d+\]/g, "");
check("[E1] → [ctx-aaa]", remapped.includes("[ctx-aaa]"));
check("[E3] → [ctx-ccc]", remapped.includes("[ctx-ccc]"));
check(
  "invented [E9] dropped (not remapped, not left)",
  !remapped.includes("[E9]") && !remapped.includes("[ctx-ccc][ctx"),
);
check("no leftover [E#] tags", !/\[E\d+\]/.test(remapped), remapped);

console.log("\n=== 4. Backward compatible (no registry = old behavior) ===");
const noReg = formatEvidenceBlocks([fake("ctx-aaa", 1)]);
check("no registry: objectId shown", noReg.includes("objectId: ctx-aaa"));
check("no registry: [E1] index label", noReg.includes("[E1]"));
check("no registry: old objectId footer", noReg.includes("Use objectId"));

console.log("\n=== 5. FDA label and FAERS canonical ids share the short-tag pipeline ===");
const fdaRegistry = new ShortTagRegistry();
const fdaLabelId = "fda-label-979e4df4-0597-48ea-b51c-0f699fa6d166";
const fdaFaersId = "fda-faers-0123456789abcdef";
const labelTag = fdaRegistry.tagFor(fdaLabelId);
const faersTag = fdaRegistry.tagFor(fdaFaersId);
const fdaRemapped = remapShortCitations(
  `Regulatory wording [${labelTag}] and spontaneous-report signal [${faersTag}].`,
  fdaRegistry.toCanonicalMap(),
);
check("FDA label receives and remaps [E1]", labelTag === "E1" && fdaRemapped.includes(`[${fdaLabelId}]`));
check("FAERS snapshot receives and remaps [E2]", faersTag === "E2" && fdaRemapped.includes(`[${fdaFaersId}]`));
check(
  "canonical extractor recognizes fda-label + fda-faers ids",
  extractCanonicalCitationIds(fdaRemapped).join(",") === `${fdaLabelId},${fdaFaersId}`,
);

console.log(`\n${failed === 0 ? "✅" : "❌"} ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
