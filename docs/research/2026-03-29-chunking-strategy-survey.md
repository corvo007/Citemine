# RAG 文本分割策略调研

> 日期：2026-03-29
> 状态：调研完成，设计方案已确认
> 前置依赖：无（独立调研，为 embedding 管线改进提供依据）

## 1. 问题定义

当前 CiteMine 的 embedding 分割是纯字符滑窗（`EmbeddingWriter.chunkText()`：4000 char 硬切 + 200 char overlap），HTML 全文提取的 section 级 region 可能 8000+ 字符，会被从句子中间硬切，导致召回半截句子。此外，embedding 文本不包含论文标题和 section 标题等上下文信息，检索时缺乏文档级语境。

**成功标准**：找到计算开销为零或极低、但能显著提升检索召回质量的分割策略。

## 2. 调研发现

### 2.1 分割方法论综述

**方法全景（从简单到复杂）：**

| 方法 | 机制 | 计算开销 | 相对 baseline 质量提升 | 适用场景 |
|------|------|---------|----------------------|---------|
| Fixed-size char/token | 按 N 字符切，overlap M | 近零 | Baseline (0%) | 原型、无结构文本 |
| Sentence-boundary-aware | 在句号/问号/换行处切，合并到目标大小 | 近零（regex/Intl.Segmenter） | +3-5% recall | **多数生产 RAG 的最佳默认选择** |
| Recursive character | 层级分隔符：`\n\n` > `\n` > ` ` > `""`，递归到目标大小 | 近零 | +2-4%；88-89.5% recall (Chroma) | 通用结构化文本 |
| Structure-aware | 按文档标题/section/段落切分 | 近零（需结构化输入） | +5-10% | **学术论文、HTML、Markdown** |
| Semantic (breakpoint) | 每句 embed，cosine 下降处切分 | 中等（每句一次 embedding） | +1-3%（vs recursive，Chroma）；**Vectara NAACL 不一致** | 多主题无结构文档 |
| Semantic (cluster) | 全局优化——最大化 chunk 内 cosine | 中高 | 0.913 recall (Chroma)，~2% over recursive | chunk 必须最大化内聚时 |
| Late chunking | 长上下文模型 embed 全文 token，再按 chunk mean pool | 中等（1 次长文档 embed） | +3.6% avg (BEIR)；+24.47% avg (Jina benchmark) | 需 jina-embeddings-v3 等长上下文模型 |
| Proposition-level (Dense-X) | LLM 分解为原子命题 | 高（LLM per chunk） | +22.5-35% Recall@5（无监督 retriever） | 事实性短答案查询 |
| Contextual Retrieval (Anthropic) | LLM 生成 50-100 token 上下文前缀 | 中等（LLM per chunk，可 cache） | -49% 检索失败率（+BM25）；-67%（+reranker） | 追求极致检索质量 |

**关键结论**：
- Vectara NAACL 2025 论文（25 种配置 × 48 个 embedding 模型）：**fixed-size chunking 在文档检索、证据检索、答案生成三个任务上全面优于 semantic chunking**，语义分块的计算开销不值得。
- Chroma Research：LLM-based semantic chunker recall 0.919 vs RecursiveCharacterTextSplitter 400 tokens 0.885-0.895，差距仅 ~3%。
- NVIDIA 2024 benchmark：query type 决定最优 chunk size——factoid 256-512 tokens，analytical 1024+。

