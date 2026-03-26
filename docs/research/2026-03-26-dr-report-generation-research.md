# Deep Research Report Generation: Techniques from Industry & Academia

**Date:** 2026-03-26
**Purpose:** Actionable techniques for improving CiteMine's DR report generator
**Status:** Research complete, ready for implementation planning

---

## Executive Summary

Our current Writer is a **two-phase monolithic generator**: Phase 1 gathers evidence via tool-calling, Phase 2 does a single streaming LLM call to produce the entire report. This is the simplest possible approach and has known limitations:

1. Quality degrades in later sections (context rot + attention dilution)
2. No guarantee all collected evidence is used
3. No structural awareness between sections
4. No comparative tables unless the LLM spontaneously generates them
5. No review/refinement pass

The research below identifies **7 concrete techniques** that top systems use, ranked by impact-to-effort ratio for our architecture.

---

## 1. Plan-Based Section-by-Section Generation (Highest Impact)

### What the research shows

**LongEval (arXiv:2502.19103)** compared plan-based vs direct generation quantitatively:
- Direct generation overall score: **60** / Plan-based: **82** (37% improvement)
- Length adherence: Direct **21** / Plan-based **98**
- Quality degradation beyond 1K words is severe in direct mode; plan-based maintains consistency

**LongWriter/AgentWrite (arXiv:2408.07055, ICLR 2025)** demonstrated that **serial section writing** (where each section receives all previously generated sections as context) produces "far superior" coherence and quality compared to parallel section writing. The key insight: sections must be written sequentially, not in parallel, to maintain narrative flow.

**RaPID (arXiv:2503.00751, ACL 2025 Findings)** goes further with a **topological dependency graph** for sections. Instead of strict linear ordering, it computes which sections depend on which others, enabling partial parallelism where safe. Compared to STORM:
- Factuality F1@300: +6.82 points
- Outline F1: +12.33 points
- 22% faster generation
- 67.5% human preference rate

### Technique for CiteMine

Replace our monolithic Phase 2 with:

```
1. OUTLINE: LLM generates structured outline with section titles + content descriptions + estimated word counts
2. EVIDENCE MAP: For each section, run search_library to pre-assign evidence chunks to sections
3. SERIAL WRITE: Generate sections one-by-one, each receiving:
   - The outline (global structure awareness)
   - Previously written sections (narrative continuity)
   - Pre-assigned evidence for this section (grounding)
   - Citation metadata from get_paper_details
4. ASSEMBLE: Concatenate + generate ToC + write abstract last (after body exists)
```

Critical insight from LongWriter: **serial, not parallel**. LangChain's Open Deep Research also concluded this after failed experiments with parallel section writing: "Multi-agents are hard to coordinate, and can perform poorly if writing sections of the report in parallel."

---

## 2. Interleaved Drafting and Deepening (AgentCPM-Report)

### What the research shows

**AgentCPM-Report (arXiv:2602.06540)** introduces the **WARP framework** (Write-Analyze-Refine-Plan) which fundamentally challenges the traditional plan-then-write paradigm. Key insight: **the outline should evolve during writing, not be frozen before writing**.

Architecture:
- Start with a sparse outline (just section titles + brief intents)
- For each section: formulate context-aware search query -> retrieve -> write
- After writing, analyze the emerging report for logical gaps
- If a section lacks depth, decompose it into sub-sections and re-enter the drafting cycle
- Cap at 12 expansion steps, 3 hierarchy levels

Results (DeepResearch Bench, 100 PhD-level tasks):
- **8B parameter model** outperforms Gemini-2.5-Pro on Insight (52.64 vs 49.45) and Comprehensiveness (50.54 vs 49.51)
- This is remarkable because it shows architecture matters more than model size for report quality

Citation handling: LaTeX-style `\cite{bibkey}` with F1 scoring. Hallucinated citations trigger zero reward during training.

### Relevance to CiteMine

