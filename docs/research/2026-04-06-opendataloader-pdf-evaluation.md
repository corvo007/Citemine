# opendataloader-pdf 评估报告

> 日期：2026-04-06
> 状态：调研完成，结论：不建议集成
> 目标：评估 opendataloader-pdf 的 Node.js 支持与提取质量，决定是否引入

## 1. 项目概况

**opendataloader-pdf** (Apache 2.0) 是一个 PDF 结构化提取工具，由韩国 Hancom 公司维护（`@opendataloader/pdf` v2.2.1）。

| 项目 | 细节 |
|------|------|
| 核心引擎 | Java 11+（XY-Cut++ 读序算法） |
| Node.js SDK | `@opendataloader/pdf`，CLI wrapper（spawn java -jar） |
| 包大小 | 24.4 MB（23 MB JAR + 1.4 MB JS） |
| 输出格式 | JSON、Markdown、HTML、annotated PDF、text |
| 许可证 | Apache 2.0 |

### 两种运行模式

| 模式 | 速度 | 依赖 | 表格 |
|------|------|------|------|
| Fast（默认） | ~0.2-0.4s/页 | Java 11+ | 极弱（0-2 张） |
| Hybrid | ~1-3s/页 | Java + Python + Docling 服务器 | 优秀（后端是 Docling） |

## 2. Node.js API

```typescript
import { convert } from '@opendataloader/pdf';
await convert(['input.pdf'], { outputDir: 'output/', format: 'markdown,json', quiet: true });
```

**架构限制**：CLI wrapper → spawn `java -jar`，每次 JVM 冷启动 ~1.5s；File I/O only；abort signal 只能 kill process；需要 Java 11+。

## 3. 实测结果

5 篇 CiteMine baseline PDF 对比（chinese_bio / medical_img / physics_math / protein_tbl / review_long）。

### 3.1 Fast mode 的致命缺陷：词合并

physics_math 论文出现系统性词合并 bug：
```
superconductingqubits[17,18],QECwithactualmeasurementsisbecoming
energyrelaxation.However,thesecodescanbeefﬁcientlyused
```

FTS 搜 "superconducting" 完全匹配不到。CiteMine MuPDF 管线无此问题。

**Hybrid 模式未修复**——triage 机制将"简单"文本页路由到 fast Java 路径，词合并 bug 仍在。

### 3.2 Fast mode 表格检测极弱

| 方法 | protein_tbl 表格数 |
|------|-------------------|
| opendataloader fast（默认） | **0** |
| opendataloader fast（--table-method cluster） | **2**（仅参数表，漏掉关键数据表） |
| opendataloader hybrid（= Docling 后端） | **5**（全部正确） |
| CiteMine（DocLayout-YOLO + SLANet+） | **5**（检出全部，部分行缺失） |

### 3.3 Hybrid mode = Docling 封装

Hybrid 后端确认是 IBM Docling（`opendataloader-pdf-hybrid` = Docling Fast Server）。表格提取能力来自 Docling 的 TableFormer，不是 opendataloader 自己的。多了一层 Java 中间层无任何增值。

### 3.4 速度

| 类别 | 页数 | Fast | Hybrid | CiteMine (MuPDF+YOLO) |
|------|------|------|--------|----------------------|
| chinese_bio | 7 | 2.6s | 20.1s | ~2-3s |
| protein_tbl | 16 | 3.6s | 40.4s | ~5-8s |
| physics_math | 13 | 2.5s | 10.5s | ~4-6s |

Fast mode 速度与 CiteMine 相当（含 JVM 冷启动）；Hybrid mode 慢 4-11x。

### 3.5 中文质量

Fast mode 中文读序正确。Hybrid mode 引入额外空格（Docling tokenizer 特性）：`近年来 , 人工智能` → 标点前多余空格。CiteMine MuPDF 管线无此问题。

## 4. 结论：不建议集成

| 维度 | opendataloader fast | opendataloader hybrid | CiteMine 当前管线 |
|------|--------------------|-----------------------|------------------|
| 词间距 | **bug（词合并）** | **bug（同 fast）** | 完美 |
| 表格 | 0-2 张 | 5 张（= Docling） | 5 张（SLANet+，部分行缺失） |
| 依赖 | Java 11+ | Java + Python + server | 零外部依赖 |
| 速度 | 相当 | 慢 4-11x | 基准 |
| 中文 | 好 | 额外空格 | 好 |

