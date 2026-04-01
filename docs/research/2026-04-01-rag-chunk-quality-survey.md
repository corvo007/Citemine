# RAG Chunk Quality & Provenance Survey

> Date: 2026-04-01
> Status: Research complete
> Scope: Short/noisy chunk filtering, cross-view dedup, chunking strategies, page number tracking
> Projects surveyed: paper-qa, LlamaIndex, LangChain, Docling (IBM), Unstructured.io, Ragas, RAGFlow, Chonkie, Tensorlake

## 1. Short/Noisy Chunk Filtering

### 1.1 Current State: Most Projects Do NOT Filter Short Chunks

A surprising finding: **most leading RAG frameworks have no built-in minimum chunk length threshold**. Filtering happens either upstream (at parsing) or downstream (at retrieval), but rarely at the chunking stage itself.

| Project | Min Length Filter | Where Filtering Happens | Details |
|---------|-----------------|------------------------|---------|
| **paper-qa** | No min length on chunks | Post-chunking validation | Validates first 2 chunks: `sum(len(t.text.replace("\n", "")) for t in texts[:2]) < 20` rejects the *entire document* (not individual chunks) |
| **LangChain** | No | `_join_docs` filters empty-after-strip only | `text.strip()` then `return text or None` — only truly empty strings are removed |
| **LlamaIndex** | No built-in min | Post-retrieval: `SimilarityPostprocessor` | Warns if chunks < 50 tokens but does not filter; min filtering is a retrieval-time concern via node postprocessors |
| **Docling** | No built-in min | `merge_peers` merges small sibling chunks | No `min_chunk_len` parameter exists; Issue #1174 proposed adding `min_tokens=20` — workaround: custom subclass |
| **Unstructured** | `combine_text_under_n_chars` | Pre-chunking element combining | Default = `max_characters` (500). Merges consecutive small text elements before chunking, but only within `by_title` strategy |
| **Chonkie** | Yes: `min_characters_per_chunk` | At chunking time | Only library found with an explicit minimum chunk length parameter |
| **RAGFlow** | Not documented | Upstream (DeepDoc parsing) | DeepDoc layout analysis filters headers/footers at parsing stage, not chunking |

### 1.2 paper-qa: Document-Level Validation, Not Chunk-Level

paper-qa's approach is notable: it validates the **document** is parseable, not individual chunks.

```python
# From docs.py — rejects entire document if first chunks look broken
if (
    not texts
    or len(texts[0].text) < 10
    or (
        sum(len(t.text.replace("\n", "")) for t in texts[:2]) < 20
        or not maybe_is_text("".join(t.text for t in texts[:5]))
    )
):
    raise ValueError("This does not look like a text document")
```

The `maybe_is_text()` function checks character distribution heuristics (ratio of alphanumeric to total characters) to reject binary/corrupted content. But individual short chunks within a valid document pass through without filtering.

The `chunk_pdf` function has one guard for the final residual chunk:

```python
# Only save the last chunk if it contains more than just overlap content
if len(split) > overlap or not texts:
    texts.append(_make_chunk(...))
```

This prevents creating a tiny trailing chunk that's just overlap content (default overlap=250 chars). This is the closest paper-qa gets to minimum length filtering.

### 1.3 Unstructured: Element-Level Combining

Unstructured's `combine_text_under_n_chars` is the most sophisticated production approach:

```python
# chunk_by_title strategy parameters
max_characters=500          # hard max
new_after_n_chars=500       # soft max (start new chunk)
combine_text_under_n_chars=500  # merge small sections below this
```

How it works: partitioning often misidentifies short text blocks as `Title` elements, creating many tiny "sections." `combine_text_under_n_chars` merges consecutive text pre-chunks when the first is smaller than the threshold AND both fit within the chunking window. Setting to 0 disables combining.

**Key insight**: Unstructured differentiates by element type — `Table` elements are **always isolated** (never combined with text). This means a 10-character table caption stays as its own chunk, but a 10-character text paragraph gets merged into an adjacent chunk.

### 1.4 Docling: Peer Merging (Structure-Aware)

Docling's `merge_peers` (default: True) merges undersized consecutive chunks **only when they share the same heading metadata**:

```python
# From HybridChunker._merge_chunks_with_matching_metadata
if headings == current_headings and self._count_chunk_tokens(candidate) <= self.max_tokens:
    # Extend window — merge chunks
else:
    # Commit current window as output
```

