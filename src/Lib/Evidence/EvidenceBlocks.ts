/** Evidence passages formatted as cited blocks for an LLM tool result (DR researcher, follow-up). Pure. */

import type { RetrieveResult } from "@/Types/Library";
import type { ShortTagRegistry } from "@/Lib/Report/ShortTags";

export function formatChunkLabel(chunkIndex: number): string {
  return `chunk ${chunkIndex}`;
}

/** Map an evidence object's stored `objectType` to `RetrieveResult["chunkType"]` (shared by search and read_paper). */
export function chunkTypeFromObjectType(objectType: string | null | undefined): RetrieveResult["chunkType"] {
  if (objectType === "table") return "table";
  if (objectType === "chart" || objectType === "diagram") return "figure_caption";
  return "text";
}

/**
 * Abstracts for the study context of DR results: `byPaper` holds those not yet given to this agent;
 * `given` maps each paper whose abstract the agent has read to the passage that carried it, and grows here.
 */
export interface PaperAbstracts {
  byPaper: Map<string, string>;
  given: Map<string, string>;
}

/** The abstract with a paper's first passage (passages rarely name species, design or population), a
 *  pointer back with its later ones; an abstract-only paper's passages are its abstract already. */
function studyContextLine(r: RetrieveResult, ref: string, abstracts: PaperAbstracts | undefined): string {
  if (abstracts == null || !r.fullTextAvailable) return "";
  const earlier = abstracts.given.get(r.paperId);
  if (earlier != null) return `Study context: same paper as ${earlier}\n`;
  const text = abstracts.byPaper.get(r.paperId);
  if (text == null) return "";
  abstracts.given.set(r.paperId, ref);
  return `Study context (abstract): ${text}\n`;
}

/**
 * Format RetrieveResult[] as semantic evidence blocks for LLM consumption.
 *
 * LiRA (arXiv:2510.05138) showed that semantic citation anchors like
 * "[Author Year; Journal]" dramatically improve citation accuracy
 * (F1 0.76 vs 0.14 for opaque IDs).
 *
 * We use "[E1]...[EN]" with rich metadata so the LLM can cite meaningfully,
 * while preserving ctx-ID for downstream reference mapping.
 */
export function formatEvidenceBlocks(
  results: RetrieveResult[],
  shortTags?: ShortTagRegistry,
  shown?: Set<string>,
  abstracts?: PaperAbstracts,
): string {
  if (results.length === 0) return "No evidence found for this query.";

  const blocks = results.map((r, i) => {
    // With a section registry: cite by short, section-stable [E#] (copy-reliable). Otherwise: [E{index}].
    const label = shortTags != null ? `[${shortTags.tagFor(r.objectId)}]` : `[E${i + 1}]`;
    // A chunk this agent has already read in full is referenced, not resent: its text is in the
    // context above, and resending it is a cache miss of the chunk's full length every time.
    if (shown != null) {
      if (shown.has(r.objectId)) {
        const ref = shortTags != null ? "" : ` | objectId: ${r.objectId}`;
        const fnNote =
          r.sentenceFunctions != null && r.sentenceFunctions.length > 0
            ? ` | classifier sentence functions: ${r.sentenceFunctions.join(", ")}`
            : "";
        return `${label} ${r.paperTitle} (${r.year}), ${formatChunkLabel(r.chunkIndex)}${ref} | shown above, full text unchanged${fnNote}`;
      }
      shown.add(r.objectId);
    }
    const journalName = r.journal.trim().length > 0 ? r.journal : "journal n/a";
    const journal = r.quartile != null ? `${journalName} (${r.quartile})` : journalName;
    const ifStr = r.impactFactor != null ? `, IF=${r.impactFactor.toFixed(1)}` : "";
    const authorStr = r.authors.length > 0 ? `${r.authors[0]}${r.authors.length > 1 ? " et al." : ""}` : "";
    const header =
      authorStr.length > 0
        ? `${label} ${authorStr} (${r.year}). "${r.paperTitle}". ${journal}${ifStr}`
        : `${label} ${r.paperTitle} (${r.year}), ${journal}${ifStr}`;
    const chunk = `, ${formatChunkLabel(r.chunkIndex)}`;
    // Chunk quality flags: type (table/figure/abstract), DOI, full-text status
    const typeTag = r.chunkType !== "text" ? ` [${r.chunkType}]` : "";
    const doiStr = r.doi != null ? ` | DOI:${r.doi}` : "";
    const pmidStr = r.pmid != null ? ` | PMID:${r.pmid}` : "";
    const ftTag = r.fullTextAvailable ? "" : " | abstract-only";
    // When short tags are in use, hide the long objectId so the model cites the copy-reliable [E#].
    const idPart = shortTags != null ? "" : ` | objectId: ${r.objectId}`;
    const sourceUnit = r.sourceUnit != null ? ` | sourceUnit:${r.sourceUnit}` : "";
    const studyUnit =
      r.linkedNctIds != null && r.linkedNctIds.length > 0
        ? ` | studyUnit:${r.linkedNctIds.join(",")} (trial-linked result/protocol publication and registry are one study, not independent evidence)`
        : "";
    const source = `paperId: ${r.paperId}${idPart}${chunk}${typeTag}${doiStr}${pmidStr}${ftTag}${sourceUnit}${studyUnit} | retrieval score=${r.score.toFixed(2)}`;
    // Stable short tags name the passage; per-call [E#] repeat across calls, so the objectId does.
    const context = studyContextLine(r, shortTags != null ? label : `objectId ${r.objectId}`, abstracts);
    const sentenceFnLine =
      r.sentenceFunctions != null && r.sentenceFunctions.length > 0
        ? `Sentence functions labelled by the local classifier: ${r.sentenceFunctions.join(", ")}\n`
        : "";
    return `${header}\n${context}${sentenceFnLine}${r.content}\n${source}`;
  });

  // Whose number it is (lesson #81): the search's own ranking, not a verdict that the passage answers.
  const scoreNote =
    " Retrieval score is the search ranking's topic-similarity score (reranker, or rank fusion without one), not a judgment that a passage answers the question.";
  const footer =
    shortTags != null
      ? `\n\n---\nUse paperId for get_paper_details/get_references. Cite evidence in your report with the [E#] tag shown at the start of each result (e.g. [E1]) — copy it exactly.${scoreNote}`
      : `\n\n---\nUse paperId for get_paper_details/get_references. Use objectId (e.g. [ctx-xxxxxxxx]) for citations in reports.${scoreNote}`;
  const unitInstruction =
    shortTags != null
      ? " Results sharing sourceUnit are the same bibliographic paper and count once. A paper and registry sharing studyUnit are not independent confirmation."
      : "";
  return blocks.join("\n\n") + footer + unitInstruction;
}