**信息来源**：
- [Vectara NAACL 2025](https://aclanthology.org/2025.findings-naacl.114/)
- [NVIDIA Chunking Benchmark](https://developer.nvidia.com/blog/finding-the-best-chunking-strategy-for-accurate-ai-responses/)
- [Chroma Research](https://research.trychroma.com/evaluating-chunking)
- [Firecrawl 2026 Guide](https://www.firecrawl.dev/blog/best-chunking-strategies-rag)

### 2.2 语义分割方法

**Embedding-based 语义分割**：Greg Kamradt 提出 5 级分割方法，Level 4 为语义分割——每句 embed，相邻句子 cosine 下降处切分。改进版 Max-Min Semantic Chunking 比较 chunk 内聚性 vs 新句子适配性，自适应性更强。

**计算开销问题**：一篇 5000 词论文约 200 句，需要 200 次 embedding 调用仅用于决定分割点。这是在入库 embedding 之外的额外开销——分割完后还要重新 embed 每个 chunk。对 CiteMine 走远程 vLLM API 的架构不划算。

**零开销替代方案**：
- **text-splitter (Rust crate)**：Unicode 语义层级方法（段落 > 换行 > 句子 > 词），纯规则驱动
- **Intl.Segmenter (V8 内置)**：ECMAScript 标准 API，`new Intl.Segmenter(locale, { granularity: "sentence" })`，零依赖，C++ 实现，原生支持中英文
- **Chunk/memchunk**：SIMD 加速，1TB/s 吞吐，整个 Wikipedia 120ms
- **Chonkie-TS**：TypeScript 移植版，含 Token/Sentence/Recursive/Table chunker

**"孤儿 chunk" 问题**：传统分割器贪心填满后剩余部分极小，太短无法独立携带语义。解法：平衡分割，让所有 chunk 尽量接近相同大小。

**信息来源**：
- [Greg Kamradt 5 Levels](https://github.com/FullStackRetrieval-com/RetrievalTutorials/blob/main/tutorials/LevelsOfTextSplitting/5_Levels_Of_Text_Splitting.ipynb)
- [Milvus Max-Min Chunking](https://milvus.io/blog/embedding-first-chunking-second-smarter-rag-retrieval-with-max-min-semantic-chunking.md)
- [arXiv:2410.13070](https://arxiv.org/abs/2410.13070)
- [Shelby Jenkins: Text Segmentation](https://shelbyjenkins.github.io/blog/text-segmentation-1/)

### 2.3 Late Chunking / Contextual Retrieval

**Late Chunking (Jina)**：用长上下文 embedding 模型先处理整篇文档的 token embeddings，然后 mean pool 切分 chunk。保留跨 chunk 的长距离上下文依赖。

- **架构限制**：需要 token-level embedding API（`pooling_task="token_embed"`）。vLLM 标准 `/v1/embeddings` 返回单个 vector，不返回 per-token vectors。理论上 vLLM 支持但返回 payload 巨大（8192 tokens × 1024 dims = 8M floats/doc）。
- **效果有限**：BEIR benchmark 仅 +3.6% avg。文档越长优势越大，短文档可忽略。
- **结论**：与当前 vLLM 标准 embedding API 架构不兼容，不推荐。

**Contextual Retrieval (Anthropic)**：LLM 生成 50-100 token 上下文摘要 prepend 到每个 chunk。效果显著：-35%（embeddings only）、-49%（+BM25）、-67%（+reranker）检索失败率。但需要 LLM per chunk（$1.02/百万 token，可 prompt cache）。

**Contextual Chunk Headers (CCH)**：最廉价有效方案——prepend 文档标题 + section heading 到每个 chunk。**零 LLM 开销**。Nike 案例：similarity 从 0.106 → 0.922。KITE benchmark：**+27.9% 改进**。

- **CiteMine 现状差距**：`caption` 字段存了 section heading，但 `lexical_text` view 只包含纯文本，没有 prepend 标题/heading。section heading 单独作为 `caption_text` view embed，与主 embedding 分离。

**信息来源**：
- [Jina Late Chunking](https://jina.ai/news/late-chunking-in-long-context-embedding-models/)
- [arXiv:2409.04701](https://arxiv.org/abs/2409.04701)
- [Anthropic Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- [RAG Techniques: CCH](https://github.com/NirDiamant/RAG_Techniques/blob/main/all_rag_techniques/contextual_chunk_headers.ipynb)
- [arXiv:2504.19754](https://arxiv.org/html/2504.19754v1)

### 2.4 学术论文场景最佳实践

**paper-qa (Future-House) 实现**：
- 默认 `chunk_chars=5000`，`overlap=250`。高质量配置推荐 `chunk_chars=7000`。
- FutureHouse 工程博客：测试 3000/9000/15000 字符，**~9000 字符（约 2250 token）是最优平衡点**。但 top-k >= 20 时差异缩小。
- 两种 parser：PyMuPDF（简单 overlap 切分）和 Grobid（结构化 section 切分）。Grobid 少 44% 字符/论文，表格更好，但 LitQA2 QA 准确率差异不大。

**最优 chunk size 取决于查询类型**：
- arXiv:2505.21700 跨 6 数据集测试：SQuAD 64 token 最优，NarrativeQA 1024 token 最优，TechQA 1024 token 最优。
- Decoder-based 模型（如 Qwen Embedding）在大 chunk（512-1024）上 recall 高 5-8%。
- 学术论文查询通常需要上下文（方法细节、结果解读），**256-512 token 是合理中间值**。

**结构感知分割显著优于固定窗口**：
- PMC 临床决策支持研究：自适应 chunking 87% 准确率 vs 固定 1000 char 13%，p=0.001。F1 从 0.24 升至 0.64。
- Section 边界（Abstract/Introduction/Methods/Results/Discussion）是天然语义边界。

**多粒度索引 (Mix-of-Granularity)**：
- arXiv:2406.00456：训练 router 根据查询动态选择最优粒度。PubMedQA 上 router 最频繁选择最细粒度。
- 层级检索（Parent-Child）：小 chunk 检索精确匹配，返回大 chunk 给 LLM。3 层最优。

**Qwen3-VL-Embedding-2B 特性**：
- 32K token 上下文窗口，当前 `maxInputChars=4000`（约 1000 token）非常保守。
- Decoder-based，理论上在较大 chunk 上表现更好。

**信息来源**：
- [paper-qa GitHub](https://github.com/Future-House/paper-qa)
- [FutureHouse Engineering Blog](https://www.futurehouse.org/research-announcements/engineering-blog-journey-to-superhuman-performance-on-scientific-tasks)
- [arXiv:2505.21700](https://arxiv.org/html/2505.21700v2)
- [PMC: Adaptive Chunking](https://pmc.ncbi.nlm.nih.gov/articles/PMC12649634/)
- [Chroma Research](https://www.trychroma.com/research/evaluating-chunking)
- [arXiv: Mix-of-Granularity](https://arxiv.org/html/2406.00456v2)

### 2.5 性能与效果 Benchmark

**核心数据**：

| 方法 | Recall | 来源 |
|------|--------|------|
| RecursiveCharacterTextSplitter 400 tokens | 88-89.5% | Chroma Research |
| LLM-based Semantic Chunker | 91.9% | Chroma Research |
| Contextual Retrieval (embed only) | -35% failure rate | Anthropic |
| Contextual Retrieval + BM25 | -49% failure rate | Anthropic |
| Contextual Retrieval + BM25 + Reranker | -67% failure rate | Anthropic |
| Contextual Chunk Headers (title + heading) | +27.9% improvement | KITE benchmark |
| Late Chunking | +3.6% avg (BEIR) | arXiv:2409.04701 |
| Dense-X Proposition | +22.5-35% Recall@5 | EMNLP 2024 |
| Structure-aware (PMC study) | 87% vs 13% accuracy | PMC 2024 |

**Overlap 效果**：10-20% overlap 是经验推荐值，恢复边界处丢失上下文。Chroma 发现去掉 overlap 反而提升 IoU（overlap 引入冗余被 IoU 惩罚），但这是 precision-focused 指标，recall 仍受益于 overlap。

**"Lost in the Middle"**：大 chunk 给 LLM 时，中间部分信息更容易被忽略（-30% 性能）。这是生成端问题，不直接影响 embedding 检索，但支持用较小 chunk 检索。

**信息来源**：
- [Chroma Research](https://research.trychroma.com/evaluating-chunking)
- [Anthropic Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- [arXiv: Lost in the Middle](https://arxiv.org/abs/2307.03172)
- [AI21: Query-Dependent Chunking](https://www.ai21.com/blog/query-dependent-chunking/)

## 3. 设计讨论过程

### 3.1 核心方向选择

**选项**：
- A) Embedding-based semantic chunking — 每句 embed，cosine 断点切分
- B) 结构感知分割 + 句子边界对齐 + Contextual Headers — 零额外计算
- C) Late chunking — 长上下文模型先 embed 全文再 pool

**结论**：选 B。

**原因**：
1. Vectara NAACL 2025 实证：semantic chunking 不值得计算开销（仅 +2-3% recall）
2. Late chunking 与 vLLM 标准 embedding API 架构不兼容
3. CiteMine 已有结构化数据（section heading、段落），但 chunking 层完全忽略了这些结构
4. Contextual Chunk Headers 零成本但 +27.9% 改进，是 ROI 最高的单一改动

### 3.2 maxInputChars 调整

当前 4000 字符（~1000 token）对 Qwen3-VL-Embedding-2B（32K context）非常保守。Decoder-based 模型在大 chunk 上表现更好。但学术查询需要精确匹配，过大 chunk 会稀释向量。

**结论**：维持当前 maxInputChars 不变（4000 char），通过改进分割质量而非增大 chunk 来提升召回。后续可通过 A/B 测试调整。

## 4. 设计方案

### 4.1 改动 1: Contextual Chunk Headers

在 `ObjectProjection.ts` 的 `generateViews()` 中，为 `lexical_text` view 的 content 前 prepend 上下文前缀：

```
[{paper_title}] > [{section_heading}]: {chunk_content}
```

- `paper_title` 从 `metadata.title` 获取（需要在 projection 阶段传入）
- `section_heading` 从 `region.caption` 获取
- 如果两者都缺失，不加前缀（fallback 到当前行为）
- 前缀不计入 maxChars 限制（前缀是上下文，不是检索内容）

**影响范围**：
- `ObjectProjection.ts`: `projectRegions()` 签名增加 `title?: string` 参数
- `Ingestion.ts`: `writeProjectedToSqlite()` 在调用 projection 时传入 title
- FTS5 也受益（标题/heading 进入全文索引）

### 4.2 改动 2: 句子边界对齐

替换 `EmbeddingWriter.ts` 中的 `chunkText()` 为句子感知版本。

**Intl.Segmenter 精确度实测**（2026-03-29）：

裸用 `Intl.Segmenter` 对学术文本不够好——ICU UAX29 规则"句号 + 空格 + 大写 = 新句子"导致 `Dr. Smith`、`U.S. Food`、`Prof. Johnson` 全部误断。V8 的 `ss=standard`（ICU 缩写抑制标签）实测无效果。

解决方案：两层后处理。

1. **缩写合并**：已知学术缩写列表（`Dr.` `Prof.` `Fig.` `Ref.` `U.S.` 等）匹配后不断句
2. **短碎片合并**：< 40 字符的片段并入相邻句子，兜底所有漏网缩写

实测通过全部 case：`Dr. Smith`、`U.S.A.`、`Smith et al. (2024)`、`如Fig. 3所示`（中英文混排）、真实 Methods 段落（MTT assay, IC50, GraphPad Prism）。

**零外部依赖**：`Intl.Segmenter`（V8 原生 C++，Node.js 16+，ICU 标准，中英文支持）+ ~40 行后处理。

**边界情况**：单个句子 > maxChars → fallback 到字符切分（保留当前行为）。

### 4.3 改动 3: HTML 路径段落级分割

在 `FullText/types.ts` 的 `convertToContentRegions()` 中，对长 section 按段落拆分：

```typescript
for (const section of extracted.sections) {
  const paragraphs = section.text.split(/\n\n+/).filter(p => p.trim().length > 0);

  if (paragraphs.length <= 1 || section.text.length <= TARGET_CHARS) {
    // 短 section 保持原样
    regions.push({ type: "text", pageNum: pageNum++, content: section.text, caption: section.heading, imagePath: null });
  } else {
    // 长 section 按段落拆分，每个段落继承 section heading
    for (const para of paragraphs) {
      regions.push({ type: "text", pageNum: pageNum++, content: para, caption: section.heading, imagePath: null });
    }
  }
}
```

**TARGET_CHARS**：与 maxInputChars 一致（4000），只有超长 section 才会被拆分。

### 4.4 不做的事

- **Semantic chunking (embedding-based)**：Vectara NAACL 2025 证明 ROI 不值得
- **Late chunking**：需要 token-level embedding API，与 vLLM 标准接口不兼容
- **Proposition-level indexing**：需要 LLM per chunk，开销太大
- **Contextual Retrieval (full Anthropic)**：需要 LLM per chunk，CCH 已拿到大部分收益
- **调整 maxInputChars**：当前 4000 char 是合理默认值，分割质量比 chunk 大小更重要

## 5. 实施路线图

### Stage 1: Contextual Chunk Headers（最高 ROI，~30 行改动）

**范围**：`ObjectProjection.ts` + `Ingestion.ts`
**改动量**：~30 行
**验证**：对比加前缀前后的 embedding similarity（用已有论文库 + 已知查询测试）

### Stage 2: 句子边界对齐（修复半截句子，~40 行改动）

**范围**：`EmbeddingWriter.ts` 的 `chunkText()`
**改动量**：~40 行
**验证**：手动检查分割结果，确认不再有半截句子

### Stage 3: HTML 段落级分割（~20 行改动）

**范围**：`FullText/types.ts` 的 `convertToContentRegions()`
**改动量**：~20 行
**验证**：对比 fulltext-extracted 论文的 region 数量和平均大小

**注意**：Stage 1-3 独立，可按任意顺序实施。已有论文需要重新 ingest 才能受益（embedding 是预计算的）。

## 6. 开放问题

1. **Intl.Segmenter 对学术文本的准确度**：学术论文中 "et al." "Fig. 1" "p < 0.05" 等缩写可能导致错误句子切分。需要实际测试。如果不够好，考虑用 `sbd` 库补充。
2. **Contextual prefix 对 FTS5 的影响**：前缀进入 FTS5 索引后，搜论文标题会命中该论文所有 chunk。这可能是好事（标题相关性），也可能引入噪声。需要评估。
3. **重新 ingest 策略**：已有论文需要重新生成 embedding。是否提供一键 re-embed 功能？还是仅对新入库论文生效？
4. **中文句子切分**：`Intl.Segmenter` 对中文句子切分使用 ICU 规则（句号、问号、感叹号），但中文学术论文常混用中英文标点，需要测试。

## 7. 信息来源

**论文：**
- [Vectara NAACL 2025: Is Semantic Chunking Worth the Computational Cost?](https://aclanthology.org/2025.findings-naacl.114/)
- [Dense-X Retrieval, EMNLP 2024](https://aclanthology.org/2024.emnlp-main.845/)
- [Late Chunking, arXiv:2409.04701](https://arxiv.org/abs/2409.04701)
- [Rethinking Chunk Size, arXiv:2505.21700](https://arxiv.org/html/2505.21700v2)
- [Recursive Semantic Chunking, ICNLSP 2025](https://aclanthology.org/2025.icnlsp-1.15/)
- [Mix-of-Granularity, arXiv:2406.00456](https://arxiv.org/html/2406.00456v2)
- [Lost in the Middle, arXiv:2307.03172](https://arxiv.org/abs/2307.03172)
- [Contextual Document Embeddings, arXiv:2410.02525](https://arxiv.org/abs/2410.02525)
- [Contextual Retrieval vs Late Chunking, arXiv:2504.19754](https://arxiv.org/html/2504.19754v1)

**竞品/产品：**
- [Anthropic Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- [Jina Late Chunking](https://jina.ai/news/late-chunking-in-long-context-embedding-models/)
- [paper-qa GitHub](https://github.com/Future-House/paper-qa)
- [FutureHouse Engineering Blog](https://www.futurehouse.org/research-announcements/engineering-blog-journey-to-superhuman-performance-on-scientific-tasks)

**技术文档/Benchmark：**
- [NVIDIA Chunking Benchmark](https://developer.nvidia.com/blog/finding-the-best-chunking-strategy-for-accurate-ai-responses/)
- [Chroma Research: Evaluating Chunking](https://research.trychroma.com/evaluating-chunking)
- [RAG Techniques: Contextual Chunk Headers](https://github.com/NirDiamant/RAG_Techniques/blob/main/all_rag_techniques/contextual_chunk_headers.ipynb)
- [PMC: Adaptive Chunking for RAG](https://pmc.ncbi.nlm.nih.gov/articles/PMC12649634/)
- [AI21: Query-Dependent Chunking](https://www.ai21.com/blog/query-dependent-chunking/)
- [Greg Kamradt: 5 Levels of Text Splitting](https://github.com/FullStackRetrieval-com/RetrievalTutorials/blob/main/tutorials/LevelsOfTextSplitting/5_Levels_Of_Text_Splitting.ipynb)
- [Shelby Jenkins: Text Segmentation for RAG](https://shelbyjenkins.github.io/blog/text-segmentation-1/)

**代码库：**
- `src/Services/Ingestion/EmbeddingWriter.ts` — 当前 `chunkText()` 实现（L216-228）
- `src/Lib/ObjectProjection.ts` — 当前 projection（1:1 映射，无二次分割）
- `src/Providers/FullText/types.ts` — `convertToContentRegions()`（section 级，无段落拆分）
