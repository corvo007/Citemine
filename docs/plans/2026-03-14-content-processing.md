# 内容处理改进计划 — OCR 后处理 + 多模态证据

**日期**: 2026-03-14
**状态**: Phase 0-2 已实施，Phase 3-4 待做
**前置**: 管线重构完成，E2E 测试通过

## 现状分析

### 实际 OCR 输出检查（74 页深度学习综述，952 regions）

| 类型 | 数量 | OCR 返回 | 当前处理 | 差距 |
|------|------|---------|---------|------|
| text | 913 | content ✅ | `lexical_text` → FTS + embedding | ✅ 正常 |
| table | 6 | HTML `<table>` + caption | `lexical_text` + `caption_text` + `structure_summary` | ⚠️ `table_row` 未生成（期望 Markdown 但收到 HTML） |
| image | 28 | content 空、caption null、imagePath 有 | **0 个 view** — 完全丢失 | ❌ 图片存在但不可检索不可展示 |
| chart | 5 | content 空、caption 有、imagePath 有 | `caption_text` + `keywords` | ⚠️ 只靠 caption，图片不可展示 |

**关键问题**：
1. **28 张图片完全丢失** — content 空 + caption null = 0 view = 不入 FTS/LanceDB，前端不知道它存在
2. **表格行级展开失败** — `parseTableRows` 解析 Markdown `|col1|col2|` 格式，但 PaddleOCR 返回 HTML `<table>` 格式
3. **图片/图表文件存在但前端不可见** — `imagePath` 在 `rawPayload` JSON 里，evidence SSE 事件不包含
4. **无视觉 embedding** — 计划里有 `visual_embedding` view type 但未实现（Qwen3-VL 支持图文 embedding）

### 两个 OCR 服务的输出对比（同一篇 19 页论文）

| | PaddleOCR (316 regions) | MinerU (274 regions) |
|---|---|---|
| text | 297 条，content ✅ | 260 条，content ✅ |
| table | 7 条，HTML `<table>` + caption ✅ | **0 条** — 表格被扁平化为 text |
| image | 4 条，content 空，caption ✅，imagePath ✅ | 14 条，content 空，caption **null**，imagePath **null** |
| chart | 8 条，content 空，caption ✅，imagePath ✅ | **0 条** — 不区分 chart |
| 图片文件 | ✅ 保存到 `data/media/` | ❌ ZIP 里有但未提取 |

### 关键发现

1. **MinerU 只有 text + image**，不区分 table/chart，image 没有 caption 也没有文件路径
2. **PaddleOCR 多模态完整**，table 有 HTML + caption，chart/image 有 caption + 实际图片文件
3. **OCR race 模式下 MinerU 经常赢**（更快），但赢了就丢失所有表格/图表结构信息
4. **表格格式不统一**：PaddleOCR 返回 HTML `<table>`，MinerU 把表格扁平化成纯文本

### 投影处理现状（ObjectProjection.ts）

| 类型 | 投影结果 | 问题 |
|------|---------|------|
| text | `lexical_text` → FTS + embedding | ✅ 正常 |
| table | `lexical_text` + `caption_text` + `structure_summary` | ⚠️ `table_row` 展开失败（期望 Markdown `\|col\|` 但收到 HTML `<table>`） |
| image (content空+caption null) | **0 个 view** — 完全丢失 | ❌ 文件存在但不可检索不可展示 |
| chart (content空+caption有) | `caption_text` + `keywords` | ⚠️ 只靠 caption，图片不可展示 |

## 改进计划

### Phase 0: OCR 结果合并策略（核心问题）

**问题**: 只要最终使用 MinerU 的结果，table/image/chart 就全部丢失。三种模式都受影响：

| 模式 | 行为 | 多模态问题 |
|------|------|-----------|
| race (2+ providers) | `Promise.any` 第一个成功就返回 | MinerU 通常更快 → 丢 table/image/chart |
| fallback (2+ providers) | 按顺序试，第一个成功就返回 | MinerU 排第一且成功 → 同样丢多模态 |
| 单 provider (仅 MinerU) | 只跑 MinerU | 必定丢多模态 |
| 单 provider (仅 PaddleOCR) | 只跑 PaddleOCR | ✅ 正常，多模态完整 |

**方案**:

**race 模式** → 改为 `raceWithMerge`：
- 两个 OCR 都发起请求（现有行为）
- 先返回的提供 text regions（保证速度）
- PaddleOCR 返回后，**追加**其 table/image/chart regions（去重 by pageNum+type）
- 如果 PaddleOCR 超时/失败，只用先返回的 text（降级但不丢失文本）

**fallback 模式** → 加后处理补充：
- 第一个 provider 成功后，如果返回中没有 table/image/chart regions 且还有其他 provider 可用
- 异步调下一个 provider，合并其多模态 regions
- 超时不阻塞主流程

**单 provider (MinerU)** → 无法补充，但可以：
- MinerU 的 ZIP 结果里实际包含图片文件，当前 `convertToRegions` 没有提取
- 改进 MinerU 解析器：从 content_list.json 的 `image` entries 提取图片路径
- 表格在 MinerU 里是 text type 但 content 包含 Markdown table 格式，可以检测并重标记为 table type

**文件**: `src/Services/Ingestion/OCR.ts` + `src/Providers/OCR/Mineru.ts`

### Phase 1: HTML 表格解析（修 bug）

**文件**: `src/Services/Ingestion/ObjectProjection.ts`

`parseTableRows` 增加 HTML `<table>` 解析路径：
- 检测 `<table>` 标签 → 用简单正则提取 `<tr>/<td>` → 转成 `header | row` 格式
- 现有 Markdown 路径保留作为 fallback

### Phase 2: 图片/图表元数据保留（15 行改动）

**文件**: `src/Services/Ingestion/ObjectProjection.ts` + `src/Services/Query/EvidenceBuilder.ts`

- image/chart region 即使 content 为空，也生成一个 `caption_text` view（用 caption 或 `"[Figure on page N]"` 占位）
- evidence SSE 事件增加 `media` 字段：`[{ type: "image", path: imagePath, caption }]`
- 前端可通过 `GET /api/media/:path` 获取图片文件

### Phase 3: 表格 Markdown 保留给前端

**文件**: `src/Services/Query/EvidenceBuilder.ts`

- evidence SSE 增加 `tableMarkdown` 字段（从 `rawPayload` 提取）
- 前端可渲染完整表格而不只是摘要
- 已有 `media` 表存 `tableMarkdown` 字段，只需要填充

### Phase 4: 视觉 embedding（Qwen3-VL 多模态）

**前提**: vLLM embedding 服务支持图文输入（Qwen3-VL-Embedding-2B 原生支持）

- image/chart region 生成 `visual_embedding` view
- embedding 输入：`caption + base64(image)` 或 `caption + image_url`
- 需要验证 vLLM 的多模态 embedding API 格式

## 优先级

| Phase | 影响 | 复杂度 | 依赖 |
|-------|------|--------|------|
| 0: OCR 合并 | 解决 MinerU 赢时丢表格/图片的根本问题 | 中 | 无 |
| 1: HTML 表格 | 表格恢复行级检索 | 低 | Phase 0 |
| 2: 图片元数据 | 图片不再丢失 | 低 | Phase 0 |
| 3: 表格 Markdown | 前端完整展示 | 低 | 前端 |
| 4: 视觉 embedding | 图表可语义检索 | 中 | vLLM 多模态验证 |