**Limitation**: Chunks with different headings remain separate even if tiny. This is an active pain point — Issue #1174 shows users getting many standalone 5-10 token chunks from medical PDFs that hurt retrieval quality. The workaround is a custom `min_tokens=20` subclass.

### 1.5 Recommendations for CiteMine

Based on the survey, a practical approach:

1. **Whitespace/pipe-only filter** (already done in `batchEmbedChunk`): `text.replace(/[|\s\-]/g, "").length === 0`
2. **Minimum character threshold**: 50 chars post-strip. Below this, merge into adjacent chunk or skip embedding. No major project uses < 20 or > 100.
3. **Differentiate by content type**: Tables/figures should have lower threshold (even a short caption like "Figure 3. IC50 values" is meaningful for retrieval). Pure text below 50 chars is likely noise (headers, page numbers, formatting artifacts).
4. **Residual chunk guard**: Follow paper-qa's pattern — don't create a final chunk that's just overlap content.

---

## 2. Cross-View Deduplication

### 2.1 Current State: Almost No Project Handles This

Cross-view deduplication (same content appearing as both text chunk and image caption/table text) is a **largely unsolved problem** in open-source RAG. Most projects either:
- Don't detect it (LangChain, LlamaIndex, paper-qa)
- Handle it architecturally by keeping element types separate (Unstructured, Docling)
- Punt to the retrieval layer (use reranker to naturally deduplicate)

| Project | Cross-View Dedup | Approach |
|---------|-----------------|----------|
| **paper-qa** | Media dedup only | `list(dict.fromkeys(text.media))` — deduplicates identical `ParsedMedia` objects by identity, not content |
| **LangChain** | None | No concept of "views" — everything is a Document |
| **LlamaIndex** | None | Nodes are independent; no cross-node dedup |
| **Unstructured** | Architectural isolation | `Table` elements are never combined with `CompositeElement` text chunks — separate by type, not by content |
| **Docling** | Type-aware chunking | Tables, figures, and text are processed through different paths in HybridChunker; TitleItem/SectionHeaderItem are excluded from body chunks |
| **RAGFlow** | Vision page dedup | `vision_pages_done` set tracks which pages have been vision-indexed, preventing re-indexing same page for both text and visual |
| **Tensorlake** | Not mentioned | Focus is on citation anchors, not content dedup |

### 2.2 Practical Deduplication Strategies Found in Production

**Strategy 1: Normalized text hashing (Databricks, Milvus)**
```python
# Hash normalized text before indexing
normalized = text.lower().strip().replace("\s+", " ")
content_hash = hashlib.md5(normalized.encode()).hexdigest()
# Skip if hash already in index
```
Simple, cheap, catches exact duplicates. Misses near-duplicates (e.g., table text "IC50: 5.2 nM" vs caption "IC50 value of 5.2 nM").

**Strategy 2: MinHash LSH (Milvus 2.6)**
Approximate near-duplicate detection at scale. MinHash compresses documents into compact signatures; LSH groups likely matches. Designed for millions of documents, overkill for per-paper dedup.

**Strategy 3: Embedding similarity threshold**
Embed both views, compare cosine similarity. If > 0.95, keep only the longer/richer version. More expensive but catches semantic duplicates.

**Strategy 4: Architectural separation (Unstructured, Docling)**
Don't deduplicate — keep different representations as different "views" of the same content. The retrieval layer (RRF fusion + reranker) naturally handles it by boosting the best representation for a given query. This is arguably the correct approach for RAG systems that support multi-view retrieval.

### 2.3 Relevance to CiteMine

CiteMine already uses a multi-view architecture (`lexical_text`, `caption_text`, `structure_summary`, `keywords`, `visual_embedding`). The existing RRF fusion with `objectId`-level dedup in `RRF.ts` already handles this: multiple views of the same object compete, and only the best-scoring view's candidate is kept per objectId.

**Assessment**: CiteMine's current architecture is aligned with industry best practice. The `objectId`-keyed RRF dedup is equivalent to Docling/Unstructured's architectural separation approach. No additional cross-view content dedup is needed — the retrieval layer already handles it.

