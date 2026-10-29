# DR Quality Regression Investigation (2026-05-12)

> **Session**: `1e1cc1c8-f876-4fbe-a582-b7a95d9bd30f` — 包含完整的 E2E 测试执行 + 5 分钟 cron 监控 + 根因分析讨论。

> **2026-10-29 状态核对**：本文 Bug 5（Evaluator corpus 阈值）已由后续机制替代，移出搁置清单。`02bcbfc` 已删除 `subQuestions × 5` 的总库数量规则；当前 Evaluator 按固定评估维度覆盖情况与 blocking source gaps 判断充分性，Orchestrator 同时检查累计阻塞缺口。本文建议的 `×12` 不再单独实施。`docs/research/2026-10-24-dr-citation-breadth-review.md` §8 已将旧问题判为过期；§9.1 的引文扩展候选消化仍独立追踪。下文保留当时的诊断与建议，本次不改其他问题的状态。

## Background

2026-05-12 E2E test (`test-dr-e2e.ts`, default CRISPR question) produced 27 unique references — down from 60-84 in recent runs using the same topic. This investigation traces the root causes across the full pipeline, correlating code changes with observable outcomes across 13 historical DR runs.

## Historical Data

### Run Metrics Timeline

| Date | Words | Refs | Sections | Library | Cited | Coverage | Cost | Time | Handoff Leaks | Empty Sections | Dup Cites |
|------|-------|------|----------|---------|-------|----------|------|------|---------------|----------------|-----------|
| 04-27-06 | 7,706 | 33 | 10 | 33 | 33 | 100% | $0.39 | 28m | 0 | 0 | 0 |
| 04-27-10 | 11,360 | 50 | 14 | 50 | 50 | 100% | $1.26 | 33m | 0 | 0 | 0 |
| 04-28-10 | 10,744 | 41 | 17 | 158 | 41 | 26% | $0.66 | 58m | 0 | 0 | 0 |
| 04-28-17 | 6,289 | 38 | 13 | 283 | 38 | 13% | $0.73 | 41m | 6 | 0 | 9 |
| **04-29-04** | **12,482** | **69** | **12** | **301** | **69** | **23%** | **$0.85** | **44m** | **0** | **0** | **12** |
| 04-29-06 | 11,168 | 47 | 11 | 251 | 47 | 19% | $0.90 | 47m | 0 | 0 | 12 |
| 04-29-09 | 11,839 | 58 | 12 | 251 | 58 | 23% | $0.90 | 42m | 1 | 0 | 11 |
| 04-29-15 | 15,724 | 69 | 13 | 323 | 69 | 21% | $0.89 | 51m | 0 | 0 | 16 |
| **04-30-16** | **12,284** | **67** | **12** | **138** | **67** | **49%** | **$1.12** | **38m** | **0** | **0** | **20** |
| **05-07-07** | **16,377** | **66** | **11** | **155** | **66** | **43%** | **$7.34** | **78m** | **0** | **0** | **13** |
| 05-07-13 | 5,206 | 41 | 13 | 142 | 41 | 29% | $14.78 | 86m | 6 | 1 | 5 |
| **05-08-17** | **23,544** | **84** | **12** | **182** | **84** | **46%** | **$19.61** | **68m** | **0** | **0** | **5** |
| **05-12-11** | **12,966** | **27** | **12** | **48** | **27** | **56%** | **$14.77** | **88m** | **2** | **1** | **3** |

Bold rows = key comparison points.

### Citation Concentration Trend

| Run | Total Refs | Total Citations | Top 5 Concentration | Top 1 Citations |
|-----|-----------|----------------|---------------------|-----------------|
| 04-29-04 | 69 | 277 | 20% | [49]=13 |
| 05-08-17 | 84 | 464 | 23% | [25]=37 |
| **05-12-11** | **27** | **181** | **40%** | **[19]=29** |

05-12 has double the concentration ratio. Stigzelius 2025 ([19]) alone accounts for 29/181 = 16% of all citations.

### Ingest Pipeline Comparison

| Run | Candidates Requested | Successfully Ingested | Success Rate | Library Size |
|-----|---------------------|----------------------|-------------|-------------|
| 04-29-04 | 188 | 48 | 26% | 301 |
| 04-30-16 | 118 | 26 | 22% | 138 |
| 05-07-07 | 113 | 28 | 25% | 155 |
| 05-07-13 | 79 | 46 | 58% | 142 |
| 05-08-17 | 159 | 31 | 19% | 182 |
| **05-12-11** | **79** | **45** | **57%** | **48** |

Key observations:
1. **Candidates requested dropped by half** (159→79) between 05-08 and 05-12
2. **Ingest success rate doubled** (19%→57%) — but this is misleading; the agents are requesting fewer, more selective candidates
3. **Library size decoupled from ingest count**: 05-08 had 31 ingested but 182 in library (metadata-only papers from search); 05-12 had 45 ingested but only 48 in library. The gap closed because `acb0c73` (auto-generate library ID) or `5517a3b` (library-as-tag) may have changed how metadata-only papers are counted.

