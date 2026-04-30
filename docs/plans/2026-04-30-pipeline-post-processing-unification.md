# Pipeline Post-Processing Unification Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate duplicated/inconsistent post-processing logic between OCR and HTML API extraction pipelines by moving shared concerns to the convergence point (`ObjectProjection.ts`).

**Architecture:** Both pipelines produce `ContentRegion[]` that converges at `projectRegions()` in `ObjectProjection.ts`. Chunk splitting, noise filtering, and non-evidence detection should happen ONCE at this convergence point, not separately in each upstream pipeline. Upstream pipelines become pure converters (source format → ContentRegion) with no post-processing responsibility.

**Context:** Discovered during cache-hit-rate analysis (2026-04-30). HTML API pipeline's `convertToContentRegions` lacks the 3000-char split limit and produces chunks up to 30K chars. 4.1% of chunks hold 36.8% of total content. These oversized chunks cause tool result sizes up to 148K tokens, directly impacting DR cache hit rates (dip to 6-28% on those steps).

---

## File Map

| File | Action | Responsibility |
|------|--------|---------------|
| `src/Lib/ObjectProjection.ts` | Modify | Add `splitOversizedRegions()` + short noise filter + caption-aware non-evidence check |
| `src/Lib/ChunkFilter.ts` | Modify | Add Harvard-style reference pattern to `REF_ENTRY_PATTERNS` |
| `src/Providers/OCR/MarkdownToRegions.ts` | Modify | Remove split logic (L177-197) + short noise filter (L200-208); keep OCR-specific boilerplate regex |
| `src/Providers/FullText/types.ts` | Modify | Simplify `convertToContentRegions`: 1:1 section→region mapping, 0-indexed pageNum |
| `src/Providers/FullText/HtmlContentExtractor.ts` | Modify | Fix heading regex: `^#{1,3}` instead of `^#{2,3}` |
| `src/Services/Query/LocalRetrieval.ts` | Modify | Add `fulltextSource` to retrieval result SQL |
| `src/Services/Query/DeepResearch/LlmHelpers.ts` | Modify | Suppress `p.X` for HTML-sourced papers |
| `src/Types/Library.ts` | Modify | Add `fulltextSource` to `RetrieveResult` schema |

---

## Task 1: Unified chunk splitting in ObjectProjection

**Files:**
- Modify: `src/Lib/ObjectProjection.ts:1-8,25-45`
- Modify: `src/Providers/OCR/MarkdownToRegions.ts:14,177-208`
- Modify: `src/Providers/FullText/types.ts:95-155`

The core change: move size-capping logic to the convergence point so ALL regions go through it regardless of source.

- [ ] **Step 1: Add `splitOversizedRegions` to ObjectProjection.ts**

In `src/Lib/ObjectProjection.ts`, add this function before `projectRegions` and add a short-noise filter. Then call both from `projectRegions`:

```ts
import type { ContentRegion } from "@/Types/Retrieval";
import { isNonEvidenceSection, isReferenceContent } from "@/Lib/ChunkFilter";
import { htmlToText, parseHtmlTable } from "@/Lib/HtmlParser";

const MAX_REGION_CHARS = 3000;
const MIN_REGION_CHARS = 20;

/** Split oversized text regions at paragraph boundaries, fallback to line boundaries. */
function splitOversizedRegions(regions: ContentRegion[]): ContentRegion[] {
  const result: ContentRegion[] = [];
  for (const r of regions) {
    if (r.type !== "text" || r.content.length <= MAX_REGION_CHARS) {
      result.push(r);
      continue;
    }
    const chunks = splitAtBoundaries(r.content, MAX_REGION_CHARS);
    for (const chunk of chunks) {
      result.push({ ...r, content: chunk });
    }
  }
  return result;
}

/** Greedy split: try \n\n boundaries first, fallback to \n if a single "paragraph" exceeds max. */
function splitAtBoundaries(text: string, max: number): string[] {
  const paragraphs = text.split(/\n\n+/);
  const result: string[] = [];
  let buf = "";
  for (const para of paragraphs) {
    if (para.length > max && buf.length === 0) {
      // Single paragraph exceeds max — fallback to line-level split
      const lines = para.split("\n");
      let lineBuf = "";
      for (const line of lines) {
        if (lineBuf.length > 0 && lineBuf.length + line.length + 1 > max) {
          result.push(lineBuf.trim());
          lineBuf = line;
        } else {
          lineBuf += (lineBuf.length > 0 ? "\n" : "") + line;
        }
      }
      if (lineBuf.trim().length > 0) result.push(lineBuf.trim());
      continue;
    }
    if (buf.length > 0 && buf.length + para.length + 2 > max) {
      result.push(buf.trim());
      buf = para;
    } else {
      buf += (buf.length > 0 ? "\n\n" : "") + para;
    }
  }
  if (buf.trim().length > 0) result.push(buf.trim());
  return result;
}

/** Filter regions that are too short to be useful (panel labels, page numbers, etc.) */
function filterNoise(regions: ContentRegion[]): ContentRegion[] {
  return regions.filter((r) => {
    if (r.type !== "text") return true;
    return r.content.replace(/\s/g, "").length >= MIN_REGION_CHARS;
  });
}
```

