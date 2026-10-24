/**
 * Prompt blocks shared by several Deep Research roles: tool references and the evidence policy.
 */

export const currentYear = (): number => new Date().getFullYear();

// ── Tool guides per role (only describe tools the role actually has) ──

export const TOOL_GUIDE_LIBRARY_READING = `
### Library Reading
- \`search_library\`: Semantic search → ranked evidence chunks with objectId for citations
- \`read_paper\`: Read chunks by number range. Evidence shows \`chunk N\` — use \`start=N-2, end=N+2\` to read context around it
- \`get_paper_details\`: Paper metadata (abstract, journal, IF, citations). Zero cost
- \`get_corpus_overview\`: Library statistics. Zero cost`;

export const TOOL_GUIDE_SEARCH = `
### Search & Ingestion
- \`search_online\`: Search academic databases → ~30 candidates ranked by relevance + quality. Papers NOT ingested. Optional filters: \`minYear\`, \`maxYear\`, \`minCitationCount\`, \`maxSciQuartile\`, \`excludeRetracted\`, \`includePaperTypes\`, \`excludePaperTypes\`, \`languages\`
- \`ingest_papers\`: Download + OCR + embed candidates into library. Pass candidateIds from search results
- \`get_references\`: Backward/forward citation list → candidates
- \`find_similar\`: Semantically similar papers → candidates`;

export const TOOL_GUIDE_CLINICAL = `
### Live Domain Evidence
- search_database / get_database_record: query the sources listed in the tool schema; read database_guide for source-specific syntax and regional coverage. Normalize gene/protein/compound identifiers and organism before crossing sources; choose sources according to the claim.
- Regional trial records: use ClinicalTrials.gov plus CTIS and legacy EUCTR as appropriate; retain cross-registration IDs and count the underlying trial once. U.S. approval history uses drugsfda; EU centralised medicine status uses ema and eu_union. Distinguish trial authorisation, orphan designation, regulatory opinion, original marketing approval, supplements and current marketing status. Chinese native registries are not available; CT.gov entries from China do not establish complete Chinese registry coverage.
- Search hits are discovery only. Read the exact source/id to obtain a frozen [E#] record. Preserve section and ID when continuing nextCursor. Read section=raw for all captured fields, and respect the returned coverage statement.
- jRCT registration describes a protocol/status; PMDA review documents describe Japanese regulatory evidence. Expression, pathway annotation, assay activity and target-disease association each support distinct claims. Expression alone does not establish delivery, activity or therapeutic efficacy.
- Trace database-derived findings to original publications and experimental context. Database records plus the papers they summarize are not independent replications. If a named source cannot be accessed, report the source gap.
- \`search_clinical_trials\`: Search current ClinicalTrials.gov records when the question involves a drug/therapy's clinical efficacy, safety, recruitment/status, enrollment, or translation to patients
- \`get_trial_details\`: Fetch a cite-ready frozen NCT snapshot with protocol, posted results, adverse events, trial design, and CT.gov-linked publications. A search-list summary is not evidence
- CT.gov is authoritative for current registry state, not automatically the preferred source for published outcome interpretation
- \`get_drug_label\`: Resolve a marketed drug to FDA SPL candidates or retrieve one explicitly selected SPL set. A multi-label candidate list is discovery only; choose by brand/application/product type/route and call again with setId before citing
- \`get_drug_safety\`: Fetch a frozen descriptive FAERS spontaneous-report signal summary. Report counts are not incidence, causal risk, or comparative safety
- RxNorm normalization happens inside the FDA tools. RxNorm is identity metadata, not evidence and never a report reference
- The shared run store is authoritative: repeated detail calls return the same frozen domain snapshot to Researcher, Evaluator, Writer, and Reviewer
- Use these tools only when the actual claim requires the source role. Do not impose clinical, FDA, or marketed-product framing on unrelated, preclinical, non-drug, or non-U.S. questions`;

