# BNCT 库本地提取论文重提取（2026-10-23）

> 背景：10-22 的 docext 0.3.x–0.4.1 修复（字形静默替换、阅读顺序、断行连字符、表头去重）只对新入库的 PDF 生效。`docs/reports/2026-10-22-pdf-glyph-repair.md` 登记了"已入库论文需要重提取"但未决定。本次先判断该不该重做，再做了一个开发用入口，对 BNCT Research Map（`lib-4dd15ae6c14e`）跑完。

## 结论

- **只重做走本地 PDF 提取的论文**。BNCT 库 356 篇里 231 篇来自 Europe PMC XML、68 篇来自出版社 JATS/HTML API，这两条路径 09-27 之后只有导航文字过滤、转义 SVG 清理和解析器实体数上限的小改动，库里也没有巨型 chunk 症状（最大 14.9K 字符），不重拉。57 篇 `pdf_ocr` 论文用 docext 0.1.1 / 0.2.0 提取，早于全部 10-22 修复；按 PDF 字体名扫描，29 篇含报告点名的高风险字体（Advent 系 19 篇，其余 Symbol / MathematicalPi / TeX 数学字体）。
- **向量不用整体重嵌**。10-17 的 reindex 已把整张向量表重建到 Qwen3-Embedding-8B，只有重提取的论文需要重嵌。
- **结果**：56 篇替换完成，1 篇跳过（一页勘误，正文字数低于现行入库门槛，保持原样）。总耗时 dry-run 191 s（含本地提取）+ 正式替换 257 s（缓存命中，主要是嵌入 API，单篇中位 4.0 s）。

## 入口（开发用）

`scripts/reextract-works.ts`，不接路由和 MCP。逻辑在 `src/Services/Ingestion/Reextraction.ts`：保留 works 行、库标签和元数据，用当前管线重提取（OCR 缓存优先，版本不符自动重跑），先删 LanceDB 向量再在一个事务里替换 evidence objects / retrieval views，最后走 `batchEmbedChunk` 重嵌。写入复用 `IngestionWriter.insertProjectedObjects`（从 `writeProjectedToSqlite` 拆出），没有第二套投影/写库代码。`src/Lib/ExtractionDiff.ts` 是纯函数，比较新旧区域内容。

```bash
# 在仓库根目录；守护进程可以继续运行（检索每次查询重新打开向量表）
npx tsx scripts/reextract-works.ts --library <id> --dry-run --out report.json   # 只提取 + diff，顺带填缓存
npx tsx scripts/reextract-works.ts --library <id> --out report.json             # 正式替换
npx tsx scripts/reextract-works.ts --work <id> --work <id> --dry-run
```

跳过条件：非 `pdf_ocr`、PDF 不在磁盘、重提取后正文不足门槛、零区域。嵌入失败时 SQLite 已换新、`embedding_status` 停在 `pending`，重跑即可（OCR 已缓存）。

## 56 篇 diff（替换前 → 替换后，按区域内容统计）

| 指标 | 之前 | 之后 | 说明 |
|---|---|---|---|
| 区域数 | 4,461 | 6,132 | 文本 4,365 → 6,039（按版面顺序重切段），表格 96 → 93 |
| 字符数 | 3.05M | 3.27M | 没有单篇低于 0.94 |
| U+FFFD | 516 | 17 | 有 `�` 的论文 16 → 9；最大一篇 218 → 0 |
| 断行连字符残留（`pro- tein`） | 496 | 53 | |
| 上下标数字 | 131 | 13,270 | 引文号和指数现在保留上标（`CLL.15` → `CLL.¹⁵`，`22−26` → `²²⁻²⁶`） |
| 数学/单位/希腊符号 | 6,513 | 7,041 | 三篇增幅最大（+207 / +157 / +145）都是 Advent 字体论文 |
| 段落逐字不变的比例 | — | 中位 18% | 阅读顺序和连字符修复改动了多数段落的边界 |

**14 篇的数学/单位符号计数下降**，用其他库 4 篇仍是旧提取的论文做了对照（dry-run 不写库）：正文层面逐词比对，没有"旧有符号、新没有"的替换，下降全部是引文范围里的减号变成上标减号（`22−26` → `²²⁻²⁶`），归到了上下标一列；表格层面的下降来自表头去重（旧版把表题重复进每个表头单元格，如 "Table 2 … Medical institution | Table 2 … Neutron source | …"）和跨列单元格不再每列重复，字符数 25.3K → 21.9K，行数相近。对照论文表格里 `≥` 9 → 6 没有逐格核对，登记为未验证。

表格数从 9 降到 4 的那篇（`d8c0cc2f`，Radiat Oncol 2012 综述）是续表合并：Table 2/3/4 原来按页拆成 2–3 块，现在各一块。换行单元格仍被拆成多行（P1，已搁置）。

## 验证

- SQLite 57 篇全部 `embedding_status = ready`；这 57 篇的 retrieval views 5,519 条，LanceDB 中对应 workId 的向量 5,519 条。
- 守护进程未重启，通过 MCP `search_library` 限定 `d8c0cc2f` 查 "BPA dose mg/kg … median survival"：返回新表（表头干净，`1–1.5 h` 连字正确）和两段正文。
- 库里 FTS 行数与 retrieval_views 行数一致（103,296）。LanceDB 总行数比 SQLite 多 5 条，不在本次 57 篇之内，由启动时的孤儿清理处理。

## 没做 / 下一步

- 其余 468 篇 `pdf_ocr` 论文（分散在 DR 临时库和迁移保留库）仍是旧提取。同一脚本按库跑即可；嵌入费用按本次比例约每百篇不到 2 元，耗时每百篇约 8 分钟。是否全做由用户决定。
- 231 篇 `bnct3-*` 的 `fulltext_source` 为空是 09-27 旧入库代码没写字段，与提取质量无关。10-23 已用 `UPDATE works SET fulltext_source='html_api' WHERE fulltext_source IS NULL AND file_location LIKE 'http%'` 回填 231 行，全库该字段不再有空值（html_api 1,355 / pdf_ocr 525 / abstract_only 16）。
- 入口保持开发用。如果以后要做成产品功能，缺的是：按库批量的任务化（TaskRegistry + SSE）、嵌入失败的自动重试、共享到其他库的论文的提示。
