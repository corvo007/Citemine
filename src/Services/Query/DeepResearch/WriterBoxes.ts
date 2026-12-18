/* eslint-disable @typescript-eslint/no-non-null-assertion */
/** Writer phase 3: single post-body reader-perspective pass inserting 0-3 self-contained callout boxes. */

import { z } from "zod";
import { jsonrepair } from "jsonrepair";
import { chatComplete } from "@/Providers/LLM";
import { log } from "@/Lib/Logger";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { convertCanonicalCitationsToRevisionTags, remapShortCitationsStrict } from "@/Lib/Report/CitationMapping";
import type { WrittenSection } from "@/Lib/Report/SectionProse";
import {
  boxRuleIssue,
  extractBoxes,
  inlineBoxNumberIssue,
  insertCalloutBoxes,
  MAX_BOXES_PER_REPORT,
  MAX_BOXES_PER_SECTION,
  type PlannedCalloutBox,
} from "@/Lib/Report/CalloutBoxes";
import { buildCalloutBoxUserPrompt, CALLOUT_BOX_SYSTEM_PROMPT } from "@/Services/Query/DeepResearch/WriterPrompts";
import type { DrEvidenceItem } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";

const calloutBoxResponseSchema = z.object({
  boxes: z
    .array(
      z.object({
        sectionTitle: z.string().trim().min(1),
        afterParagraphAnchor: z.string().trim().min(1),
        boxMarkdown: z.string().trim().min(1),
      }),
    )
    .max(MAX_BOXES_PER_REPORT),
});

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fence = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/u);
  if (fence != null) return fence[1]!;
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  return first >= 0 && last > first ? trimmed.slice(first, last + 1) : trimmed;
}

function validateAndRemapBoxCandidates(
  rawResponse: string,
  sections: readonly WrittenSection[],
  boxShortTags: ShortTagRegistry,
  evidenceRegistry: Map<string, DrEvidenceItem>,
): { sections: WrittenSection[]; insertedCount: number; skippedReasons: string[] } | { issue: string } {
  let candidates: PlannedCalloutBox[];
  try {
    const parsedJson = JSON.parse(jsonrepair(extractJsonObject(rawResponse)));
    const parsed = calloutBoxResponseSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return { issue: `JSON schema validation failed: ${JSON.stringify(parsed.error.issues).slice(0, 400)}` };
    }
    candidates = parsed.data.boxes;
  } catch (err) {
    return { issue: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }

  if (candidates.length === 0) {
    return { sections: sections.map((s) => ({ ...s })), insertedCount: 0, skippedReasons: [] };
  }

  const remapped: PlannedCalloutBox[] = [];
  const candidateIssues: string[] = [];
  for (const item of candidates) {
    const extracted = extractBoxes(item.boxMarkdown);
    if (extracted.length !== 1) {
      candidateIssues.push(`"${item.sectionTitle}": boxMarkdown must parse as exactly one callout blockquote`);
      continue;
    }
    const ruleErr = boxRuleIssue(extracted, MAX_BOXES_PER_SECTION) ?? inlineBoxNumberIssue(item.boxMarkdown);
    if (ruleErr != null) {
      candidateIssues.push(`"${item.sectionTitle}": ${ruleErr}`);
      continue;
    }
    try {
      const boxMarkdown = remapShortCitationsStrict(
        item.boxMarkdown.trim(),
        boxShortTags,
        evidenceRegistry,
        `Callout box in "${item.sectionTitle}"`,
      );
      remapped.push({ ...item, boxMarkdown });
    } catch (err) {
      candidateIssues.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (remapped.length === 0) {
    return { issue: candidateIssues.join("; ") || "No candidate box passed validation" };
  }

  const inserted = insertCalloutBoxes(sections, remapped, { allowCanonicalCitations: true });
  if (inserted.insertedCount === 0 && inserted.skippedReasons.length > 0) {
    return { issue: [...candidateIssues, ...inserted.skippedReasons].join("; ") };
  }
  return inserted;
}

/**
 * Review the completed body from an adjacent-field reader's viewpoint and splice 0-3 callout boxes
 * before Phase 4 hard checks and Phase 5 independent review.
 */
export async function generateAndInsertCalloutBoxes(
  question: string,
  sections: WrittenSection[],
  evidenceRegistry: Map<string, DrEvidenceItem>,
  config: LlmProvider,
  signal?: AbortSignal,
): Promise<{ sections: WrittenSection[]; insertedCount: number }> {
  if (sections.length <= 1) return { sections, insertedCount: 0 };

  const boxShortTags = new ShortTagRegistry();
  const taggedBody = convertCanonicalCitationsToRevisionTags(
    sections.map((s) => s.text).join("\n\n"),
    boxShortTags,
    evidenceRegistry,
  );
  const baseUserPrompt = buildCalloutBoxUserPrompt(question, taggedBody);

  let prompt = baseUserPrompt;
  for (let attempt = 0; attempt < 2; attempt++) {
    let response: string;
    let finishReason: string | undefined;
    try {
      response = await chatComplete(CALLOUT_BOX_SYSTEM_PROMPT, prompt, config, signal, undefined, (reason) => {
        finishReason = reason;
      });
    } catch (err) {
      if (signal?.aborted === true) throw err;
      log.warn(
        { module: "Writer" },
        `Callout box generation failed: ${err instanceof Error ? err.message : String(err)}; keeping body unchanged`,
      );
      return { sections, insertedCount: 0 };
    }

    const outcome =
      finishReason === "length"
        ? {
            issue:
              "response was truncated at the output token limit; write fewer or shorter boxes and finish valid JSON",
          }
        : validateAndRemapBoxCandidates(response, sections, boxShortTags, evidenceRegistry);
    if (!("issue" in outcome)) {
      if (outcome.skippedReasons.length > 0) {
        log.warn({ module: "Writer" }, `Callout box insertion skipped: ${outcome.skippedReasons.join("; ")}`);
      }
      return { sections: outcome.sections, insertedCount: outcome.insertedCount };
    }

    log.warn({ module: "Writer" }, `Callout box validation failed (attempt ${attempt + 1}/2): ${outcome.issue}`);
    if (attempt === 0) {
      prompt = `${baseUserPrompt}\n\nPrevious response had errors: ${outcome.issue}\nFix those errors (use exact existing sectionTitle and afterParagraphAnchor from a body section other than the first chapter, valid [E#] tags shown above, or return {"boxes":[]}). Output ONLY valid JSON.`;
    }
  }

  log.warn({ module: "Writer" }, "Callout box generation produced no valid boxes after retry; keeping body unchanged");
  return { sections, insertedCount: 0 };
}
