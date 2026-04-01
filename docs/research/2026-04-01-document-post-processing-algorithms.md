# Document Post-Processing Algorithms: Cross-Library Deep Dive

> Date: 2026-04-01
> Purpose: Extract implementable algorithms from Python/Java/C++/Rust libraries for paragraph merging, reading order, dehyphenation, and cross-page continuation. Evaluate Rust/C++ native addon approach for Node.js.
> Context: CiteMine's `LocalExtractor.ts` currently uses Layout Heron ONNX for detection + PDF text layer extraction, with a basic reading order sort in `LayoutDetector.ts`. This survey identifies algorithms we can reimplement to improve post-processing quality.

## Executive Summary

**Key finding: The algorithms we need are well-understood and implementable in TypeScript or Rust. No single library has all four algorithms done well, but the pieces are clear enough to build our own.**

| Algorithm | Best Reference Implementation | Complexity | Recommended Language |
|-----------|------------------------------|------------|---------------------|
| Reading order (multi-column) | XY-Cut++ (Rust crate) / Our current band-based | Medium | TypeScript (current is good enough for 2-column) |
| Paragraph merging | MinerU para_split + Docstrum heuristics | Medium | TypeScript |
| Dehyphenation | Dictionary + bigram frequency (Freiburg thesis) | Low | TypeScript |
| Cross-page continuation | Custom heuristic (no good reference) | Low | TypeScript |

**Rust/C++ addon verdict: Not needed now.** Current bottleneck is algorithm quality, not speed. TypeScript post-processing on already-extracted text adds < 10ms per page. Rust addon makes sense only for Phase 4 (unified C++ addon replacing onnxruntime-node + sharp + canvas) or if we need to embed pdf_oxide for text extraction.

---

## Part 1: Algorithm Deep Dives

### 1.1 Reading Order Determination

#### Current Implementation (CiteMine)

Our `LayoutDetector.ts` `sortReadingOrder()` uses a band-based approach:
1. Classify detections as full-width (>55% page width), left-column, or right-column
2. Full-width elements create vertical band boundaries
3. Within each band: left column top-to-bottom, then right column top-to-bottom

**Strengths:** Handles dual-column with interrupting full-width figures correctly.
**Weaknesses:** Only handles 1-column and 2-column. No 3-column support. No L-shaped region handling.

#### Algorithm 1: Classic XY-Cut (Recursive Projection)

