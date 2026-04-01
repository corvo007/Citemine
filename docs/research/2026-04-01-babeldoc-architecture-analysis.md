# BabelDOC Architecture Analysis — Born-Digital PDF Parsing

> Date: 2026-04-01
> Source: `D:\onedrive\codelab\BabelDOC\` (cloned from github.com/funstory-ai/BabelDOC)
> Purpose: Inform CiteMine's architecture simplification — replace local OCR model stack with MuPDF direct extraction

## Key Insight

BabelDOC proves that **born-digital PDFs don't need layout detection models for text extraction**. MuPDF's structured text output (block→line→char with font metadata) provides sufficient structure. Layout models (DocLayout-YOLO) are only needed for figure/table/formula classification, not paragraph detection.

## Architecture Overview

```
Frontend: PDF → PDFPageInterpreterEx (pdfminer fork) → ILCreater → IL Document
                                                                     ↓
Midend:  DetectScanned → LayoutParser → TableParser → ParagraphFinder → Styles → Translation → Typesetting
                                                           ↓
                                              Characters grouped by layout region
                                              → split into lines (Y-axis clustering)
                                              → spacing + indent analysis
                                              → merge/fix overlapping paragraphs
```

## ParagraphFinder Algorithm (1053 lines)

### Core Flow (`process_page`)

1. **Group characters by layout region** (`_group_characters_into_paragraphs`):
   - Each character is assigned to a layout region via spatial index
   - Characters in the same layout region → same paragraph
   - Different layout region or bullet point → new paragraph
   - Skip non-text layouts (formula, figure)

2. **Split paragraphs into lines** (`_split_paragraph_into_lines`, 650-778):
   - Y-axis collision histogram: characters at similar Y → same line
   - Merge overlapping clusters (Y intersection / min height > 0.5)
   - Result: each paragraph has ordered lines of characters

3. **Process paragraph spacing** (`process_paragraph_spacing`, 779-814):
   - Add space dummy characters between words
   - Handle CJK vs Western spacing

4. **Process independent paragraphs** (`process_independent_paragraphs`, 841-930):
   - Calculate median line width across all paragraphs
   - Detect first-line indent (first line starts right of median left margin)
   - Split paragraphs at indent points into independent paragraphs

5. **Merge alternating line-number paragraphs** (289-291):
   - Academic papers often have line numbers in margin
   - Pattern: text paragraph → line-number paragraph → text paragraph
   - Merge the two text paragraphs, keep line-number as separate

6. **Fix overlapping paragraphs** (`fix_overlapping_paragraphs`, 939-1031):
   - Detect vertical containment between paragraphs
   - Handle multi-column overlap

### Key Decision: When to Start a New Paragraph (lines 466-493)

```python
is_new_paragraph = False
if current_paragraph is None:
    is_new_paragraph = True
elif (not is_small_char and char not in HEIGHT_NOT_USEFUL):
    if (
        char_layout.id != current_layout.id     # different layout region
        or char.xobj_id != prev_char.xobj_id    # different XObject
        or is_bullet_point(char)                  # bullet point
    ):
        is_new_paragraph = True
```

Simple: layout change or XObject change or bullet = new paragraph.

## DetectScannedFile Algorithm (174 lines)

### Fast Check (`fast_check`):
```python
# Check PDF content stream for invisible text markers
for page in doc:
    contents = doc.xref_stream(index)
    if regex.search(rb"(/Artifact|/P)(\s*\<\<\s*/MCID\s+|\s+BDC)", contents):
        hit_list[page.number] += 1
    if regex.search(rb"\s3\s+Tr\s", contents):  # invisible text rendering mode
        hit_list[page.number] += 1
return sum(hit_list) > len(doc) * 0.8
```

### Precise Check (`detect_page_is_scanned`):
1. Render page to image (before)
2. Remove text layer from page content stream
3. Render again (after)
4. Compare with SSIM (structural similarity)
5. SSIM > 0.95 → page looks the same without text → scanned

## IL Data Model (il_version_1.py, 1308 lines)

```
Document
  └── Page[]
        ├── pdf_character: PdfCharacter[]      (raw characters from frontend)
        ├── pdf_paragraph: PdfParagraph[]      (grouped by ParagraphFinder)
        ├── page_layout: PageLayout[]          (from LayoutParser)
        └── pdf_figure: PdfFigure[]

PdfCharacter:
  - char_unicode: string
  - box: Box {x, y, x2, y2}
  - visual_bbox: VisualBbox
  - pdf_style: PdfStyle {font_id, font_size, graphic_state}
  - render_order: int
  - xobj_id: int

PdfParagraph:
  - pdf_paragraph_composition: PdfParagraphComposition[]
  - box: Box
  - layout_id: string
  - layout_label: string
  - unicode: string (assembled text)
  - first_line_indent: bool

PdfLine:
  - pdf_character: PdfCharacter[]
  - box: Box
