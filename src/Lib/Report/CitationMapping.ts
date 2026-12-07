/** Mapping between the writer's short [E#] tags and canonical evidence citations. Pure. */

import type { DrEvidenceItem } from "@/Types/DeepResearch";
import { canonicalCitationRegex, extractCanonicalCitationIds, remapShortCitations } from "@/Lib/Report/CitationRepair";
import type { ShortTagRegistry } from "@/Lib/Report/ShortTags";
import { harmonizePaperEvidence, paperSourceUnit } from "@/Lib/Evidence/EvidenceIdentity";

const MERMAID_BLOCK = /```mermaid[^\n]*\n[\s\S]*?\n```/gu;
const COMPRESSED_TAGS = /\[[ \t]*(E\d+(?:[ \t]*(?:,|;|、|and|与|及)[ \t]*E\d+)+)[ \t]*\]/gu;

/**
 * Several citations the writer compressed into one bracket, as "[E41,E43]". Both tags name the same
 * claim's sources, so the atomic form they should have written is recoverable here. Rejecting it
 * instead costs a whole chapter: the error is retryable, so Writer runs the chapter again from its
 * lead, which is what one comma cost in the 12-07 replay. Diagram code keeps its brackets, since a
 * node label is bracketed too.
 */
export function splitCompressedShortTags(text: string): string {
  const split = (part: string): string =>
    part.replace(COMPRESSED_TAGS, (_whole, group: string) =>
      [...group.matchAll(/E\d+/gu)].map((tag) => `[${tag[0]}]`).join(""),
    );
  const parts: string[] = [];
  let last = 0;
  for (const block of text.matchAll(MERMAID_BLOCK)) {
    parts.push(split(text.slice(last, block.index)), block[0]);
    last = block.index + block[0].length;
  }
  parts.push(split(text.slice(last)));
  return parts.join("");
}

export class WriterCitationInvariantError extends Error {
  readonly retryable = true;

  constructor(message: string) {
    super(message);
    this.name = "WriterCitationInvariantError";
  }
}

export function formatEvidenceUnitMap(evidenceRegistry: Map<string, DrEvidenceItem>): string {
  const paperUnits = new Map<string, { paperIds: Set<string>; linkedNctIds: Set<string> }>();
  const trialUnits = new Set<string>();
  const fdaLabelUnits = new Set<string>();
  const fdaSafetyUnits = new Map<string, Extract<DrEvidenceItem, { kind: "fda_safety" }>>();
  const paperResults = harmonizePaperEvidence(
    [...evidenceRegistry.values()]
      .filter((item): item is Extract<DrEvidenceItem, { kind: "paper_chunk" }> => item.kind === "paper_chunk")
      .map((item) => item.result),
  );
  for (const item of evidenceRegistry.values()) {
    if (item.kind === "clinical_trial") trialUnits.add(item.nctId);
    else if (item.kind === "fda_label") fdaLabelUnits.add(item.setId);
    else if (item.kind === "fda_safety") fdaSafetyUnits.set(item.canonicalId, item);
  }
  for (const result of paperResults) {
    const unit = result.sourceUnit ?? paperSourceUnit(result);
    const entry = paperUnits.get(unit) ?? { paperIds: new Set<string>(), linkedNctIds: new Set<string>() };
    entry.paperIds.add(result.paperId);
    for (const nctId of result.linkedNctIds ?? []) entry.linkedNctIds.add(nctId);
    paperUnits.set(unit, entry);
  }
  const lines = [...paperUnits.entries()].map(([unit, entry]) => {
    const duplicate = entry.paperIds.size > 1 ? ` | duplicate workIds: ${[...entry.paperIds].join(", ")}` : "";
    const studies = entry.linkedNctIds.size > 0 ? ` | studyUnit: ${[...entry.linkedNctIds].join(", ")}` : "";
    return `- ${unit}${duplicate}${studies}`;
  });
  for (const nctId of trialUnits) lines.push(`- registry studyUnit:${nctId}`);
  for (const item of evidenceRegistry.values()) {
    if (item.kind === "database_record")
      lines.push(
        `- database sourceUnit:${item.canonicalId} | ${item.snapshot.source}:${item.snapshot.id} | ${item.snapshot.coverage}`,
      );
  }
  for (const setId of fdaLabelUnits) lines.push(`- FDA SPL sourceUnit:${setId}`);
  for (const [canonicalId, item] of fdaSafetyUnits) {
    const query = item.snapshot.query;
    const identity = item.snapshot.identity;
    const dateStart = query.startDate ?? "earliest available";
    const dateEnd = query.endDate ?? "latest available";
    lines.push(
      `- FAERS queryUnit:${canonicalId} | drug: ${identity.matchedConcept.name} (RxCUI ${identity.matchedConcept.rxcui}) | scope: ${identity.queryScope}, ${query.searchField}.exact ${query.searchTerms.join(" OR ")} | report dates: ${dateStart} to ${dateEnd} | matching reports: ${item.snapshot.totalReportCount} | dataset updated: ${item.snapshot.datasetLastUpdated ?? "n/a"}`,
    );
  }
  return lines.length > 0 ? lines.join("\n") : "(No evidence units registered.)";
}