**Source:** Ha, Haralick & Phillips (1995); implemented in `Sanster/xy-cut` (Python), `BobLd/DocumentLayoutAnalysis` (C#)

**Algorithm:**
```
function xycut(blocks, page_bbox):
    if len(blocks) <= 1: return blocks
    
    // Step 1: Compute horizontal projection profile
    h_profile = project_horizontally(blocks)  // sum of block widths at each y
    
    // Step 2: Find deepest horizontal valley (widest gap)
    h_valleys = find_valleys(h_profile, threshold=T_y)
    
    // Step 3: Compute vertical projection profile
    v_profile = project_vertically(blocks)    // sum of block heights at each x
    v_valleys = find_valleys(v_profile, threshold=T_x)
    
    // Step 4: Choose the deeper cut
    if max_valley(h_valleys) > max_valley(v_valleys):
        // Horizontal cut → split into top and bottom groups
        split_y = midpoint(best_h_valley)
        top = blocks.filter(b => b.center_y < split_y)
        bottom = blocks.filter(b => b.center_y >= split_y)
        return [...xycut(top), ...xycut(bottom)]
    else:
        // Vertical cut → split into left and right groups
        split_x = midpoint(best_v_valley)
        left = blocks.filter(b => b.center_x < split_x)
        right = blocks.filter(b => b.center_x >= split_x)
        return [...xycut(left), ...xycut(right)]
```

**Key parameters:**
- `T_x`, `T_y`: Valley depth thresholds (typically 0.5 * median line spacing)
- `T_n`: Noise threshold to ignore tiny gaps

**Limitation:** Fails on L-shaped layouts (e.g., a figure in the bottom-right with text wrapping around it).

#### Algorithm 2: XY-Cut++ (State of the Art)

**Source:** Liu, Li & Wei (2025), Tianjin University. Paper: arXiv:2504.10258. Rust crate: `xycut-plus-plus` (GPL-3.0).

**Three-stage improvement over classic XY-Cut:**

**Stage 1 — Pre-Mask Processing:**
Identify "cross-layout elements" (titles, figures, tables spanning columns) that cause L-shape problems.
```
Adaptive threshold: T_l = beta * median({l_i}) where beta = 1.3
For each element:
    if element.width > T_l AND overlaps_with >= 2 other elements:
        mask(element)  // temporarily remove from layout
```

**Stage 2 — Multi-Granularity Segmentation (3 phases):**
- Phase 1: Cross-layout detection (size + overlap count)
- Phase 2: Geometric pre-segmentation (distance-to-center + text adjacency)
- Phase 3: Density-driven refinement — compute density ratio:
  ```
  tau_d = sum(widths * heights of columns) / sum(widths * heights of spaces)
  if tau_d > 0.9: horizontal split (XY-Cut)
  else: vertical split (YX-Cut)
  ```

**Stage 3 — Masked Element Restoration:**
Re-insert masked elements using semantic-aware geometric distance:
```
D(B_p, B'_o, l) = sum(w_k * phi_k(B_p, B'_o)) for k=1..4
Four constraints:
  phi_1: intersection validation
  phi_2: boundary proximity  
  phi_3: vertical continuity
  phi_4: horizontal ordering
```

**Performance:** 98.8% BLEU on DocBench-100, 781 FPS (faster than plain XY-Cut due to semantic filtering).

**Assessment for CiteMine:** XY-Cut++ is overkill for academic papers (mostly 1-2 column). Our band-based approach handles the common case. If we see 3-column papers or complex magazine layouts, XY-Cut++ is the upgrade path. The Rust crate is GPL-3.0 which conflicts with our Open Core model — we'd need to reimplement.

#### Algorithm 3: Docstrum (Bottom-Up)

**Source:** O'Gorman (1993); implemented in PdfPig (C#)

**Algorithm:**
```
1. Extract connected components (characters/words with bboxes)
2. For each component, find K nearest neighbors (K=5 typical)
3. Compute pairwise angle + distance histograms
4. Peak of angle histogram → estimated text line orientation
5. Peak of distance histogram → estimated within-line spacing
6. Group into lines: transitive closure on pairs within angle tolerance (ft)
7. Merge lines into paragraphs:
   - Parallel distance threshold (fpa): max gap along text direction
   - Perpendicular distance threshold (fpe): max gap perpendicular to text
   - If perpendicular distance < fpe * estimated_line_spacing → merge
```

**Assessment:** Useful as a paragraph merging algorithm when we already have text blocks from layout detection but need to decide which adjacent blocks form one paragraph.

#### Recommendation for CiteMine

**Keep current band-based approach** for reading order — it's correct for 95%+ of academic papers. Add one improvement:

```typescript
// Enhancement: 3-column detection
const columnBuckets = detectColumnBuckets(detections, imageWidth);
// If 3+ columns detected, use recursive XY-Cut instead of band-based
if (columnBuckets.length > 2) {
  return xyCutSort(detections);
}
```

### 1.2 Paragraph Merging (Adjacent Text Blocks → Paragraphs)

This is the most complex post-processing task. The question: given two consecutive text blocks from layout detection, should they be merged into one paragraph or kept separate?

#### Heuristics from MinerU (magic_pdf/para_split)

MinerU's paragraph splitting module (`para_split_v3.py`) uses these signals:

**Signal 1 — Line ending position (left-aligned check):**
```
is_line_left_aligned(line, block):
    // A line that doesn't reach the right margin is likely a paragraph ending
    right_margin = block.bbox.x2
    line_right = line.bbox.x2
    gap = right_margin - line_right
    return gap > line.font_size * 2  // gap > 2em = probably not continuation
```

**Signal 2 — First line indentation:**
```
is_first_line_indented(line, block):
    left_margin = block.bbox.x1
    line_left = line.bbox.x1
    indent = line_left - left_margin
    return indent > line.font_size * 1.0 AND indent < line.font_size * 4.0
```

**Signal 3 — Inter-block vertical gap:**
```
should_merge_blocks(block_a, block_b):
    gap = block_b.bbox.y1 - block_a.bbox.y2
    avg_line_height = (block_a.avg_line_height + block_b.avg_line_height) / 2
    
    // Gap > 1.5x line height → different paragraphs
    if gap > avg_line_height * 1.5: return false
    
    // Gap < 0.3x line height → same paragraph (tight spacing)
    if gap < avg_line_height * 0.3: return true
    
    // Ambiguous range: check other signals
    return !is_paragraph_ending(block_a.last_line) AND 
           !is_first_line_indented(block_b.first_line)
```

**Signal 4 — Font consistency:**
```
fonts_compatible(block_a, block_b):
    // Different font sizes → different structural elements
    size_ratio = block_a.font_size / block_b.font_size
    return size_ratio > 0.85 AND size_ratio < 1.15  // ±15% tolerance
```

**Signal 5 — Content continuity (sentence-level):**
```
sentence_continues(block_a, block_b):
    last_char = block_a.text.trim().slice(-1)
    first_char = block_b.text.trim()[0]
    
    // Ends with sentence terminator → likely separate paragraph
    if last_char in '.!?': return false
    
    // Ends with comma, semicolon, or lowercase → continuation
    if last_char in ',;:' OR first_char.isLowerCase(): return true
    
    return null  // ambiguous
```

#### Heuristics from Docstrum (O'Gorman)

Docstrum uses geometric relationships between text lines:

```
merge_into_paragraph(line_group):
    for each pair of adjacent lines (L_i, L_j):
        // Perpendicular distance (vertical gap between baselines)
        perp_dist = |L_j.baseline_y - L_i.baseline_y|
        
        // Parallel distance (horizontal offset between line starts)
        par_dist = |L_j.start_x - L_i.start_x|
        
        estimated_line_spacing = median_nn_distance * sin(text_angle)
        
        // Merge if gap is close to estimated line spacing
        if perp_dist < estimated_line_spacing * 1.5 AND par_dist < estimated_line_spacing * 0.5:
            merge(L_i, L_j)
```

#### MuPDF's Block Construction (C Source)

MuPDF (`source/fitz/stext-device.c`) builds the block→line→span→char hierarchy using:

```c
// Block merging decision (simplified from MuPDF source):
// 1. Characters with same font + similar size → same span
// 2. Spans on same baseline (within tolerance) → same line
// 3. Lines with same writing direction + compatible spacing → same block
// 
// Key thresholds:
// - Baseline tolerance: 0.2 * font_size
// - Inter-line gap threshold: varies by font size
// - Block break: gap > 1.5 * estimated_leading OR font_size change > 20%
```

#### Proposed Algorithm for CiteMine

Combining the best heuristics from all sources:

```typescript
interface MergeSignals {
  verticalGap: number;       // pixels between blocks
  avgLineHeight: number;     // average of both blocks
  fontSizeRatio: number;     // blockA.fontSize / blockB.fontSize
  lastLineShort: boolean;    // block A's last line doesn't reach right margin
  firstLineIndented: boolean; // block B's first line is indented
  sentenceContinues: boolean | null; // null = ambiguous
  sameColumn: boolean;       // both blocks in same column
}

function shouldMergeBlocks(signals: MergeSignals): boolean {
  // Hard separators (never merge)
  if (signals.fontSizeRatio < 0.85 || signals.fontSizeRatio > 1.15) return false;
  if (signals.verticalGap > signals.avgLineHeight * 2.0) return false;
  if (!signals.sameColumn) return false;
  
  // Hard mergers (always merge)
  if (signals.verticalGap < signals.avgLineHeight * 0.3 && 
      signals.sentenceContinues === true) return true;
  
  // Soft signals with scoring
  let score = 0;
  
  // Gap analysis (normalized)
  const gapRatio = signals.verticalGap / signals.avgLineHeight;
  if (gapRatio < 0.8) score += 2;       // tight = likely same paragraph
  else if (gapRatio < 1.2) score += 1;  // normal line spacing
  else if (gapRatio < 1.5) score -= 1;  // slightly wide
  else score -= 2;                       // wide gap
  
  // Line ending analysis
  if (signals.lastLineShort) score -= 2;       // paragraph ending signal
  if (signals.firstLineIndented) score -= 2;   // new paragraph signal
  
  // Sentence continuity
  if (signals.sentenceContinues === true) score += 2;
  if (signals.sentenceContinues === false) score -= 1;
  
  return score > 0;
}
```

### 1.3 Dehyphenation

#### Problem Definition

PDF text extraction often produces line-break hyphens: `"wa-\nter"` should become `"water"`, but `"self-\ndriving"` should become `"self-driving"` (real hyphen).

#### Algorithm from Freiburg University Thesis

**Source:** Hernaes (2019), "Improved Dehyphenation of Line Breaks for PDF Text Extraction", University of Freiburg. Also: Corraya (2018), "Dehyphenation of Words and Guessing Ligatures".

**Three-tier approach:**

**Tier 1 — Dictionary Lookup (fastest, most reliable):**
```
function dehyphenate_dictionary(word_before_hyphen, word_after_hyphen):
    joined = word_before_hyphen + word_after_hyphen   // "water"
    hyphenated = word_before_hyphen + "-" + word_after_hyphen  // "self-driving"
    
    if dictionary.has(joined) AND !dictionary.has(hyphenated):
        return joined          // definitely remove hyphen
    if !dictionary.has(joined) AND dictionary.has(hyphenated):
        return hyphenated      // definitely keep hyphen
    if dictionary.has(joined) AND dictionary.has(hyphenated):
        // Ambiguous — use frequency: more common form wins
        return frequency(joined) > frequency(hyphenated) ? joined : hyphenated
    
    // Neither in dictionary — use Tier 2
    return null
```

**Tier 2 — Bigram/Trigram Frequency:**
```
function dehyphenate_ngram(word_before, word_after):
    // Score the join point using character n-grams
    join_point = word_before.slice(-2) + word_after.slice(0, 2)  // "te" + "r" → "ter"
    hyphen_point = word_before.slice(-2) + "-" + word_after[0]   // "lf" + "-" + "d"
    
    // If the join-point bigram is common in the language → likely merge
    // If the bigram across hyphen is common → likely keep
    join_score = bigram_frequency(join_point)
    hyphen_score = bigram_frequency(hyphen_point) 
    
    return join_score > hyphen_score * 1.5 ? "merge" : "keep"
```

**Tier 3 — Contextual Rules (fallback):**
```
function dehyphenate_rules(word_before, word_after):
    // Rule 1: Common prefixes that use real hyphens
    HYPHEN_PREFIXES = ["self", "co", "ex", "anti", "non", "pre", "post", "re", "semi", "sub"]
    if word_before.toLowerCase() in HYPHEN_PREFIXES: return "keep"
    
    // Rule 2: If next word starts with uppercase → likely separate word, keep hyphen
    if word_after[0].isUpperCase(): return "keep"
    
    // Rule 3: Numbers on either side → keep hyphen (e.g., "IC50-dependent")
    if /\d/.test(word_before) || /\d/.test(word_after): return "keep"
    
    // Rule 4: Very short fragments (< 2 chars) → likely merge
    if word_before.length <= 2 || word_after.length <= 2: return "merge"
    
    // Default: merge (line-break hyphens are more common than real hyphens)
    return "merge"
```

**Reported accuracy:** 98.19% for non-expected hyphens, 93.18% for expected hyphens (Freiburg thesis).

#### Practical Implementation for CiteMine

For academic English text, a simplified approach works well:

```typescript
const HYPHEN_PREFIXES = new Set([
  "self", "co", "ex", "anti", "non", "pre", "post", "re", "semi", 
  "sub", "multi", "cross", "well", "high", "low", "long", "short",
  "over", "under", "inter", "intra", "extra", "meta", "pseudo",
]);

// Academic-specific compound terms to preserve
const ACADEMIC_COMPOUNDS = new Set([
  "in-vivo", "in-vitro", "ex-vivo", "dose-response", "dose-dependent",
  "time-dependent", "structure-activity", "double-blind", "open-label",
  "placebo-controlled", "peer-reviewed", "evidence-based", "state-of-the-art",
]);

function dehyphenateLines(lines: string[]): string {
  const result: string[] = [];
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.endsWith("-") || i === lines.length - 1) {
      result.push(line);
      continue;
    }
    
    const beforeHyphen = line.slice(0, -1);  // remove trailing hyphen
    const lastWord = beforeHyphen.split(/\s+/).pop() ?? "";
    const nextLine = lines[i + 1] ?? "";
    const firstWord = nextLine.split(/\s+/)[0] ?? "";
    
    // Check academic compounds
    const compound = `${lastWord}-${firstWord}`.toLowerCase();
    if (ACADEMIC_COMPOUNDS.has(compound)) {
      result.push(beforeHyphen + "-");  // keep hyphen
      continue;
    }
    
    // Check hyphen prefixes
    if (HYPHEN_PREFIXES.has(lastWord.toLowerCase())) {
      result.push(beforeHyphen + "-");  // keep hyphen
      continue;
    }
    
    // Check if firstWord starts with uppercase (proper noun or new sentence)
    if (firstWord[0]?.match(/[A-Z]/)) {
      result.push(beforeHyphen + "-");  // keep hyphen
      continue;
    }
    
    // Default: merge (remove hyphen, join words)
    result.push(beforeHyphen);
    lines[i + 1] = firstWord.length > 0 
      ? nextLine  // firstWord will naturally join with previous
      : nextLine;
  }
  
  return result.join(" ").replace(/  +/g, " ");
}
```

### 1.4 Cross-Page Text Continuation Detection

#### Problem

When a paragraph splits across pages, we need to detect this and merge. Layout detection treats each page independently, so page N might end with a text block and page N+1 might start with another text block that's actually the continuation.

#### No Good Reference Implementation

Surprisingly, none of the major libraries (MinerU, Marker, Docling, GROBID) have a published algorithm for this. MinerU's `para_split` doesn't handle cross-page. Docling's post-processor mentions "correcting reading order" but not cross-page merging. Our `LocalExtractor.ts` already has `mergeCrossPageTables()` but nothing for text.

#### Proposed Algorithm

```typescript
interface CrossPageSignals {
  lastBlockOnPage: ContentRegion;    // last text block on page N
  firstBlockOnPage: ContentRegion;   // first text block on page N+1
}

function shouldMergeCrossPage(signals: CrossPageSignals): boolean {
  const { lastBlockOnPage: last, firstBlockOnPage: first } = signals;
  
  // Only merge text blocks
  if (last.type !== "text" || first.type !== "text") return false;
  
  // If first block on next page has a section header → never merge
  if (first.caption != null) return false;
  
  // Signal 1: Last line of previous page doesn't end with sentence terminator
  const lastText = last.content.trim();
  const lastChar = lastText.slice(-1);
  const endsWithTerminator = ".!?".includes(lastChar);
  
  // Signal 2: First line of next page starts with lowercase
  const firstText = first.content.trim();
  const startsLowercase = firstText[0]?.match(/[a-z]/) != null;
  
  // Signal 3: Last line is short (doesn't fill the column width)
  // This is harder to check without bbox info, but if available:
  // const lastLineShort = last.lastLineBBox.x2 < last.bbox.x2 * 0.8;
  
  // Decision logic
  if (!endsWithTerminator && startsLowercase) return true;  // strong signal
  if (!endsWithTerminator && !startsLowercase) return false; // ambiguous — don't merge
  if (endsWithTerminator) return false;                      // clear paragraph end
  
  return false;  // default: don't merge (conservative)
}
```

---

## Part 2: Library-Specific Analysis

### 2.1 MinerU (Python, Apache 2.0)

**Repository:** https://github.com/opendatalab/MinerU

**Architecture:** PDF → Layout Detection (DocLayout-YOLO or LayoutLMv3) → Reading Order Model → OCR → Paragraph Split → Markdown Output

**Key modules we can learn from:**
- `para_split_v3.py`: Paragraph splitting with line alignment analysis, indent detection, font consistency checks
- Reading Order: Uses a dedicated ML model (not just heuristics) trained on document layout data
- Multi-column: Layout detection model handles column detection; reading order model handles ordering

**What to reimplement:**
- Paragraph splitting heuristics (5 signals described in Section 1.2)
- NOT the reading order model (requires GPU, we use heuristics)

### 2.2 Marker (Python, GPL)

**Repository:** https://github.com/datalab-to/marker

**Architecture:** Surya OCR → LayoutLMv3 (column detection) → Reading Order Model (Donut+MBart) → T5 Post-Processor → Markdown

**Key innovations:**
- **Adjacency Search Match** for paragraph merging: tries merging adjacent paragraphs, continues merging until Normalized Edit Distance starts to decrease
- **T5 post-processor**: ML-based text cleanup (removes OCR noise, fixes obvious mistakes)
- **Conservative approach**: only corrects "most obvious mistakes" to preserve document integrity

**What to reimplement:**
- Nothing directly (GPL license incompatible with Open Core)
- The *concept* of using edit distance for merge quality validation is worth considering

**License warning:** GPL means we cannot use any Marker code. We must independently develop our algorithms.

### 2.3 Docling (Python, MIT)

**Repository:** https://github.com/docling-project/docling

**Architecture:** docling-parse (C++ PDF parser) → Layout Heron (RT-DETR v2) → TableFormer → Post-Processing → DoclingDocument

**Post-processing pipeline:**
- Overlap removal (confidence + size based)
- Text token grouping by layout regions
- Reading order correction (mentioned but algorithm not published)
- Figure-caption matching
- Language detection

**What to reimplement:**
- We already use their Layout Heron model
- Their caption matching approach (we already have a similar one in `LocalExtractor.ts`)
- `docling-hierarchical-pdf` (external package) does heading hierarchy inference — worth studying

### 2.4 GROBID (Java, Apache 2.0)

**Repository:** https://github.com/kermitt2/grobid

**Architecture:** PDF → Layout Tokens → Cascade of CRF/DL Sequence Labeling Models → TEI XML

**Unique approach:** Instead of layout detection + heuristics, GROBID uses **sequence labeling** on Layout Tokens. Each token carries:
- Font name, font size, bold/italic flags
- Position (x, y, width, height)
- Relative position on page (top/bottom/left/right quadrant)
- Whether it starts a new line/paragraph/page

Features are fed into CRF (Wapiti) or BidLSTM-CRF models that predict 55+ labels.

**Cascade structure:**
1. **Segmentation model**: header / body / references / acknowledgement / annex
2. **Header model**: title / authors / affiliations / abstract / keywords
3. **Full-text model**: section titles / paragraphs / figures / tables / equations
4. **Citation model**: authors / title / journal / volume / pages / DOI

**What to reimplement:**
- The *concept* of using font features + position features for paragraph boundary detection
- Specific feature engineering: font-size-change flag, starts-new-line flag, y-position-jump flag
- NOT the CRF/DL models (too complex, requires Java + training data)

### 2.5 MuPDF (C, AGPL for library / commercial)

**Source:** https://github.com/ArtifexSoftware/mupdf

**Data structure hierarchy:**
```
fz_stext_page
  └── fz_stext_block (type: TEXT/IMAGE/STRUCT/VECTOR/GRID)
        └── fz_stext_line (wmode, direction, bbox)
              └── fz_stext_char (unicode, font, size, color, origin, quad)
```

**Block construction heuristics (from C source):**
- Characters with same font + similar size → same span
- Spans on same baseline (tolerance: 0.2 * font_size) → same line
- Lines with same writing direction + compatible spacing → same block
- Block break triggered by: gap > 1.5 * estimated_leading OR font_size change > 20%

**What to reimplement:**
- The baseline tolerance concept (0.2 * font_size)
- The 1.5x leading threshold for block breaks
- Font size change threshold (20%) for paragraph boundaries

### 2.6 Poppler (C++, GPL)

**Text extraction modes:**
- Reading order mode: heuristic column detection, dehyphenation built-in
- Raw mode: content stream order

**Reading order heuristic:**
- For each text block, compute "average reading order" from token reading orders
- Sort blocks by this average
- Column detection: gap analysis between text blocks

**What to reimplement:**
- Nothing specific — Poppler's heuristics are simple and our approach is already comparable
- Note: Poppler is GPL, code cannot be referenced

---

## Part 3: Rust/C++ Native Addon Approach

### 3.1 Framework Comparison

| Framework | Stars | Last Release | Ecosystem | Overhead | License |
|-----------|-------|-------------|-----------|----------|---------|
| **napi-rs** | 6.2k | Active (2026) | Best: pre-built binaries, TS types auto-gen, WASM fallback | Lowest (direct N-API) | MIT |
| **neon** | 8k | Active | Good but transitioning from V8 to N-API | Medium | MIT/Apache 2.0 |
| **node-bindgen** | 0.5k | Less active | Inspired napi-rs v2 API | Medium | Apache 2.0 |
| **N-API (C++)** | Built-in | Node.js core | Manual, no scaffolding | Lowest | — |

**Winner: napi-rs.** Most active, best developer experience, auto-generates TypeScript bindings, supports pre-built binaries for all platforms via `@napi-rs/cli`. The `pdfdown` project (Rust PDF extraction via napi-rs) proves the pattern works for document processing.

### 3.2 Relevant Rust Libraries

| Library | Purpose | License | Maturity |
|---------|---------|---------|----------|
| **pdf_oxide** | PDF text extraction (0.8ms/doc, 5x faster than PyMuPDF) | MIT/Apache 2.0 | Active, 100% pass rate on 3830 PDFs |
| **lopdf** | Low-level PDF manipulation | MIT | Mature |
| **xycut-plus-plus** | XY-Cut++ reading order | **GPL-3.0** | New (2025), 98.8% BLEU |
| **layoutparser-ort** | ONNX layout detection (Detectron2/YOLOX) | Apache 2.0 | Early |
| **oar-ocr** | OCR + layout analysis (PaddleOCR ONNX) | Apache 2.0 | Active |
| **ort** | ONNX Runtime Rust bindings | MIT/Apache 2.0 | Mature, used by many |

### 3.3 Potential Rust Addon Architecture

```
citemine-native (Rust, compiled via napi-rs)
  ├── pdf_oxide         — PDF text extraction with reading order
  │     ├── XY-Cut strategy for reading order
  │     ├── Text span extraction with font metadata
  │     └── 0.8ms/document (vs current: uses pdfjs-dist)
  ├── ort (ONNX Runtime) — Layout detection + Table recognition
  │     ├── Layout Heron inference
  │     └── SLANet inference  
  ├── post_processing   — Custom TypeScript-equivalent logic in Rust
  │     ├── paragraph_merge()
  │     ├── dehyphenate()
  │     └── cross_page_continuation()
  └── image processing  — Replace sharp dependency
        ├── resize/normalize for ONNX input
        └── image cropping for figure extraction
```

**Advantages of this approach:**
- Single native addon replaces: `onnxruntime-node` (~40MB) + `sharp` (~25MB) + `canvas` (~15MB)
- Potentially faster: Rust ONNX Runtime is well-optimized, pdf_oxide is 5x faster than PyMuPDF
- Simpler packaging: one `.node` file instead of 3 native addons

**Disadvantages:**
- Large upfront engineering cost (2-4 weeks)
- Build complexity: cross-compilation for Windows/macOS/Linux
- Debugging harder than TypeScript
- pdf_oxide extracts text at character level, not at layout-detected region level

### 3.4 Recommendation: Phased Approach

**Phase A (Now): TypeScript post-processing improvements**
- Implement paragraph merging heuristics in `PostProcessor.ts`
- Add dehyphenation to `PostProcessor.ts`
- Add cross-page text continuation to `LocalExtractor.ts`
- Cost: 1-2 days, zero new dependencies
- Expected quality improvement: significant (paragraph boundaries + cleaner text)

**Phase B (If needed): pdf_oxide as text extraction replacement**
- Replace `pdfjs-dist` text layer extraction with pdf_oxide via napi-rs
- Gets us: font metadata per character, better reading order, faster extraction
- Cost: 1 week (Rust addon setup + integration)
- Trigger: when pdfjs-dist text extraction quality is insufficient

**Phase C (Phase 4 from extraction plan): Unified Rust addon**
- Combine pdf_oxide + ort + image processing into single addon
- Replaces: onnxruntime-node, sharp, canvas, pdfjs-dist
- Cost: 2-4 weeks
- Trigger: Electron packaging size optimization or performance bottleneck

---

## Part 4: Specific Implementation Plan for CiteMine

### 4.1 Immediate Improvements (TypeScript, PostProcessor.ts)

**Priority 1: Paragraph Merging**

Add to `PostProcessor.ts`:
```typescript
function mergeAdjacentTextBlocks(regions: ContentRegion[]): ContentRegion[] {
  // Group consecutive text regions on the same page
  // Apply 5-signal merge decision (Section 1.2)
  // Merge content of blocks that should be one paragraph
}
```

Signals available from current data:
- Vertical gap: YES (from detection bbox, though not currently stored in ContentRegion)
- Font size ratio: PARTIAL (need to add font metadata to text extraction)
- Last line short: YES (can compute from text + bbox)
- First line indented: YES (can compute from bbox)
- Sentence continuity: YES (from text content)

**Missing data:** ContentRegion currently doesn't store bbox. We should add it for paragraph merging.

**Priority 2: Dehyphenation**

Add to `PostProcessor.ts`:
```typescript
function dehyphenateText(text: string): string {
  // Apply the 3-tier algorithm from Section 1.3
  // For academic English, rules-based (Tier 3) + prefix list is sufficient
  // Dictionary lookup can be added later with a word frequency list
}
```

**Priority 3: Cross-Page Text Continuation**

Extend `LocalExtractor.ts` (alongside existing `mergeCrossPageTables`):
```typescript
function mergeCrossPageParagraphs(regions: ContentRegion[]): ContentRegion[] {
  // Apply cross-page heuristic from Section 1.4
  // Conservative: only merge when strong signals present
}
```

### 4.2 Required Data Model Changes

```typescript
// Add to ContentRegion type:
interface ContentRegion {
  type: "text" | "table" | "image";
  pageNum: number;
  content: string;
  caption: string | null;
  imagePath: string | null;
  // NEW: for paragraph merging
  bbox?: { x1: number; y1: number; x2: number; y2: number };
  fontSize?: number;        // dominant font size in the region
  layoutLabel?: string;     // original layout detection label
}
```

---

## References

### Academic Papers
- Ha, Haralick & Phillips. "Recursive X-Y Cut using bounding boxes of connected components." ICDAR 1995.
- O'Gorman. "The Document Spectrum for Page Layout Analysis." IEEE TPAMI 1993.
- Liu, Li & Wei. "XY-Cut++: Advanced Layout Ordering via Hierarchical Mask Mechanism." arXiv:2504.10258, 2025.
- Hernaes. "Improved Dehyphenation of Line Breaks for PDF Text Extraction." Bachelor thesis, University of Freiburg, 2019.
- Corraya. "Dehyphenation of Words and Guessing Ligatures." Master thesis, University of Freiburg, 2018.
- Liang. "Word Hy-phen-a-tion by Com-put-er." Stanford CS PhD thesis, 1983 (TeX hyphenation).

### Libraries and Source Code
- MinerU: https://github.com/opendatalab/MinerU (Apache 2.0)
- Marker: https://github.com/datalab-to/marker (GPL — code not usable)
- Docling: https://github.com/docling-project/docling (MIT)
- GROBID: https://github.com/kermitt2/grobid (Apache 2.0)
- MuPDF: https://github.com/ArtifexSoftware/mupdf (AGPL)
- Sanster/xy-cut: https://github.com/Sanster/xy-cut (Python XY-Cut)
- BobLd/DocumentLayoutAnalysis: https://github.com/BobLd/DocumentLayoutAnalysis (C#, Docstrum/XY-Cut)

### Rust Ecosystem
- napi-rs: https://napi.rs/ (MIT)
- pdf_oxide: https://github.com/yfedoseev/pdf_oxide (MIT/Apache 2.0)
- xycut-plus-plus: https://crates.io/crates/xycut-plus-plus (GPL-3.0 — cannot use directly)
- layoutparser-ort: https://github.com/styrowolf/layoutparser-ort (Apache 2.0)
- oar-ocr: https://github.com/GreatV/oar-ocr (Apache 2.0)
- ort: https://github.com/pykeio/ort (MIT/Apache 2.0)
- pdfdown (napi-rs PDF addon): https://github.com/DopamineDriven/pdfdown

### Node.js Native Addon Resources
- napi-rs benchmark: https://github.com/Brooooooklyn/rust-to-nodejs-overhead-benchmark
- "Building a 12x faster parser for Node using Rust" (2026): https://medium.com/@talhadotjs/building-a-12x-faster-parser-for-node-using-rust-108ef1bb5402
- Marker guided source tour: https://journal.hexmos.com/marker-pdf-document-ai-2/
- How Marker works: https://kevinhu.io/notes/how-marker-works/

---

## Part 5: Expanded Investigation (2026-04-01)

> Broader and deeper investigation covering MinerU internals, PaddleOCR ecosystem, non-Python alternatives, academic-specific tools, MinerU local deployment, output quality comparison, and hybrid approaches.

### 5.1 MinerU Post-Processing Internals — Deep Dive

#### 5.1.1 Full Pipeline Architecture (Backend → middle.json → Output)

MinerU's post-processing is a multi-stage pipeline with three backends that all converge to a common intermediate format:

```
Backend-specific inference
    ↓
append_*_to_middle_json()    ← Backend-specific standardization
    ↓
finalize_middle_json()       ← Document-level post-processing
    │  1. _apply_post_ocr()
    │  2. _optimize_formula_number_blocks()
    │  3. para_split(pdf_info_list)         ← KEY: paragraph detection
    │  4. cross_page_table_merge(pdf_info_list)
    │  5. LLM-aided title level refinement (optional)
    │  6. _post_block_process()
    ↓
union_make()                 ← Content generation (Markdown / content_list)
    │  Iterates para_blocks by BlockType:
    │  - TEXT → merge_para_with_text() → paragraph markdown
    │  - TITLE → markdown headers (optional LLM-determined levels 1-4)
    │  - TABLE → HTML/OTSL reconstruction
    │  - IMAGE → relative path references with captions
    │  - INTERLINE_EQUATION → LaTeX wrapping
    ↓
Final Markdown / JSON output
```

#### 5.1.2 `merge_para_with_text()` — Actual Source Code Analysis

The function is simpler than expected — it delegates to `_merge_para_text()`:

```python
def merge_para_with_text(para_block):
    if _is_fenced_code_block(para_block):
        code_text = _merge_para_text(para_block, escape_markdown=False, list_line_break='\n')
        if not code_text:
            return ''
        code_text = '\n'.join(line.rstrip() for line in code_text.split('\n'))
        guess_lang = para_block.get('guess_lang', 'txt') or 'txt'
        return f"```{guess_lang}\n{code_text}\n```"
    return _merge_para_text(para_block)
```

`_merge_para_text()` orchestrates paragraph assembly through three phases:

```python
def _merge_para_text(para_block, escape_markdown=True, list_line_break='  \n'):
    block_lang = detect_lang(_collect_text_for_lang_detection(para_block))
    para_parts = []
    for line_idx, line in enumerate(para_block['lines']):
        line_prefix = _line_prefix(line_idx, line, list_line_break)
        if line_prefix:
            para_parts.append(line_prefix)
        for span_idx, span in enumerate(line['spans']):
            rendered_span = _render_span(span, escape_markdown=escape_markdown)
            if rendered_span is None:
                continue
            span_type, content = rendered_span
            content, suffix = _join_rendered_span(
                para_block, block_lang, line, line_idx, span_idx, span_type, content,
            )
            para_parts.append(content)
            if suffix:
                para_parts.append(suffix)
    return ''.join(para_parts).rstrip()
```

**CJK vs Western spacing** is handled in `_join_rendered_span()`:

```python
CJK_LANGS = {'zh', 'ja', 'ko'}

def _join_rendered_span(para_block, block_lang, line, line_idx, span_idx, span_type, content):
    is_last_span = span_idx == len(line['spans']) - 1
    if block_lang in CJK_LANGS:
        if is_last_span and span_type != ContentType.INLINE_EQUATION:
            return content, ''   # CJK: no trailing space at line end
        return content, ' '
    # Western text: handle hyphenation
    if is_last_span and span_type == ContentType.TEXT and is_hyphen_at_line_end(content):
        if _next_line_starts_with_lowercase_text(para_block, line_idx):
            return content[:-1], ''   # dehyphenate
        return content, ''
    return content, ' '   # Western: space between spans
```

**Key insight:** `merge_para_with_text` operates at the **span level within already-detected paragraph blocks**. The actual paragraph boundary detection happens earlier in `para_split()`. This function just handles text assembly — CJK spacing, dehyphenation, and LaTeX delimiter wrapping.

#### 5.1.3 `para_split()` — The Real Paragraph Detection Algorithm

This is MinerU's most complex post-processing module. The entry point:

```python
def para_split(page_info_list):
    all_blocks = []
    for page_info in page_info_list:
        blocks = copy.deepcopy(page_info['preproc_blocks'])
        for block in blocks:
            block['page_num'] = page_info['page_idx']
            block['page_size'] = page_info['page_size']
        all_blocks.extend(blocks)
    __para_merge_page(all_blocks)   # ← Cross-page paragraph merging!
    # Redistribute back to pages...
```

**Key discovery:** MinerU DOES handle cross-page paragraph merging (contradicting the earlier claim in Part 1 Section 1.4). The `__para_merge_page()` function operates on the flattened all-pages block list.

**Block merging decision (`__merge_2_text_blocks`)** — The actual heuristics:

1. **Left alignment check:** First line of block B must be left-aligned with block A (within `line_height/2`)
2. **Right fill check:** Last line of block A must reach the right margin (within `line_height`)
3. **No sentence terminator:** Last span of block A must not end with `.!?。！？）"：；`
4. **Width consistency:** `|block1_width - block2_width| < min(block1_width, block2_width)`
5. **No uppercase/digit start:** First character of block B must not be uppercase or digit
6. **Multi-line:** At least one of the two blocks must have > 1 line
7. **Vertical ordering:** `block1.y1 < block2.y3` (block A is above block B)

**Cross-page handling:** When merging blocks from different pages, all spans in block A get a `CROSS_PAGE = True` flag, and block A's lines are moved into block B (the continuation).

**List detection (`__is_list_or_index_block`)** uses alignment statistics:
- Left-aligned ratio (lines with left edge within `line_height/2` of block boundary)
- Right-aligned ratio (CJK threshold: 0.26 * block_width; Western: 0.36 * block_width)
- Center-aligned detection (for centered lists)
- Numeric pattern detection (80%+ lines start/end with digits)
- End-flag detection (80%+ lines end with `.。;；`)

#### 5.1.4 `middle.json` Format — Complete Specification

```json
{
  "pdf_info": [
    {
      "page_idx": 0,
      "page_size": [612.0, 792.0],
      "preproc_blocks": [],
      "para_blocks": [
        {
          "type": "text|title|index|list|interline_equation|...",
          "bbox": [x0, y0, x1, y1],
          "bbox_fs": [x0, y0, x1, y1],  // "font-space" bbox from line boundaries
          "index": 0,                     // reading order position
          "lines": [
            {
              "bbox": [x0, y0, x1, y1],
              "spans": [
                {
                  "bbox": [x0, y0, x1, y1],
                  "type": "text|image|table|inline_equation|interline_equation",
                  "content": "actual text string",
                  "img_path": "path for images",
                  "score": 0.95
                }
              ]
            }
          ]
        }
      ],
      "images": [],
      "tables": [],
      "interline_equations": [],
      "discarded_blocks": [],
      "layout_bboxes": [],
      "_layout_tree": {}
    }
  ],
  "_backend": "pipeline|vlm|office",
  "_version_name": "2.5.0"
}
```

Reading order is encoded via the `index` field on Level 2 blocks. Coordinates are absolute page coordinates (not normalized).

#### 5.1.5 Can We Extract Just the Post-Processing?

**Partial yes.** The post-processing code lives in:
- `mineru/backend/pipeline/para_split.py` — paragraph splitting (~400 lines)
- `mineru/backend/pipeline/pipeline_middle_json_mkcontent.py` — text assembly (~300 lines)
- `mineru/backend/pipeline/model_json_to_middle_json.py` — pipeline orchestration

These modules depend on:
- `fast-langdetect` for CJK detection
- MinerU's block/line/span data structures (the `middle.json` format)
- A few utility functions

**The paragraph splitting heuristics (para_split) are pure geometry + text analysis — no ML model required.** They could be reimplemented in TypeScript in 1-2 days. The text assembly (merge_para_with_text) is even simpler — just CJK-aware span concatenation.

**No TypeScript/JavaScript port exists.** No npm package. MinerU is Python-only. The closest would be calling MinerU's local API as an HTTP service.

### 5.2 PaddleOCR Ecosystem — PP-StructureV3

#### 5.2.1 PP-StructureV3 Architecture

PP-StructureV3 is the latest generation (released 2025) of PaddlePaddle's document parsing pipeline:

```
Input → Document Preprocessing (orientation/unwarping)
    → Layout Detection (PP-DocLayout_plus-L, 20 element types)
    → Content Extraction per region:
        - Text regions → PP-OCRv5 (multilingual)
        - Table regions → SLANet-plus
        - Formula regions → UniMERNet
        - Chart regions → specialized model
        - Seal regions → specialized model
    → Reading Order Recovery (enhanced XY-Cut)
    → Markdown / JSON / DOCX output
```

**Key difference from our pipeline:** PP-StructureV3 uses its own layout model (PP-DocLayout_plus-L) and has a dedicated reading order recovery module using an enhanced XY-Cut algorithm. Our pipeline uses DocLayout-Heron for detection but lacks a formal reading order algorithm.

#### 5.2.2 Reading Order: Enhanced XY-Cut

PP-StructureV3 uses `sorted_layout_boxes()` which implements an enhanced XY-Cut:
- Recursively partitions page into logical blocks via horizontal/vertical projection gaps
- "Enhanced" means improved splitting axis selection through real-time density evaluation
- Prioritizes horizontal splits for content-dense regions, vertical splits otherwise
- Specifically improved for "complex vertical layouts" (recent bug fix mentioned in changelog)

**No paragraph merging module** is documented separately — PP-StructureV3 appears to rely on layout detection to produce paragraph-level regions directly, then OCR each region. The reading order module sorts these regions.

#### 5.2.3 PP-StructureV3 as a Service

PP-StructureV3 can be deployed as a local HTTP service:
- CLI: `paddleocr pp_structurev3 --input doc.pdf`
- Python API: `PPStructureV3()` class instantiation
- **Service deployment with Node.js client support** — service invocation examples for Node.js were added
- PaddleX provides REST API wrappers for pipeline deployment

**OmniDocBench results:** PP-StructureV3 achieved Overall Edit score of 0.145 (English) and 0.206 (Chinese), outperforming MinerU-1.3.11 (0.166/0.310). Inference: 1.15-1.77 seconds/page on V100 GPU, 8.4-17.0 GB VRAM.

#### 5.2.4 PaddleX Integration

PaddleX wraps PP-StructureV3 into a higher-level API:
- `paddlex --pipeline PP-StructureV3 --input doc.pdf`
- Outputs: JSON, Markdown, DOCX
- Configurable per-class confidence thresholds and merging strategies
- REST API deployment for service-oriented architectures

**Assessment for CiteMine:** PP-StructureV3 is a strong alternative to MinerU for full-pipeline PDF parsing. However, it requires the PaddlePaddle runtime (Python). It cannot be used as a post-processing-only library — it's a complete pipeline.

### 5.3 Non-Python Alternatives for TypeScript/Node.js

#### 5.3.1 Kreuzberg — Rust-Core, Node.js Bindings (Most Promising)

**Repository:** https://github.com/kreuzberg-dev/kreuzberg
**License:** MIT
**npm:** `@kreuzberg/node` (native NAPI-RS bindings), `@kreuzberg/wasm` (WASM for browsers)

**Architecture:** Rust core with polyglot bindings (TypeScript, Python, Ruby, Java, Go, C#, etc.)

**Document structure features:**
- **PDF Hierarchy Detection** using K-means clustering on block characteristics (font size, weight, indentation, position)
- Blocks assigned to semantic levels (title, section, subsection, paragraph)
- **Layout Detection** (v4.5.0+) using deep learning: YOLO (11 element classes) or RT-DETR v2 (17 classes)
- SLANet table structure recognition

**OCR backends (pluggable):**
- Tesseract (100+ languages, all platforms including WASM)
- PaddleOCR (80+ languages, ONNX Runtime)
- EasyOCR (80+ languages, Python-only)
- Multi-backend fallback: Tesseract first → PaddleOCR if quality below threshold

**Post-processing pipeline:**
- Quality normalization (Unicode/whitespace)
- Token reduction (TF-IDF summarization)
- Keyword extraction (YAKE/RAKE)
- Semantic chunking (recursive paragraph/sentence/word splitting)
- Language detection (60+ languages)
- `DocumentStructure` output with semantic hierarchy

**TypeScript API:**
```typescript
import { extractFileSync, extractFile, ExtractionConfig } from "@kreuzberg/node";

const result = await extractFile("paper.pdf", {
  outputFormat: "markdown",
  includeDocumentStructure: true,
  enableQualityProcessing: true,
  forceOcr: false,
});
// result.content — extracted text
// result.tables — structured tables
// result.metadata — document metadata
// result.elements — semantic elements (headings, paragraphs, lists)
```

**Limitations:**
- Layout detection is new (v4.5.0) and may not match DocLayout-Heron quality
- Paragraph grouping is not as sophisticated as MinerU's para_split (uses positioned text detection heuristic: < 30% of lines reach right margin)
- Primary focus is extraction, not academic paper understanding
- Requires either system Tesseract or PaddleOCR Python for OCR

**Assessment:** Kreuzberg is the most mature Node.js-native document extraction library. Its Rust core gives excellent performance. However, for CiteMine's needs, it's more useful as a reference architecture than a drop-in replacement — our DocLayout-Heron + PaddleOCR pipeline is better tuned for academic papers. The K-means clustering approach for document hierarchy is interesting and could inform our heading detection.

#### 5.3.2 OpenDataLoader PDF — Java-Based with Node.js SDK

**Repository:** https://github.com/opendataloader-project/opendataloader-pdf
**License:** Open source
**npm:** `@opendataloader/pdf`

**Key feature:** XY-Cut++ reading order (0.91 accuracy in pure heuristic mode, 0.05s/page on CPU)

**TypeScript API:**
```typescript
import { convert } from "@opendataloader/pdf";
await convert(["paper.pdf"], {
  outputDir: "./output",
  format: "json,markdown",
  readingOrder: "xycut",    // XY-Cut++ algorithm
  tableMethod: "cluster",
});
```

**Pipeline (heuristic mode):**
1. `ContentFilterProcessor` — removes hidden text, background artifacts, tiny noise
2. `TextLineProcessor` — aggregates chunks using baseline probability models
3. `HeaderFooterProcessor` — identifies repeating page elements
4. `ParagraphProcessor` — groups lines via alignment and probability heuristics
   - Probability-based detection: `DIFFERENT_LINES_PROBABILITY` (threshold 0.75)
   - Indentation recognition for new paragraphs
   - Alignment-aware (justified, left, center, right)
5. `ListProcessor` — ordered/unordered list detection via label patterns
6. `HeadingProcessor` — heading classification via statistical font analysis
7. `ClusterTableProcessor` — table identification via spatial clustering
8. `XYCutPlusPlusSorter` — reading order recovery

**Performance:** #1 overall (0.90 accuracy) across reading order, table, and heading extraction. 0.05s/page on CPU (heuristic mode), 0.43s/page with AI backend.

**Limitations:**
- **Requires Java 11+** as runtime dependency — significant overhead for a Node.js project
- Java subprocess spawning is not ideal for latency-sensitive operations
- Born-digital PDF focused (not OCR)
- Cannot work with external layout detection results (uses own pipeline)

**Assessment:** The ParagraphProcessor and XYCutPlusPlusSorter are excellent reference implementations, but the Java dependency makes it impractical for CiteMine. However, the *algorithms* (probability-based paragraph detection + XY-Cut++ reading order) are worth studying for our TypeScript implementation.

#### 5.3.3 pdf_oxide — Rust WASM PDF Extraction

**Repository:** https://github.com/yfedoseev/pdf_oxide
**License:** MIT/Apache 2.0
**npm:** `pdf-oxide-wasm`

**Features:**
- 4 pluggable reading order strategies (XY-Cut, Structure Tree, Geometric, Simple)
- Character, span, and page-level extraction with font metadata and bounding boxes
- Markdown conversion with heading detection
- 0.8ms mean extraction time, 5x faster than PyMuPDF
- 100% pass rate on 3,830 real-world PDFs

**Limitations:**
- Born-digital PDF only (no OCR)
- No paragraph merging beyond what the PDF structure tree provides
- Cannot work with external layout detection results
- WASM binding is relatively new

**Assessment:** Useful as a fast text extraction backend (replacing our MuPDF text layer extraction) but doesn't solve the paragraph merging problem. Could complement our pipeline by providing font metadata for paragraph boundary heuristics.

#### 5.3.4 unpdf — Modern JavaScript PDF Library

**Repository:** https://github.com/unjs/unpdf
**npm:** `unpdf`

Based on pdf.js, provides async text extraction. No paragraph detection, reading order, or layout analysis. Not useful for our needs.

#### 5.3.5 Summary: Non-Python Alternatives

| Library | Language | Node.js Support | Paragraph Merging | Reading Order | Academic Focus | Dependency |
|---------|----------|-----------------|-------------------|---------------|----------------|------------|
| **Kreuzberg** | Rust | Native (NAPI-RS) | Basic (K-means hierarchy) | No explicit | No | System Tesseract |
| **OpenDataLoader** | Java | npm wrapper | Probability-based | XY-Cut++ (0.91 acc) | No | **Java 11+** |
| **pdf_oxide** | Rust | WASM | No | XY-Cut + 3 others | No | None |
| **unpdf** | JS | Native | No | No | No | None |
| **pdf.js** | JS | Native | No | Content stream order | No | None |

**Verdict: No existing Node.js library provides academic-paper-quality paragraph merging.** The algorithms must be implemented in TypeScript (using MinerU's heuristics as reference) or MinerU must be called as an external service.

### 5.4 Academic Paper-Specific Tools

#### 5.4.1 PaperMage (Allen AI)

**Repository:** https://github.com/allenai/papermage
**License:** Apache 2.0
**Language:** Python

PaperMage is a unified framework for NLP and CV research on scientific papers. It provides:
- Multiple predictors: block detection, sentence segmentation, token extraction, formula detection
- A `ParagraphPredictor` that uses "heuristics on top of both layout and [sentence information]" — but the implementation was removed or relocated in the current codebase (the file `paragraph_predictor.py` no longer exists)
- Layout detection via LayoutParser / EfficientDet with PubLayNet weights
- Rich document model with overlapping entity spans

**Current state:** The block_predictors.py uses `LPEffDetPubLayNetBlockPredictor` which delegates to a pre-trained EfficientDet model. The paragraph-level detection appears to have been replaced by the block-level layout model.

**Assessment:** PaperMage's architecture is academic (research-focused, not production). The ParagraphPredictor was an interesting concept but doesn't appear to be maintained. Not useful as a direct reference.

#### 5.4.2 Science Parse (Allen AI) — Deprecated

**Repository:** https://github.com/allenai/science-parse
**Language:** Java/Scala

Science Parse v1 extracts structured form from scientific papers. There's a v2 (`spv2`). However, both are effectively deprecated in favor of PaperMage. The paragraph merging in Science Parse is basic — relies on the PDF structure tree when available.

#### 5.4.3 GROBID — Production-Grade Academic Parser

Already covered in Part 2.4. GROBID's CRF-based sequence labeling on Layout Tokens is the most sophisticated approach for academic papers, but requires Java + trained models. The feature engineering concepts (font-size-change flag, y-position-jump flag, starts-new-line flag) are directly applicable to our TypeScript heuristics.

#### 5.4.4 pdf.js Text Extraction — Reading Order Limitations

Firefox's pdf.js handles reading order by following the PDF content stream order (the order operators appear in the PDF file). This is NOT reading order — it's rendering order, which often differs from visual reading order, especially in multi-column papers. pdf.js provides x,y coordinates per text item, enabling post-hoc reading order reconstruction, but doesn't do it itself.

**Assessment:** pdf.js is useful only as a raw text extraction tool. Reading order must be reconstructed externally.

#### 5.4.5 Emerging VLM-Based Approaches (2025-2026)

Three recent models unify layout detection + OCR + reading order in a single vision-language model:

1. **dots.ocr** (RedNote/XiaoHongShu, 1.7B params): Unifies layout detection, text recognition, and reading order in one model. End-to-end: no pipeline, no post-processing. Reading order is corrected "primarily using larger models for sorting, supplemented by rule-based post-processing." Available on HuggingFace.

2. **MonkeyOCR** (v1.5): Multi-stage pipeline approach — separate structure and content processing. Less unified than dots.ocr.

3. **Nemotron OCR v1** (NVIDIA): Three specialized components (text detector + Transformer recognizer + relational model). The relational model predicts "logical groupings, reading order, and layout relationships across detected text elements." Trained jointly end-to-end.

**Assessment:** These VLM approaches are the future direction — they solve paragraph merging and reading order as a learned task rather than heuristics. However, they require GPU inference and are not yet practical as post-processing-only tools. MinerU 2.5 (1.2B params) already outperforms Gemini 2.5 Pro on OmniDocBench — when VLMs are available, they obsolete heuristic post-processing entirely.

### 5.5 MinerU Local Deployment

#### 5.5.1 Deployment Options

| Method | Command | GPU Required | Use Case |
|--------|---------|--------------|----------|
| **pip install** | `pip install mineru` | 8GB+ VRAM (Volta+) | Development |
| **Docker (GPU)** | `docker compose --profile api up` | 16GB+ VRAM | Production |
| **Docker (CPU)** | `-b pipeline` backend | No GPU | Low quality, slow |
| **Local API** | `mineru-api` | 8GB+ VRAM | HTTP service |
| **OpenAI-compatible** | `mineru-openai-server --port 30000` | 8GB+ VRAM | Drop-in OpenAI replacement |
| **Hybrid client** | `mineru -b hybrid-http-client -u http://server:30000` | 3GB+ local | Split local/remote |

#### 5.5.2 Docker Compose Configuration

```yaml
# Download: wget https://gcore.jsdelivr.net/gh/opendatalab/MinerU@master/docker/compose.yaml
# Profiles: openai-server, api, router, gradio

services:
  mineru-api:
    image: mineru:latest
    profiles: ["api"]
    ports:
      - "8000:8000"
    deploy:
      resources:
        limits:
          cpus: "16.0"
          memory: 32G
        reservations:
          cpus: "8.0"
          memory: 16G
    # GPU access via --gpus all
```

**Environment variables:**
- `MINERU_API_OUTPUT_ROOT` — output directory
- `MINERU_API_MAX_CONCURRENT_REQUESTS` — default 3
- `MINERU_API_TASK_RETENTION_SECONDS` — default 24 hours

#### 5.5.3 API Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/file_parse` | POST | Synchronous document parsing |
| `/tasks` | POST | Async task submission |
| `/tasks/{id}` | GET | Task status + result retrieval |
| Port 8000 | — | Standard API (`mineru-api`) |
| Port 30000 | — | OpenAI-compatible server |
| Port 8002 | — | Router (multi-GPU load balancing) |
| Port 7860 | — | Gradio WebUI |

#### 5.5.4 MinerU 2.5 vs Pipeline Backend

| Feature | Pipeline (rule-based) | VLM (MinerU 2.5, 1.2B params) |
|---------|----------------------|-------------------------------|
| Layout detection | DocLayout-YOLO/LayoutLMv3 | Single VLM model |
| Reading order | Heuristic-based | Model-predicted |
| Paragraph split | `para_split()` heuristics | VLM directly outputs paragraphs |
| OmniDocBench | Good | **Best** (surpasses Gemini 2.5 Pro) |
| GPU requirement | 8GB+ | 8-16GB+ |
| Speed | Faster | Slower (VLM inference) |
| Quality | High for clean docs | **Highest** across all doc types |

MinerU 2.5's VLM backend obsoletes the pipeline backend's heuristic post-processing. The VLM directly outputs structured content in reading order with correct paragraph boundaries. However, it requires more GPU memory and is slower.

#### 5.5.5 Hybrid Architecture for CiteMine

The `hybrid-http-client` backend is particularly interesting for CiteMine:

```
CiteMine (Node.js) → HTTP → MinerU API (local Docker, GPU server)
     ↓                              ↓
  Born-digital PDFs:            Scanned PDFs:
  Local extraction              MinerU VLM processing
  (current pipeline)            (returns middle.json)
```

This allows CiteMine to:
1. Keep the fast local pipeline for born-digital PDFs
2. Offload scanned/complex PDFs to MinerU's superior VLM pipeline
3. Use MinerU's post-processing output (already structured paragraphs) for quality-critical documents

**Integration approach:** Call `POST /file_parse` or `POST /tasks`, receive `content_list.json` (same format our `Mineru.ts` already parses), or receive `middle.json` for deeper integration.

### 5.6 Output Quality Comparison

#### 5.6.1 OmniDocBench Reading Order (Edit Distance, lower = better)

| Tool | Single Column | Double Column | Complex | Overall |
|------|--------------|---------------|---------|---------|
| GPT-4o | 0.109 | — | — | Best on single |
| Qwen2-VL-72B | 0.066 | 0.145 | — | Best single+double |
| MinerU (pipeline) | 0.311 | — | — | Most consistent |
| Marker | 0.299 | — | — | Similar to MinerU |
| PP-StructureV3 | — | — | — | 0.145 (EN overall) |
| Nougat | 0.852 | 0.601 | 0.873 | Worst |

**Note:** VLMs (GPT-4o, Qwen2-VL) significantly outperform pipeline tools on reading order. MinerU 2.5's VLM backend closes this gap.

#### 5.6.2 OmniDocBench Overall Edit Score (lower = better)

| Tool | English | Chinese |
|------|---------|---------|
| PP-StructureV3 | **0.145** | 0.206 |
| MinerU-1.3.11 | 0.166 | 0.310 |
| Marker-1.2.3 | 0.336 | 0.556 |

PP-StructureV3 leads on overall document parsing quality. MinerU 2.5 VLM was not included in this comparison but is reported to outperform all on the same benchmark.

#### 5.6.3 What This Means for CiteMine

For **born-digital academic papers** (our primary use case):
- Our current pipeline (DocLayout-Heron + PDF text layer + basic sort) is adequate for 1-2 column papers
- The main quality gap is **paragraph merging** (fragmented text regions) and **reading order in complex layouts**
- MinerU's `para_split()` heuristics would directly address the paragraph fragmentation issue
- XY-Cut (classic) would handle 3-column and complex layouts if needed

For **scanned PDFs** (secondary use case):
- MinerU VLM backend via local Docker API is the best option
- PP-StructureV3 as a service is a viable alternative
- Both require GPU infrastructure

### 5.7 Hybrid Approaches and Recommendations

#### 5.7.1 Can We Use DocLayout-Heron + MinerU Post-Processing?

**Yes, conceptually.** Our DocLayout-Heron detections produce bounding boxes with labels (Text, Table, Picture, Title, Section-header, etc.). MinerU's `para_split()` expects `preproc_blocks` with the same information: bbox, type, lines (containing spans with text + bbox).

The adaptation would be:
1. Run DocLayout-Heron → detections with bboxes and labels
2. Extract text per region (our `matchTextInBox()`)
3. **Convert to MinerU's `preproc_blocks` format** — this is the bridge:
   ```typescript
   interface MinerUBlock {
     type: string;        // BlockType enum
     bbox: number[];      // [x0, y0, x1, y1]
     bbox_fs: number[];   // font-space bbox (from line boundaries)
     lines: Array<{
       bbox: number[];
       spans: Array<{
         bbox: number[];
         type: string;
         content: string;
       }>;
     }>;
   }
   ```
4. Run our TypeScript port of `para_split()` on these blocks
5. Run our TypeScript port of `merge_para_with_text()` for text assembly

**The main challenge:** Our current `matchTextInBox()` returns flat text strings, not line-by-line spans with bboxes. To use MinerU-style heuristics, we need per-line bbox information from MuPDF text extraction. Our `PdfRenderPool` already provides `textLines` with `{x, y, w, h, text}` per line — we just need to preserve this structure through to post-processing.

#### 5.7.2 Modular Post-Processing Libraries

**None exist.** Every document parsing tool (MinerU, PP-StructureV3, Docling, Kreuzberg, GROBID) has its post-processing tightly coupled to its own pipeline format. There is no "plug-in paragraph merger" that works with arbitrary layout detection output.

This means we must either:
1. **Reimplement** the heuristics in TypeScript (recommended — MinerU's para_split is ~400 lines of pure geometry + text analysis)
2. **Call MinerU** as an external service for complex documents
3. **Use Kreuzberg** for its Rust-native extraction with basic structure detection

#### 5.7.3 Updated Recommendation

**Phase A (Immediate — TypeScript, 2-3 days):**

1. **Preserve per-line bbox data** through the extraction pipeline:
   - Modify `matchTextInBox()` to return `Array<{text, bbox}>` instead of flat string
   - Store line-level bbox in ContentRegion (or a new intermediate format)

2. **Port MinerU's paragraph merging heuristics** to TypeScript in PostProcessor.ts:
   - `shouldMergeBlocks()` with 7 signals from Section 5.1.3
   - CJK-aware text assembly (CJK: no space at line end; Western: space between spans)
   - Cross-page paragraph continuation (MinerU's `CROSS_PAGE` flag approach)

3. **Add dehyphenation** (already designed in Section 1.3)

4. **Add XY-Cut** for reading order (fallback for 3+ column layouts):
   - Simple recursive implementation (~100 lines TypeScript)
   - Only triggered when column detection finds > 2 columns

**Phase B (When needed — MinerU local Docker):**

Deploy MinerU as a local Docker service for:
- Scanned PDFs that fail local extraction
- Complex layout documents (magazines, multi-column with figures)
- Quality-critical batch processing

Integration via existing `Mineru.ts` provider, switching from cloud API to `http://localhost:8000/file_parse`.

**Phase C (Future — Rust addon or VLM):**

When CiteMine needs to scale:
- Rust addon (pdf_oxide + custom post-processing) for maximum speed
- Or: local MinerU 2.5 VLM inference for maximum quality
- The VLM approach makes heuristic post-processing obsolete

---

## Part 6: Additional References

### Tools and Libraries (New)
- PP-StructureV3: https://paddlepaddle.github.io/PaddleOCR/main/en/version3.x/algorithm/PP-StructureV3/PP-StructureV3.html
- PaddleX PP-StructureV3 pipeline: https://paddlepaddle.github.io/PaddleX/3.0-rc/en/pipeline_usage/tutorials/ocr_pipelines/PP-StructureV3.html
- Kreuzberg: https://github.com/kreuzberg-dev/kreuzberg (MIT)
- @kreuzberg/node npm: https://www.npmjs.com/package/@kreuzberg/node
- OpenDataLoader PDF: https://github.com/opendataloader-project/opendataloader-pdf
- @opendataloader/pdf npm: https://www.npmjs.com/package/@opendataloader/pdf
- pdf_oxide: https://github.com/yfedoseev/pdf_oxide (MIT/Apache 2.0)
- pdf-oxide-wasm npm: https://libraries.io/npm/pdf-oxide-wasm
- unpdf: https://github.com/unjs/unpdf
- PaperMage: https://github.com/allenai/papermage (Apache 2.0)
- Science Parse: https://github.com/allenai/science-parse (deprecated)
- dots.ocr: https://github.com/rednote-hilab/dots.ocr
- MonkeyOCR: https://arxiv.org/html/2511.10390v2
- Nemotron OCR v1: https://huggingface.co/nvidia/nemotron-ocr-v1
- MinerU 2.5 paper: https://arxiv.org/abs/2509.22186
- MinerU Docker: https://opendatalab.github.io/MinerU/quick_start/docker_deployment/
- MinerU OpenAI server: https://deepwiki.com/opendatalab/MinerU/4.4-openai-compatible-server-and-http-client
- MinerU output format: https://opendatalab.github.io/MinerU/reference/output_files/
- XY-Cut++ paper: https://arxiv.org/html/2504.10258v1
- OmniDocBench (CVPR 2025): https://github.com/opendatalab/OmniDocBench
- OmniDocBench paper: https://arxiv.org/html/2412.07626v2

### Benchmark Sources
- OmniDocBench v1.0 evaluation: https://www.emergentmind.com/topics/omnidocbench-v1-0
- Docling vs MinerU comparison: https://www.codesota.com/ocr/docling-vs-mineru
- PDF-to-Markdown comparison (2026): https://jimmysong.io/blog/pdf-to-markdown-open-source-deep-dive/
- OCR Benchmark 2025: https://www.qnovi.de/en/blog/ocr-benchmarks-2025-the-best-open-source-models-in-a-practical-test/
- Non-LLM OCR analysis: https://intuitionlabs.ai/articles/non-llm-ocr-technologies
- 8 top OCR models compared: https://modal.com/blog/8-top-open-source-ocr-models-compared