**One improvement opportunity**: When creating `caption_text` views, check if the caption text is a substring of the corresponding `lexical_text` view. If it's > 90% overlap, skip creating the separate caption view (saves embedding cost without losing retrieval quality).

---

## 3. Chunking Strategies

### 3.1 Word-Boundary-Aware Splitting

| Project | Word Boundary Method | Details |
|---------|---------------------|---------|
| **paper-qa** | Token-level (tiktoken) | `chunk_text()` tokenizes with `cl100k_base`, splits on token boundaries, then decodes. **Never cuts mid-word** because tokens are subword units. `chunk_pdf()` uses character-level splitting (can cut mid-word). |
| **LangChain** | Recursive separator hierarchy | Default separators: `["\n\n", "\n", " ", ""]`. Falls through to space-split before character-split. For CJK: add `"．"`, `"。"` separators. |
| **LlamaIndex** | Sentence-first | `SentenceSplitter` splits into sentences first, then merges to target size. Keeps sentences intact. |
| **Docling** | Token-aware | `HybridChunker` uses tokenizer aligned with embedding model. Oversized text chunks go through `semchunk.chunkerify()` for semantic splitting. |
| **Unstructured** | Element-boundary | Splits at element boundaries (paragraph, table, title). Oversized elements use text-splitting with overlap. |
| **Chonkie** | Multiple strategies | `SentenceChunker` respects sentence boundaries; `RecursiveChunker` uses configurable separators. |

**Best practice**: Token-level splitting (paper-qa, Docling) is the gold standard — it guarantees no mid-word cuts and aligns chunk size with embedding model token limits. LangChain's recursive separator approach is the most widely used, with space-split as the penultimate fallback.

### 3.2 Overlapping vs Non-Overlapping Chunks

| Project | Default Overlap | Overlap Mechanism |
|---------|----------------|-------------------|
| **paper-qa** | 250 chars (~45 tokens) | Character-level: `split = split[chunk_chars - overlap:]` |
| **LangChain** | 200 chars (configurable) | `chunk_overlap` in `_merge_splits` — pops from front until within overlap budget |
| **LlamaIndex** | 20 tokens (SentenceSplitter) / 200 (default) | Token-level overlap in SentenceSplitter |
| **Docling** | 0 (none) | No overlap — relies on structure-aware boundaries |
| **Unstructured** | 0 (default) | `overlap` param exists but defaults to 0; `overlap_all=False` means overlap only on text-split of oversized elements |

**Key finding**: A January 2026 systematic analysis found overlap provided "no measurable benefit" for retrieval quality while increasing indexing cost. However, the Vectara NAACL 2025 paper found 10-20% overlap is standard practice. The consensus: **small overlap (5-10%) is cheap insurance, not harmful, but not transformative**.

paper-qa's 250/5000 = 5% overlap is conservative. LangChain's recommended 50-100/512 = 10-20% is the benchmark default.

### 3.3 Sentence-Aware Splitting

| Project | Sentence Detection Method |
|---------|--------------------------|
| **paper-qa** | `chunk_text()`: tiktoken tokenization (token boundaries approximate sentence boundaries). `chunk_pdf()`: no sentence awareness — pure character split. |
| **LangChain** | Recursive: `"\n\n" > "\n" > " " > ""`. Sentence-level splitting via `"\n"` separator. For explicit sentence splitting: `NLTKTextSplitter` or `SpacyTextSplitter`. |
| **LlamaIndex** | `SentenceSplitter`: regex-based sentence detection + merge to target size. `SentenceWindowNodeParser`: single-sentence nodes with surrounding window in metadata. |
| **Chonkie** | `SentenceChunker`: uses `Intl.Segmenter` (TS version) or `spaCy`/`nltk` for sentence detection. |
| **CiteMine (current)** | `splitSentences()` regex in `EmbeddingWriter.ts`, greedy merge to maxChars. |

**CiteMine assessment**: The current `splitSentences()` + greedy merge approach in `EmbeddingWriter.ts` is already sentence-aware. This is aligned with best practice. The main gap is that it doesn't use `Intl.Segmenter` for CJK language support.

### 3.4 Contextual Chunk Headers (CCH)