## Code Changes Between Key Runs

### Phase 1: Writer Pipeline v1 → v2 (04-28 to 04-30)

| Commit | Date | Change |
|--------|------|--------|
| `62df0f2` | 04-28 | Writer Pipeline redesign — sequential writing + independent reviewer |
| `220dce4` | 04-30 | Writer Pipeline v2 — handoff isolation + revision agent loop |

**Impact**: Writer Pipeline v2 introduced handoff notes between sections. The handoff mechanism is the source of the handoff-leak bug (see §Bug Analysis). The 04-28-17 run was the first with handoff leaks (6), confirming the bug was introduced with `62df0f2`.

### Phase 2: Library-as-Tag + metadata changes (04-30 to 05-01)

| Commit | Date | Change |
|--------|------|--------|
| `5517a3b` | 04-30 | library-as-tag data model refactor |
| `d9f0c52` | 05-01 | batchGetPaperMetadata removes library filter |
| `eec31fa` | 05-01 | clarify tool descriptions — candidateId vs paperId |
| `a13b5e6` | 04-30 | unify OCR/HTML post-processing + chunk-based read_paper |

**Impact**: Library-as-tag changed how papers are counted. Before: all found papers (metadata-only + full-text) counted in library. After: possibly only ingested papers. This explains the library size drop from 301→138→48 trend.

### Phase 3: Prompt strengthening + cost explosion (05-07 to 05-09)

| Commit | Date | Change |
|--------|------|--------|
| `bda88df` | 05-09 | evidenceRegistry shared across all phases + strip hallucinated citations |
| `cbc2be3` | 05-09 | extract all DR inline prompts to Prompts.ts |
| `ec8143d` | 05-09 | strengthen DR prompts (outline, coordinator, researcher, writer R14) |
| `7a0848e` | 05-09 | strengthen DR writer anti-AI-telltale rules |

**Impact**: These commits moved prompts to Prompts.ts and added anti-AI-telltale rules (R14). The 05-07-07 run was the first to use DeepSeek with section-by-section writing, costing $7.34 (7x previous). The 05-07-13 run introduced section writers and saw the first empty section bug + handoff leaks (6), costing $14.78.

### Phase 4: The critical commit — citation discipline + researcher selectivity (05-12)

| Commit | Date | Change |
|--------|------|--------|
| `7dbb7c2` | 05-12 | **writing quality rules — citation discipline, diversity checks, evidence scoping** |
| `eb51eca` | 05-12 | ingest_papers silent failure fix |
| `318efcd` | 05-12 | search_online query dispatch fix |

**`7dbb7c2` made 5 changes that directly impact citation count:**

1. **R15 citation discipline**: "Each [ctx-xxx] should appear AT MOST ONCE in the entire report" — forces writers to use different chunks from the same paper rather than finding different papers. 89 unique ctx → 27 unique papers.
2. **Researcher target**: "≥5 papers" → "≥8 papers from ≥4 independent research groups" — made agents more selective, reducing candidate requests from ~150 to 79.
3. **Sub-question differentiation**: "draw from DIFFERENT literature pools" — good intent but may have reduced topic overlap that previously led to more diverse papers across agents.
4. **Evaluator corpus threshold**: "Total unique papers should be ≥ (number of sub-questions × 5) = 30" — 48 > 30, so evaluator said `sufficient: true` with no gaps. Threshold too low.
5. **Reviewer citation concentration check**: "Any [ctx-xxx] appearing 2+ times = MAJOR" — reviewer correctly flagged this but revision failed (structure mismatch), so the fix was never applied.

## Bug Analysis

### Bug 1: Handoff Notes Leak Into Final Report

**Root cause**: `writeSectionWithAgentLoop()` (Writer.ts:346-359) extracts section text by finding the longest assistant message containing `## `. If the prose step outputs BOTH the section content AND a handoff note (starting with `## Handoff Note:`), the handoff is included in `sectionText` because it also contains `## `.

**Evidence**: Intermittent — depends on whether the model outputs the handoff in the same message as prose. Affected runs: 04-28-17 (6 leaks), 04-29-09 (1), 05-07-13 (6), 05-12-11 (2).

**Fix**: After extracting `sectionText`, strip content starting from any `## Handoff` heading. Alternative: in `assembleReport`, strip `## Handoff*` sections.

### Bug 2: Empty Section Survives Into Final Report

**Root cause**: When one section writer produces no prose (rare edge case — model outputs only tool calls or the prose is <500 chars and gets filtered), the section is pushed as `{ title: "...", text: "" }`. The revision agent is then asked to fill it, but if revision has a structure mismatch (produces 8 sections instead of 10), the entire revision is discarded and the empty section remains.

**Evidence**: 05-07-13 (1 empty section), 05-12-11 (1 empty "Deep Analysis: Endosomal Escape").