Our Writer already does Phase 1 (evidence gathering) + Phase 2 (monolithic write). The WARP approach suggests interleaving these: write a section, discover you need more evidence for a specific claim, retrieve it, then continue. This is more natural but harder to implement with streaming.

**Practical adaptation:** Rather than full WARP, we can implement a simpler "outline refinement" step: after the initial evidence gathering, let the LLM refine the outline based on what evidence actually exists, then write sections against the refined outline.

---

## 3. Redundancy Prevention via Section Context Tracking (GPT-Researcher)

### What the research shows

**GPT-Researcher** (`detailed_report.py`) implements an explicit redundancy prevention mechanism:

```python
# Track all written sections globally
self.global_written_sections = []

# For each new subtopic:
# 1. Generate draft section titles
draft_section_titles = await get_draft_section_titles(current_subtopic)

# 2. Find similar content already written
relevant_contents = await get_similar_written_contents_by_draft_section_titles(
    current_subtopic, draft_section_titles, self.global_written_sections
)

# 3. Write with awareness of existing content
report = await write_report(
    existing_headers=self.existing_headers,
    relevant_contents=relevant_contents
)

# 4. Extract and store written sections
self.global_written_sections.extend(extract_sections(subtopic_report))
```

This ensures each section knows what has already been covered, preventing the common failure mode where sections repeat the same evidence.

### Technique for CiteMine

When generating section N, include in the prompt:
- The outline with checkmarks for completed sections
- A brief summary of each completed section (not the full text, to save tokens)
- Explicit instruction: "The following topics have already been covered: [list]. Do not repeat them."

---

## 4. Citation-Grounded Generation Techniques

### What the research shows

**LiRA (arXiv:2510.05138)** found that using **full article titles as semantic anchors** during generation (instead of abstract numbered citations) dramatically improves citation accuracy:
- Citation Quality F1: LiRA **0.76** vs AutoSurvey **0.63** vs direct prompting **0.14**

Their approach: agents cite sources by their full title during generation, then post-processing converts titles to numbered references. This works because titles are semantically meaningful to the LLM, while `[1]` or `[ctx-42]` are arbitrary tokens.

**ReClaim (arXiv:2407.01796, NAACL 2025 Findings)** proposes **interleaved reference-claim generation**: the model alternates between selecting a reference and generating a claim grounded in it. Achieves 90% citation accuracy and reduces citation length by 22%.

**Step-DeepResearch (arXiv:2512.20491)** uses **Reference-Preserving Summarization** during context compression: when compressing research notes, all original links and citation markers are strictly preserved, preventing citation loss during context management.

### Technique for CiteMine

Our current approach uses `[ctx-N]` where N is the chunk objectId. This is semantically opaque to the LLM. Better approach:

**Option A (LiRA-style):** During writing, instruct the LLM to cite using `[Author Year; Journal]` format (e.g., `[Smith 2024; Nature]`). Post-process to convert to proper numbered references. The LLM has much better grounding when citing by meaningful identifiers.

**Option B (Evidence blocks):** Before each section, provide evidence in a structured format:
```
[E1] Smith et al. (2024), Nature Medicine, IF=87.2
Finding: GLP-1 RAs reduced MACE by 14% (HR 0.86, 95% CI 0.79-0.94)
Source: ctx-42, p.7

[E2] Jones et al. (2023), JAMA, IF=63.1
Finding: No significant difference in all-cause mortality (HR 0.97, p=0.34)
Source: ctx-108, p.12
```

The LLM cites `[E1]`, `[E2]` which are short but semantically loaded. Post-processing maps back to `[ctx-N]`.

---

## 5. Evidence Coverage Assurance

### What the research shows

**Long2RAG** uses **key-point recall metrics** to measure whether retrieved evidence is actually incorporated into the report. **ExPerT** measures "layout-specific completeness."

**Egnyte's DR architecture** uses **thematic analysis across all research agent outputs** to identify "emergent, overarching themes" that become report sections. This means the outline is derived from the evidence, not imposed top-down.