| Project | Header Strategy | Implementation |
|---------|----------------|----------------|
| **paper-qa** | Document name in chunk name | `Text.name = f"{doc.docname} pages {name}"` — but this is metadata, not prepended to embedding text |
| **LlamaIndex** | `include_metadata=True` | Metadata string (including document title) is prepended to node text before embedding. `metadata_str` is counted toward `chunk_size`. If metadata > chunk_size, warning is raised. |
| **Docling** | Heading chain in metadata | `DocMeta.headings` preserves the heading hierarchy. Not prepended to text by default. |
| **Unstructured** | Not built-in | Page boundaries tracked via `multipage_sections` but no automatic header prepending |
| **Anthropic (reference)** | Contextual Retrieval | LLM-generated 50-100 token prefix per chunk. -49% retrieval failure rate (+BM25), -67% (+reranker). Cost: ~$1/million tokens with prompt caching. |

**Key data point from prior survey**: Zero-cost CCH (prepend document title + section heading) achieved +27.9% improvement on KITE benchmark (Nike case: similarity 0.106 -> 0.922).

**CiteMine status**: Commit 0552b77 implemented contextual chunk headers. The `caption` field stores section headings, and these are prepended to embedding text. This is aligned with best practice.

### 3.5 Chunk Size Optimization

| Source | Recommended Size | Context |
|--------|-----------------|---------|
| **paper-qa** | 5000 chars (~900 tokens) | Large chunks for scientific papers — captures full paragraphs/methods sections |
| **LangChain** | 512 tokens default | RecursiveCharacterTextSplitter benchmark default |
| **LlamaIndex** | 1024 tokens default | SentenceSplitter default |
| **NVIDIA 2024** | 256-512 for factoid, 1024+ for analytical | Query type determines optimal size |
| **Vectara NAACL 2025** | 400 tokens best overall | Tested 25 configs x 48 models: fixed-size 400 tokens dominated |
| **Firecrawl 2026 benchmark** | 512 tokens with 50-100 overlap | 69% accuracy — best production default |
| **Docling** | Tokenizer-aware (model-dependent) | HybridChunker aligns to embedding model's token limit |

