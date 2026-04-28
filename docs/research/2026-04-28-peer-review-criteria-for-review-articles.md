# Peer Review Criteria for Review/Survey Articles in Biomedical Sciences

**Date**: 2026-04-28
**Purpose**: Identify specific criteria peer reviewers use to evaluate review articles, to inform the design of an AI reviewer agent for CiteMine's DR output.

---

## 1. Formal Quality Assessment Tools

### 1.1 SANRA — Scale for the Assessment of Narrative Review Articles

The only validated instrument specifically for **narrative reviews**. 6 items, each scored 0–2 (total 12 points). Developed by experienced journal editors.

| Item | Score 0 | Score 1 | Score 2 |
|------|---------|---------|---------|
| **1. Justification of importance** | Not justified at all | Partially justified | Fully justified for readership |
| **2. Statement of concrete aims** | No aims stated | Vague aims | Concrete, focused aims/questions |
| **3. Description of literature search** | No search described | Partial description | Inclusion criteria + search strategy + comprehensive description |
| **4. Referencing** | Key statements lack references | Some referencing | Key statements properly referenced |
| **5. Scientific reasoning / evidence level** | No reasoning about evidence quality | Partial reasoning | Systematic assessment of evidence levels |
| **6. Appropriate presentation of endpoint data** | No relevant data presented | Partial data | Relevant endpoint data appropriately presented |

**Psychometrics**: Mean score across 30 manuscripts = 6.0/12 (SD 2.6). ICC = 0.77 (inter-rater). Cronbach's alpha = 0.68. Criterion validity: r = 0.37 with acceptance decisions (p = 0.046).

**Key insight for AI reviewer**: Items 3, 5, 6 score lowest on average (means ~0.81–0.84) — these are the areas most reviews fail on. Item 3 (search description) is directly relevant to DR reports because DR should describe what was searched and how.

