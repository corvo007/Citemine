/**
 * Prompt blocks shared by several Deep Research roles: tool references and the evidence policy.
 */

export const currentYear = (): number => new Date().getFullYear();

// ── Tool guides per role (only describe tools the role actually has) ──

export const TOOL_GUIDE_LIBRARY_READING = `
### Library Reading
- \`search_library\`: Semantic search → ranked evidence chunks with objectId for citations. When \`sentenceFunctions\` (\`LIMITATION\`, \`GAP\`) is present in the tool schema, it narrows to passages labelled by the local classifier on English full-text papers: use \`LIMITATION\` (especially with \`paperIds\`) to inspect a study's own caveats, or \`GAP\` to surface open bottlenecks while checking publication year against newer studies, and retry without \`sentenceFunctions\` if empty
- \`read_paper\`: Read chunks by number range. Evidence shows \`chunk N\`. Use \`start=N-2, end=N+2\` to read context around it
- \`get_paper_details\`: Paper metadata (abstract, journal, IF, citations). Zero cost
- \`get_corpus_overview\`: Library statistics. Zero cost`;

export const TOOL_GUIDE_SEARCH = `
### Search & Ingestion
- \`search_online\`: Search academic databases → ~30 candidates ranked by relevance + quality. Papers NOT ingested. Optional \`filters\` object keys: \`minYear\`, \`maxYear\`, \`minCitationCount\`, \`maxSciQuartile\`, \`excludeRetracted\`, \`includePaperTypes\`, \`excludePaperTypes\`, \`languages\`
- \`ingest_papers\`: Download + OCR + embed candidates into library. Pass candidateIds from search results
- \`get_references\`: Backward/forward citation list → candidates`;

import type { DomainSourceScope } from "./SourceActivity";

/** How to call the registry, regulator and database tools when those sources are in play. */
export function toolGuideDomain(scope: DomainSourceScope): string {
  if (!scope.any) return "";
  if (scope.clinicalRegulatory) {
    return `
### Registry, Regulator and Database Tools
- \`search_database\` / \`get_database_record\`: the sources listed in the tool schema. Read \`database_guide\` for source-specific syntax and regional coverage. Normalize gene, protein and compound identifiers and the organism before crossing sources. Keep the same section and ID when continuing nextCursor. section=raw returns every captured field. Respect the returned coverage statement
- \`search_clinical_trials\` / \`get_trial_details\`: ClinicalTrials.gov search, then one trial's record with protocol, posted results, adverse events and linked publications
- \`get_drug_label\`: FDA SPL candidates for a marketed drug, or one SPL by setId. A candidate list cannot be cited. Pick by brand, application, product type and route, then call again with setId
- \`get_drug_safety\`: a FAERS spontaneous-report summary for one drug and date range
- Search hits are for discovery. Read the exact record to get a citable [E#] tag. Every role in the run gets the same record back. RxNorm lookup happens inside the FDA tools and is never a reference
- Call these tools only when a claim needs the source`;
  }
  return `
### Scientific Database Tools
- \`search_database\` / \`get_database_record\`: the sources listed in the tool schema. Read \`database_guide\` for source-specific syntax and coverage. Normalize gene, protein and compound identifiers and the organism before crossing sources. Keep the same section and ID when continuing nextCursor. section=raw returns every captured field. Respect the returned coverage statement
- Search hits are for discovery. Read the exact record to get a citable [E#] tag. Every role in the run gets the same record back
- Call these tools only when a claim needs the source`;
}

const CORE_EVIDENCE_POLICY = `
### Evidence Source Roles
- Match the source to the claim: pick the study design that can answer it, then the most direct, least biased, citable source of that design. Examples, not an exhaustive taxonomy: controlled experiments or characterizations for bounded mechanisms and materials, method papers plus independent benchmarks for methodological claims, randomized or observational studies for clinical efficacy, persistence, and harms, systematic reviews for cross-study synthesis. Do not force every question into a clinical evidence hierarchy
- The original study owns its numbers. Take an exact experimental, trial, or benchmark result from the primary paper that produced it when that paper is available. Authoritative reviews may be cited directly for ground-level problem context, incumbent baseline limitations, foundational working principles, and field-wide taxonomies, while a review, database summary, or secondary summary does not inherit a primary study's specific numbers and is not a second independent study
- Keep the system, conditions, comparator, metric or endpoint, and analysis scope the source names. Do not widen a bounded result
- When citing a broad cross-field benchmark or meta-analytic baseline to frame a narrower sub-domain (for example, citing a broad multi-domain average or pan-class summary statistic inside a narrower target system), name the original scope or statistical population explicitly in the same sentence so it never reads as a direct measurement of the narrower system
- When one source gives different values for what looks like the same quantity, first check which row, column, condition or entity each value belongs to. Call the difference an assay or condition effect only when the source itself says so
- Match mechanistic evidence to the claim's target system. For a molecular or cellular claim, a controlled perturbation in the relevant cell, tissue, organism or material is direct evidence for that bounded claim. For a claim about human biology or clinical effect, animal and cell findings establish plausibility, not proof. Never downgrade a model-matched experiment merely because it is non-human, and never generalize it beyond the tested system without naming the missing bridge
- Theory needs derivation with stated assumptions. Qualitative claims need validated measurement and sampling
- Count each study once. Chunks that share a sourceUnit are one paper. Records that share a studyUnit belong to the same underlying study: cite both only for different facts or a discrepancy, never as confirmation of each other
- Similar numbers from separate studies do not show parity or superiority. Compare experimental conditions, systems or populations, metrics or endpoints, and uncertainty, and call the comparison indirect. Two findings occurring together do not show that one causes the other. Present such a link as a hypothesis and say what evidence is missing
- When positive and null findings coexist, call the evidence mixed and keep each system and design boundary. A null result means no effect was detected under the conditions studied, not that none exists
- Put each citation tag right after the sentence or clause it supports. If one sentence joins facts from different sources, give each clause its own tag
- Source fit outranks citation diversity. Never swap a well-matched source for a weaker one only to avoid citing it again`;

