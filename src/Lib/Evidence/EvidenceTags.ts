/** The shape of the judge's evidence tags: trimmed, deduplicated, at most two short ones. */

import { log } from "@/Lib/Logger";
import { type EvidenceTag } from "@/Types/EvidenceRationale";

/** A tag's letters and digits, for telling "RCT" and "RCT / 随机对照" or "实体瘤" and "实体瘤患者" apart from new tags. */
function tagKey(tag: string): string {
  return tag.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * How wide a tag may be, a CJK character counting as two: a short phrase in any language, never a
 * sentence. 24 dropped common English designs ("clinical pharmacokinetic study", "in vitro
 * cytotoxicity assay": 51 tags on six English questions, 11-08); tags sit on their own row and a
 * badge truncates with the full label on hover.
 */
export const MAX_TAG_WIDTH = 40;
const WIDE_CHARACTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function tagWidth(tag: string): number {
  return [...tag].reduce((width, character) => width + (WIDE_CHARACTER.test(character) ? 2 : 1), 0);
}

/**
 * The shape of the model's tags, not their meaning: trimmed, deduplicated, short, at most two.
 * What a passage's evidence is and where it came from is the model's semantic call, so no label or kind changes here.
 */
export function normalizeEvidenceTags(modelTags: readonly EvidenceTag[]): EvidenceTag[] {
  const kept: EvidenceTag[] = [];
  for (const tag of modelTags) {
    const label = tag.label.trim();
    const key = tagKey(label);
    if (key.length === 0 || tagWidth(label) > MAX_TAG_WIDTH) {
      if (key.length > 0) log.warn({ module: "EvidenceRationale", label }, "Evidence tag dropped: too wide");
      continue;
    }
    if (kept.some((other) => tagKey(other.label).includes(key) || key.includes(tagKey(other.label)))) continue;
    kept.push({ label, kind: tag.kind });
  }
  return kept.slice(0, 2);
}
