# Local PDF Extraction — Phase 1 验证计划

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 验证 Docling ONNX 模型在 Node.js 中的可行性——Layout 检测精度、TableFormer 表格识别、PDF 渲染和文字提取的完整链路。

**Architecture:** 写一个独立验证脚本 `scripts/bench-local-extract.ts`，不修改任何生产代码。安装必要的 npm 包，跑通 Layout ONNX → 版面检测 → 文字提取 → TableFormer → 表格结构化的完整链路，输出与 Python Docling 的质量对比。

**Tech Stack:** onnxruntime-node 1.24.3, sharp 0.34.x, pdfjs-dist 5.x, tsx (项目已有)

**测试论文**（沿用横评的 5 篇）：
- `4884833e...pdf` (physics_math, 13p, 大量公式)
- `29a11805...pdf` (chinese_bio, 7p, 中文双栏)
- `866fb1c4...pdf` (medical_img, 11p, 多图)
- `17f6e499...pdf` (protein_tbl, 16p, 多表格)
- `ff273362...pdf` (review_long, 26p, 长综述)

**已缓存的 ONNX 模型**：
- Layout: `~/.cache/huggingface/hub/models--docling-project--docling-layout-heron-onnx/.../model.onnx` (161MB)
- TableFormer: `~/.cache/huggingface/hub/models--asmud--ds4sd-docling-models-onnx/.../tableformer_accurate.onnx` (1MB)

---

### Task 1: 安装依赖

**Files:**
- Modify: `package.json`

- [ ] **Step 1: 安装 npm 包**

```bash
yarn add onnxruntime-node sharp
yarn add -D @types/sharp
```

注意：不安装 `pdf-to-img`（依赖 `canvas` native addon，打包复杂）。PDF 渲染改用 `pdfjs-dist`（纯 JS）+ sharp 导出 raw buffer。`pdfjs-dist` 可能已有——检查 `yarn list pdfjs-dist`，没有的话 `yarn add pdfjs-dist`。

- [ ] **Step 2: 验证安装**

```bash
npx tsx -e "import ort from 'onnxruntime-node'; console.log('ORT version:', ort); import sharp from 'sharp'; console.log('sharp OK');"
```

Expected: 两行输出无报错。

- [ ] **Step 3: 提交**

```bash
git add package.json yarn.lock
git commit -m "chore: add onnxruntime-node and sharp for local PDF extraction"
```

---

### Task 2: Layout ONNX 推理验证

**Files:**
- Create: `scripts/bench-local-extract.ts`

- [ ] **Step 1: 写 Layout 推理脚本**

```typescript
import * as ort from "onnxruntime-node";
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// ---- Config ----
const LAYOUT_MODEL = join(
  process.env.HOME ?? process.env.USERPROFILE ?? ".",
  ".cache/huggingface/hub/models--docling-project--docling-layout-heron-onnx",
  "snapshots/0bc952a13f24af60d595c08350cd069f563cb735/model.onnx",
);

const LABEL_MAP: Record<number, string> = {
  0: "Caption", 1: "Footnote", 2: "Formula", 3: "List-item",
  4: "Page-footer", 5: "Page-header", 6: "Picture", 7: "Section-header",
  8: "Table", 9: "Text", 10: "Title", 11: "Document Index",
  12: "Code", 13: "Checkbox-Selected", 14: "Checkbox-Unselected",
  15: "Form", 16: "Key-Value Region",
};

const TEST_PDFS: Record<string, string> = {
  physics_math: "4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf",
  chinese_bio: "29a11805b904a8347e379c0f2f656e835827df6843f896eaedb574c28a8e361f.pdf",
  protein_tbl: "17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf",
};

// ---- PDF → Image (without canvas, using pdfjs-dist) ----
// For Phase 1 validation, we use PyMuPDF via a temp child process
// to render PDF pages. Phase 2 will switch to pdfjs-dist.
import { execSync } from "node:child_process";

function renderPdfPage(pdfPath: string, pageNum: number): { width: number; height: number; pngBuffer: Buffer } {
  // Use Python + PyMuPDF to render (available in .venv-bench)
  const py = join(".", ".venv-bench/Scripts/python.exe");
  const tmpPng = join(process.env.TEMP ?? "/tmp", `_onnx_bench_p${pageNum}.png`);
  const script = `
