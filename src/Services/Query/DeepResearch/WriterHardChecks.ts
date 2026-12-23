/** Writer phase 4: code-level checks on the drafted report before review. */

import type { DrEvidenceItem, PersistedOutlineSection } from "@/Types/DeepResearch";
import { DATABASE_SOURCES } from "@/Types/Database";
import {
  CANONICAL_CITATION_ID_SOURCE,
  canonicalCitationRegex,
  extractCanonicalCitationIds,
} from "@/Lib/Report/CitationRepair";
import { stripCode, stripFencedCode } from "@/Lib/Report/MarkdownCode";
import { normalizedSectionTitle } from "@/Lib/Evidence/SectionTitle";
import { detectRequestedDomainEvidence } from "@/Lib/Query/RequestedDomainEvidence";
import { type SourceActivityEntry } from "@/Services/Query/DeepResearch/SourceActivity";
import { sectionHasSingleExpectedH2, headingHierarchyIssue } from "@/Lib/Report/SectionProse";
import type { WrittenSection } from "@/Lib/Report/SectionProse";

// ── Phase 4: Code-level hard checks ──────────────────────────

interface HardCheckResult {
  issues: string[];
  stopFlags: string[];
  zeroCitationParagraphRate: number;
}

function citedEvidenceKinds(text: string, evidenceRegistry: Map<string, DrEvidenceItem>): Set<DrEvidenceItem["kind"]> {
  const kinds = new Set<DrEvidenceItem["kind"]>();
  for (const canonicalId of extractCanonicalCitationIds(text)) {
    const evidence = evidenceRegistry.get(canonicalId);
    if (evidence != null) kinds.add(evidence.kind);
  }
  return kinds;
}