export function remapShortCitationsStrict(
  text: string,
  registry: ShortTagRegistry,
  evidenceRegistry: Map<string, DrEvidenceItem>,
  context: string,
): string {
  const numberedTags = [...new Set([...text.matchAll(/\[(\d+)\]/gu)].map((match) => match[0]))];
  if (numberedTags.length > 0) {
    throw new WriterCitationInvariantError(
      `${context} invented pre-assembly numbered citations: ${numberedTags.join(", ")}`,
    );
  }
  const directCanonicalIds = [...new Set(extractCanonicalCitationIds(text))];
  if (directCanonicalIds.length > 0) {
    throw new WriterCitationInvariantError(
      `${context} typed canonical citation IDs directly instead of using visible short tags: ${directCanonicalIds.join(", ")}`,
    );
  }
  if (text.includes("[INVALID_CITATION:")) {
    throw new WriterCitationInvariantError(`${context} contains an invalid citation placeholder`);
  }
  const remapped = remapShortCitations(splitCompressedShortTags(text), registry.toCanonicalMap());
  // A model may compress adjacent tags into forms such as [E41,E43]. The ordinary remapper only
  // handles atomic [E#] tags, so reject every bracket expression that still contains a short tag
  // after remapping rather than leaking it into the assembled report. Mermaid code is left out: a
  // node label is bracketed too (BUD["E3 entry budget"]), and the figure rules check that code.
  const unresolved = [
    ...new Set(
      [...remapped.replace(MERMAID_BLOCK, "\n").matchAll(/\[[^\]\r\n]*\b(E\d+)\b[^\]\r\n]*\]/gu)].map(
        (match) => match[0],
      ),
    ),
  ];
  if (unresolved.length > 0) {
    throw new WriterCitationInvariantError(
      `${context} used non-atomic or unknown citation syntax. Every citation must be its own [E#] tag: ${unresolved.join(", ")}`,
    );
  }
  const unregisteredCanonicalIds = [...new Set(extractCanonicalCitationIds(remapped))].filter(
    (canonicalId) => !evidenceRegistry.has(canonicalId),
  );
  if (unregisteredCanonicalIds.length > 0) {
    throw new WriterCitationInvariantError(
      `${context} mapped citations outside the shared evidence registry: ${unregisteredCanonicalIds.join(", ")}`,
    );
  }
  return remapped;
}

export function convertCanonicalCitationsToRevisionTags(
  text: string,
  registry: ShortTagRegistry,
  evidenceRegistry: Map<string, DrEvidenceItem>,
): string {
  return text.replace(canonicalCitationRegex(), (_whole, canonicalId: string) => {
    if (!evidenceRegistry.has(canonicalId)) return `[INVALID_CITATION:${canonicalId}]`;
    return `[${registry.tagFor(canonicalId)}]`;
  });
}