import fitz, sys
doc = fitz.open(r"${pdfPath.replace(/\\/g, "\\\\")}")
page = doc[${pageNum}]
pix = page.get_pixmap(matrix=fitz.Matrix(2, 2))
pix.save(r"${tmpPng.replace(/\\/g, "\\\\")}")
print(f"{pix.width},{pix.height}")
doc.close()
`;
  const out = execSync(`"${py}" -c "${script.replace(/\n/g, ";").replace(/"/g, '\\"')}"`, { encoding: "utf-8" }).trim();
  // Simpler approach: just write to file and read back
  execSync(`"${py}" -u -c "
import fitz
doc = fitz.open(r'${pdfPath.replace(/'/g, "\\'")}')
page = doc[${pageNum}]
pix = page.get_pixmap(matrix=fitz.Matrix(2, 2))
pix.save(r'${tmpPng.replace(/'/g, "\\'")}')
print(pix.width, pix.height)
doc.close()
"`, { encoding: "utf-8" });
  const pngBuffer = readFileSync(tmpPng);
  // Get dimensions from sharp
  return { width: 0, height: 0, pngBuffer }; // dimensions filled by sharp below
}

// ---- Image preprocessing ----
async function preprocessImage(pngBuffer: Buffer): Promise<{ tensor: ort.Tensor; origWidth: number; origHeight: number }> {
  const metadata = await sharp(pngBuffer).metadata();
  const origWidth = metadata.width!;
  const origHeight = metadata.height!;

  // Resize to 640x640, get raw RGB buffer
  const rawBuffer = await sharp(pngBuffer)
    .resize(640, 640, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  // Convert to Float32, normalize ÷255, HWC→CHW
  const float32 = new Float32Array(3 * 640 * 640);
  for (let c = 0; c < 3; c++) {
    for (let h = 0; h < 640; h++) {
      for (let w = 0; w < 640; w++) {
        float32[c * 640 * 640 + h * 640 + w] = rawBuffer[(h * 640 + w) * 3 + c] / 255.0;
      }
    }
  }

  const tensor = new ort.Tensor("float32", float32, [1, 3, 640, 640]);
  return { tensor, origWidth, origHeight };
}

// ---- Layout inference ----
interface Detection {
  label: string;
  labelId: number;
  score: number;
  box: [number, number, number, number]; // x1, y1, x2, y2 in original image coords
}

async function runLayoutInference(
  session: ort.InferenceSession,
  pngBuffer: Buffer,
  threshold = 0.25,
): Promise<{ detections: Detection[]; inferenceMs: number; origWidth: number; origHeight: number }> {
  const { tensor, origWidth, origHeight } = await preprocessImage(pngBuffer);
  const origSizes = new ort.Tensor("int64", BigInt64Array.from([BigInt(origHeight), BigInt(origWidth)]), [1, 2]);

  const t0 = performance.now();
  const results = await session.run({ images: tensor, orig_target_sizes: origSizes });
  const inferenceMs = performance.now() - t0;

  const labels = results["labels"]!.data as BigInt64Array;
  const boxes = results["boxes"]!.data as Float32Array;
  const scores = results["scores"]!.data as Float32Array;
  const numDetections = scores.length;

  const detections: Detection[] = [];
  for (let i = 0; i < numDetections; i++) {
    if (scores[i]! < threshold) continue;
    const labelId = Number(labels[i]!);
    detections.push({
      label: LABEL_MAP[labelId] ?? `class_${labelId}`,
      labelId,
      score: scores[i]!,
      box: [
        boxes[i * 4]!, boxes[i * 4 + 1]!,
        boxes[i * 4 + 2]!, boxes[i * 4 + 3]!,
      ],
    });
  }

  detections.sort((a, b) => a.box[1] - b.box[1]); // sort by y1
  return { detections, inferenceMs, origWidth, origHeight };
}

// ---- Main ----
async function main() {
  console.log("Loading Layout Heron ONNX...");
  const t0 = performance.now();
  const session = await ort.InferenceSession.create(LAYOUT_MODEL, {
    executionProviders: ["cpu"],
    graphOptimizationLevel: "all",
    intraOpNumThreads: 4,
  });
  console.log(`  Model loaded in ${(performance.now() - t0).toFixed(0)}ms`);

  for (const [label, fname] of Object.entries(TEST_PDFS)) {
    const pdfPath = join("data/papers", fname);
    console.log(`\n=== ${label} (page 1) ===`);

    // Render PDF page
    const tmpPng = join(process.env.TEMP ?? "/tmp", `_onnx_bench.png`);
    execSync(`.venv-bench/Scripts/python.exe -u -c "
import fitz
doc = fitz.open(r'${pdfPath.replace(/'/g, "\\'")}')
page = doc[1]
pix = page.get_pixmap(matrix=fitz.Matrix(2, 2))
pix.save(r'${tmpPng.replace(/'/g, "\\'")}')
doc.close()
"`, { encoding: "utf-8" });
    const pngBuffer = readFileSync(tmpPng);

    // Run inference
    const { detections, inferenceMs, origWidth, origHeight } = await runLayoutInference(session, pngBuffer);
    console.log(`  Image: ${origWidth}x${origHeight}  Inference: ${inferenceMs.toFixed(0)}ms  Detections: ${detections.length}`);
    for (const d of detections) {
      console.log(`  [${d.score.toFixed(2)}] ${d.label.padEnd(18)} (${d.box.map((v) => v.toFixed(0)).join(", ")})`);
    }
  }
}

main().catch(console.error);
```

注意：Phase 1 用子进程调 Python PyMuPDF 渲染 PDF 页面（因为 .venv-bench 已有 PyMuPDF）。Phase 2 会切换到纯 Node.js 方案。

- [ ] **Step 2: 运行验证**

```bash
npx tsx scripts/bench-local-extract.ts
```

Expected:
- 模型加载 < 2s
- 每页推理 < 500ms
- 检测到 Text, Title, Section-header, Table, Formula, Picture 等类别
- 对比 Python 实测结果（physics_math page1 应检测到 2 titles + 11 plain texts + 4 abandons）

**验证点**：
1. 检测类别数量和 Python 一致
2. bbox 坐标值相近（允许 ±5px 误差，因为图像预处理可能有细微差异）
3. 推理速度 ~0.3s/页

- [ ] **Step 3: 提交**

```bash
git add scripts/bench-local-extract.ts
git commit -m "bench: layout ONNX inference validation script"
```

---

### Task 3: PDF 文字层按 bbox 提取验证

**Files:**
- Modify: `scripts/bench-local-extract.ts`

- [ ] **Step 1: 添加 pdfjs-dist 文字提取**

安装（如果没有）：
```bash
yarn add pdfjs-dist
```

在 `bench-local-extract.ts` 中追加文字提取函数：

```typescript
import { getDocument, type TextItem } from "pdfjs-dist/legacy/build/pdf.mjs";

async function extractTextInRegion(
  pdfPath: string,
  pageNum: number, // 0-based
  box: [number, number, number, number], // x1, y1, x2, y2 in image coords (2x zoom)
  imageWidth: number,
  imageHeight: number,
): Promise<string> {
  const doc = await getDocument(pdfPath).promise;
  const page = await doc.getPage(pageNum + 1); // pdfjs is 1-based
  const viewport = page.getViewport({ scale: 1 });
  const textContent = await page.getTextContent();

  // Scale box from image coords (2x zoom) to PDF coords
  const scaleX = viewport.width / (imageWidth / 2); // image was rendered at 2x
  const scaleY = viewport.height / (imageHeight / 2);
  // Note: pdfjs y-axis is top-down in viewport transform
  const pdfBox = {
    x1: box[0] / 2 * scaleX,
    y1: box[1] / 2 * scaleY,
    x2: box[2] / 2 * scaleX,
    y2: box[3] / 2 * scaleY,
  };

  const texts: string[] = [];
  for (const item of textContent.items) {
    if (!("str" in item)) continue;
    const ti = item as TextItem;
    const tx = ti.transform[4]!;
    const ty = viewport.height - ti.transform[5]!; // flip y
    if (tx >= pdfBox.x1 && tx <= pdfBox.x2 && ty >= pdfBox.y1 && ty <= pdfBox.y2) {
      texts.push(ti.str);
    }
  }

  await doc.destroy();
  return texts.join(" ");
}
```

- [ ] **Step 2: 在 main() 中对每个检测区域提取文字，打印前 100 字符**

对 chinese_bio 的 Section-header 和 Text 区域提取文字，验证：
1. 中文字符完整
2. 双栏区域的文字不混排
3. 标题和正文正确分离

- [ ] **Step 3: 运行并验证阅读顺序**

```bash
npx tsx scripts/bench-local-extract.ts
```

Expected: chinese_bio 的 Text 区域按左栏→右栏顺序输出，每个区域内文字连贯。

- [ ] **Step 4: 提交**

```bash
git add scripts/bench-local-extract.ts package.json yarn.lock
git commit -m "bench: add pdfjs-dist text extraction by bbox"
```

---

### Task 4: TableFormer ONNX 推理验证

**Files:**
- Modify: `scripts/bench-local-extract.ts`

- [ ] **Step 1: 调研 TableFormer 输入输出格式**

先用 Python 检查模型的输入/输出 tensor 规格：

```bash
.venv-bench/Scripts/python.exe -u -c "
import onnxruntime as ort
sess = ort.InferenceSession(r'C:\Users\oscar\.cache\huggingface\hub\models--asmud--ds4sd-docling-models-onnx\snapshots\253a9b01cc2ff04bb171e0a07d2362516f7534ba\tableformer_accurate.onnx')
for inp in sess.get_inputs():
    print(f'Input:  {inp.name}: {inp.shape} {inp.type}')
for out in sess.get_outputs():
    print(f'Output: {out.name}: {out.shape} {out.type}')
"
```

记录输入 shape、dtype、输出 tensor 名和含义。

- [ ] **Step 2: 在 Node.js 中加载 TableFormer 并跑 dummy 推理**

```typescript
const TABLE_MODEL = join(
  process.env.HOME ?? process.env.USERPROFILE ?? ".",
  ".cache/huggingface/hub/models--asmud--ds4sd-docling-models-onnx",
  "snapshots/253a9b01cc2ff04bb171e0a07d2362516f7534ba/tableformer_accurate.onnx",
);

const tableSession = await ort.InferenceSession.create(TABLE_MODEL);
// Log input/output specs
for (const name of tableSession.inputNames) {
  console.log(`TableFormer input: ${name}`);
}
for (const name of tableSession.outputNames) {
  console.log(`TableFormer output: ${name}`);
}
```

- [ ] **Step 3: 从 protein_tbl 论文裁剪一个表格区域图像，送入 TableFormer 推理**

1. 用 Layout 模型检测 protein_tbl 论文某页的 Table 区域
2. 用 sharp 裁剪该区域
3. 预处理（resize to TableFormer 输入尺寸）
4. 推理，打印输出 tensor

- [ ] **Step 4: 解读 TableFormer 输出**

输出应该是 OTSL token 序列（token ID 列表）。需要：
1. 找到 token vocabulary 映射（C=?, L=?, U=?, X=?, NL=?）
2. 将 token ID 解码为 OTSL 字符串
3. 验证输出是否合理（行数、列数与肉眼一致）

如果 OTSL 解码过于复杂，记录发现并标注为 Phase 2 任务。

- [ ] **Step 5: 提交**

```bash
git add scripts/bench-local-extract.ts
git commit -m "bench: TableFormer ONNX inference validation"
```

---

### Task 5: 完整管线对比与结论

**Files:**
- Modify: `scripts/bench-local-extract.ts`
- Create: `docs/research/2026-03-25-phase1-validation-results.md`

- [ ] **Step 1: 对 5 篇论文全部页面跑 Layout 推理，统计速度**

```typescript
// For each PDF: iterate all pages, measure total time
for (const [label, fname] of Object.entries(ALL_TEST_PDFS)) {
  let totalMs = 0;
  const doc = ...; // page count from python
  for (let p = 0; p < pageCount; p++) {
    // render + infer
    totalMs += inferenceMs;
  }
  console.log(`${label}: ${pageCount}p  ${totalMs.toFixed(0)}ms  ${(totalMs/pageCount).toFixed(0)}ms/p`);
}
```

- [ ] **Step 2: 与 Python Docling 实测数据对比**

| 论文 | Python Docling (layout+table) | Node.js ONNX (layout only) | 差异 |
|------|------------------------------|---------------------------|------|
| physics_math (13p) | 11.5s | ?s | ? |
| chinese_bio (7p) | 4.3s | ?s | ? |
| medical_img (11p) | 20.7s | ?s | ? |
| protein_tbl (16p) | 18.3s | ?s | ? |
| review_long (26p) | 16.8s | ?s | ? |

- [ ] **Step 3: 写验证结论文档**

在 `docs/research/2026-03-25-phase1-validation-results.md` 记录：
1. Layout ONNX 检测精度是否与 Python Docling 一致
2. 推理速度是否达到 ~0.3s/页
3. pdfjs-dist 文字提取按 bbox 裁剪是否准确
4. TableFormer ONNX 是否能跑通，输出格式是什么
5. Phase 2 需要解决的遗留问题清单
6. 是否需要调整方案（如切换到 YOLOv10m 更小模型）

- [ ] **Step 4: 提交**

```bash
git add scripts/bench-local-extract.ts docs/research/2026-03-25-phase1-validation-results.md
git commit -m "bench: Phase 1 local PDF extraction validation complete"
```

---

## 决策点

Phase 1 完成后，基于验证结果决定：

| 结果 | 下一步 |
|------|--------|
| Layout ONNX 精度 OK + 速度 OK | → Phase 2 正式实现 |
| Layout ONNX 精度不足 | → 评估 YOLOv10m 备选模型 |
| TableFormer ONNX 跑不通或精度差 | → Phase 2 先跳过表格，用 pdfjs-dist 启发式表格检测 |
| pdfjs-dist 文字提取不准 | → 评估 mupdf N-API 绑定或保留 Python 子进程 |
| 整体速度 > 1s/页 | → 检查预处理瓶颈，考虑缓存或批处理 |