const CITATION_OR_TRIAL_LABEL = new RegExp(`^(?:E\\d+|\\d+|${CANONICAL_CITATION_ID_SOURCE}|NCT\\d{8})$`, "u");
/** Radionuclide / isotope descriptors such as 177Lu, 18F, 99mTc, 13C6,15N2, U-13C, 2H3. */
const ISOTOPE_OR_NUCLIDE_LABEL =
  /^(?:[A-Za-z0-9,'-]+-)?(?:\d{1,3}m?[A-Z][a-z]?\d*(?:[,\s;-]+(?:\d{1,3}m?[A-Z][a-z]?\d*))*)$/u;
/** Charged ion concentration / species notation such as Ca2+, Mg2+, Cl-, H+. */
const ION_OR_CHARGE_LABEL = /^[A-Za-z][A-Za-z0-9()]*\d*[+-]$/u;

function matchesSectionTitle(normalizedTitle: string, normalizedLabel: string): boolean {
  if (normalizedTitle === normalizedLabel) return true;
  if (normalizedTitle.split(":").some((part) => part.trim() === normalizedLabel)) return true;
  return (
    normalizedTitle.startsWith(normalizedLabel) &&
    normalizedLabel.length >= 6 &&
    normalizedLabel.length / normalizedTitle.length >= 0.6
  );
}

export function findBracketedSectionCrossReferences(
  sections: WrittenSection[],
  allSectionTitles?: readonly string[],
): string[] {
  const normalizedTitles = (allSectionTitles ?? sections.map((section) => section.title)).map(normalizedSectionTitle);
  const issues: string[] = [];

  for (const section of sections) {
    // Strip fenced code blocks (including ~~~ and Mermaid node labels) and inline code before scanning prose.
    const proseOnly = stripCode(section.text);
    for (const match of proseOnly.matchAll(/[［\[]([^\]］\r\n]{3,120})[］\]]/gu)) {
      const matchStart = match.index ?? 0;
      const matchEnd = matchStart + match[0].length;
      const before = matchStart > 0 ? (proseOnly[matchStart - 1] ?? "") : "";
      const after = matchEnd < proseOnly.length ? (proseOnly[matchEnd] ?? "") : "";
      // Skip Markdown links (`[Introduction](#intro)`, `[Title][ref]`), IUPAC fused-ring locants
      // (`pyrrolo[2,3-d]pyrimidine`), radiopharmaceutical prefixes (`[177Lu]Lu-PSMA-617`, `[18F]FDG`),
      // and ion / complex suffixes (`[Ca2+]i`, `[Ru(bpy)3]2+`).
      if (after === "(" || after === "[" || /[A-Za-z0-9]/u.test(before) || /[A-Za-z0-9+-]/u.test(after)) {
        continue;
      }
      const rawLabel = match[1]?.trim();
      if (rawLabel == null || rawLabel.length === 0) continue;
      if (
        CITATION_OR_TRIAL_LABEL.test(rawLabel) ||
        ISOTOPE_OR_NUCLIDE_LABEL.test(rawLabel) ||
        ION_OR_CHARGE_LABEL.test(rawLabel)
      ) {
        continue;
      }
      const normalizedLabel = normalizedSectionTitle(rawLabel);
      if (normalizedLabel.length < 5) continue;
      const pointsAtSection = normalizedTitles.some((title) => matchesSectionTitle(title, normalizedLabel));
      if (pointsAtSection) issues.push(`${section.title}: [${rawLabel}]`);
    }
  }

  return [...new Set(issues)];
}

export function runHardChecks(
  question: string,
  sections: WrittenSection[],
  evidenceRegistry: Map<string, DrEvidenceItem>,
  sourceActivity: SourceActivityEntry[],
  outlineSections?: readonly PersistedOutlineSection[],
): HardCheckResult {
  const issues: string[] = [];
  const stopFlags: string[] = [];

  const allText = sections.map((s) => s.text).join("\n");

  sections.forEach((section, index) => {
    if (!sectionHasSingleExpectedH2(section.text, section.title)) {
      const issue = `Section "${section.title}" must contain exactly one H2 matching its outline title`;
      issues.push(issue);
      stopFlags.push(`invalid_section_structure: ${section.title}`);
    }
    const isEdgeSection = sections.length >= 2 && (index === 0 || index === sections.length - 1);
    const expectedSubsections = outlineSections?.[index]?.subsections?.map((sub) => sub.title);
    const hierarchyError = headingHierarchyIssue(section.text, {
      forbidH3: isEdgeSection,
      expectedSubsections,
    });
    if (hierarchyError != null) {
      issues.push(`Section "${section.title}" ${hierarchyError}`);
      stopFlags.push(`invalid_section_structure: ${section.title}`);
    }
  });

  // Check 1: Zero-citation paragraphs (> 30% → stop flag)
  const paragraphs = allText
    .split(/\n\n+/)
    .filter((p) => p.trim().length > 100 && !p.trim().startsWith("##") && !p.trim().startsWith("|"));
  const zeroCiteParagraphs = paragraphs.filter((p) => !canonicalCitationRegex().test(p));
  const zeroCiteRate = paragraphs.length > 0 ? zeroCiteParagraphs.length / paragraphs.length : 0;
  if (zeroCiteRate > 0.3) {
    stopFlags.push(`zero_citation_paragraphs: ${(zeroCiteRate * 100).toFixed(0)}%`);
  }

  // Check 2: Hallucination detection — canonical citation not in evidenceRegistry
  const proseText = stripFencedCode(allText);
  const allCanonicalIds = extractCanonicalCitationIds(proseText);
  const unmatchedCitations = allCanonicalIds.filter((id) => !evidenceRegistry.has(id));
  if (unmatchedCitations.length > 0) {
    const unique = [...new Set(unmatchedCitations)];
    stopFlags.push(`hallucinated_citations: ${unique.length} canonical tags not in evidence registry`);
    issues.push(`Hallucinated citations: ${unique.slice(0, 5).join(", ")}`);
  }

  // Check 3: an explicitly named domain source is a binary coverage obligation. A paper that
  // analyzes registry or FAERS data does not replace the current frozen authoritative snapshot.
  const requested = detectRequestedDomainEvidence(question);
  const citedKinds = citedEvidenceKinds(proseText, evidenceRegistry);
  const requestedSources: Array<{
    requested: boolean;
    kind: DrEvidenceItem["kind"];
    label: string;
    repair: string;
  }> = [
    {
      requested: requested.clinicalTrials,
      kind: "clinical_trial",
      label: "ClinicalTrials.gov",
      repair:
        "Retrieve a material NCT with get_trial_details and add a registry-specific status, protocol, posted-results, or paper-registry-discrepancy sentence with its cite-ready tag. Do not attach the registry tag to a published paper outcome.",
    },
    {
      requested: requested.fdaLabel,
      kind: "fda_label",
      label: "current FDA label",
      repair:
        "Retrieve the explicitly selected SPL set with get_drug_label and cite a current label-specific indication, dosage, contraindication, warning, or regulatory-wording sentence.",
    },
    {
      requested: requested.faers,
      kind: "fda_safety",
      label: "live FAERS snapshot",
      repair:
        "Call get_drug_safety for the marketed drug and cite one descriptive current spontaneous-report snapshot sentence. Keep report counts separate from incidence, causality, ROR estimates in papers, and comparative risk.",
    },
  ];
  for (const source of requestedSources) {
    if (!source.requested || citedKinds.has(source.kind)) continue;
    stopFlags.push(`requested_domain_source_missing: ${source.kind}`);
    issues.push(
      `The user explicitly requested ${source.label}, but the report cites no ${source.kind} evidence. ${source.repair}`,
    );
  }

  // Check 3b: a database the user named must at least be queried. Whether its records belong in
  // the prose is semantic, but a source this run never contacted cannot be reported as checked.
  const queriedSources = new Set(
    sourceActivity.filter((entry) => entry.searches + entry.reads > 0).map((entry) => entry.source),
  );
  for (const canonicalId of allCanonicalIds) {
    const evidence = evidenceRegistry.get(canonicalId);
    if (evidence?.kind === "database_record") queriedSources.add(evidence.snapshot.source);
  }
  for (const source of requested.databases) {
    if (queriedSources.has(source)) continue;
    stopFlags.push(`requested_database_not_queried: ${source}`);
    issues.push(
      `The user explicitly requested ${DATABASE_SOURCES[source].displayName}, but this run never queried it. Call search_database with source="${source}" and get_database_record for a relevant hit, then cite the record where it bears on a claim. The data-availability section reports what the search returned. Never describe this source as searched or checked before it has been queried.`,
    );
  }

  // Bracketed prose labels such as [Introduction] look like citations after assembly but map to no
  // evidence. They also become stale when sections are renamed. Cross-section synthesis must be
  // stated directly and supported by evidence, never by a pseudo-citation to another heading.
  const bracketedSectionReferences = findBracketedSectionCrossReferences(sections);
  if (bracketedSectionReferences.length > 0) {
    stopFlags.push(`section_cross_reference_labels: ${bracketedSectionReferences.length} label(s)`);
    issues.push(
      `Bracketed section-name pseudo-citations are forbidden. Replace each with direct prose and an evidence citation where the factual claim requires one: ${bracketedSectionReferences.join(" | ")}`,
    );
  }

  // Internal candidate/work identifiers must not leak into published prose
  const leakedIds = allText.match(/(?:^|[^\w-])(?:online|work|cand)-[A-Za-z0-9_-]+/gu);
  if (leakedIds != null && leakedIds.length > 0) {
    const unique = [...new Set(leakedIds.map((s) => s.trim()))];
    stopFlags.push(`internal_ids_leaked: ${unique.length}`);
    issues.push(
      `Internal candidate identifiers leaked into prose: ${unique.slice(0, 5).join(", ")}. Refer to sources by their authors, title, DOI, or database record ID.`,
    );
  }

  // Candidate-use percentage is intentionally not a hard check. Reviewer/revision verification
  // searches share this registry, and source-role fit outranks citing an arbitrary fraction of
  // retrieved candidates. Bibliographic diversity is evaluated semantically by the reviewer.

  return {
    issues,
    stopFlags,
    zeroCitationParagraphRate: zeroCiteRate,
  };
}