Then modify `projectRegions` to apply both before generating views:

```ts
export function projectRegions(regions: ContentRegion[], title?: string): ProjectedObject[] {
  const processed = filterNoise(splitOversizedRegions(regions));
  return processed.map((r) => projectSingleRegion(r, title));
}
```

- [ ] **Step 2: Remove split logic from MarkdownToRegions.ts**

In `src/Providers/OCR/MarkdownToRegions.ts`:

1. Delete `const MAX_REGION_CHARS = 3000;` (line 14)
2. Replace the split loop (lines 177-197) with a passthrough — just return `regions` directly
3. Keep the boilerplate filter (lines 199-226) — it's OCR-specific (checks `pageNum <= 1` for publisher boilerplate which only applies to PDF first pages)
4. Delete the short noise filter (`text.replace(/\s/g, "").length < 20` at line 204) — moved to ObjectProjection

The result section (lines 177 onwards) becomes:

```ts
  // Filter boilerplate + noise from online provider output
  return regions.filter((r) => {
    if (r.type !== "text") return true;
    const text = r.content.trim();
    // Publisher boilerplate (first 2 pages only — OCR/PDF specific)
    if (r.pageNum <= 1 && text.length < 200 && BOILERPLATE_RE.some((p) => p.test(text))) return false;
    return true;
  });
```

- [ ] **Step 3: Simplify convertToContentRegions in types.ts**

In `src/Providers/FullText/types.ts`, replace the split logic (lines 112-138) with 1:1 section→region mapping. Also switch to 0-indexed pageNum:

```ts
export function convertToContentRegions(extracted: ExtractedFullText): ContentRegion[] {
  const regions: ContentRegion[] = [];
  let pageNum = 0;

  if (extracted.abstract.length > 0) {
    regions.push({
      type: "text",
      pageNum: pageNum++,
      content: extracted.abstract,
      caption: "Abstract",
      imagePath: null,
      bbox: ZERO_BBOX,
      layoutLabel: "Text",
      lines: [],
    });
  }

  for (const section of extracted.sections) {
    regions.push({
      type: "text",
      pageNum: pageNum++,
      content: section.text,
      caption: section.heading,
      imagePath: null,
      bbox: ZERO_BBOX,
      layoutLabel: "Text",
      lines: [],
    });
  }

  for (const figure of extracted.figures) {
    regions.push({
      type: inferFigureType(figure.caption),
      pageNum: pageNum++,
      content: figure.caption,
      caption: figure.caption,
      imagePath: figure.localPath ?? null,
      bbox: ZERO_BBOX,
      layoutLabel: "Picture",
      lines: [],
    });
  }

  return regions;
}
```

No per-section split logic — `splitOversizedRegions` in ObjectProjection handles it.

- [ ] **Step 4: Verify with tsc**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 5: Commit**

```bash
git add src/Lib/ObjectProjection.ts src/Providers/OCR/MarkdownToRegions.ts src/Providers/FullText/types.ts
git commit -m "refactor: unify chunk splitting at ObjectProjection convergence point"
```

---

## Task 2: Fix non-evidence filtering (caption check + Harvard pattern)

**Files:**
- Modify: `src/Lib/ObjectProjection.ts:35-37`
- Modify: `src/Lib/ChunkFilter.ts:56-58,86-132`

Two bugs: (1) `isNonEvidenceSection` only checks `region.content`, not `region.caption`; (2) Harvard-style references (`- Author (year) Title. Journal`) don't match any `REF_ENTRY_PATTERNS`.

- [ ] **Step 1: Add Harvard/list-style reference pattern to ChunkFilter.ts**

In `src/Lib/ChunkFilter.ts`, add to `REF_ENTRY_PATTERNS` array (after the existing patterns, before the closing `]`):