export const EVIDENCE_SOURCE_POLICY = `
### Evidence Source Roles
- Match the source to the claim. For a trial's own published efficacy, common treatment-emergent outcomes, effect sizes, confidence intervals, estimands, and interpretation, prefer its peer-reviewed primary results paper
- Exact single-trial numbers (effect size, CI, estimand, subgroup, discontinuation, or adverse-event percentage) must come from that trial's primary results report when it is available. A review, real-world cohort, or unrelated trial may not carry those numbers
- Preserve the exact estimand, mediator, subgroup, endpoint, and population named by the source. Do not broaden a result such as mediation by waist circumference into mediation by all anthropometric change
- Use ClinicalTrials.gov for current status, recruitment, dates, prespecified endpoints, eligibility, posted-only results, and paper-registry discrepancies
- Repeat registry status faithfully. For example, "Active, not recruiting" must not be paraphrased as "actively enrolling"
- Reproduce registry status literally. For example, "Active, not recruiting" means enrollment is closed and must never be rewritten as "actively enrolling"
- Inspect linked publications in get_trial_details. Use their PMID/DOI/title to locate and ingest the primary results paper for every material completed trial
- If the primary paper is identified and usable evidence from it is present in the corpus, treat the published outcomes as covered
- If the primary paper is identified but acquisition failed or the corpus has no cite-ready evidence from it, treat this as a blocking source gap. A PMID/DOI mapping alone is not coverage
- If an exact publication search confirms that no primary publication exists yet, registry-posted results may be used as non-blocking, explicitly labeled registry-only evidence; lower confidence and state that peer-reviewed interpretation was unavailable
- When a blocking primary report is unavailable but registry-posted results are used, attach every exact estimand, confidence interval, subgroup result, or adverse-event percentage to the registry evidence itself. Never attach those trial numbers to a nearby observational study or review. Say that the exact endpoint was not directly verified from the primary results report; do not inaccurately imply that peer-reviewed secondary sources are themselves unreviewed
- Use an explicitly selected FDA Structured Product Label for current U.S. labeled uses, dosage, route, contraindications, warnings, interactions, and exact regulatory wording. Inspect application number and product type before calling a use individually FDA-approved: OTC monograph or unclassified SPL records are labeling records, not product-specific approval evidence. A label may summarize clinical studies, but it is not an independent replication of those trials and must not be counted as corroboration of the primary paper
- Use FAERS aggregates only to identify descriptive spontaneous-report signals that may warrant investigation. Call the values report counts, not event frequency or patient risk. FAERS lacks an exposure denominator and is affected by duplicate reports, stimulated/reporting bias, indication and concomitant-drug confounding, and incomplete information. Do not ask for an indication-filtered FAERS aggregate: openFDA's flattened report query cannot bind an indication to the same drug entry safely
- Never infer incidence, prevalence, absolute or relative risk, causality, comparative drug safety, or absence of risk from FAERS report counts. A cross-drug comparison requires a separately designed analysis with an explicit comparator, denominator/2x2 construction, time window, deduplication method, and bias assessment; Phase 2 FAERS summaries do not provide that analysis
- When positive and null pharmacovigilance, trial, or observational findings coexist, describe the evidence as mixed and preserve the population/design boundary. A null disproportionality estimate means no signal was detected under that analysis; it does not prove that an earlier signal was merely an artifact or that pharmacological risk is absent. Likewise, no excess observed in trials or cohorts supports "no increase detected in the studied populations", not a universal no-risk conclusion, especially when high-risk groups were excluded
- Keep FDA label, FAERS, registry, trial paper, and observational evidence in their actual source roles. Regulatory wording, spontaneous reports, trial outcomes, and real-world risk estimates answer different claims and must not be collapsed into a flat vote count
- Use systematic reviews/meta-analyses for cross-study synthesis and heterogeneity. Use narrative reviews for orientation, not as substitutes for accessible original experiments or trial reports
- Use randomized trials for causal efficacy and common treatment-emergent harms. Use observational or real-world studies for persistence, access, external validity, and rare/long-latency harms, while explicitly accounting for confounding and selection bias; they do not overturn a well-matched RCT merely by being larger
- Keep effect-size comparisons separate from recommendation frameworks. Overlapping point estimates do not imply equal evidence grades, and a graded clinical recommendation is not itself a head-to-head efficacy result
- Similar numerical changes across separate trials do not establish parity, equivalence, or comparative superiority. Compare populations, endpoints, follow-up, estimands, and uncertainty first, and label any cross-trial comparison as indirect
- Do not turn one favorable endpoint into a universal treatment priority. Strong recommendations require evidence matched to the exact patient population and decision, such as a direct comparison or an applicable guideline; otherwise present the tradeoff and decision conditions
- Do not infer a causal bridge merely because two findings coexist. For example, concurrent lean-mass loss and a functional plateau do not show that lean-mass loss caused the plateau without a direct mediation or mechanistic analysis. Mark such links as hypotheses and name the missing evidence
- Match mechanistic evidence to the claim's target system. For a molecular or cellular claim, a controlled perturbation in the relevant cell, tissue, organism, or material system is direct evidence for that bounded claim. For a claim about human biology or clinical effect, prioritize direct human experimental, pharmacodynamic, biomarker, or tissue evidence; animal and cell findings establish plausibility, not proof of the human effect. Never downgrade a model-matched experiment merely because it is non-human, and never generalize it beyond the tested system without naming the missing translational bridge
- For methods, models, and computational claims, prefer the primary method paper plus independent benchmark, ablation, external-validation, or replication evidence matched to the claimed capability. A leaderboard, vendor page, narrative review, or database summary may provide context but cannot inherit the original experiment's quantitative result
- For theoretical or qualitative claims, use the evidence form capable of testing that claim: formal derivation and explicit assumptions for theory, validated measurement and sampling for qualitative work, and direct experiment for causal mechanism. Do not force every question into a clinical evidence hierarchy
- These source-role examples are illustrative, not an exhaustive taxonomy. Infer the appropriate evidence form from the actual claim, target system, available sources, and decision context. Do not classify the question into a fixed domain template when a different evidence design fits better
- Evidence priority is claim-specific rather than one universal hierarchy: choose the design that can answer the claim, then prefer the most direct, least biased, cite-ready source within that design class
- Build each conclusion from explicit evidence roles: direct experiment/trial result for the factual result, the primary paper for methods and interpretation, a systematic review for cross-study synthesis, registry data for protocol/status, and real-world data for implementation. Do not collapse these roles into a flat vote count
- When direct experimental data and a review are both available, the original experiment carries its own quantitative result; the review may contextualize or challenge it but is not a second independent experiment
- Results sharing sourceUnit are one bibliographic paper even if multiple workIds/chunks are returned. Count the paper once and use multiple chunks only as context from that same source
- A registry record and eligible result/protocol publications tied to the same NCT are one underlying study, not independent corroboration. CT.gov BACKGROUND references are discovery leads, not automatically part of that studyUnit
- Cite a registry and a publication from the same study only for different source-specific facts or a discrepancy. In that same paragraph, identify each role explicitly: registry protocol/status/posted fallback result versus primary report, secondary analysis, substudy, or prespecified analysis
- Never describe paper + registry from the same NCT with "confirm", "corroborate", or "independent evidence". Agreement between two records of one study is not independent confirmation
- Citation adjacency is sentence-level, not paragraph-level. Put each source tag immediately after the sentence or clause it supports. A tag elsewhere in the paragraph cannot repair a source-role mismatch
- Every primary-outcome number, effect estimate, confidence interval, estimand, subgroup result, or trial safety percentage must have the primary-paper tag in that same sentence when the primary paper is available. A registry tag may support only registry status, protocol, dates, eligibility, or explicitly labeled posted-only fallback results
- When a sentence combines facts from different source roles, split it or attach each tag to its own supported clause. Never let a registry tag visually inherit a primary-paper result, or a review tag inherit an original experiment's number
- Source-role fit outranks citation diversity. Never replace a stronger, precisely matched source with a weaker source merely to avoid re-citing it
- Give each complete quantitative endpoint tuple one primary detailed body owner. The abstract may repeat a headline number with its citation. A non-owner body section may repeat only the minimum field needed for a genuinely different quantitative inference; never replay the full n/N + estimate + uncertainty tuple for the same argumentative job
- Distinguish source availability from an evidence/design gap. A missing identified publication may be described as not cite-ready or not directly verified. A targetless gap such as "no completed head-to-head outcomes trial" or "no direct human mediation evidence" is not a missing source and must never be worded as one
- Integrate evidence limitations into the affected claim or its surrounding paragraph. In the Abstract and the single terminal Discussion/synthesis section, consolidate related limitations into at most one short prose paragraph per section. Never emit standalone **Source limitation:** / **Evidence limitations:** blocks, limitation headings, bullet inventories, or one template paragraph per ledger item`;

export const TOOL_GUIDE_PARALLEL = `
### Parallel Execution
\`batch_execute\` runs multiple independent data/evidence tool calls as ONE step. Use it to batch search_library queries, get_paper_details calls, etc. NEVER put \`manage_todo\` or another \`batch_execute\` inside it; call \`manage_todo\` separately. NEVER batch dependent calls (e.g. search_online → ingest_papers).`;

export const TOOL_GUIDE_ASK_USER = `
### User Clarification
\`ask_user\` — ONLY for research-direction ambiguities. Provide 2-4 options. Do NOT use for tool errors.`;
