# Local PDF Extraction — Phase 2 实施计划

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development or superpowers:executing-plans.

**Goal:** 将 Phase 1 验证通过的 ONNX 管线集成为正式的 OCR provider，替代远程 API 成为 born-digital PDF 的默认提取路径。

**Architecture:** 新增 `src/Providers/OCR/LocalExtractor.ts` 作为核心，注册为 `local_docling` provider。模型单例管理在 `src/Lib/OnnxSessionManager.ts`。OTSL 解码在 `src/Providers/OCR/OtslDecoder.ts`。

**Tech Stack:** onnxruntime-node, sharp, pdfjs-dist (已安装)

---

### 文件结构

```
新增:
  src/Lib/OnnxSessionManager.ts        — ONNX 模型单例加载与推理
  src/Lib/ImagePreprocess.ts           — sharp 图像预处理（resize + normalize + HWC→CHW）
  src/Providers/OCR/LocalExtractor.ts  — Layout 推理 + 文字提取 + 组装 ContentRegion[]
  src/Providers/OCR/LayoutDetector.ts  — Layout Heron 检测 + 阅读顺序排序 + IoU 去重
  src/Providers/OCR/TableRecognizer.ts — TableFormer encoder+decoder + OTSL 解码
  src/Providers/OCR/OtslDecoder.ts     — OTSL token 序列 → Markdown 表格

修改:
  src/Types/Settings.ts                — ocrProviderSchema 新增 local_docling variant
  src/Lib/ProviderRegistry.ts          — registerOcr("local_docling", ...)
  src/Services/Ingestion/OCR.ts        — parsePdf() 新增本地提取优先路径
```

---

### Task 1: OnnxSessionManager — 模型单例管理

**Files:** Create `src/Lib/OnnxSessionManager.ts`

核心职责：启动时加载 3 个 ONNX session，全局共享，不重复创建。

- [ ] **Step 1: 实现模型管理器**

```typescript
// 加载 layout_heron.onnx, tableformer_full_encoder.onnx, tableformer_decoder.onnx
// 提供 getLayoutSession(), getTableEncoderSession(), getTableDecoderSession()
// 延迟加载（首次调用时加载），加载后缓存
// 模型路径从 settings 或 环境变量读取
```

- [ ] **Step 2: 验证** — `npx tsx -e "import { getLayoutSession } from '@/Lib/OnnxSessionManager'; ..."`
- [ ] **Step 3: 提交**

---

### Task 2: ImagePreprocess — 图像预处理

**Files:** Create `src/Lib/ImagePreprocess.ts`

- [ ] **Step 1: 实现 Layout 预处理**

```typescript
// preprocessForLayout(pngBuffer: Buffer) → { tensor, origWidth, origHeight }
// sharp resize 640x640 → raw RGB → Float32 ÷255 → HWC→CHW → ort.Tensor
```

- [ ] **Step 2: 实现 TableFormer 预处理**

```typescript
// preprocessForTable(pngBuffer: Buffer, cropBox: BBox) → ort.Tensor
// 从原图裁剪表格区域 → resize 448x448 → normalize(mean/std) → HWC→CHW
```

- [ ] **Step 3: 提交**

---

### Task 3: LayoutDetector — 版面检测 + 阅读顺序

**Files:** Create `src/Providers/OCR/LayoutDetector.ts`

- [ ] **Step 1: Layout 推理**

```typescript
// detectLayout(session, pngBuffer) → Detection[]
// 解析 labels/boxes/scores，过滤 threshold > 0.25
```

- [ ] **Step 2: IoU 去重**

```typescript
// 对重叠检测框做 NMS（IoU > 0.5 且同类别时保留高分框）
// RT-DETR 号称 NMS-free 但实测有重叠
```

- [ ] **Step 3: 阅读顺序排序**

```typescript
// sortReadingOrder(detections, pageWidth) → Detection[]
// 1. 过滤掉 Page-header, Page-footer
// 2. 判断单栏/双栏（文字区域 x_center 分布）
// 3. 单栏: 按 y 排序
// 4. 双栏: 全宽区域按 y → 左栏按 y → 右栏按 y
```

- [ ] **Step 4: 提交**

---

### Task 4: OtslDecoder — OTSL → Markdown 表格

**Files:** Create `src/Providers/OCR/OtslDecoder.ts`

- [ ] **Step 1: 实现 OTSL 解析**

