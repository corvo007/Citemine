# Online Search Pipeline 问题清单

> 日期：2026-04-08
> 来源：检索质量重设计 E2E 测试期间发现
> 状态：待实施

## 背景

检索质量重设计（`2026-04-07-retrieval-quality-redesign.md`）的 local pipeline 改动验证通过后，对 online search 做了端到端测试。查询 "PROTAC targeted protein degradation" 暴露了三个独立问题。

## 问题 1：Online ranking 被 quality 分数主导（已修复）

**现象**：搜到 217 篇论文，reranker 打分后 top-10 候选中混入物理学论文（"cosmic ray physics"、"correlated electron systems"）。

**根因**：`rankPapers` 使用 `0.6 * relevance + 0.4 * quality` 线性加权。物理论文来自 Q1 高引期刊，quality ≈ 1.0，即使 relevance 只有 0.2，combined score = 0.6×0.2 + 0.4×1.0 = 0.52，可以挤掉 relevance=0.8 但 quality=0.0 的相关 PROTAC 论文（score = 0.48）。

**修复**（commit `079f3e7`）：
- 增加 `RELEVANCE_GATE = 0.3`：低于此阈值的论文 quality 贡献降到 ×0.1
- `RELEVANCE_WEIGHT` 从 0.6 提高到 0.75
- 效果：relevance 变为硬门槛，quality 变为 tiebreaker
- 验证：同一查询 top-10 全部为 PROTAC 相关论文

**文件**：`src/Services/Library/Operations.ts`

## 问题 2：HTML 全文提取包含网页垃圾

**现象**：Nature Gene Therapy 论文（DOI `10.1038/sj.gt.3301540`）的 chunks 包含：
- "Access through your institution" + CSS 代码
- "Subscribe to this journal"
- "Log in" + "Learn about institutional subscriptions"
- "Similar content being viewed by others" 推荐列表

**根因**：paywalled 论文无 PDF，全文提取走 HTML 路径（从出版商网页抓取）。HTML 提取器把整个网页文本当作论文内容，没有过滤导航栏、订阅提示、推荐区。

**修复方向**：
1. **Readability.js**（Mozilla 正文提取库，Firefox Reader Mode 验证）：自动识别正文区域，过滤非正文元素。成熟度最高，npm 包 `@mozilla/readability`
2. **CSS selector 白名单**：主流出版商的正文区域有 `<article>`、`<main>`、`.article-body` 等标准 class。按 publisher domain 维护 selector 映射表
3. **html-to-markdown**：先用 Readability 提取正文，再转 markdown，保留结构（标题层级、列表、表格）
4. **a11y tree**：利用浏览器的 accessibility tree 识别内容区域。对复杂页面（SPA、动态加载）更鲁棒，但需要 Patchright 支持

**建议方案**：Readability.js 作为第一层过滤（通用），CSS selector 作为 per-publisher 细化（精准）。两者可叠加。

**涉及文件**：
- `src/Providers/FullText/ApiExtractor.ts`：HTML 全文提取入口
- `src/Providers/FullText/HtmlExtractor.ts`（如需新建）

## 问题 3：搜索 provider 不区分领域

**现象**：搜索 "PROTAC targeted protein degradation"，arXiv provider 返回 40 篇论文——但 arXiv 上几乎没有 PROTAC 论文（化学/药学话题）。返回的是匹配 "targeted"/"degradation"/"protein" 这些通用词的物理/CS 论文。这些论文占了下载配额，把真正相关的付费期刊论文挤掉了。

**根因**：9 个搜索 provider 全部平等发射，不管查询领域。

**修复方向**：
1. **Planner 输出 `domain` 字段**：biomedical / chemistry / cs / physics / interdisciplinary
2. **Provider 配置增加 `domains` 属性**：标注每个 provider 的覆盖领域
3. **QueryExecutor 按 domain 过滤 provider 列表**：药学查询不搜 arXiv，CS 查询不搜 PubMed

映射表示例：

| Provider | Domains |
|----------|---------|
| PubMed | biomedical |
| arXiv | cs, physics, math |
| bioRxiv | biomedical, biology |
| S2 | all |
| CrossRef | all |
| OpenAlex | all |
| CORE | all |

**涉及文件**：
- `src/Services/Query/PlannerPrompt.ts`：增加 domain 输出指令
- `src/Types/Query.ts`：QueryPlan 增加 `domain` 字段
- `src/Services/Library/Operations.ts`：`streamSearchProviders` 按 domain 过滤
- `presets/providers.json`：provider 配置增加 domains

## 问题 4（附带发现）：日志系统遗留

- `Logger.ts:38` 的 `MIN_LOG_LEVEL` 是旧自定义日志系统遗留，pino 不读它
- CLI 用 `--verbose` flag 控制 debug level，`LOG_LEVEL` 环境变量不生效
- 修复：让 `initLogger` 读 `process.env.LOG_LEVEL` 作为 fallback，或清除 `MIN_LOG_LEVEL`

## 问题 5（附带发现）：论文生命周期日志缺统一 ID

部分日志有 workId/doi，部分没有。无法追踪一篇论文从搜索→排序→下载→OCR→入库的完整链路。需要在 acquisition pipeline 的每个步骤统一携带 paper identifier。

## 优先级

| 问题 | 紧急度 | 影响面 |
|------|--------|--------|
| #1 ranking quality weight | ✅ 已修 | online search 质量 |
| #2 HTML 全文提取 | 高 | 所有 paywalled 论文的 online 入库质量 |
| #3 领域 provider 路由 | 中 | online search 效率和下载配额利用率 |
| #4 日志遗留 | 低 | 开发体验 |
| #5 生命周期追踪 | 低 | 调试体验 |