**不引入的理由**：
1. **Fast mode 有词合并 bug，对检索致命**——这一条就足以否决
2. **Hybrid mode 就是 Docling 封装**——不如直接评估 Docling（已在 3/25 横评中做过）
3. **Java 依赖与零外部依赖定位冲突**
4. **对比我们当前管线无优势**——读序相当（MuPDF 双栏排序在 402 篇验证中 0 column interleaving），表格 CiteMine 也能检出 5 张

**关于 Docling**：opendataloader hybrid 的表格优势完全来自 Docling TableFormer。Docling 在 3/25 横评中已详细评估（`2026-03-25-pdf-extraction-benchmark.md`），结论是表格最强但 Python 依赖 + CPU 慢 + 公式 `formula-not-decoded`。当前管线（MuPDF + DocLayout-YOLO + SLANet+, 7MB ONNX）是零 Python、CPU 可用、速度快、质量可接受的多重约束下的帕累托最优。

## 5. 信息来源

- npm: `@opendataloader/pdf` v2.2.1
- 测试 PDF: CiteMine baseline 5 篇
- 前置调研: `2026-03-25-pdf-extraction-benchmark.md`（Docling 完整评估）
- 对比数据: 本地实测（2026-04-06，CPU-only）

## 6. 复查（2026-11-10）

只读 changelog（v2.2.1 → v2.5.21，二十多个版本），没有重跑实测。结论不变，仍不引入。

- 词合并：没有根本修复。7 月新增 `--space-ratio`（默认 0.17，按字号 × 比例决定是否插空格），只是可手调的启发式阈值。
- Fast 模式表格：只有表头、跨行跨列单元格、cluster 检测的零散修补，没有换检测方法。
- Hybrid：后端仍是 Docling（升到 2.126.0）；新增的 Hancom AI 后端要联网调用其服务，不符合本地约束。
- 架构：仍是 spawn `java -jar`；新增 `--threads` 页间并行，默认关闭。
- 更新重点是 PDF/UA 无障碍标签、TOC 检测与依赖安全升级，与提取质量无关。

能力矩阵（第一原则 #18）：没有它独占的格子。若再复查，只重跑 physics_math 一篇，看词合并是否还在。

## 7. Fast 模式实现（2026-11-10，读 v2.5.21 源码）

纯规则的几何启发式，没有机器学习模型。入口 `java/opendataloader-pdf-core/.../processors/DocumentProcessor.java`。

**底层**：解析库是 veraPDF（PDF/A 合规校验库），不是 PDFBox 一类的提取库；content stream 解析后得到 TextChunk / LineChunk / LineArtChunk / 图片。版面分析几乎全在外部依赖 `org.verapdf.wcag.algorithms`（WCAG 无障碍算法库）里，本仓库的 Java 只是调用。

**词间距**：veraPDF 解析时按「字符间距 > 字号 × `textLineSpaceRatio`」决定是否插空格，默认 0.17（7 月的 `--space-ratio` 暴露的就是它）。纯几何阈值，不看字体的 space 字形，紧排的论文字体会合并成一团。这是 §3.1 词合并的根因。

**流程**（按页并行，`--threads` 默认 1）：
1. ContentFilter 过滤字符块（最大耗时点）；HiddenTextProcessor 去隐藏文字。
2. 表格三条互不相干的路径，默认只走第一条：
   - `TableBorderProcessor`：按 PDF 里画的线条还原有框表格；
   - `SpecialTableProcessor`：特殊情形；
   - `ClusterTableProcessor`：按文字块空间关系聚类，需 `--table-method cluster`。
   论文常见的三线表几乎没有竖线，默认路径检不出来，这是 §3.2 表格 0 张的根因。
3. TextLineProcessor 拼行并拆两栏块，ParagraphProcessor 合并段落。
4. 页眉页脚、列表、标题（字号 / 字重 / 位置，再统一定级）、题注，全是规则。
5. 读序 `XYCutPlusPlusSorter`（arXiv:2504.10258）：按空白间隙递归切分，按密度比选切割方向；源码注释自称「简化的纯几何实现，无语义优先级」，跨栏检测的 beta 默认 2.0，注释写明 effectively disabled。

**出发点**：项目首要目标是 PDF/UA 无障碍标签（生成结构树），Fast 模式的启发式服务于「判断元素类型与顺序」，Markdown / JSON 输出是顺带的，没有针对检索场景调优。加 `--use-struct-tree` 会直接读 PDF 自带的结构标签，有标签时效果好得多，但学术论文大多没有。