**Fix chain**:
1. After section writing loop, detect empty sections and either retry or merge with adjacent section.
2. Revision fallback should be per-section, not all-or-nothing. If revision produces N-2 sections, match by title and apply section-by-section.

### Bug 3: Duplicate Citation Tags `[N][N]`

**Root cause**: `assembleReport()` remaps `[ctx-xxx]` → `[N]` independently for each occurrence. When two adjacent `[ctx-xxx]` tags map to the same paper (because they're different chunks from the same paper), the output becomes `[N][N]`. The code doesn't merge adjacent duplicates.

**Evidence**: Present in every run since Writer Pipeline v2. Count decreased from 12-20 (pre-R15) to 3-5 (post-R15) because R15 reduced same-paper multi-chunk citations.

**Fix**: In `remapCitations()`, post-process the result to merge adjacent identical citation numbers: `[N][N]` → `[N]`.

### Bug 4: Revision Structure Mismatch (Systemic)

**Root cause**: `runTargetedRevision()` (Writer.ts:651-663) counts `## ` headings in the revision output. If the count doesn't match the original section count, the entire revision is discarded. The revision agent frequently produces fewer sections (it may merge sections or omit some during rewrite). In 05-12, it produced 8 sections instead of 10.

**Evidence**: The 05-12 revision was discarded despite having correctly populated the empty "Endosomal Escape" section and fixing citation concentration — all improvements lost.

**Impact**: This is the highest-impact bug. The reviewer identified 1 CRITICAL issue (empty section) and the revision agent fixed it, but the fix was thrown away. The fallback is all-or-nothing: either every section matches or the entire revision is rejected.

**Fix**: Match revised sections to original sections by title similarity (fuzzy matching or Levenshtein), not by count. Apply matched sections and keep originals for unmatched ones.

### Bug 5: Evaluator Corpus Threshold Too Low

**当前状态（2026-10-29）：已由覆盖维度与阻塞缺口机制替代，已结案；以下为历史诊断。**

**Root cause**: Evaluator checks `totalPapers ≥ subQuestions × 5 = 30`. With 48 papers, it passes. But historical runs with the same topic produced 138-323 papers and cited 47-84.

**Threshold comparison**:
- Current: `subQuestions × 5 = 30` → 48 passes
- Needed: `subQuestions × 12 = 72` → 48 would fail → triggers Round 2
- Historical average for this topic: ~200 papers

**Fix**: Raise threshold to `subQuestions × 12` and log the specific counts that informed the evaluator's sufficiency decision.

### Bug 6: R15 "Each ctx Once" Incentivizes Same-Paper Chunk Hopping

**Root cause**: R15 says "Each [ctx-xxx] should appear AT MOST ONCE in the entire report." The intent was to increase citation diversity. The actual effect: writers find a DIFFERENT chunk from the SAME paper instead of finding a different paper. Result: 89 unique ctx → 27 unique papers (3.3 chunks/paper average).

**Evidence**: 05-12 top 5 citation concentration = 40% (vs 20-23% historical). Stigzelius 2025 is cited via 29 different chunks across the report.

**Fix**: Change R15 to "Each [ctx-xxx] should appear at most once AND prefer citing papers not yet cited in the report. If a paper has already been cited in an earlier section, search for an alternative paper that supports the same claim."

## Summary of Root Causes

The 27-ref regression has three independent causes:

1. **Library too small (48 vs 138-323)** — caused by `7dbb7c2` making researchers more selective (≥8 from ≥4 independent groups → fewer candidates requested) + evaluator threshold too low to trigger Round 2.

2. **Citation concentration (40% in top 5)** — caused by R15 "each ctx once" making writers hop between chunks of the same paper rather than finding new papers. 89 unique chunks → only 27 unique papers.

3. **Revision discarded (structure mismatch)** — the reviewer correctly identified the empty section and citation over-reliance as problems, the revision agent fixed them, but the all-or-nothing section count check threw away the fix.

Secondary structural bugs (handoff leaks, duplicate tags, empty sections) have been present since Writer Pipeline v2 (04-28) and are not new to this run.

## Recommended Fix Priority

| Priority | Issue | Estimated Effort | Impact |
|----------|-------|-----------------|--------|
| P0 | Revision: per-section matching instead of count-based all-or-nothing | ~30 lines | Directly recovers revision fixes; prevents future empty sections |
| P0 | Evaluator: raise corpus threshold to `subQuestions × 12` | ~2 lines | Triggers Round 2 when library is small |
| P1 | R15: add "prefer uncited papers" directive | ~5 lines in Prompts.ts | Increases paper diversity |
| P1 | Handoff note strip in assembleReport | ~3 lines | Eliminates handoff leaks in every future run |
| P2 | Duplicate citation merge `[N][N]` → `[N]` | ~5 lines | Cosmetic but affects every run |
| P2 | Empty section detection + retry after writing loop | ~20 lines | Prevents empty sections before revision |