```typescript
// parseOtsl(tokens: number[]) → { rows: OtslCell[][] }
// 按 nl 分行，解析 fcel/ecel/ched/rhed/srow/lcel/ucel/xcel
// 计算 colspan (lcel 连续) 和 rowspan (ucel 连续)
```

- [ ] **Step 2: 实现结构纠错**

```typescript
// 第一行不允许 xcel → 替换为 lcel
// ucel 后不允许 lcel → 替换为 fcel
// 所有行 token 数必须相同（截断或填充）
```

- [ ] **Step 3: 实现 Markdown 输出**

```typescript
// toMarkdown(grid: OtslCell[][], cellTexts: string[]) → string
// 生成 | col1 | col2 | 格式，处理 colspan/rowspan
```

- [ ] **Step 4: 提交**

---

### Task 5: TableRecognizer — TableFormer 推理

**Files:** Create `src/Providers/OCR/TableRecognizer.ts`

- [ ] **Step 1: 实现 encoder + decoder loop**

```typescript
// recognizeTable(encSession, decSession, tableImageBuffer) → OtslToken[]
// 1. preprocessForTable → encoder → memory
// 2. decoder loop: <start> → argmax → append → until <end> or max_steps
// 3. 结构纠错
```

- [ ] **Step 2: 实现 cell 文字匹配**

```typescript
// 从 OTSL grid 还原每个 cell 的 bbox（按等分网格估算）
// 用 pdfjs-dist 按 cell bbox 提取 PDF 文字层
// 填充到 Markdown 表格
```

- [ ] **Step 3: 提交**

---

### Task 6: LocalExtractor — 主管线

**Files:** Create `src/Providers/OCR/LocalExtractor.ts`

- [ ] **Step 1: 实现核心函数**

```typescript
export async function extractWithLocalDocling(
  pdfPath: string,
  config: LocalDoclingConfig,
): Promise<ContentRegion[]> {
  // 对每页:
  //   1. renderPdfPage → PNG buffer
  //   2. detectLayout → 排序后的 Detection[]
  //   3. 对每个 Detection:
  //      - Text/Title/Section-header/Formula → pdfjs-dist 按 bbox 提取文字
  //      - Table → TableRecognizer → Markdown
  //      - Picture → 提取图片 + caption
  //   4. 组装 ContentRegion[]
  // 扫描件检测: 如果所有页面文字 < 100 字符 → 抛出错误让 OCR.ts 降级
}
```

- [ ] **Step 2: PDF 渲染 (pdfjs-dist)**

```typescript
// 用 pdfjs-dist 渲染 PDF 页面为 PNG buffer
// 不依赖 canvas native addon: 用 pdfjs-dist 的 node canvas polyfill 或 sharp 直接读 PDF
// 备选: 保留 PyMuPDF 子进程作为临时方案
```

- [ ] **Step 3: 提交**

---

### Task 7: 注册 Provider + 降级逻辑

**Files:**
- Modify: `src/Types/Settings.ts`
- Modify: `src/Lib/ProviderRegistry.ts`
- Modify: `src/Services/Ingestion/OCR.ts`

- [ ] **Step 1: Settings schema**

```typescript
// ocrProviderSchema 新增:
z.object({
  provider: z.literal("local_docling"),
  enabled: z.boolean().default(true),
  layoutModel: z.string().default("layout_heron"),
  tableModel: z.string().default("tableformer_accurate"),
  confidenceThreshold: z.number().default(0.25),
})
```

- [ ] **Step 2: ProviderRegistry**

```typescript
registerOcr("local_docling", (config, pdfPath) => {
  return extractWithLocalDocling(pdfPath, config);
});
```

- [ ] **Step 3: OCR.ts 优先级**

```typescript
// parsePdf() 修改:
// 1. 如果 local_docling 启用且模型可用 → 优先走本地
// 2. 如果本地提取失败（扫描件/异常PDF）→ 降级到远程 OCR
// 3. 如果 local_docling 未启用 → 现有 race/fallback
```

- [ ] **Step 4: 提交**

---

### Task 8: 端到端测试

- [ ] **Step 1: 对 5 篇测试论文跑完整提取**
- [ ] **Step 2: 对比 Python Docling 输出质量**
- [ ] **Step 3: 对比当前 OCR API 输出质量**
- [ ] **Step 4: 记录结果到 `docs/research/`**
- [ ] **Step 5: 提交**
