# 引用段落章节编号与层级：存储核对

日期：2026-10-29。用户希望来源抽屉显示原文各级标题。此次检查存储、解析和展示，未实施功能或重处理存量论文。

## 实际记录

论文：Boron neutron capture therapy for glioblastoma: The delivery dilemma.（DOI `10.1016/j.lfs.2025.123435`），workId `online-1792829144002-x-hp6t`，全文来源 `html_api`。

用户截图的原文章节为 `3.4. Boron-delivering agents`。库内段落 `ctx-2e8f3bb692db` 的 `evidence_objects.caption` 仅为 `Boron-delivering agents`；`raw_payload` 保存正文、imagePath 和 sourceLinks，没有编号或父级路径。对应 retrieval view 前缀也是“论文标题 > Boron-delivering agents: ”，metadata 为 null。因此本篇的 3.4 与完整上级路径未保存在该段落记录中。

当前通用结构为单个 caption / section 字符串；媒体可另有 `sectionHeading`，仍不包含独立的 heading level / path。其他来源若标题文本自带编号，可能已保留该编号，不能把本篇的丢失外推为所有论文编号均缺失。

## 丢失位置

1. `ApiExtractor.ts` 的 `extractElsevierSectionsOrdered` 能读取 `ce:label` 与 `ce:section-title`；正常有标题时只使用 title，label 仅在无标题时兜底。递归结果拼进扁平 sections，未传递父级路径。
2. `sectionsToMarkdown` 把所有 section 重建为 `##`，原嵌套层级无法保留。
3. `MarkdownToRegions.ts` 识别 `#`～`######` 后只保留 `currentHeading`，未维护标题栈或深度。
4. `ObjectProjection.ts` 保存 caption 和正文前缀；`EvidenceBuilder.ts`、DR `report-references.ts` 将其作为单个 section 传给共享 `SourceInspector.tsx`。抽屉显示的是已保存的纯标题，本次没有发现 UI 主动移除编号。

## 后续范围

优先保留来源的真实章节编号、层级和父级路径，引用段落按“上级 → 当前小节”展示。需要贯通提取、对象存储、快搜 / DR 证据及共享来源抽屉；编号只采用来源已有值，不能通过顺序推算。

本篇旧对象缺少这些信息，单改展示层无法恢复。当前未在 reextract-cache 中找到该篇可恢复的全文结构；未来若处理存量，应以取得的原始结构做针对性验证，并保留用户既有“存量不批量回填”的决定。

当前状态：存储缺口已确认；2026-10-30 用户决定实现先搁置，见 [搁置清单](../plans/shelved.md)。

## 2026-10-30：全来源调查

用户要求进一步调查全来源及如何添加。现已完成 XML/API、HTTP / Connector HTML、三家在线 OCR、native PDF、摘要与领域记录，以及对象存储 / 快搜 / DR / 来源抽屉的接线核对；完整矩阵、字段建议、只读复现及验收范围见 [原文章节层级全来源调查及添加建议](../research/2026-10-30-source-section-hierarchy-design.md)。

重要补充：无直接正文的父节会消失，JATS label-only 子节可能被误归到父标题；native docext 当前没有可直接使用的标题级别 / 标签树。建议在源解析时保存结构化路径，先复用现有 JSON 承载与共享抽屉，不靠扁平字符串反推；PDF 不能恢复完整层级时明确保留 partial / flat。当前仍未实施，不批量处理存量。

调查后用户决定“实现有点困难，先搁置吧”。调查与方案保留，实施移出进行中，待用户明确重启后再评估。
