/** Writer phase 3: the abstract and the data and evidence availability section, written from the finished body. */

import type { DrEvidenceItem, WriterHandoff } from "@/Types/DeepResearch";
import { NO_DOMAIN_SOURCES, type DomainSourceScope } from "@/Services/Query/DeepResearch/SourceActivity";
import type { LlmProvider } from "@/Types/Settings";
import {
  ABSTRACT_SYSTEM_PROMPT,
  AVAILABILITY_SYSTEM_PROMPT,
  buildAvailabilityUserPrompt,
  buildAbstractUserPrompt,
} from "@/Services/Query/DeepResearch/WriterPrompts";
import { chatComplete } from "@/Providers/LLM";
import { availabilityHeading } from "@/Services/Query/DeepResearch/ReviewIssues";
import { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { log } from "@/Lib/Logger";
import {
  abstractProseIsComplete,
  stripInternalCandidateIds,
  sectionHasSingleExpectedH2,
} from "@/Lib/Report/SectionProse";
import type { WrittenSection } from "@/Lib/Report/SectionProse";
import {
  convertCanonicalCitationsToRevisionTags,
  remapShortCitationsStrict,
  WriterCitationInvariantError,
} from "@/Lib/Report/CitationMapping";
import { formatUnresolvedSourceClaims } from "@/Lib/Report/SourceClaims";

export async function generateAbstract(
  question: string,
  sections: WrittenSection[],
  handoff: WriterHandoff,
  evidenceRegistry: Map<string, DrEvidenceItem>,
  sourceActivity: string,
  config: LlmProvider,
  signal?: AbortSignal,
  reviewerFeedback = "",
  domainSources: DomainSourceScope = NO_DOMAIN_SOURCES,
): Promise<string> {
  const abstractShortTags = new ShortTagRegistry();
  const bodySummary = convertCanonicalCitationsToRevisionTags(
    sections.map((s) => s.text).join("\n\n"),
    abstractShortTags,
    evidenceRegistry,
  );
  const taggedReviewerFeedback = convertCanonicalCitationsToRevisionTags(
    reviewerFeedback,
    abstractShortTags,
    evidenceRegistry,
  );
  let rejectionReason = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    let finishReason: string | undefined;
    const generated = await chatComplete(
      ABSTRACT_SYSTEM_PROMPT,
      buildAbstractUserPrompt(
        question,
        bodySummary,
        formatUnresolvedSourceClaims(handoff),
        [taggedReviewerFeedback, rejectionReason].filter(Boolean).join("\n"),
        sourceActivity,
        domainSources,
      ),
      config,
      signal,
      undefined,
      (reason) => {
        finishReason = reason;
      },
    );
    if (finishReason === "length") {
      rejectionReason =
        "The previous abstract was rejected because it hit the output token limit and was truncated. Rewrite a concise, complete 200-300 word abstract.";
      continue;
    }
    const prose = generated.trim();
    if (!abstractProseIsComplete(prose)) {
      rejectionReason =
        "The previous abstract was rejected because it was incomplete or ended mid-sentence. Rewrite a complete 200-300 word abstract.";
      continue;
    }

    const numberedTags = [...new Set([...prose.matchAll(/\[(\d+)\]/gu)].map((match) => match[0]))];
    if (numberedTags.length > 0) {
      rejectionReason = `The previous abstract was rejected because it invented final numbered citations (${numberedTags.join(", ")}). Use only the supplied short [E#] tags.`;
      continue;
    }

    let finalized: string;
    try {
      finalized = remapShortCitationsStrict(prose, abstractShortTags, evidenceRegistry, "Abstract");
    } catch (err) {
      rejectionReason = `The previous abstract was rejected because it used an unavailable citation tag: ${err instanceof Error ? err.message : String(err)}. Use only [E#] tags shown in the body.`;
      continue;
    }

    return finalized;
  }
  throw new WriterCitationInvariantError(rejectionReason || "Abstract did not satisfy the atomic completion contract");
}

/**
 * The report's data and evidence availability section, written after revision from the code-recorded
 * source activity, the unresolved source gaps and the section writers' notes. If the model never
 * returns a valid section, the structured records are listed directly so the disclosure is not lost.
 */
export async function generateAvailabilitySection(
  question: string,
  sections: WrittenSection[],
  handoff: WriterHandoff,
  sectionNotes: string[],
  evidenceRegistry: Map<string, DrEvidenceItem>,
  sourceActivity: string,
  config: LlmProvider,
  signal?: AbortSignal,
  reviewerProblems = "",
): Promise<WrittenSection> {
  const heading = availabilityHeading(question);
  const tags = new ShortTagRegistry();
  const body = convertCanonicalCitationsToRevisionTags(
    sections.map((s) => s.text).join("\n\n"),
    tags,
    evidenceRegistry,
  );
  const notes = stripInternalCandidateIds(
    convertCanonicalCitationsToRevisionTags(sectionNotes.join("\n\n"), tags, evidenceRegistry),
  );
  const unresolved = stripInternalCandidateIds(formatUnresolvedSourceClaims(handoff));
  let rejectionReason = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const prompt = buildAvailabilityUserPrompt(
      question,
      heading,
      sourceActivity,
      unresolved,
      notes,
      body,
      reviewerProblems,
    );
    let finishReason: string | undefined;
    const generated = await chatComplete(
      AVAILABILITY_SYSTEM_PROMPT,
      rejectionReason.length > 0 ? `${prompt}\n\n${rejectionReason}` : prompt,
      config,
      signal,
      undefined,
      (reason) => {
        finishReason = reason;
      },
    );
    if (finishReason === "length") {
      rejectionReason =
        "The previous output was rejected because it hit the output token limit and was truncated. Rewrite a concise, complete section.";
      continue;
    }
    const text = generated.trim();
    if (!sectionHasSingleExpectedH2(text, heading)) {
      rejectionReason = `The previous output was rejected: it must start with the line "## ${heading}" and contain no other H2 heading.`;
      continue;
    }
    if (/(?:^|[^\w-])(?:online|work|cand)-[A-Za-z0-9_-]+/u.test(text)) {
      rejectionReason = `The previous output was rejected: it contained internal candidate identifiers (online-..., work-..., or cand-...). Refer to sources by their authors, title, DOI, or database record ID.`;
      continue;
    }
    try {
      return { title: heading, text: remapShortCitationsStrict(text, tags, evidenceRegistry, "Availability section") };
    } catch (err) {
      rejectionReason = `The previous output used an unavailable citation tag: ${err instanceof Error ? err.message : String(err)}. Copy [E#] tags only from the body.`;
    }
  }
  log.warn(
    { module: "Writer" },
    `Availability section failed 3 attempts (${rejectionReason}); listing the records directly`,
  );
  const records = [sourceActivity, unresolved === "(None.)" ? "" : unresolved].filter((part) => part.length > 0);
  return { title: heading, text: `## ${heading}\n\n${records.join("\n") || "(None.)"}` };
}
