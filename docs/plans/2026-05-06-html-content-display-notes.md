# HTML 提取内容的前端展示方案

> 日期：2026-05-06
> 状态：**放弃**（2026-10-27 用户决定：文献阅读器已经很多，不做阅读页；见 `CLAUDE.md`「放弃」）。以下讨论留作记录
> 前置依赖：前端开发 + Fulltext 表格管线统一

## 问题

PDF 提取的论文可以用 PDF viewer 展示 + 页码跳转。但 fulltext/HTML 提取的论文没有 PDF 文件（或 PDF 未下载），如何在前端展示内容？

## 讨论的方案

| 方案 | 优点 | 缺点 |
|------|------|------|
| **1. 链接到原文** | 最简单，`sourceUrl` 已存储 | 需要网络 + 机构权限 |
| **2. 渲染 Markdown** | 提取的 markdown 已有（表格管线修复后质量更好），用 markdown renderer 直接渲染 | 图片可能未下载 |
| **3. 存原始 HTML 快照** | 保真度最高（Zotero web snapshot 模式） | 存储重（HTML + CSS + 图片） |
| **4. 双通道** | HTML 提取成功后仍尝试下载 PDF，有 PDF 用 PDF viewer，没有则渲染 markdown | 需要管理两种展示模式 |

## 初步倾向

**方案 2 + 4**：优先 PDF viewer（如果有 PDF），fallback 到 markdown 渲染。

理由：
- 很多 HTML 提取成功的论文，PDF 也能下到（OA / SciHub），两者不冲突
- 前端根据 `fulltextSource` 字段（已在 DB schema 里）决定用哪种展示
- Markdown 渲染在表格管线修复后质量足够好（段落 + 表格 + 标题层级）
- 不需要额外存储（markdown 已在提取时产生）

## 待设计

- Markdown 渲染组件选择（react-markdown? MDX?）
- 图片处理：未下载的图片是否显示占位符 + 懒加载
- Evidence 点击跳转：PDF 模式跳页码，Markdown 模式跳 chunk 位置（anchor）
- `read_paper` 的展示是否也区分两种模式

## 来源

2026-05-06 对话中附带讨论，非正式调研。
