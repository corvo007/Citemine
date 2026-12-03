/** Writer phase 4: code-level checks on the drafted report before review. */

import type { DrEvidenceItem, PersistedOutlineSection } from "@/Types/DeepResearch";
import { DATABASE_SOURCES } from "@/Types/Database";
import { canonicalCitationRegex, extractCanonicalCitationIds } from "@/Lib/Report/CitationRepair";
import { normalizedSectionTitle } from "@/Lib/Evidence/SectionTitle";
import { detectRequestedDomainEvidence } from "@/Lib/Query/RequestedDomainEvidence";
import { type SourceActivityEntry } from "@/Services/Query/DeepResearch/SourceActivity";
import {
  sectionHasSingleExpectedH2,
  findStandaloneSourceLimitationIssues,
  headingHierarchyIssue,
} from "@/Lib/Report/SectionProse";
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

export function findBracketedSectionCrossReferences(
  sections: WrittenSection[],
  allSectionTitles?: readonly string[],
): string[] {
  const normalizedTitles = (allSectionTitles ?? sections.map((section) => section.title)).map(normalizedSectionTitle);
  const issues: string[] = [];

  for (const section of sections) {
    // Strip fenced code blocks (e.g. Mermaid node labels like `D[外排与再合成]`) and inline code before scanning prose.
    const proseOnly = section.text.replace(/```[\s\S]*?```/gu, "").replace(/`[^`\r\n]+`/gu, "");
    for (const match of proseOnly.matchAll(/\[([^\]\r\n]{3,120})\]/gu)) {
      const rawLabel = match[1]?.trim();
      if (rawLabel == null || rawLabel.length === 0) continue;
      if (
        /^(?:E\d+|\d+|(?:ctx|meta|fda|db)-[A-Za-z0-9-]+|nct-NCT\d{8})$/u.test(rawLabel) ||
        /^NCT\d{8}$/u.test(rawLabel)
      ) {
        continue;
      }
      const normalizedLabel = normalizedSectionTitle(rawLabel);
      if (normalizedLabel.length < 5) continue;
      const pointsAtSection = normalizedTitles.some(
        (title) =>
          title === normalizedLabel || title.startsWith(`${normalizedLabel}:`) || title.includes(normalizedLabel),
      );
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
  const allCanonicalIds = extractCanonicalCitationIds(allText);
  const unmatchedCitations = allCanonicalIds.filter((id) => !evidenceRegistry.has(id));
  if (unmatchedCitations.length > 0) {
    const unique = [...new Set(unmatchedCitations)];
    stopFlags.push(`hallucinated_citations: ${unique.length} canonical tags not in evidence registry`);
    issues.push(`Hallucinated citations: ${unique.slice(0, 5).join(", ")}`);
  }

  // Check 3: an explicitly named domain source is a binary coverage obligation. A paper that
  // analyzes registry or FAERS data does not replace the current frozen authoritative snapshot.
  const requested = detectRequestedDomainEvidence(question);
  const citedKinds = citedEvidenceKinds(allText, evidenceRegistry);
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
  for (const canonicalId of extractCanonicalCitationIds(allText)) {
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

  // A limitation is integrated into the claim it qualifies. A heading or bold label is a template
  // artifact the revision removes; it never blocks delivery.
  const standaloneLimitations = findStandaloneSourceLimitationIssues("", sections);
  if (standaloneLimitations.length > 0) {
    issues.push(
      `Standalone limitation blocks: ${standaloneLimitations.join(" | ")}. Fold each limitation into the sentence or paragraph whose conclusion it qualifies, without a heading, bold label or list.`,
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