**Source**: Baethge et al. (2019), [Research Integrity and Peer Review](https://link.springer.com/article/10.1186/s41073-019-0064-8) | [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC6434870/)

---

### 1.2 AMSTAR 2 — Systematic Reviews

16-item checklist for systematic reviews. Generates confidence rating: High / Moderate / Low / Critically Low.

**7 Critical Domains** (any flaw → "Low" or worse):
1. A priori protocol registered
2. Comprehensive search strategy (≥2 databases + supplementary)
3. Justification for excluded studies
4. Risk of bias assessment for included studies
5. Appropriate meta-analytic methods
6. RoB impact considered in interpreting results
7. Publication bias investigated

**Non-critical domains**: PICO components, duplicate selection, duplicate extraction, adequate study description, funding source reporting, heterogeneity discussion, conflict of interest.

**Real-world finding**: In heart failure SR assessment, 79/81 studies were "critically low quality" — compliance rate for a priori protocol and exclusion justification was only 5%.

**Relevance to DR**: DR reports are closer to narrative reviews than systematic reviews, but AMSTAR 2 items 1 (protocol/plan), 4 (search strategy), 8 (study description), 14 (heterogeneity discussion), and 16 (conflict disclosure) are relevant quality signals.

**Source**: [amstar.ca](https://amstar.ca/Amstar_Checklist.php) | Shea et al. (2017), [BMJ](https://pubmed.ncbi.nlm.nih.gov/28935701/)

---

### 1.3 ROBIS — Risk of Bias in Systematic Reviews

3-phase, 4-domain tool. Focuses specifically on **bias** (not general quality).

**4 Domains**: Study eligibility criteria | Study identification & selection | Data collection & appraisal | Synthesis & findings

Each domain has signaling questions. Overall judgment is at assessor discretion (unlike AMSTAR 2's prescribed algorithm).

**Source**: [University of Bristol](https://www.bristol.ac.uk/population-health-sciences/projects/robis/robis-tool/) | Whiting et al. (2016), [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC4687950/)

---

### 1.4 PRISMA Family

| Variant | For | Items |
|---------|-----|-------|
| PRISMA 2020 | Systematic reviews | 27 items, 7 sections |
| PRISMA-ScR | Scoping reviews | 20 essential + 2 optional |
| PRISMA-P | Protocols | 17 items |
| PRISMA-S | Search reporting | Search-specific |

**No PRISMA extension exists for narrative reviews.** This is a gap — narrative reviews use SANRA or no formal assessment.

**Source**: [prisma-statement.org](https://www.prisma-statement.org) | Page et al. (2021), [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC8007028/)

---

## 2. Journal-Specific Reviewer Criteria

### 2.1 Nature Reviews Materials — Most Detailed Published Criteria

Reviewers must address **7 dimensions**:

1. **Overview & Key Messages**: Summarize the article's key messages in your own words. What is significant or notable?
2. **Interpretation & Insight**: Evaluate the interpretation of recent advances and the level of insight. Describe any flaws that prohibit publication.
3. **Significance**: Assess potential significance for the field. Provide references if published work compromises the manuscript's significance.
4. **Clarity & Context**: Assess accessibility of text. Is sufficient context and consideration of previous work provided?
5. **Literature Coverage**: Is the literature referenced appropriately? Are important studies fairly represented? Is coverage balanced?
6. **Display Items**: Are figures, tables, and boxes suitable and useful? (Focus on science, not aesthetics — figures will be redrawn.)
7. **Suggestions for Improvement**: Limited to present scope. Only what can reasonably be addressed in revision.

**Key requirement**: Article must be "accessible to a wide audience, including readers who are not specialists in the field."

**Source**: [Nature Reviews Materials](https://www.nature.com/natrevmats/for-referees/writing-your-report)

---

### 2.2 Chemical Reviews (ACS) — Evaluation Framework

Reviews must be: **substantial, comprehensive, authoritative, critical, and accessible**.

**5 Core Criteria**:
1. **Comprehensiveness**: Complete treatment of the subject within defined scope. No specific length requirement, but coverage must be adequate. Significant omissions reduce credibility.
2. **Critical Analysis**: Critical evaluation is **more important than comprehensiveness**. A critically evaluative 10,000-word review beats a purely comprehensive 50,000-word review.
3. **Broad Impact**: Reviews of general interest preferred over narrowly focused ones.
4. **Balanced Treatment**: All contributors to the field must be fairly considered. Author's own work must not be singled out for emphasis.
5. **Accessibility**: Written for readers competent in fundamentals but not specialists in the topic.

**Source**: [Chemical Reviews editorial](https://pubs.acs.org/doi/10.1021/acs.chemrev.4c00414)

---

### 2.3 Pharmacological Reviews (ASPET)

- "Comprehensive and authoritative reviews in important areas relevant to therapeutic agents"
- Must integrate basic/cellular pharmacology AND clinical application
- Reviewers must have "broad expertise with an emphasis on critical evaluation of the literature"
- AI tools **prohibited** in the review process

**Source**: [Pharmacological Reviews Instructions](http://pharmrev.aspetjournals.org/content/ifora)

---

### 2.4 Annual Review of Pharmacology and Toxicology

- Articles are **invited-only** (unsolicited not accepted)
- Evaluated for: **accuracy, rigor, and balance**
- Can be **rejected** even though invited if quality insufficient
- Authors must avoid citing unpublished, non-peer-reviewed materials

**Source**: [Annual Reviews Editorial Policies](https://www.annualreviews.org/page/authors/editorial-policies)

---

## 3. The Hierarchy of Review Quality Concerns

### 3.1 Structural Issues (Organization, Flow, Logic)

| Issue | Severity | Description |
|-------|----------|-------------|
| No logical structure | Major | Sections don't follow a coherent argument |
| Disconnected sections | Major | Literature review ↔ analysis ↔ conclusions don't align |
| Missing sections | Major | No methods, no future directions, no limitations |
| Unbalanced proportions | Minor-Major | 80% descriptive, 5% analysis — inverted pyramid |
| Poor transitions | Minor | Reader can't follow the argumentative thread |

**Recommended proportions** (from IJPDLM editorial):
- Introduction: ~5%
- Background/conceptual foundation: ~10%
- Method: ~15%
- Review insights: ~40%
- Discussion/implications: ~20%
- Conclusion/future research: ~10%

---

### 3.2 Content Issues (Coverage, Accuracy, Currency)

| Issue | Severity | Description |
|-------|----------|-------------|
| Major gaps in coverage | Fatal | Key studies or entire subfields omitted |
| Outdated literature | Major | Stops 3+ years before submission |
| Inaccurate representation | Fatal | Misquoting or misinterpreting cited studies |
| Over-reliance on secondary sources | Major | Citing other reviews instead of primary research |
| Cherry-picking | Major | Selectively citing studies supporting one viewpoint |
| Self-citation bias | Major | Author's own work disproportionately emphasized |
| Wrong conclusions from cited data | Fatal | Stating Study X showed Y when it actually showed Z |

---

### 3.3 Analytical Issues (Synthesis Depth, Critical Voice, Original Frameworks)

| Issue | Severity | Description |
|-------|----------|-------------|
| **Descriptive not analytical** | Fatal for high-impact journals | Study-by-study summary without integration |
| **No synthesis across studies** | Fatal | Findings listed but never compared or integrated |
| **No identification of contradictions** | Major | Conflicting findings presented without analysis |
| **No research gaps identified** | Major | Reader doesn't learn what's unknown |
| **No original framework** | Major | No conceptual contribution beyond listing what exists |
| **Uncritical acceptance** | Major | Taking all cited findings at face value |
| **No methodological critique** | Moderate | Not evaluating quality of evidence behind claims |
| **"引而不论"** (cite without discussing) | Major | Evidence presented but author provides no interpretation |

---

### 3.4 Writing Issues (Clarity, Readability, Hedging)

| Issue | Severity | Description |
|-------|----------|-------------|
| Poor English / readability | Can be fatal | Impedes comprehension |
| Absolute claims without evidence | Major | "X is always true" without qualification |
| Inappropriate hedging | Minor | Either too tentative or too definitive |
| Jargon without definition | Moderate | Inaccessible to non-specialists |
| Overstating significance | Major | Claiming revolutionary impact for incremental work |

---

## 4. Desk Rejection Triggers

Data from analysis of 898 rejection reports (Indian Journal of Psychological Medicine, 2018-2020):

### Stage 1: Desk Rejection (69.8% of all rejections)

| Reason | Frequency |
|--------|-----------|
| Lack of novelty/originality | 51.8% |
| Out of scope | 17.4% |
| Improper study design | 10.0% |
| Ethics-related errors | 5.9% |
| Poor presentation | 5.3% |
| Measurement errors | 5.3% |

### For Review Articles Specifically (n=75)

| Reason | Frequency |
|--------|-----------|
| Lack of novelty | 34.7% |
| Out of scope | 21.3% |
| Deficiencies in presentation | 21.3% |
| Narrative submitted when systematic needed | 10.7% |
| Weak rationale | 10.7% |
| Inadequate literature survey | 2.7% |
| Lack of critical synthesis | 2.7% |

### Fatal vs. Non-fatal Flaws (Framework)

**Fatal** (cannot be fixed in revision):
- Lack of novelty/originality in research question
- Errors in study design / methodology
- Lack of ethical approval
- Wrong choice of measures/instruments

**Non-fatal** (correctable):
- Poor presentation/writing
- Errors in data analysis
- Drawing improper conclusions
- Overstating results

**Source**: [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC9022928/)

---

## 5. The "Annotated Bibliography" Problem

### What Makes Reviewers Say "This Is Just an Annotated Bibliography"

The single most common criticism of review articles is that they are **descriptive rather than analytical** — organized study-by-study instead of theme-by-theme, summarizing each paper without integrating findings across studies.

**Specific patterns that trigger this criticism**:

1. **Source-by-source structure**: Each paragraph covers one paper. "Author A found X. Author B found Y. Author C found Z."
2. **No cross-study comparison**: Studies are never compared, contrasted, or evaluated against each other.
3. **No thematic organization**: Organized chronologically or alphabetically rather than by concept/argument.
4. **No reviewer's voice**: The author never appears — no interpretation, no "what this means collectively."
5. **No identification of patterns**: Contradictions, trends, or gaps never surfaced.
6. **No conceptual framework**: No original organizing principle beyond "here's what people have studied."

**The distinction is between**:
- **Mining** — extracting and organizing established knowledge (descriptive, backward-looking)
- **Prospecting** — reinterpreting, reconfiguring, or challenging literature to uncover new theoretical insights (generative, forward-looking)

### Reviewer Criticism Phrases (Documented)

| Phrase | What It Signals |
|--------|----------------|
| "Too descriptive" / "merely descriptive" | Study-by-study summary, no analysis |
| "Lacks critical evaluation" | Takes cited findings at face value |
| "Fails to synthesize" / "does not integrate" | Studies listed but never woven together |
| "Reads like an annotated bibliography" | Source-by-source structure, no themes |
| "A mile wide and an inch deep" | Covers too much, analyzes too little |
| "Descriptive rather than analytical" | The canonical criticism |
| "Article-by-article summaries" | One study per paragraph |
| "Unclear what the paper contributes" | No original intellectual product |
| "Does not go beyond what already exists" | No new framework or insight |
| "Fails to address contradictions" | Conflicting findings ignored |
| "Weak or disconnected future research suggestions" | Future directions not grounded in review findings |
| "Strong mismatch between literature review and analysis" | Sections don't cohere |
| "Lacks a convincing theoretical framework" | No organizing principle |
| "Originality needs to be worked out" | Contribution unclear |
| "Main argument is unclear" | No thesis driving the review |
| "Disregards recent publications" | Coverage gap |

**Source**: Emerald editorial (IJPDLM) "Why review papers get rejected" | Snyder (2019) "Literature review as a research methodology" | Vom Brocke et al. (2015) via [ScienceDirect](https://www.sciencedirect.com/science/article/pii/S0148296319304564) | [Springer](https://link.springer.com/article/10.1057/ejis.2014.7)

---

## 6. AI-Generated Content Red Flags

### SAGE Publishing Checklist (2025)

**Writing Style**:
- Repetitive phrasing or restating the same point multiple times
- Vague filler phrases: "more research is needed," "studies have shown…" without specific citations
- "Flawless but empty prose" — smooth yet superficial, lacking genuine meaning
- Absence of distinct authorial voice or critical analysis
- Overly uniform structure — every paragraph follows the same pattern

**Citations**:
- **Phantom references** — citations look legitimate but don't exist in PubMed/Scopus/Scholar
- Wrong journal titles, incorrect DOIs, mismatched volume/page numbers

**Content & Logic**:
- Internal contradictions between paragraphs
- Technical terminology used incorrectly or awkwardly
- Overuse of keywords without natural narrative integration

**Visuals & Data**:
- Unrealistically smooth trends with no natural variability
- Inaccurate or vague figure captions

**Formatting**:
- Repetitive or generic section headers
- Unreplaced placeholder text ("Insert Table 1 here")

### AI-Generated Survey Paper Patterns (arXiv, 2025-2026)

- **Fake citations**: References that cannot be found or are irrelevant to context
- **Content redundancy**: Multiple AI-generated reviews on similar topics produce nearly identical definitions and framings
- **Suspicious authorship**: Single authors producing multiple survey papers in rapid succession across unrelated topics
- **Hallmark LLM phrases**: Overuse of connectors like "furthermore," "moreover," "it is worth noting," "in the realm of"

### What Human-Written Reviews Have That AI Doesn't

- **Domain expertise** expressed through specific, non-obvious connections
- **Genuine critical disagreement** with cited work (not just "limitations include...")
- **Original metaphors and framings** that reflect the author's unique perspective
- **Specific methodological observations** only an expert would notice
- **Appropriate hedging calibrated to evidence strength** (not uniform "further research is needed")

**Source**: [SAGE Perspectives](https://www.sagepub.com/explore-our-content/blogs/posts/sage-perspectives/2025/06/11/ai-detection-for-peer-reviewers-look-out-for-red-flags) | [arXiv](https://arxiv.org/html/2510.09686v1)

---

## 7. The 6 Pitfalls Framework (IJPDLM Emerald Editorial, 2025)

The most comprehensive published framework for why review papers get rejected:

### Pitfall 1: Lack of Compelling Motivation
- Topic too narrow/broad or irrelevant
- "No prior review exists" is NOT sufficient justification
- Too many research questions, or none at all

### Pitfall 2: Weak Conceptual Foundation
- Key constructs undefined before literature search
- No delineation from related concepts
- Unclear scope boundaries → "comparing apples with oranges"

### Pitfall 3: Poor Research Design
- No justification for chosen review type/method
- Mismatch between review purpose and review method
- Onto-epistemological assumptions unstated

### Pitfall 4: Flawed Research Method
- Unjustified database/journal/timeline/keyword choices
- Search terms lack conceptual grounding
- "A mile wide and an inch deep" analysis
- Annotated summaries instead of synthesized insights
- Unaddressed biases (sampling, selection, within-study, expectancy)
- **Data from IJMR**: "Weak analysis — too descriptive" caused 21% of rejections; "Poor coverage with major gaps" caused 17%

### Pitfall 5: Insufficient Knowledge Contributions
- Primarily descriptive: frequencies of topics, methods, authors
- Article-by-article summaries
- Frameworks that are topic-based rather than conceptual
- Backward-looking with disconnected future research suggestions
- Claims contribution but never explains how

### Pitfall 6: Poor Paper Crafting
- Unbalanced or missing sections
- Sections disconnected from each other
- No coherent narrative/story
- Tables spanning pages but conveying little insight

### Pitfall 7 (Emerging): AI Misuse
- AI-generated summaries presented as scholarly analysis
- Papers that "don't go beyond what the AI tells them"
- No disclosure of AI assistance

**Source**: [Emerald IJPDLM](https://www.emerald.com/ijpdlm/article/55/11/163/1271435/Why-review-papers-get-rejected-common-pitfalls-and)

---

## 8. Meta-Research on Quality Predictors

### What Predicts Acceptance (Lee et al., 2006 — BMJ, Lancet, Annals of Internal Medicine)

- n=1,107 manuscripts. 6% accepted, 70% desk rejected, 24% rejected after review.
- **Higher methodological quality → increased acceptance** (OR 1.39 per 0.1-point increase, p<0.001)
- **RCT design → more likely accepted** (OR 2.40)
- **Statistical significance did NOT predict acceptance** (OR 0.83, ns) — publication bias is NOT at the editorial level
- **Sufficient detail for replication → significantly predicted acceptance** (RR 2.79)

### What Predicts Peer Review Quality

- Reviewers' training in epidemiology/statistics → higher quality reviews
- Age below 60 → higher quality reviews
- Current involvement in research → higher quality reviews
- Adding a statistical reviewer → improved final manuscript quality (SMD 0.58)
- Training programs for reviewers → did NOT improve review quality
- Checklists for reviewers → did NOT improve final manuscript quality

**Source**: [MJA](https://www.mja.com.au/journal/2006/184/12/predictors-publication-characteristics-submitted-manuscripts-associated) | [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC4902984/)

---

## 9. Ten Rules for Writing a Literature Review (Pautasso, 2013)

Classic reference, 3000+ citations. Key quality indicators extracted:

1. **Define topic and audience** — narrow enough to avoid thousands of publications
2. **Search and re-search** — use multiple databases, track search terms for replicability
3. **Take notes while reading** — write while reading to build a rough draft
4. **Choose the type of review** — match format to available material and purpose
5. **Keep it focused but broadly interesting** — avoid including material merely for volume
6. **Be critical and consistent** — go beyond summarizing; identify methodological problems and gaps. After reading, a reader should understand: (a) major achievements, (b) main areas of debate, (c) outstanding research questions
7. **Find a logical structure** — use conceptual diagrams to organize sections
8. **Make use of feedback** — seek diverse feedback before submission
9. **Include your own research, but be objective** — avoid both overemphasizing and unduly downplaying
10. **Be up-to-date, but don't neglect older work** — monitor papers in press

**Source**: [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC3715443/)

---

## 10. Common Mistakes in Review Articles (Daldrup-Link, 2018)

| Mistake | What It Looks Like | Fix |
|---------|-------------------|-----|
| **Unclear/redundant topic** | No well-defined question; ground already covered | Use PICO framework; search existing reviews first |
| **Lack of expert involvement** | Junior researcher writing without guidance | Senior author involvement from planning through submission |
| **Cherry-picking** | Selectively citing favorable studies | Define inclusion/exclusion criteria before searching; use PRISMA flowchart |
| **Misrepresenting figures** | Combining unrelated study data into composite figures | Reproduce faithfully; never combine data implying unsupported relationships |
| **Failing to synthesize** | One study per paragraph, no cross-study comparison | Focus each paragraph on one concept drawing from multiple studies |
| **Ignoring reproducibility** | Presenting findings without questioning their validity | Assess method, result, and inferential reproducibility |

**Source**: [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC5865272/)

---

## 11. Composite Scoring Rubric for AI Reviewer Agent

Based on all sources above, here is a synthesized rubric with 8 dimensions, each scored 0–2:

### Dimension 1: Motivation & Scope (SANRA items 1-2 + Pitfall 1-2)
- **0**: No justification for the review's importance. No concrete aims. Scope undefined.
- **1**: Partial justification. Aims stated but vague. Scope implied but not explicit.
- **2**: Clear justification of importance. Concrete, focused research questions. Scope explicitly defined with boundaries.

### Dimension 2: Search & Methodology (SANRA item 3 + AMSTAR items 4,7 + Pitfall 4)
- **0**: No search strategy described. No inclusion/exclusion criteria.
- **1**: Partial search description. Some databases named. Criteria implied.
- **2**: Comprehensive search strategy with databases, keywords, timeframes, inclusion/exclusion criteria documented. PRISMA-style transparency.

### Dimension 3: Literature Coverage (Nature Reviews item 5 + Chemical Reviews "comprehensive")
- **0**: Major gaps in coverage. Key studies/subfields omitted. Coverage stops years before current date.
- **1**: Most important studies included. Some gaps or outdated coverage.
- **2**: Balanced, comprehensive coverage of the field. Key studies from all relevant subfields included. Up-to-date including recent publications.

### Dimension 4: Evidence Quality Assessment (SANRA items 5-6 + ROBIS)
- **0**: No assessment of evidence quality. No distinction between strong and weak evidence. No data presented.
- **1**: Some evidence levels noted. Some data presented but not systematically.
- **2**: Systematic assessment of evidence strength. Appropriate data presented with effect sizes, confidence intervals, or equivalent. Study limitations acknowledged.

### Dimension 5: Critical Synthesis (Nature Reviews items 2-3 + Chemical Reviews "critical" + Pitfall 5)
- **0**: Purely descriptive. Study-by-study summaries. No cross-study integration. No original framework. Reads like an annotated bibliography.
- **1**: Some thematic organization. Partial synthesis. Contradictions partially noted. Author's voice occasionally present.
- **2**: Deep analytical synthesis. Organized by themes/arguments, not sources. Contradictions identified and analyzed. Patterns and trends surfaced. Original conceptual framework or interpretive contribution. Author leads with insight, uses studies as evidence.

### Dimension 6: Referencing & Citation Integrity (SANRA item 4 + AI red flags)
- **0**: Key claims lack references. References inaccurate or fabricated. Systematic citation bias.
- **1**: Most claims referenced. Minor inaccuracies. Some imbalance in citation patterns.
- **2**: All factual claims properly referenced. References verified and accurate. Balanced citation across research groups. No phantom references.

### Dimension 7: Structure & Coherence (Pitfall 6 + Nature Reviews item 4)
- **0**: No logical structure. Sections disconnected. No coherent narrative. Missing essential sections.
- **1**: Logical structure present but imperfect. Some sections underdeveloped. Transitions weak.
- **2**: Clear logical flow. Sections build on each other. Introduction frames the question, body answers it, conclusion synthesizes. Balanced proportions. Accessible to non-specialists.

### Dimension 8: Intellectual Honesty & Hedging
- **0**: Absolute claims without evidence. Overstated significance. Unsupported negative claims ("no study has ever..."). Hidden biases.
- **1**: Generally appropriate hedging. Occasional overstatement. Limitations section present but perfunctory.
- **2**: Claims calibrated to evidence strength. Negative claims qualified with scope/date/evidence limitations. Limitations honestly discussed. Conflicting evidence acknowledged. Author's own biases disclosed.

### Overall Score Interpretation

| Score | Rating | Interpretation |
|-------|--------|---------------|
| 14–16 | Excellent | Publishable in top journal with minor revisions |
| 11–13 | Good | Publishable with moderate revisions |
| 8–10 | Adequate | Major revisions required |
| 5–7 | Poor | Fundamental restructuring needed |
| 0–4 | Unacceptable | Reject — fails on multiple critical dimensions |

### Binary "Stop" Flags (Any = Reject)

These are non-negotiable quality gates that override the scoring rubric:

1. **Fabricated citations**: Any reference that cannot be verified
2. **Systematic misrepresentation**: Cited study's findings stated opposite to actual
3. **No synthesis at all**: Entire document is study-by-study summaries
4. **Critical coverage gap**: Entire well-known subfield omitted
5. **Absolute false claims**: Unqualified negative assertions contradicted by available evidence
6. **Undisclosed AI generation**: Hallmark AI patterns (uniform structure, phantom refs, empty prose) without disclosure

---

## 12. Mapping to CiteMine DR Improvement Priorities

| Rubric Dimension | Current DR Status (from 2026-04-27 eval) | Priority |
|-----------------|------------------------------------------|----------|
| **D5: Critical Synthesis** | "Descriptive aggregation rather than analytical synthesis" — all 5 reviewers flagged | **P0** — prompt-level fix |
| **D6: Referencing** | [E]→[ctx-xxx]→[N] mapping chain broken | **P0** — code-level fix |
| **D8: Intellectual Honesty** | Absolute claims ("no registered clinical trial has combined...") — factually wrong | **P1** — prompt-level fix |
| **D3: Literature Coverage** | 33 papers vs 100+ expected for the topic | **P1** — scale-up experiment |
| **D1: Motivation & Scope** | Present but could be stronger | P2 |
| **D7: Structure & Coherence** | Good but sections sometimes disconnected | P2 |
| **D4: Evidence Quality** | No systematic quality assessment | P2 |
| **D2: Search & Methodology** | Search is automated but not described in output | P3 |

---

## Sources

### Formal Assessment Tools
- [SANRA scale — Baethge et al. (2019)](https://link.springer.com/article/10.1186/s41073-019-0064-8)
- [AMSTAR 2 — Shea et al. (2017)](https://amstar.ca/Amstar_Checklist.php)
- [ROBIS — Whiting et al. (2016)](https://pmc.ncbi.nlm.nih.gov/articles/PMC4687950/)
- [PRISMA 2020 — Page et al. (2021)](https://www.prisma-statement.org)

### Journal Reviewer Guidelines
- [Nature Reviews Materials — Writing Your Report](https://www.nature.com/natrevmats/for-referees/writing-your-report)
- [Chemical Reviews — How to Propose a Great Article](https://pubs.acs.org/doi/10.1021/acs.chemrev.4c00414)
- [Pharmacological Reviews — Instructions to Authors](http://pharmrev.aspetjournals.org/content/ifora)
- [Annual Reviews — Editorial Policies](https://www.annualreviews.org/page/authors/editorial-policies)
- [ICMJE Recommendations](https://www.icmje.org/recommendations/)

### Meta-Research on Review Quality
- [Lee et al. (2006) — Predictors of publication at major biomedical journals](https://www.mja.com.au/journal/2006/184/12/predictors-publication-characteristics-submitted-manuscripts-associated)
- [Why review papers get rejected — IJPDLM editorial (2025)](https://www.emerald.com/ijpdlm/article/55/11/163/1271435/Why-review-papers-get-rejected-common-pitfalls-and)
- [Content analysis of rejection reports — PMC (2022)](https://pmc.ncbi.nlm.nih.gov/articles/PMC9022928/)
- [Scoping review of peer review guides — PLOS ONE (2021)](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0251440)

### Writing Quality Guidance
- [Ten Rules for Writing a Literature Review — Pautasso (2013)](https://pmc.ncbi.nlm.nih.gov/articles/PMC3715443/)
- [Writing a review article: common mistakes — Daldrup-Link (2018)](https://pmc.ncbi.nlm.nih.gov/articles/PMC5865272/)
- [Critical analysis vs summarization — Enago](https://www.read.enago.com/blog/critical-analysis-vs-summarization-the-key-differences-in-a-literature-review/)
- [Literature review as research methodology — Snyder (2019)](https://www.sciencedirect.com/science/article/pii/S0148296319304564)

### AI Detection
- [SAGE — AI detection red flags for peer reviewers (2025)](https://www.sagepub.com/explore-our-content/blogs/posts/sage-perspectives/2025/06/11/ai-detection-for-peer-reviewers-look-out-for-red-flags)
- [Detecting AI-Generated Content in Academic Peer Reviews (arXiv, 2026)](https://arxiv.org/html/2602.00319)
- [Stop DDoS Attacking the Research Community with AI-Generated Survey Papers (arXiv, 2025)](https://arxiv.org/html/2510.09686v1)

### Peer Review Process
- [Guide to Effective Peer Review — PMC (2025)](https://pmc.ncbi.nlm.nih.gov/articles/PMC12658579/)
- [Reviewer comment examples — Master Academia](https://master-academia.com/reviewer-comments-examples-overview/)
- [How to Write a Peer Review — PLOS](https://plos.org/resource/how-to-write-a-peer-review/)
- [Desk rejection reasons — Taylor & Francis](https://authorservices.taylorandfrancis.com/blog/get-published/5-reasons-for-desk-rejection-and-how-to-avoid-them/)
- [Paper rejection common reasons — Elsevier](https://scientific-publishing.webshop.elsevier.com/publication-process/paper-rejection-common-reasons/)
