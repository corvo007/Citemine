# 本地 PDF 提取分阶段计时（11-08）

> 日期：2026-11-08
> 目的：回答"把 OCR 后处理搬进 docext 原生模块、把每字符对象改成 typed array 能省多少"（`docs/plans/2026-10-26-thin-client-server-acquisition.md` §4.9），顺带给本地提取补上常驻的分阶段计时
> 结论：**JS 侧全部工作占每页 1.1%，字符封送量不到测量噪声；时间在版面检测（70%）与 TATR（24%）。两项改造都不值得为性能做。**

## 1. 方法

- 计时常驻在管线里：`LocalExtractor.ts` 每个阶段经 `Lib/Pipeline/StageTimings.ts` 记录墙钟起止，随 regions 一起从提取线程传回主线程，`LocalExtractorThread` 把它们补成 trace 的 completed span（`ocr:*`，挂在 `ocr:local_docling` 下，论文所在 tid）。以后任何 `TRACE=1` 的运行在 Perfetto 里都能看到每页每阶段。
- 驱动脚本 `scripts/time-local-extraction.ts`：走生产路径（OCR adapter → 提取线程 → docext），对给定 PDF 跑 N 轮，打印每篇与汇总的分阶段表，并把 trace 写到 `data/traces/ocr-bench-<时间>.trace*.json`。
- 样本：本库 6 篇 PDF，5 / 10 / 15 / 23 / 37 / 66 页，共 156 页，含 34 张表；两轮，第二轮（模型已热）作数。本机 Apple Silicon，CoreML ML Program，ORT 1.31，守护进程同时在跑。
- 阶段含义：`page_text` = `extractPage`（MuPDF 2× 渲染 + 结构化文字 + 字形修复 + 结果封送成 JS 对象）；`text_repair` = TS 字符修复四步；`layout` = PP-DocLayoutV3；`tatr` = 表格结构推理（每表一次，含重试）；`table_build` = TS 表格重建；`image_ops` = 裁图与嵌入图导出；`ts assembly` = 页内其余 TS（分类、图注匹配、块转 region、阅读顺序、链接）= 页总时长减去以上；`preflight` = 文字层抽样与正文字号；`post_process` = 跨页表合并 + PostProcessor + 字形标记。

重跑：

```bash
npx tsx scripts/time-local-extraction.ts --rounds 2 4ec473bcbec5 4a4c9fae620c 7b06afc3ed3d 51ddc5dbb9b9 20f6e8ef1948 ff31b22722fa
```

## 2. 结果（第二轮，156 页，每页 257.9 ms）

| 阶段 | ms/页 | 占比 | 备注 |
| --- | --- | --- | --- |
| `ocr:layout` | 180.3 | 69.9% | CoreML；10-22 报告里 DML 为 39 ms/页 |
| `ocr:tatr` | 61.4 | 23.8% | 34 次调用，约 282 ms/次；22% 的页有表 |
| `ocr:image_ops` | 7.2 | 2.8% | 原生裁图与 JPEG 导出 |
| `ocr:page_text` | 6.6 | 2.6% | 中位 7.4，p90 11.1，最大 51.9 ms |
| `ocr:table_build` | 1.0 | 0.4% | TS |
| `ocr:text_repair` | 0.7 | 0.3% | TS |
| `ts assembly` | 0.7 | 0.3% | TS |
| `ocr:preflight` | 3.1 | 文档级 | 每篇一次，折算到页 |
| `ocr:post_process` | 0.4 | 文档级 | 每篇一次，折算到页 |

**TS 侧合计（repair + table_build + assembly + post_process）：2.8 ms/页 = 1.1%。**

冷启动：第一篇含模型加载 15.9 s（`ocr:warm_up`）。轮间波动：66 页那篇两轮 14.9 s 对 17.2 s，约 ±15%，与 10-22 报告的 ±30% 同量级，表里 1 ms 以下的差别不要当结论。

## 3. 字符封送占多少

`page_text` 的时长对字符数做线性回归（180 次调用）：斜率约 0，R² = 0.01。445 字的页 6.2 ms，4,028 字的页 8.1 ms，2,091 字的页 10.2 ms。也就是说每字符一个 JS 对象的封送在这台机器上**测不出来**，`extractPage` 的 6–10 ms 是 2× 渲染（约 1200×1600×3 的 pixmap 加拷贝）和固定开销。

由此：

- **chars 改 typed array：不做。** 上限是 `page_text` 的一部分，现实大概 1 ms/页以内（< 0.5%），代价是原生 API 版本号升级、四平台二进制重发、`PdfNativeText` 四个修复函数改写。
- **把后处理搬进 C++ 的性能论点：量化为 ≤ 1.1% 加 `page_text` 的一小部分。** 搬与不搬只能按保护知识产权（§4.9 主论点）判断，不能按性能。
- **要提速只有两处：** 版面检测的执行后端（CoreML 180 对 DML 39 ms/页，见 `2026-10-22-coreml-layout-performance.md`）和 TATR 每次 280 ms（只在有表的页）。

## 4. 顺带看到的

- 预检抽样的 1–4 页从缓存里删掉后在主循环里再提取一次：每篇多 4 次 `extractPage`，约 30 ms/篇，可忽略。
- 一张表最多三次 TATR（旋转、重试、加边距），`ocr:tatr` 的 34 次已含这些。
