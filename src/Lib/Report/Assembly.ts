/* eslint-disable @typescript-eslint/no-non-null-assertion */
/** Final DR report assembly: citations to numbered references, the reference list, and the evidence audit (Writer phase 7). Pure. */

import { domainReference } from "@/Lib/Report/DomainReference";
import type { DrEvidenceItem, DrEvidencePassage, DrReportReference } from "@/Types/DeepResearch";
import { DATABASE_SOURCES } from "@/Types/Database";
import { renumberFigureCaptions, renumberTableCaptions } from "@/Lib/Report/Figures";
import { renumberBoxTitles } from "@/Lib/Report/CalloutBoxes";
import {
  canonicalCitationRegex,
  extractCanonicalCitationIds,
  SHORT_TAG_BRACKET_SOURCE,
} from "@/Lib/Report/CitationRepair";
import { mapOutsideFencedCode, stripFencedCode } from "@/Lib/Report/MarkdownCode";
import { storedPdfUrl } from "@/Lib/Acquisition/StoredPdfUrl";
import { normalizeEvidenceDoi, normalizeEvidencePmid, paperIdentityGroups } from "@/Lib/Evidence/EvidenceIdentity";
import { sectionHasSingleExpectedH2 } from "@/Lib/Report/SectionProse";
import type { WrittenSection } from "@/Lib/Report/SectionProse";

type PaperEvidenceResult = Extract<DrEvidenceItem, { kind: "paper_chunk" }>["result"];

// ── Evidence extraction ─────────────────────────────────────

/** A paper chunk as the report's facts show it. */
export function evidencePassage(r: PaperEvidenceResult): DrEvidencePassage {
  return {
    objectId: r.objectId,
    paperId: r.paperId,
    paperTitle: r.paperTitle,
    authors: r.authors,
    journal: r.journal,
    doi: r.doi,
    quartile: r.quartile,
    year: r.year,
    content: r.content,
  };
}

export function evidenceRegistryToChunks(registry: Map<string, DrEvidenceItem>): DrEvidencePassage[] {
  return [...registry.values()].flatMap((item) => (item.kind === "paper_chunk" ? [evidencePassage(item.result)] : []));
}

// ── Phase 7: Assembly ───────────────────────────────────────

export interface AssemblyResult {
  text: string;
  references: DrReportReference[];
}