**AgentCPM-Report** conditions each search query on the "accumulating narrative," ensuring retrieval queries evolve with the report content rather than being predetermined.

### Technique for CiteMine

Add an **evidence allocation step** between outline generation and section writing:

```
1. Generate outline
2. For each evidence chunk in the library, assign it to the most relevant section (via embedding similarity or LLM classification)
3. Flag sections with <2 evidence chunks as "thin"
4. Flag evidence chunks not assigned to any section as "unused"
5. Adjust outline: merge thin sections, add sections for unused evidence clusters
6. Write sections with their pre-assigned evidence
7. Post-write audit: check each evidence chunk was cited at least once
```

The post-write audit is cheap (string matching for citation markers) and can flag if the Writer dropped evidence.

---

## 6. Multi-Pass Refinement

### What the research shows

**LiRA's 4-agent pipeline:**
1. Outline Drafter: generates outline with ~8 sections
2. Subsection Writer: writes each section in parallel (with FAISS retrieval for relevant evidence per section)
3. Editor: refines full draft for presentation (detects abrupt endings, continues generation)
4. Reviewer: evaluates against systematic review guidelines, triggers regeneration up to 3 rounds

Key insight: **abstract, conclusion, and article title are written AFTER the body** to avoid premature top-down commitment.

**Microsoft's Enterprise DR** has a similar pattern:
- Report Writer: drafts initial report
- Reflection Critic: reviews and provides feedback
- Citation Agent: manages references separately

**LongDPO (arXiv:2502.02095)** uses a **global memory pool** for consistency checking during generation, plus critique-augmented supervision at each step.

### Technique for CiteMine

A practical 3-pass approach:

```
Pass 1 (Draft): Section-by-section generation with evidence
Pass 2 (Review): LLM reviews the full draft for:
  - Missing evidence (check against evidence allocation)
  - Logical gaps between sections
  - Unsupported claims
  - Missing comparative tables where data permits
  - Inconsistencies
Pass 3 (Polish): Address review feedback + write abstract + finalize references
```

Pass 2 can use a cheaper/faster model (e.g., gpt-4.1-mini) since it is analytical, not generative. Pass 3 uses the main model but with a focused prompt (only the issues identified in Pass 2).

---

## 7. Comparative Table Generation

### What the research shows

Research on table formats shows **Markdown tables** are the most effective format for LLM generation and understanding (Markdown-KV achieved 60.7% accuracy, 16 points ahead of CSV).

No system has a dedicated table generation mechanism. Tables appear when:
- The prompt explicitly requests them
- The evidence naturally forms comparative data (methods, results across studies)

### Technique for CiteMine

Add explicit table generation instructions to the section writing prompt:

```
## Tables
When a section compares 3+ studies on the same metric, generate a Markdown comparison table.
Required columns: Study (Author, Year), Sample Size, Key Finding, Effect Size, Journal Quality.

Example:
| Study | N | MACE Reduction | HR (95% CI) | Journal |
|-------|---|----------------|-------------|---------|
| LEADER (2016) | 9,340 | 13% | 0.87 (0.78-0.97) | NEJM (Q1) |
| SUSTAIN-6 (2016) | 3,297 | 26% | 0.74 (0.58-0.95) | NEJM (Q1) |
```

The key is providing a concrete example in the prompt. LLMs generate tables reliably when given format examples.

---

## Comparison of Writing Architectures Across Systems