const CLINICAL_REGULATORY_EVIDENCE_POLICY = `
- A trial registry (ClinicalTrials.gov, CTIS, EUCTR, jRCT) is the authority for status, dates, design, prespecified endpoints, eligibility, posted results and differences from the publication. Repeat status as written: "Active, not recruiting" means enrollment has closed. The trial's published results and their interpretation come from its primary results paper
- For each material completed trial, follow the linked publications to the primary results paper and ingest it. If the paper exists but is not available to cite, its exact results are a source gap. Only when an exact search shows no publication may posted results be cited, to the registry, as unpublished results
- A trial listed in several registries or national entries is one trial. Keep the cross-registration IDs and count it once
- An FDA label (SPL) is the authority for the current U.S. labeled use, dosing, route, contraindications, warnings and wording of that product and version. Check the application number and product type before calling a use FDA-approved. OTC monograph and unclassified SPL records are not approval evidence. A label summarizes its trials and does not corroborate them, and one product's label says nothing about other products or a drug class
- Approval history and current status come from the regulator's records: drugsfda for the U.S., ema and eu_union for EU centralised products, PMDA review documents for Japan. Keep trial authorisation, orphan designation, opinion, original approval, supplements and current marketing status apart. A present-tense status claim needs a current regulator record, not an older paper. Chinese registries and regulators are unavailable, and ClinicalTrials.gov entries from China do not stand in for them
- FAERS gives spontaneous-report counts. They are not incidence, risk, causality or comparative safety: there is no exposure denominator, and duplicate reports, publicity, indication and co-medication shape the counts. Two counts are comparable only for the same drug identity, term set and date range. Summaries are never filtered by indication, because openFDA cannot tie an indication to the same drug entry`;

const SCIENTIFIC_DATABASE_EVIDENCE_POLICY = `
- Expression, pathway annotation, chemical or assay activity, and target-disease association records each support one narrow kind of claim. Expression alone does not establish delivery, functional activity, or downstream efficacy. A database record and the papers it summarizes are not independent findings`;

/** The core policy for every run; the clinical/regulatory or scientific database layer only when used. */
export function evidencePolicy(scope: DomainSourceScope): string {
  if (!scope.any) return CORE_EVIDENCE_POLICY;
  const heading = scope.clinicalRegulatory
    ? "\n### Registry, Regulator and Database Records"
    : "\n### Scientific Database Records";
  const parts = [CORE_EVIDENCE_POLICY, heading];
  if (scope.clinicalRegulatory) parts.push(CLINICAL_REGULATORY_EVIDENCE_POLICY);
  if (scope.scientificDatabase) parts.push(SCIENTIFIC_DATABASE_EVIDENCE_POLICY);
  parts.push(
    `\n- If a source the question names could not be reached, say so.${scope.clinicalRegulatory ? " Do not bring a clinical, FDA or marketed-product frame into preclinical, non-drug or non-U.S. questions" : ""}`,
  );
  return parts.join("");
}

export const TOOL_GUIDE_PARALLEL = `
### Parallel Execution
\`batch_execute\` runs multiple independent data/evidence tool calls as ONE step. Use it to batch search_library queries, get_paper_details calls, etc. NEVER put \`manage_todo\` or another \`batch_execute\` inside it, put \`manage_todo\` next to it in the same reply. NEVER batch dependent calls (e.g. search_online → ingest_papers).`;

export const TOOL_GUIDE_PARALLEL_READONLY = `
### Parallel Execution
\`batch_execute\` runs multiple independent data/evidence tool calls as ONE step. Use it to batch \`search_library\`, \`read_paper\`, and \`get_paper_details\` calls. NEVER put another \`batch_execute\` inside it.`;

export const TOOL_GUIDE_ASK_USER = `
### User Clarification
\`ask_user\` is ONLY for research-direction ambiguities. Provide 2-4 options. Do NOT use for tool errors.`;