```ts
  // ── List-style references (Harvard / Springer / Elsevier) ──
  // "- Author et al (Year) Title. Journal" or "- Author, Author (Year)"
  /^\s*[-–•]\s+[A-Z][a-z]+.*\(\d{4}[a-z]?\)/,
```

This matches lines starting with `- ` or `– ` or `• ` followed by an author name and a parenthesized year — the Harvard/list format seen in Springer journals.

- [ ] **Step 2: Add caption check to ObjectProjection.ts non-evidence filter**

In `src/Lib/ObjectProjection.ts`, modify the filter in `generateViews` (currently line 35-37). The existing check only tests `ftsContent` (body). Also check `region.caption`:

```ts
    if (
      ftsContent.length > 0 &&
      !(
        region.type === "text" &&
        (isNonEvidenceSection(ftsContent) ||
          isReferenceContent(ftsContent) ||
          (region.caption != null && isNonEvidenceSection(region.caption)))
      )
    ) {
```

Also update the `NON_EVIDENCE_RE` in `ChunkFilter.ts` to make the trailing colon optional — captions like "References" don't have a colon:

Replace line 58:
```ts
const NON_EVIDENCE_RE =
  /^(?:References|参考文献|Bibliography|Keywords|关键词|文章信息|Article\s*Info|Acknowledg\w*|致谢|Author\s*(?:Contributions?|Info)|作者(?:信息|简介|贡献)|Corresponding\s*Author|通讯作者|Funding(?:\s*Information)?|基金|Received|Accepted|收稿|修订|Conflicts?\s*of\s*interest|Competing\s*interests?|利益冲突(?:声明)?|声明|Disclosure\s*statement|Data\s*(?:Availability|Sharing)|数据可用性|Code\s*(?:Availability|Sharing)|代码可用性|Abbreviations?|缩略词|Accepted\s*Manuscript|About\s*the\s*authors?|Explore\s*related\s*subjects|Ethical?\s*(?:Approval|Clearance|Statement)|Ethics\s*Committee|Informed\s*Consent|知情同意|伦理|Supplementary\s*(?:Materials?|Information)|补充(?:资料|材料|信息)|Appendix|附录|个人简历)\s*[：:]?/i;
```

Note the change: `\s*[：:]` → `\s*[：:]?` (trailing colon/Chinese colon is now optional).

- [ ] **Step 3: Verify with tsc**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 4: Commit**

```bash
git add src/Lib/ChunkFilter.ts src/Lib/ObjectProjection.ts
git commit -m "fix: non-evidence filter checks caption + Harvard ref pattern"
```

---

## Task 3: Fix Defuddle `#` heading detection

**Files:**
- Modify: `src/Providers/FullText/HtmlContentExtractor.ts:102`

Defuddle path only matches `##`/`###` headings (`^#{2,3}\s`). Top-level `# Introduction` headings are treated as body text — their content is prepended to the next `##` section and the heading label is lost.

- [ ] **Step 1: Fix the heading regex**

In `src/Providers/FullText/HtmlContentExtractor.ts`, line 102:

Replace:
```ts
    const match = line.match(/^#{2,3}\s+(.+)/);
```

With:
```ts
    const match = line.match(/^#{1,3}\s+(.+)/);
```

This now matches `#`, `##`, and `###` level headings from Defuddle's Markdown output.

- [ ] **Step 2: Verify with tsc**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 3: Commit**

```bash
git add src/Providers/FullText/HtmlContentExtractor.ts
git commit -m "fix: Defuddle heading detection includes # (h1) level"
```

---

## Task 4: Page number semantics — suppress synthetic page display

**Files:**
- Modify: `src/Types/Library.ts:85` (add `fulltextSource` to result schema)
- Modify: `src/Services/Query/LocalRetrieval.ts:200-210,256-260,283-290,304-308` (add field to SQL + result mapping)
- Modify: `src/Services/Query/DeepResearch/LlmHelpers.ts:32` (suppress `p.X` for HTML)
- Modify: `src/Services/Query/DeepResearch/Tools.ts:320` (suppress `p.X` in read_paper output)

HTML API pipeline uses synthetic sequential pageNum (now 0-indexed after Task 1). These numbers are NOT real PDF pages — displaying `p.13` for "the 13th HTML section" misleads the LLM. We suppress page display for HTML-sourced papers by threading `fulltextSource` through the retrieval result.

- [ ] **Step 1: Add `fulltextSource` to RetrieveResult type**

In `src/Types/Library.ts`, add to `retrieveResultSchema` (after `fullTextAvailable`):

```ts
  fulltextSource: z.string().nullable(),
```

- [ ] **Step 2: Add `fulltextSource` to retrieval SQL queries**