| System | Writing Approach | Sections | Refinement | Citation Method | Report Length |
|--------|-----------------|----------|------------|-----------------|--------------|
| **OpenAI DR** | End-to-end RL model | Unknown (black box) | Internal reasoning | Inline URL links | 5-15 pages |
| **Gemini DR** | Gemini 3 Pro + multi-step RL | Plan→sections | Unknown | Inline citations | Variable |
| **GPT-Researcher** | Section-by-section with redundancy tracking | Sequential per subtopic | No refinement pass | URL references at end | 5-6 pages |
| **LangChain ODR** | One-shot final report from research brief | Single monolithic pass | No refinement | Numbered inline [1] | Variable |
| **Egnyte DR** | Parallel section writing (divide-and-conquer) | Parallel per theme | No review loop | From researcher findings | Variable |
| **Microsoft DR** | Draft → Reflection Critic → Citation Agent | Unknown | Critique + feedback loop | Managed by Citation Agent | Variable |
| **STORM (Stanford)** | Outline → section generation | Per outline section | No refinement | Inline citations (84% recall) | Wikipedia-length |
| **RaPID (ACL 2025)** | DAG-ordered section generation | Topological order | Iterative outline refinement | Inline [N] from search results | Wikipedia-length |
| **AgentCPM-Report** | Interleaved draft + deepen (WARP) | Dynamic expansion | Recursive deepening | LaTeX \cite{} | DR Bench level |
| **LiRA** | Parallel subsection → Editor → Reviewer | Parallel + edit pass | Up to 3 review rounds | Full title → numbered post-proc | Literature review |
| **Step-DeepResearch** | ReAct loop with patch-based editing | Iterative | Checklist judger reward | \cite{} with link preservation | 61.4% rubric compliance |
| **CiteMine (current)** | Tool-calling evidence gather → monolithic stream | Single pass | None | [ctx-N] objectId | 3K-8K words |

---

## Recommended Implementation Priority

### P0: Plan-Based Section-by-Section Writing
**Impact:** Highest. Directly addresses quality degradation in later sections.
**Effort:** Medium. Requires restructuring Writer.ts but reuses existing tool infrastructure.
**Evidence:** LongEval shows 37% quality improvement. LongWriter (ICLR 2025) confirms serial > parallel.

Implementation:
1. Phase 1 (existing): Tool-calling evidence gathering
2. **New** Phase 1.5: Generate outline with section descriptions + evidence allocation
3. Phase 2 (restructured): Serial section-by-section generation, each section receiving outline + prior sections + assigned evidence
4. Phase 3 (new): Write abstract + assemble + generate ToC

### P1: Evidence Allocation + Coverage Audit
**Impact:** High. Ensures all collected evidence is actually used in the report.
**Effort:** Low. Mostly prompt engineering + simple post-processing.

Implementation:
1. After outline generation, use embedding similarity to assign evidence chunks to sections
2. Include assigned evidence blocks in each section's writing prompt
3. Post-write string search for citation markers to audit coverage

### P2: Semantic Citation Anchors
**Impact:** Medium-High. Improves citation accuracy significantly (LiRA: 0.76 vs 0.14 for direct prompting).
**Effort:** Low. Prompt change + post-processing.

Implementation:
1. Format evidence as `[E1] Author (Year), Journal: Finding...` blocks
2. LLM cites `[E1]` during generation
3. Post-process to convert `[E1]` → `[ctx-N]` and build reference list

### P3: Review Pass
**Impact:** Medium. Catches errors and gaps.
**Effort:** Low-Medium. One additional LLM call.

Implementation:
1. After full draft, send to reviewer LLM (can be cheaper model)
2. Reviewer checks: evidence coverage, logical flow, missing tables, inconsistencies
3. If issues found, apply targeted edits (not full rewrite)

### P4: Explicit Table Generation
**Impact:** Low-Medium. Improves report usefulness but not correctness.
**Effort:** Very low. Prompt addition only.

Implementation:
1. Add table generation instructions + example to section writing prompt
2. Include in outline: flag sections where comparative tables are expected

---

## Key Takeaways

1. **Plan-based section-by-section generation is the single highest-impact technique.** Every top system uses some form of it. Our monolithic generation is the main bottleneck.

2. **Serial, not parallel section writing.** Both LongWriter (ICLR 2025) and LangChain confirmed this empirically. The coherence benefit of previous-section-as-context outweighs the latency cost.

3. **Write the abstract LAST.** LiRA found this prevents "premature top-down commitment." The abstract should summarize what was actually written, not what was planned.