function normalizeBibliographicText(value: string): string {
  const decodeCodePoint = (raw: string, radix: number, fallback: string): string => {
    const codePoint = Number.parseInt(raw, radix);
    return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
      ? String.fromCodePoint(codePoint)
      : fallback;
  };
  return value
    .replace(/<[^>]+>/gu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&quot;/giu, '"')
    .replace(/&apos;|&#39;/giu, "'")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">")
    .replace(/&nbsp;/giu, " ")
    .replace(/&#(\d+);/gu, (whole, code: string) => decodeCodePoint(code, 10, whole))
    .replace(/&#x([0-9a-f]+);/giu, (whole, code: string) => decodeCodePoint(code, 16, whole))
    .replace(/\s+/gu, " ")
    .trim();
}

function stripTerminalPeriods(value: string): string {
  return normalizeBibliographicText(value).replace(/[.\s]+$/u, "");
}

function formatReferenceTitle(value: string): string {
  const title = normalizeBibliographicText(value).replace(/\.+$/u, "");
  if (title.length === 0) return "Untitled.";
  return /[!?]$/u.test(title) ? title : `${title}.`;
}

function normalizeReferenceAuthors(authors: string[]): string[] {
  return authors
    .map(stripTerminalPeriods)
    .filter((author) => author.length > 0 && !/^(?:unknown|unknown author|author unknown)$/iu.test(author));
}

function normalizeReferenceJournal(value: string): string | null {
  const journal = normalizeBibliographicText(value);
  if (journal.length === 0 || /^(?:unknown|unknown journal|journal unknown)$/iu.test(journal)) return null;
  return journal;
}

function normalizeReferenceDoi(value: string | null): string | null {
  return normalizeEvidenceDoi(value);
}

function paperReferenceCompleteness(paper: PaperEvidenceResult): number {
  return (
    (normalizeReferenceAuthors(paper.authors).length > 0 ? 2 : 0) +
    (normalizeReferenceJournal(paper.journal) != null ? 2 : 0) +
    (paper.year > 0 ? 1 : 0) +
    (normalizeReferenceDoi(paper.doi) != null || normalizeEvidencePmid(paper.pmid) != null ? 1 : 0) +
    (normalizeBibliographicText(paper.paperTitle).length > 0 ? 1 : 0)
  );
}

function formatPaperReference(refNum: number, paper: PaperEvidenceResult): string {
  const authors = normalizeReferenceAuthors(paper.authors);
  const authorText = authors.length === 0 ? "" : authors.length > 1 ? `${authors[0]} et al. ` : `${authors[0]}. `;
  const title = formatReferenceTitle(paper.paperTitle);
  const journalName = normalizeReferenceJournal(paper.journal);
  const journalText = journalName == null ? "" : ` *${journalName}*,`;
  const year = paper.year > 0 ? `${paper.year}.` : "n.d.";
  const normalizedDoi = normalizeReferenceDoi(paper.doi);
  const doi = normalizedDoi != null ? ` DOI: ${normalizedDoi}` : "";
  const pmid =
    normalizedDoi == null && normalizeEvidencePmid(paper.pmid) != null
      ? ` PMID: ${normalizeEvidencePmid(paper.pmid)}`
      : "";
  return `[${refNum}] ${authorText}"${title}"${journalText} ${year}${doi}${pmid}`;
}

function evidenceSourceKey(
  canonicalId: string,
  evidence: DrEvidenceItem,
  paperSourceKeyByCanonicalId: Map<string, string>,
): string | undefined {
  switch (evidence.kind) {
    case "database_record":
      return evidence.canonicalId;
    case "paper_chunk":
      return paperSourceKeyByCanonicalId.get(canonicalId);
    case "clinical_trial":
      return `clinical_trial:${evidence.nctId}`;
    case "fda_label":
      return `fda_label:${evidence.setId.toLowerCase()}`;
    case "fda_safety":
      return `fda_safety:${evidence.canonicalId}`;
  }
}

function formatDomainReference(refNum: number, evidence: Exclude<DrEvidenceItem, { kind: "paper_chunk" }>): string {
  switch (evidence.kind) {
    case "database_record": {
      const version = evidence.snapshot.version != null ? ` Version ${evidence.snapshot.version}.` : "";
      return `[${refNum}] ${DATABASE_SOURCES[evidence.snapshot.source].displayName}. "${formatReferenceTitle(evidence.snapshot.title)}" [${evidence.snapshot.id}](${evidence.url}).${version} Accessed ${evidence.accessDate}.`;
    }
    case "clinical_trial": {
      const trialMeta = [evidence.snapshot.phase, evidence.snapshot.status].filter(
        (value): value is string => value != null,
      );
      const metaText = trialMeta.length > 0 ? ` ${trialMeta.join("; ")}.` : "";
      const resultsText = evidence.snapshot.hasResults ? " Results posted." : " No posted results.";
      return `[${refNum}] ClinicalTrials.gov. "${formatReferenceTitle(evidence.snapshot.title)}" [${evidence.nctId}](${evidence.url}).${metaText}${resultsText} Accessed ${evidence.accessDate}.`;
    }
    case "fda_label": {
      const name =
        evidence.snapshot.brandNames[0] ??
        evidence.snapshot.genericNames[0] ??
        evidence.snapshot.substanceNames[0] ??
        "Drug label";
      const application =
        evidence.snapshot.applicationNumbers.length > 0
          ? ` Application ${evidence.snapshot.applicationNumbers.join(", ")}.`
          : "";
      const effective = evidence.snapshot.effectiveTime != null ? ` Effective ${evidence.snapshot.effectiveTime}.` : "";
      const version = evidence.snapshot.version != null ? ` Version ${evidence.snapshot.version}.` : "";
      const isOtc = evidence.snapshot.productTypes.some((type) => /\bOTC\b/iu.test(type));
      const labelTitle = isOtc ? `${name} Drug Facts label` : `${name} Structured Product Label`;
      return `[${refNum}] U.S. Food and Drug Administration labeling record. "${formatReferenceTitle(labelTitle)}" [SPL set ${evidence.setId}](${evidence.url}).${application}${effective}${version} Accessed ${evidence.accessDate}.`;
    }
    case "fda_safety": {
      const name = evidence.snapshot.identity.matchedConcept.name;
      const query = evidence.snapshot.query;
      const searchTerms = query.searchTerms.map((term) => `"${term}"`).join(" OR ");
      const reportStart = query.startDate ?? "earliest available";
      const reportEnd = query.endDate ?? "latest available";
      const scope = ` Query scope: ${evidence.snapshot.identity.queryScope}; ${query.searchField} exact ${searchTerms}; report dates ${reportStart} to ${reportEnd}.`;
      const updated =
        evidence.snapshot.datasetLastUpdated != null
          ? ` Dataset last updated ${evidence.snapshot.datasetLastUpdated}.`
          : "";
      return `[${refNum}] openFDA FAERS. "${formatReferenceTitle(`Spontaneous adverse-event report summary for ${name}`)}" [Reproducible query](${evidence.url}).${scope}${updated} Accessed ${evidence.accessDate}.`;
    }
  }
}

export function assembleReport(
  abstract: string,
  sections: WrittenSection[],
  evidenceRegistry: Map<string, DrEvidenceItem>,
  /** Papers with a PDF stored locally; their references link to it. */
  localPdfPaperIds: ReadonlySet<string>,
): AssemblyResult {
  const invalidSection = sections.find((section) => !sectionHasSingleExpectedH2(section.text, section.title));
  if (invalidSection != null) {
    throw new Error(
      `Report assembly refused section "${invalidSection.title}": expected exactly one H2 matching the outline title`,
    );
  }
  const cleanAbstract = abstract.trim();
  const fullText = [cleanAbstract, ...sections.map((s) => s.text)].join("\n\n");
  const proseOnly = stripFencedCode(fullText);
  const preAssemblyNumbered = [...new Set([...proseOnly.matchAll(/[［\[](\d+)[］\]]/gu)].map((match) => match[0]))];
  const unresolvedShortTags = [
    ...new Set([...proseOnly.matchAll(new RegExp(SHORT_TAG_BRACKET_SOURCE, "gu"))].map((match) => match[0])),
  ];
  const hasInvalidPlaceholder = /[［\[]INVALID_CITATION:/u.test(proseOnly);
  if (preAssemblyNumbered.length > 0 || unresolvedShortTags.length > 0 || hasInvalidPlaceholder) {
    throw new Error(
      `Report assembly refused invalid pre-assembly citation syntax: numbered=${preAssemblyNumbered.join(",") || "none"}; unresolved=${unresolvedShortTags.join(",") || "none"}; invalidPlaceholder=${hasInvalidPlaceholder}`,
    );
  }

  // Step 1: Collect canonical citations in order of first appearance.
  const seenCanonicalIds: string[] = [];
  const seenSet = new Set<string>();
  for (const canonicalId of extractCanonicalCitationIds(proseOnly)) {
    if (!seenSet.has(canonicalId)) {
      seenSet.add(canonicalId);
      seenCanonicalIds.push(canonicalId);
    }
  }

  const unmatchedCanonicalIds = seenCanonicalIds.filter((canonicalId) => !evidenceRegistry.has(canonicalId));
  if (unmatchedCanonicalIds.length > 0) {
    throw new Error(
      `Report assembly refused ${unmatchedCanonicalIds.length} unmapped canonical citation(s): ${unmatchedCanonicalIds.join(", ")}`,
    );
  }

  // Step 2: One number per bibliographic paper identity or NCT record. Paper aliases are unioned
  // across paperId, DOI, PMID, and exact normalized title, so incomplete duplicate records merge.
  const citedPaperEntries = seenCanonicalIds
    .map((canonicalId) => [canonicalId, evidenceRegistry.get(canonicalId)] as const)
    .filter(
      (entry): entry is readonly [string, Extract<DrEvidenceItem, { kind: "paper_chunk" }>] =>
        entry[1]?.kind === "paper_chunk",
    );
  const citedPaperGroups = paperIdentityGroups(citedPaperEntries.map(([, evidence]) => evidence.result));
  const paperSourceKeyByCanonicalId = new Map(
    citedPaperEntries.map(([canonicalId], index) => [canonicalId, `paper-group:${citedPaperGroups[index]}`]),
  );
  const sourceKeyToNum = new Map<string, number>();
  const sourceKeyToRefIndex = new Map<string, number>();
  const canonicalIdToNum = new Map<string, number>();
  const refList: Array<{ num: number; canonicalId: string; evidence: DrEvidenceItem }> = [];
  let refCounter = 1;

  for (const canonicalId of seenCanonicalIds) {
    const evidence = evidenceRegistry.get(canonicalId);
    if (evidence == null) throw new Error(`Evidence registry changed during assembly: ${canonicalId}`);
    const sourceKey = evidenceSourceKey(canonicalId, evidence, paperSourceKeyByCanonicalId);
    if (sourceKey == null) throw new Error(`Missing bibliographic source group for ${canonicalId}`);
    const existingNum = sourceKeyToNum.get(sourceKey);
    if (existingNum != null) {
      canonicalIdToNum.set(canonicalId, existingNum);
      const refIndex = sourceKeyToRefIndex.get(sourceKey);
      const current = refIndex != null ? refList[refIndex] : undefined;
      if (
        refIndex != null &&
        current?.evidence.kind === "paper_chunk" &&
        evidence.kind === "paper_chunk" &&
        paperReferenceCompleteness(evidence.result) > paperReferenceCompleteness(current.evidence.result)
      ) {
        refList[refIndex] = { ...current, canonicalId, evidence };
      }
    } else {
      sourceKeyToNum.set(sourceKey, refCounter);
      sourceKeyToRefIndex.set(sourceKey, refList.length);
      canonicalIdToNum.set(canonicalId, refCounter);
      refList.push({ num: refCounter, canonicalId, evidence });
      refCounter++;
    }
  }

  // Step 3: Replace canonical tags with [N]. Unmatched tags were rejected above; no factual claim
  // can lose its citation silently during formatting.
  const remapCitations = (text: string): string =>
    mapOutsideFencedCode(text, (part) => {
      const remapped = part.replace(canonicalCitationRegex(), (_tag, canonicalId: string) => {
        const num = canonicalIdToNum.get(canonicalId);
        if (num == null || num <= 0) throw new Error(`Missing reference number for ${canonicalId}`);
        return `[${num}]`;
      });
      // Different chunks from one paper can appear more than once in the same citation cluster,
      // including non-adjacent repeats such as [22][21][22]. Preserve first-seen order and emit each
      // bibliographic source only once per cluster.
      return remapped.replace(/\[\d+\](?:[ \t]*\[\d+\])+/g, (cluster) => {
        const seen = new Set<string>();
        return [...cluster.matchAll(/\[(\d+)\]/g)]
          .map((match) => match[1]!)
          .filter((refNum) => {
            if (seen.has(refNum)) return false;
            seen.add(refNum);
            return true;
          })
          .map((refNum) => `[${refNum}]`)
          .join("");
      });
    });

  const remappedAbstract = remapCitations(abstract);
  const remappedSections = sections.map((s) => ({ ...s, text: remapCitations(s.text) }));

  // Step 4: Render each reference by evidence kind.
  const references = refList
    .map((ref) => {
      const e = ref.evidence;
      if (e.kind === "paper_chunk") {
        return formatPaperReference(ref.num, e.result);
      }
      return formatDomainReference(ref.num, e);
    })
    // One entry per paragraph: Markdown folds single newlines into one run-on paragraph.
    .join("\n\n");

  const parts = [
    `## Abstract\n\n${remappedAbstract}`,
    ...remappedSections.map((s) => s.text),
    references.length > 0 ? `## References\n\n${references}` : "",
  ].filter(Boolean);

  const assembledRefs: DrReportReference[] = refList.map((ref): DrReportReference => {
    const evidence = ref.evidence;
    if (evidence.kind === "paper_chunk") {
      const paper = evidence.result;
      return {
        kind: "paper",
        refNum: ref.num,
        canonicalId: ref.canonicalId,
        paperId: paper.paperId,
        paperTitle: normalizeBibliographicText(paper.paperTitle),
        // Freeze the source metadata verbatim. Rendering normalizes punctuation separately;
        // the persisted reference remains suitable for later re-rendering and provenance audits.
        authors: [...paper.authors],
        year: paper.year,
        journal: normalizeReferenceJournal(paper.journal),
        doi: normalizeReferenceDoi(paper.doi),
        pmid: normalizeEvidencePmid(paper.pmid),
        quartile: paper.quartile,
        content: paper.content.slice(0, 500),
        pageNumber: paper.pageNumber,
        chunkType: paper.chunkType,
        fulltextSource: paper.fulltextSource,
        pdfUrl: storedPdfUrl(paper.paperId, localPdfPaperIds.has(paper.paperId)),
      };
    }
    return domainReference(evidence, ref.num);
  });

  return {
    text: renumberBoxTitles(renumberTableCaptions(renumberFigureCaptions(parts.join("\n\n")))),
    references: assembledRefs,
  };
}

// ── Evidence Audit ──────────────────────────────────────────

interface EvidenceAudit {
  totalEvidence: number;
  /** Unique papers in evidence registry (includes cross-library search results). */
  totalPapers: number;
  /** Unique papers cited in the report body via [N] references. */
  citedPapers: number;
  /** citedPapers / totalPapers — measures what fraction of searched papers were cited. */
  coverageRatio: number;
  /** [ctx-xxx] tags that assembly failed to convert to [N] — indicates mapping failures. */
  unmatchedCitations: number;
  /** Distinct ClinicalTrials.gov records cited alongside the paper corpus. */
  citedClinicalTrials: number;
  /** Distinct explicitly selected FDA SPL sets cited. */
  citedFdaLabels: number;
  /** Distinct frozen FAERS aggregate query snapshots cited. */
  citedFdaSafetySnapshots: number;
  citedDatabaseRecords: number;
}

export function auditEvidenceCoverage(
  allEvidence: DrEvidencePassage[],
  references: DrReportReference[],
  preAssemblyText: string,
  evidenceRegistry: Map<string, DrEvidenceItem>,
): EvidenceAudit {
  const paperResults = [...evidenceRegistry.values()]
    .filter((item): item is Extract<DrEvidenceItem, { kind: "paper_chunk" }> => item.kind === "paper_chunk")
    .map((item) => item.result);
  const uniquePaperCount = new Set(paperIdentityGroups(paperResults)).size;
  const citedPapers = references.filter((reference) => reference.kind === "paper").length;
  const citedClinicalTrials = references.filter((reference) => reference.kind === "clinical_trial").length;
  const citedFdaLabels = references.filter((reference) => reference.kind === "fda_label").length;
  const citedFdaSafetySnapshots = references.filter((reference) => reference.kind === "fda_safety").length;
  // Count canonical tags in pre-assembly prose that assembly could not map to the mixed registry.
  const unmatchedCitations = extractCanonicalCitationIds(stripFencedCode(preAssemblyText)).filter(
    (canonicalId) => !evidenceRegistry.has(canonicalId),
  ).length;

  return {
    totalEvidence: allEvidence.length,
    totalPapers: uniquePaperCount,
    citedPapers,
    coverageRatio: uniquePaperCount > 0 ? Math.min(citedPapers / uniquePaperCount, 1) : 1,
    unmatchedCitations,
    citedClinicalTrials,
    citedFdaLabels,
    citedFdaSafetySnapshots,
    citedDatabaseRecords: references.filter((reference) => reference.kind === "database_record").length,
  };
}

// ── Helpers ─────────────────────────────────────────────────

export function countWords(text: string): number {
  // CJK Unified (4E00-9FFF), CJK Ext A (3400-4DBF), Hiragana (3040-309F), Katakana (30A0-30FF), Hangul (AC00-D7AF)
  const cjkRegex = /[一-鿿㐀-䶿぀-ゟ゠-ヿ가-힯]/g;
  const cjkChars = text.match(cjkRegex);
  const cjkCount = cjkChars?.length ?? 0;
  const nonCjk = text.replace(cjkRegex, " ");
  const wordCount = nonCjk.split(/\s+/).filter((w) => w.length > 0).length;
  return cjkCount + wordCount;
}
