# OCR 后处理重新设计

> Date: 2026-04-01
> Status: 设计稿，待讨论
> 前置调研：`docs/research/2026-04-01-rag-chunk-quality-survey.md`、`docs/research/2026-04-01-document-post-processing-algorithms.md`

## 问题

当前本地 OCR 管线（DocLayout-Heron + PDF text layer + PaddleOCR）产出的 ContentRegion 有以下质量问题：

1. **文本碎片化**：layout detection 按视觉区域切割，一个段落可能被拆成多个 text region，每个只有 1-3 句
2. **行末连字符断词**：`"wa-\nter"` 没有合并为 `"water"`
3. **跨页段落不合并**：段落跨页时被切成两个独立 region
4. **图片检测不准**：bbox 过大（裁到黑色区域）、碎片化（一张图拆成多个小检测框）、误检（logo/UI 元素当成论文图片）
5. **OCR 缓存无原始数据**：只存最终 ContentRegion[]，不存 layout detection bbox/confidence，改了后处理算法需要整篇重新 OCR
6. **ContentRegion 缺 bbox**：layout detection 的坐标数据被丢弃，段落合并需要几何信息

## 调研结论

- **没有现成的 Node.js 库能做学术论文级别的段落合并**，必须自己实现
- MinerU 的 `para_split()` 是最成熟的参考实现：7 个几何/文本启发式规则，~400 行 Python，纯几何+文本分析，无 ML 模型依赖
- MinerU 的 `merge_para_with_text()` 处理 CJK/Western 间距 + 去连字符，比预期简单
- MinerU **确实有跨页段落合并**（`__para_merge_page()`）
- 当前的 band-based 阅读顺序对 1-2 栏学术论文已够用，不需要改
- VLM 方案（MinerU 2.5, dots.ocr）是未来方向，但现在需要 GPU 且速度慢，不适合本地 fallback

## 设计

### 1. OCR 缓存分层 + 版本号

**当前**：`data/ocr-cache/{hash}.json` 存最终 ContentRegion[]

**改为**：

```
data/ocr-cache/{hash}.json        → 缓存元数据 + raw 层 + processed 层
```

JSON 结构：
```typescript
interface OcrCacheEntry {
  version: number;  // 缓存版本号，当前 = 2
  raw: {
    pages: Array<{
      pageNum: number;
      pageSize: { width: number; height: number };
      detections: Array<{
        label: string;        // "Text" | "Title" | "Picture" | "Table" | ...
        box: [number, number, number, number];  // [x1, y1, x2, y2]
        confidence: number;
      }>;
      textLines: Array<{
        text: string;
        x: number; y: number; w: number; h: number;
      }>;
    }>;
  };
  processed: ContentRegion[];  // 后处理结果
}
```

- 启动时检查 `version`，不匹配则删除缓存重新 OCR
- 改了后处理算法后，可以只从 `raw` 重新生成 `processed`，不重跑 layout detection 模型（`raw` 层不受后处理变更影响）
- `raw.pages[].detections` 直接来自 LayoutDetector 输出，`textLines` 来自 PdfRenderPool

### 2. ContentRegion 扩展

```typescript
interface ContentRegion {
  type: "text" | "table" | "image" | "chart" | "diagram";
  pageNum: number;
  content: string;
  caption: string | null;
  imagePath: string | null;
  // 新增（required — 缓存版本号机制保证不存在旧格式数据）
  bbox: { x1: number; y1: number; x2: number; y2: number };
  layoutLabel: string;           // 原始 layout detection 标签
  lines: Array<{ text: string; bbox: { x1: number; y1: number; x2: number; y2: number } }>;
}
```

- `bbox`：detection 区域坐标（段落合并需要）
- `layoutLabel`：原始标签（如 "Section-header"），后处理可用
- `lines`：该区域内的逐行文本 + 坐标（段落合并需要行级几何信息）
- 全部 required，不做旧缓存兼容——版本号不匹配时缓存自动失效重建

### 3. 段落合并（移植 MinerU para_split 的 7 信号）

在 `PostProcessor.ts` 新增 `mergeTextBlocks(regions: ContentRegion[]): ContentRegion[]`。

**合并判定 — 7 个信号**（来自 MinerU `__merge_2_text_blocks`）：

| # | 信号 | 逻辑 | 数据来源 |
|---|------|------|---------|
| 1 | 左对齐一致 | block B 首行 x1 与 block A 首行 x1 差值 < lineHeight/2 | `lines[0].bbox.x1` |
| 2 | 右侧填满 | block A 末行 x2 接近右边界（差值 < lineHeight） | `lines[-1].bbox.x2` vs `bbox.x2` |
| 3 | 无句末标点 | block A 末字符不在 `.!?。！？）"：；` 中 | `content` |
| 4 | 宽度一致 | `|widthA - widthB| < min(widthA, widthB)` | `bbox` |
| 5 | 非大写/数字开头 | block B 首字符不是大写字母或数字 | `content` |
| 6 | 至少一方多行 | blockA 或 blockB 的 lines.length > 1 | `lines` |
| 7 | 垂直顺序 | blockA.bbox.y1 < blockB.bbox.y1 | `bbox` |

**合并操作**：将 block B 的 content 追加到 block A，合并 lines 数组，扩展 bbox 为包围框。

**同页 only**：不同页的 region 不在此步合并（跨页合并单独处理）。

### 4. 去连字符