4. **Semantic citation anchors dramatically improve grounding.** `[Author Year; Journal]` >> `[ctx-42]` for the LLM's ability to cite correctly.

5. **Evidence allocation before writing ensures coverage.** Pre-assign evidence to sections, then audit after writing.

6. **The outline should be a living document.** AgentCPM-Report's WARP framework shows that dynamic outline refinement during writing outperforms frozen outlines, but even a simple "refine outline based on available evidence" step helps.

7. **A review pass is cheap and effective.** Microsoft, LiRA, and Step-DeepResearch all use some form of post-generation review. Even a single critique pass catches significant issues.

---

## Sources

### Commercial Systems
- [OpenAI Deep Research](https://openai.com/index/introducing-deep-research/) — Official announcement
- [PromptLayer: How Deep Research Works](https://blog.promptlayer.com/how-deep-research-works/) — Technical analysis
- [OpenAI API Deep Research Cookbook](https://developers.openai.com/cookbook/examples/deep_research_api/)
- [Gemini Deep Research API](https://ai.google.dev/gemini-api/docs/deep-research)
- [Google Developers Blog: Build with Gemini Deep Research](https://blog.google/technology/developers/deep-research-agent-gemini-api/)

### Open Source Systems
- [GPT-Researcher](https://github.com/assafelovic/gpt-researcher) — DetailedReport architecture
- [GPT-Researcher Redundancy Prevention PR #713](https://github.com/assafelovic/gpt-researcher/pull/713)
- [LangChain Open Deep Research](https://github.com/langchain-ai/open_deep_research) — One-shot report writing
- [LangChain Blog: Open Deep Research](https://blog.langchain.com/open-deep-research/)
- [Together AI Open Deep Research](https://www.together.ai/blog/open-deep-research) — Mixture-of-Agents
- [Egnyte: Inside the Architecture of a Deep Research Agent](https://www.egnyte.com/blog/post/inside-the-architecture-of-a-deep-research-agent/)
- [Microsoft: Building Enterprise-Grade Deep Research Agents](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/building-enterprise-grade-deep-research-agents-in-house-architecture-and-impleme/4435256)
- [Stanford STORM](https://github.com/stanford-oval/storm) — Perspective-guided outline generation

### Academic Papers
- **LongEval** (arXiv:2502.19103) — Plan-based vs direct generation quantitative comparison
- **LongWriter/AgentWrite** (arXiv:2408.07055, ICLR 2025) — Serial section writing >> parallel
- **LongDPO** (arXiv:2502.02095) — Global memory pool + critique-augmented stepwise supervision
- **RaPID** (arXiv:2503.00751, ACL 2025 Findings) — DAG-ordered section generation with outline retrieval
- **AgentCPM-Report/WARP** (arXiv:2602.06540) — Interleaved drafting and deepening, 8B model beats Gemini-2.5-Pro
- **STORM** (arXiv:2402.14207, NAACL 2024) — Perspective-guided outline + article generation
- **LiRA** (arXiv:2510.05138) — Full title semantic anchors for citation grounding (CQF1: 0.76)
- **ReClaim** (arXiv:2407.01796, NAACL 2025 Findings) — Interleaved reference-claim generation (90% accuracy)
- **Step-DeepResearch** (arXiv:2512.20491) — Reference-preserving summarization + patch-based editing
- **Deep Research Survey** (arXiv:2508.12752) — Comprehensive survey of autonomous research agents
- **MA-RAG** (arXiv:2505.20096) — Multi-agent RAG: small models + specialized roles > large general models

### Surveys
- [A Comprehensive Survey of Deep Research](https://arxiv.org/abs/2506.12594) (Xu & Peng, 2025)
- [Deep Research: A Survey of Autonomous Research Agents](https://arxiv.org/abs/2508.12752) (Zhang et al., 2025)
- [Deep Research: A Systematic Survey](https://arxiv.org/abs/2512.02038) (Shi et al., 2025)