```

## Relevance to CiteMine Architecture Simplification

### What MuPDF Already Gives Us

MuPDF `toStructuredText().asJSON()` returns:
```json
{
  "blocks": [{
    "type": "text",
    "lines": [{
      "bbox": {"x": 37, "y": 165, "w": 443, "h": 19},
      "font": {"name": "SourceHanSerifCN-Regular", "family": "serif", "size": 13, "weight": "normal", "style": "normal"},
      "text": "聚合去铁蛋白：作为一种有前景的载体..."
    }]
  }]
}
```

This is equivalent to BabelDOC's IL after ParagraphFinder Stage 2 (characters grouped into lines within blocks). We get:
- **Block-level grouping** (≈ BabelDOC's layout region grouping)
- **Line-level text** with bbox (≈ BabelDOC's PdfLine)
- **Font metadata** (≈ BabelDOC's PdfStyle)

### What We Still Need (from our PostProcessor/ParaSplit)

1. **Heading detection**: font size > body text → heading. BabelDOC uses layout model for this; we can use font size comparison.
2. **Paragraph merging**: MuPDF blocks may over-split. Use the 7-signal merge from ParaSplit (already implemented).
3. **Scanned PDF detection**: Our current method (chars/page < 100) is simpler than BabelDOC's SSIM approach but sufficient.

### What We DON'T Need

- Layout detection model (DocLayout-Heron) — MuPDF blocks are good enough for born-digital
- Image extraction/cropping — online OCR handles this via Markdown
- SLANet table recognition — online OCR handles this
- LayoutDetector.ts, most of LocalExtractor.ts complexity

## Node.js/TypeScript PDF Parsing Ecosystem Survey

**没有 BabelDOC 的等价实现。** 所有 Node.js PDF 库都停留在"提取原始数据"层面，段落检测、阅读顺序、结构化分组需要自己实现。

| 库 | Stars | 能力 | 段落检测 | Font 信息 | 维护 |
|---|-------|------|---------|----------|------|
| **pdf.js-extract** | — | glyph 级 x,y,font | ❌ | ✅ | 活跃 |
| **pdf2json** | 1.9k | 结构化 JSON，坐标+字体 | ❌ | ✅ | 活跃 |
| **pdfreader** | 600+ | 文本项 x,y,w + 行检测 | ❌（只有行） | 部分 | 活跃 |
| **unpdf** | 500+ | pdf.js 现代封装 | ❌ | 部分 | 活跃 |
| **pdf-parse** | 最流行 | 纯文本提取 | ❌ | ❌ | 半活跃 |
| **LibPDF** | 新(2025) | TS-first，解析+签名+生成 | ❌ | ✅（PDFBox 移植） | Beta |
| **pdf-ts** (axflow) | 小 | 纯 TS 文本提取 | ❌ | ❌ | 不活跃 |
| **kordoc** | 新 | HWP/PDF→Markdown | ✅（font-size ratio heading） | ✅ | 新 |
| **pdf_oxide** | Rust/WASM | 4 种阅读顺序策略 | ❌ | ✅ | 活跃 |
| **Kreuzberg** | Rust+NAPI-RS | K-means 层级检测 | 基础 | 部分 | 活跃 |
| **MuPDF** (我们已有) | C+JS binding | block→line→char + font | ❌（需自建） | ✅ 完整 | 稳定 |

**kordoc** 是唯一尝试做 heading 检测的（font size ratio），但专注韩语文档。**pdf_oxide** 有阅读顺序算法（XY-Cut 等 4 种）但不做段落合并。**Kreuzberg** 用 K-means 做文档层级但段落合并基础。

**结论：CiteMine 的 MuPDF + ParaSplit + PostProcessor 组合在 Node.js 生态中是独一无二的——没有现成库能做到学术论文级别的段落检测和结构化提取。** 如果未来做成独立 npm 包开源，有明确的市场空白。

Sources:
- [7 PDF Parsing Libraries for Node.js (2025)](https://strapi.io/blog/7-best-javascript-pdf-parsing-libraries-nodejs-2025)
- [unpdf vs pdf-parse vs pdfjs 2026](https://www.pkgpulse.com/blog/unpdf-vs-pdf-parse-vs-pdfjs-dist-pdf-parsing-extraction-nodejs-2026)
- [pdf2json GitHub](https://github.com/modesty/pdf2json)
- [LibPDF (Documenso)](https://documenso.com/blog/introducing-libpdf-the-pdf-library-typescript-deserves)
- [kordoc GitHub](https://github.com/chrisryugj/kordoc)

## Proposed Architecture (Next Session)

```
PDF input
  ├── born-digital (MuPDF has text layer, chars/page > 100)
  │     → MuPDF stext JSON (blocks + lines + font)
  │     → PostProcessor (heading detection via font size, paragraph merge, dehyphenation)
  │     → ContentRegion[]
  │     → embedding
  │
  └── scanned (MuPDF chars/page < 100)
        → online OCR race (MinerU / PaddleOCR)
        → markdownToRegions()
        → ContentRegion[]
        → embedding
        └── no online provider → error
```

Estimated code reduction: ~500 lines removed (LayoutDetector.ts, SlanetTableRecognizer.ts, image extraction, ONNX session management for these models).