在 `PostProcessor.ts` 新增 `dehyphenateText(text: string): string`。

基于 Freiburg 论文的简化 3 级方案：

1. **学术复合词保留表**：`in-vivo`, `dose-response`, `self-assembly` 等 ~30 个常见学术连字符词 → 保留连字符
2. **前缀保留表**：`self-`, `co-`, `anti-`, `non-`, `pre-`, `post-` 等 → 保留连字符
3. **规则**：
   - 下一词首字母大写 → 保留（可能是专有名词）
   - 含数字 → 保留（如 `IC50-dependent`）
   - 默认 → 去除连字符合并（行末连字符是断行，不是真连字符）

应用时机：`matchTextInBox` 返回多行文本后，在行拼接阶段处理。

### 5. 跨页段落续接

在 `PostProcessor.ts` 新增 `mergeCrossPageParagraphs(regions: ContentRegion[]): ContentRegion[]`。

**3 信号保守策略**（MinerU `__para_merge_page` 简化版）：

1. 上一页最后一个 text region 不以句末标点结尾
2. 下一页第一个 text region 首字母小写
3. 下一页第一个 text region 不是 section header（`layoutLabel !== "Section-header" && layoutLabel !== "Title"`）

三个信号**全部满足**才合并。合并后给 block A 加 `CROSS_PAGE` 标记（调试用）。

### 6. 图片检测改进

**6.1 提高最小尺寸阈值**

```typescript
// 旧
const MIN_IMAGE_DIM = 80;
const MIN_IMAGE_AREA = 20000;

// 新
const MIN_IMAGE_DIM = 120;     // 过滤 logo/icon
const MIN_IMAGE_AREA = 30000;  // ~170x180
const MIN_ASPECT_RATIO = 0.15; // 过滤极端宽/窄的 UI 元素
const MAX_ASPECT_RATIO = 6.0;
```

**6.2 相邻 Picture bbox 合并**

同一页的多个 Picture detection，如果 bbox 距离 < `max(h1, h2) * 0.5`（垂直方向）且水平重叠 > 30%，合并为一个更大的 bbox。解决化学结构式被拆成多个小检测框的问题。

在 `PostProcessor.ts` 新增 `mergePictureDetections(detections, pageNum)`，在 `extractImage` 之前调用。

**6.3 额外过滤**

- 置信度过滤：`detection.confidence < 0.5` 的 Picture 跳过（模型不确定的检测大概率是误检）
- 面积比过滤：Picture 面积 < 页面面积 2% 的跳过（太小的不可能是论文图片）

### 7. matchTextInBox 改进

**当前**：返回 `string`（多行文本用空字符串拼接）

**改为**：返回 `Array<{ text: string; bbox: { x1: number; y1: number; x2: number; y2: number } }>`

- 每行保留原始 bbox
- 行间拼接时：Western 文本加空格，CJK 文本不加空格（检测 CJK 字符：`/[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff]/`）
- 为段落合并提供行级几何信息

## 后处理管线顺序

```
Layout Detection (DocLayout-Heron)
    ↓
Raw Cache 写入（detections + textLines per page）
    ↓
matchTextInBox（返回逐行文本 + bbox）
    ↓
mergePictureDetections（相邻 Picture bbox 合并）
    ↓
extractImage（图片裁剪 + 尺寸/宽高比过滤）
    ↓
构建 ContentRegion[]（带 bbox + lines）
    ↓
dehyphenateText（去连字符）
    ↓
mergeTextBlocks（段落合并 — 7 信号）
    ↓
mergeCrossPageParagraphs（跨页续段 — 3 信号）
    ↓
postProcessRegions（现有：watermark/empty/dup/abstract）
    ↓
Processed Cache 写入
    ↓
ObjectProjection → Embedding
```

## 影响范围

| 文件 | 变更 |
|------|------|
| `Types/Retrieval.ts` | ContentRegion 加 bbox/layoutLabel/lines |
| `ContentStore.ts` | 缓存分层 + 版本号 + 版本不匹配清空 |
| `LocalExtractor.ts` | matchTextInBox 返回逐行数据；传入 bbox/layoutLabel/lines；图片过滤加强 |
| `PostProcessor.ts` | 新增段落合并 + 去连字符 + 跨页续段 + Picture bbox 合并 |
| `ObjectProjection.ts` | 已改的 caption 去重（本次会话已实施） |
| `EmbeddingWriter.ts` | 已改的 word-boundary split（本次会话已实施） |
| `LayoutDetector.ts` | 导出 detection confidence（当前可能没暴露） |

## 不做的事

- **不换 layout detection 模型**：DocLayout-Heron 对学术论文够用，换模型收益不确定、成本高
- **不引入 XY-Cut++ 阅读顺序**：当前 band-based 对 1-2 栏论文正确，3 栏论文极少
- **不引入 Rust addon**：当前瓶颈是算法质量不是速度，TypeScript 后处理 < 10ms/页
- **不部署 MinerU Docker**：现阶段远程 API 够用，本地 Docker 等需要时再部署
- **不做语义分块**（embedding-based split point detection）：Vectara NAACL 2025 证明没有优于固定大小分块

## 验证方案

1. 选 5 篇有代表性的论文（1 栏、2 栏、扫描件、中文、化学结构）
2. 清空 OCR 缓存，重新导入
3. 对比旧/新 ContentRegion：段落数量、平均长度、图片数量
4. 运行搜索查询，对比证据质量