**For CiteMine**: Scientific papers benefit from larger chunks (paper-qa's 5000 chars is deliberate — full paragraphs carry more context than fragments). CiteMine's current `maxInputChars` from settings is the right approach, letting the embedding model's context window drive chunk size.

---

## 4. Page Number Tracking Through the Pipeline

### 4.1 paper-qa: The Gold Standard for Academic RAG

paper-qa tracks page numbers end-to-end through a clean architecture:

**Step 1: Parsing** — `ParsedText.content` is a `dict[str, str | tuple[str, list[ParsedMedia]]]` where **keys are page numbers as strings**:
```python
# PDF parser returns:
content_dict["1"] = (page_text, media_list)  # Page 1
content_dict["2"] = (page_text, media_list)  # Page 2
```

**Step 2: Chunking** — `chunk_pdf()` tracks which pages contribute to each chunk via a `pages` list:
```python
pages: list[str] = []
for page_num, page_contents in parsed_text.content.items():
    split += page_text
    pages.append(page_num)
    while len(split) > chunk_chars:
        texts.append(_make_chunk(..., pages[0], pages[-1]))  # Page range
        pages = [page_num]  # Reset to current page
```

**Step 3: Chunk naming** — Page range is encoded in the `Text.name` field:
```python
def _make_chunk(..., lower_page, upper_page):
    name = "-".join([lower_page, upper_page])
    return Text(text=text, name=f"{doc.docname} pages {name}", ...)
# Result: "Smith2024 pages 3-5"
```

**Step 4: Media association** — Each chunk gets media from all pages it spans:
```python
for pg_num in range(int(lower_page), int(upper_page) + 1):
    pg_contents = parsed_text.content.get(str(pg_num))
    if isinstance(pg_contents, tuple):
        media.extend(pg_contents[1])
```

**Step 5: Citation** — The `Text.name` field (containing page range) is used directly in citations shown to the user. No separate page metadata field needed.

**Key design choice**: Page info lives in `Text.name` (a human-readable string), not a structured metadata field. This is simple but means page numbers must be parsed from strings for programmatic use.

### 4.2 LlamaIndex: Metadata-Based Page Tracking

LlamaIndex stores page numbers in structured metadata:

```python
# SimpleDirectoryReader loads each PDF page as a separate Document
doc.metadata = {
    "page_label": "6",        # Page number as string
    "file_name": "paper.pdf",
    "file_path": "/path/to/paper.pdf"
}
```

When `SentenceSplitter` creates nodes from a page-Document, the node inherits the parent's metadata:
```python
node.metadata["page_label"] = "6"  # Propagated from parent Document
```

For the citation pipeline, LlamaIndex has a dedicated `CitationQueryEngine` that can reference `page_label` in generated answers.

**Advantage over paper-qa**: Structured metadata is queryable/filterable. You can filter retrieval results by page range.
**Disadvantage**: Each page is a separate Document, so cross-page content requires additional handling.

### 4.3 Docling: ProvenanceItem with BBox

Docling provides the richest provenance model:

```python
# Each DocItem carries:
class ProvenanceItem:
    page_no: int           # Page number (0-indexed)
    bbox: BoundingBox      # x1, y1, x2, y2 coordinates
    charspan: tuple[int, int]  # Character span in source text

# Chunks preserve provenance via meta.doc_items:
chunk.meta.doc_items = [
    {"self_ref": "#/texts/72", "prov": [{"page_no": 3, "bbox": {...}}]},
    {"self_ref": "#/texts/73", "prov": [{"page_no": 3, "bbox": {...}}]}
]
```

**Known issue** (Discussion #1012): Page numbers can be lost when exporting to Markdown/HTML and re-importing. The fix is to export as JSON (preserves full DoclingDocument structure) rather than lossy text formats.

Each chunk's page numbers can be reconstructed by iterating `meta.doc_items[*].prov[*].page_no`.

### 4.4 Unstructured: Element Metadata + orig_elements

Unstructured tracks page numbers at the element level:

```python
# Each element carries:
element.metadata.page_number = 3
element.metadata.coordinates = {...}  # Bounding box
element.metadata.element_id = "abc123"
```

After chunking, the original elements are preserved:
```python
# Access original elements (including their page numbers):
chunk.metadata.orig_elements  # Base64 gzipped original elements
# Deserialize:
elements = elements_from_base64_gzipped_json(chunk.metadata.orig_elements)
# Each element retains its page_number
```

The `multipage_sections=True` (default) allows chunks to span pages. Setting `multipage_sections=False` forces page boundaries to be chunk boundaries.

### 4.5 Tensorlake: Citation Anchors with BBox

Tensorlake's approach is the most citation-focused:

```python
# Inline citation anchors in chunk text:
text = "CDSMOTE reduces class imbalance <c>2.1</c> by clustering..."
# Format: <c>[page_num].[reading_order]</c>

# Metadata stored alongside vector:
{
    "citations": {
        "2.1": {"page": 23, "bbox": {"x1": 12, "y1": 15, "x2": 149, "y2": 328}},
        "2.2": {"page": 23, "bbox": {"x1": 12, "y1": 35, "x2": 360, "y2": 400}}
    }
}
```

The LLM receives chunks with `<c>` anchors and outputs citation IDs that map back to page + bbox coordinates.

### 4.6 Comparison and Recommendations for CiteMine

| Aspect | paper-qa | LlamaIndex | Docling | Unstructured | Tensorlake |
|--------|----------|------------|---------|--------------|------------|
| Page storage | In `Text.name` string | `metadata["page_label"]` | `ProvenanceItem.page_no` | `metadata.page_number` | Inline `<c>` anchors + metadata |
| Granularity | Page range per chunk | Single page per Document | Per-element with BBox | Per-element with BBox | Per-sentence with BBox |
| Cross-page chunks | Yes (range) | Need custom logic | Yes (multiple doc_items) | Configurable (`multipage_sections`) | Yes (anchors span pages) |
| BBox support | No | No | Yes | Yes | Yes |
| Programmatic access | Parse from string | Direct field access | Direct field access | Via orig_elements deser | Direct field access |

**CiteMine's current approach**: `pageNum` is stored in `retrieval_views` and `EmbeddingRecord`, propagated through the pipeline as a structured integer field. This is closer to LlamaIndex's approach than paper-qa's string-encoding approach, and is the correct design for programmatic use.

**Gap**: CiteMine does not currently track page *ranges* for chunks that span pages. The `pageNum` field stores a single integer. For academic citation, showing "pages 3-5" is more informative than "page 3". Consider:
- Storing `pageStart` and `pageEnd` (or `pageNum` as the start page of a chunk)
- This is primarily a display concern — the current single-page-number approach is sufficient for retrieval

---

## 5. Summary: Key Actionable Findings

### What CiteMine Already Does Well
1. **Sentence-aware splitting** — `splitSentences()` + greedy merge
2. **Contextual chunk headers** — caption/section heading prepended to embedding text
3. **Multi-view architecture** — `lexical_text`/`caption_text`/`visual_embedding` with RRF fusion handles cross-view dedup architecturally
4. **Structured page number tracking** — `pageNum` in `retrieval_views` and `EmbeddingRecord`
5. **Empty/whitespace filtering** — already filters empty and pipe/whitespace-only chunks

### Gaps to Consider
1. **No minimum chunk length** — Very short text chunks (< 50 chars) get embedded. Add a minimum threshold with content-type differentiation (text: 50 chars, tables/captions: 20 chars).
2. **No overlap between chunks** — Docling and Unstructured default to 0 overlap, so this is defensible. But paper-qa (5%) and LangChain (10-20%) use overlap by default. Consider 5-10% overlap for `lexical_text` views.
3. **No page range tracking** — Single `pageNum` per chunk. For citation display, consider tracking the page range (start/end) when a chunk spans multiple pages.
4. **CJK sentence splitting** — `splitSentences()` regex may not handle Chinese/Japanese sentence boundaries correctly. `Intl.Segmenter` is the zero-dependency solution for this.
5. **Residual chunk guard** — paper-qa's pattern of skipping the last chunk if `len(split) <= overlap` prevents tiny trailing chunks. CiteMine's `chunkText()` doesn't have this guard.

### Low-Priority / Not Recommended
- **Semantic chunking** (embedding-based split point detection): Vectara NAACL 2025 showed no benefit over fixed-size splitting. Not worth the computational cost.
- **Content-hash dedup across views**: CiteMine's RRF already handles this at retrieval time. Adding hash-based dedup at ingestion would add complexity without measurable benefit.
- **LLM-based contextual retrieval** (Anthropic): Significant quality improvement but $1/M tokens cost. Consider for future "premium" tier only.

## Sources

### Project Repositories & Documentation
- [paper-qa (Future-House)](https://github.com/Future-House/paper-qa) — `src/paperqa/readers.py`, `types.py`, `docs.py`
- [LangChain TextSplitter](https://github.com/langchain-ai/langchain/blob/master/libs/text-splitters/langchain_text_splitters/base.py)
- [LlamaIndex SentenceSplitter](https://developers.llamaindex.ai/python/framework-api-reference/node_parsers/sentence_splitter/)
- [LlamaIndex Node Postprocessors](https://docs.llamaindex.ai/en/stable/module_guides/querying/node_postprocessors/node_postprocessors/)
- [Docling Chunking Concepts](https://docling-project.github.io/docling/concepts/chunking/)
- [Docling HybridChunker source](https://github.com/docling-project/docling-core/blob/main/docling_core/transforms/chunker/hybrid_chunker.py)
- [Docling Issue #1174: min_tokens threshold](https://github.com/docling-project/docling/issues/1174)
- [Unstructured Chunking Docs](https://docs.unstructured.io/open-source/core-functionality/chunking)
- [Unstructured chunk_by_title source](https://github.com/Unstructured-IO/unstructured/blob/main/unstructured/chunking/title.py)
- [Chonkie](https://github.com/chonkie-inc/chonkie)
- [RAGFlow DeepDoc](https://github.com/infiniflow/ragflow/tree/main/deepdoc)

### Research & Benchmarks
- [Vectara NAACL 2025](https://aclanthology.org/2025.findings-naacl.114/) — Fixed-size beats semantic chunking
- [NVIDIA Chunking Benchmark 2024](https://developer.nvidia.com/blog/finding-the-best-chunking-strategy-for-accurate-ai-responses/)
- [Anthropic Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- [Tensorlake Citation-Aware RAG](https://www.tensorlake.ai/blog/rag-citations)
- [Firecrawl 2026 Benchmark Guide](https://www.firecrawl.dev/blog/best-chunking-strategies-rag)
- [Chroma Research: Evaluating Chunking](https://research.trychroma.com/evaluating-chunking)

### CiteMine Prior Survey
- [2026-03-29 Chunking Strategy Survey](../research/2026-03-29-chunking-strategy-survey.md) — baseline survey this report extends