In `src/Services/Query/LocalRetrieval.ts`, there are two retrieval queries (FTS and ANN paths). In both, add `w.fulltext_source` to the SELECT and map it in the result object.

FTS query (around line 200):
```sql
SELECT rv.id, rv.object_id, rv.work_id, rv.object_type,
       rv.view_type, rv.content, rv.page_num,
       eo.caption, w.source_mode, w.fulltext_source
```

And in the result mapping (around line 256):
```ts
fulltextSource: row.fulltext_source,
```

Same for the ANN query (around line 283) and its mapping (around line 304).

Also add to the `readPaperChunks` result in `src/Services/Library/PaperRepository.ts` and the `executeReadPaper` mapping in `Tools.ts`.

- [ ] **Step 3: Suppress page display for HTML-sourced papers**

In `src/Services/Query/DeepResearch/LlmHelpers.ts`, line 32:

Replace:
```ts
    const page = r.pageNumber != null ? `, p.${r.pageNumber}` : "";
```

With:
```ts
    const page = r.pageNumber != null && r.fulltextSource !== "html_api" ? `, p.${r.pageNumber}` : "";
```

In `src/Services/Query/DeepResearch/Tools.ts`, line 320 (read_paper output):

Replace:
```ts
          return `[${c.objectId}] p.${c.pageNumber ?? "?"}${typeTag}\n${c.content}`;
```

With:
```ts
          const pageLabel = c.fulltextSource !== "html_api" ? ` p.${c.pageNumber ?? "?"}` : "";
          return `[${c.objectId}]${pageLabel}${typeTag}\n${c.content}`;
```

- [ ] **Step 4: Verify with tsc**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 5: Commit**

```bash
git add src/Types/Library.ts src/Services/Query/LocalRetrieval.ts src/Services/Library/PaperRepository.ts src/Services/Query/DeepResearch/LlmHelpers.ts src/Services/Query/DeepResearch/Tools.ts
git commit -m "fix: suppress synthetic page numbers for HTML-sourced papers"
```

---

## Task 5: Verify end-to-end

- [ ] **Step 1: Type check**

Run: `npx tsc --noEmit`
Expected: clean

- [ ] **Step 2: Spot-check existing data**

Query the DB to confirm the oversized chunks would be split by the new logic:

```bash
npx tsx -e "
const db = require('better-sqlite3')('data/app.db');
const big = db.prepare('SELECT count(*) as n FROM retrieval_views WHERE length(content) > 3000').get();
console.log('Chunks > 3K before reindex:', big.n);
"
```

Expected: 55 chunks (existing data, will be fixed on reindex)

- [ ] **Step 3: Test with a fresh ingestion**

Run a quick search to trigger fresh paper ingestion through the HTML API pipeline:

```bash
npx tsx src/CLI.ts search "lipid nanoparticle mRNA vaccine" --mode online --limit 3
```

Then verify no new oversized chunks were created:

```bash
npx tsx -e "
const db = require('better-sqlite3')('data/app.db');
const r = db.prepare('SELECT max(length(content)) as max_chars FROM retrieval_views rv JOIN works w ON w.id = rv.work_id WHERE w.fulltext_source = \'html_api\' ORDER BY rv.id DESC LIMIT 100').get();
console.log('Max chunk from recent HTML ingestion:', r?.max_chars);
"
```

Expected: max_chars ≤ 3000

- [ ] **Step 4: Commit if any test-driven fixes were needed**

---

## Summary of changes

| Before | After |
|--------|-------|
| OCR split: 3000 chars, paragraph boundary | Unified: 3000 chars, `\n\n` then `\n` fallback, in ObjectProjection |
| OCR local split: 2000 chars, sentence boundary | OCR local unchanged (pre-ObjectProjection, will be capped further by ObjectProjection) |
| HTML split: 4000 chars, conditional, no fallback | No split in converter — ObjectProjection handles it |
| Non-evidence filter: checks body only | Checks body + caption |
| Reference patterns: no Harvard format | Added `- Author (year)` pattern |
| NON_EVIDENCE_RE: requires trailing colon | Trailing colon optional (catches bare "References" captions) |
| Defuddle headings: `##`/`###` only | `#`/`##`/`###` |
| HTML pageNum: 1-indexed, displayed as `p.X` | 0-indexed, suppressed in LLM output |
| Short noise filter: only in MarkdownToRegions | In ObjectProjection (applies to both pipelines) |

**Existing data**: 55 oversized chunks in DB will be fixed on next `reindex` command. No migration needed — reindex recreates all chunks.
