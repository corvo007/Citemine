# Acadwrite (acadwrite.cn) 竞品调研报告

**日期**：2026-05-16
**方法**：浏览器扩展逆向分析 + Playwright 实测 + API 抓包 + LangGraph state 分析

---

## 1. 产品概览

**定位**：学术研究智能体（AI 学术写作 SaaS），面向中国高校学生/研究者。
**商业模式**：积分制 + 月/年 VIP 订阅。
**技术栈**：React (Vite) 前端 + LangGraph Cloud 后端 (`survey_pipeline` assistant)。

### 1.1 定价

| 方案 | 价格 | 权益 |
|------|------|------|
| 积分包 | ¥15 / 10 积分 | 永久有效，按次扣减 |
| 月度会员 | ¥99/月 (原价 299) | 全功能无限使用 |
| 年度会员 | ¥699/年 (原价 2999) | 全功能无限使用 |

积分消耗：文献调研 1 积分/次、文献综述 1 积分/次、降重 1 积分/千词。

### 1.2 功能矩阵（9 个代理）

| 功能 | 路径 | 说明 | CiteMine 对标 |
|------|------|------|-------------|
| **文献研究** | `/apps/papersearch` | 多步管线：策略→检索→筛选→分类→趋势 | Online 快搜 |
| **文献综述 (Review)** | `/apps/writing` | 输入主题 → 自动检索 + 生成综述 | Deep Research |
| **观点研究 (Essay)** | `/apps/essay` | 研究领域 + 预设观点 → 正反论证 | 无 |
| **引言 (Introduction)** | `/apps/workflow/introduction-writing` | 研究主题 + 发现/结论 → 引言初稿 | 无 |
| **学术PPT** | `/apps/workflow/ppt-gen` | 上传 PDF → 生成 PPTX（6 场景模板） | 无 |
| **引文匹配** | `/apps/workflow/citation-auto-finder` | 输入文本 → 自动匹配引文 → BibTeX/RIS/docx 导出 | 无 |
| **文段润色** | `/apps/polish` | 原文 → 润色结果（深度思考/快速修改） | 无 |
| **降重/AI率** | `/apps/checkpass` | 降重复率 / 降 AIGC 率（支持 .docx/.txt） | 无 |
| **毒舌教授** | `/apps/critic` | 模拟审稿人评审（逻辑/论据/表达/引用） | DR 模拟审稿 |

### 1.3 工作区（带 RAG 的知识库）

- 路径：`/apps/knowledge-base`
- 支持从文献检索结果导入、Endnote/Zotero 批量导入、文件上传（.pdf/.docx/.txt/.md）
- 上限 50 篇/工作区
- **PDF 解析**：服务端使用 **MinerU**（上海 AI Lab，`cdn-mineru.openxlab.org.cn`）解析 PDF → Markdown
- **Ingest 管线**：解析完成后调用 `/v2/ingest/{documentId}` 进行 chunk + embed 入库
- **RAG 对话**：工作区内对话支持段落级引用（`[1]` `[2]` 编号标记），回答基于已上传文献的检索结果
- **功能按钮**：添加引用 / 查找相关论文 / 起草 / 分析数据
- 支持 `@引用文档` 指定检索范围
- 可切换"网络搜索"开关（开启时同时搜外部文献）
- 三个视图：文件 / 编辑 / 对话

**工作区 RAG 验证**：上传一篇蛋白质结构预测论文后关闭网络搜索提问，回答精确引用论文中 AlphaFold2/AF3/CASP14/GPCR/TM-score 等内容，带 6 个编号引用标记。确认为真 RAG 而非全文塞入 context。

---

## 2. 后端架构（LangGraph Cloud）

### 2.1 API 端点

| 端点 | 方法 | 说明 |
|------|------|------|
| `/v1/lgThreads/threads` | POST | 创建 LangGraph thread |
| `/v1/lgThreads/threads/{id}/runs` | POST | 创建 run（触发管线执行） |
| `/v1/lgThreads/threads/{id}/runs/{runId}/stream` | GET | SSE 流式获取 run 输出 |
| `/v1/lgThreads/threads/{id}/runs/stream` | POST | SSE 流式执行（human-in-the-loop resume） |
| `/v1/lgThreads/threads/{id}/state` | GET | 获取完整 thread state |
| `/v1/knowledgeBase/workspace` | GET/POST | 工作区 CRUD |
| `/v1/knowledgeBase/workspace/{id}/document/addByContent` | POST | 上传文档到工作区 |
| `/v1/login/email` | POST | 邮箱登录 |
| `/v1/user/info` | GET | 用户信息 |
| `/v1/userVip/getUserVipInfo` | GET | VIP 状态 |
| `/v1/payment/getVipListAll` | GET | 定价方案列表 |
| `/v1/userThreads/page` | POST | 历史记录分页 |
| `/v1/userThreads/getThreadById` | GET | 获取单个 thread 详情 |

### 2.2 文献综述管线（`survey_pipeline`）

从 LangGraph thread state 还原的完整流程（18 steps）：

```
用户输入 topic
  ↓
AI Search（背景信息检索）→ ai_search_content
  ↓
Query Generation → queries[8]（每条含 query + reason）
  ↓ ← human-in-the-loop：用户确认/编辑/取消查询
Search（多源检索）→ unfiltered_papers[99]
  ↓
Filter（相关性筛选）→ filtered_papers[60]
  ↓ ← human-in-the-loop：用户确认选用文献
Classify → groups[2]（方向聚类，按 bibkey 分组）
  ↓
Skeleton Generation → init_skeletons → outline
  ↓
Body Writing → body_content (12K chars)
  ↓
Complete → complete_content (12.8K chars)
  ↓
Final → final_content (13.9K chars)
```

### 2.3 论文数据模型

```typescript
interface Paper {
  bibkey: string;           // 自动生成的引用 key
  title: string;
  abstract: string;
  year: number;
  authors: string;
  citationCount: number;
  source_platform: 'journal_en' | 'journal_cn';  // 中英文分开统计
  source_query: string;     // 来自哪条查询
  doi: string;
  url: string;
  full_text_url: string | null;
  full_text: string | null;  // 全文内容（如果获取到）
  journal: string;
  volume: string | null;
  issue: string | null;
  pages: string | null;
  publisher: string | null;
  issn: string | null;
  language: string | null;
  paperId: string | null;
  arxivId: string | null;
  pubmedId: string | null;
  relevance_score: number | null;
  rerank_score: number | null;
  journal_ranking: {
    cas: string | null;     // 中科院分区
    jcr: string | null;     // JCR 分区
    cscd: string | null;    // CSCD
    pku: string | null;     // 北大核心
    cssci: string | null;   // CSSCI
    warning: string | null; // 预警期刊
  };
  is_online_resource: boolean;
  title_cn: string | null;    // 中文翻译标题
  abstract_cn: string | null; // 中文翻译摘要
}
```

### 2.4 关键发现

- **中文学术源**：支持 `journal_cn`（中文期刊），实测 CRISPR 主题找到 24 篇中文 + 75 篇英文
- **期刊分区**：同时显示 CAS/JCR/CSCD/北大核心/CSSCI 五套体系 + 预警标识
- **文献翻译**：搜索结果页有"文献翻译中..."提示，后台翻译标题/摘要
- **全文获取**：`full_text_url` 字段存在但 `full_text` 全部为 null（综述 pipeline 不需要全文？或依赖扩展获取）
- **Human-in-the-loop**：query 确认 → 文献筛选 → 大纲确认，三个断点
- **LangGraph assistant_id**：`survey_pipeline`（综述）。文献搜索可能是不同 assistant

---

## 3. 浏览器扩展分析

### 3.1 基本信息

- **名称**：acadwrite 文献下载助手 v1.3.4
- **架构**：Chrome MV3（service worker + content script + popup + offscreen）
- **权限**：`downloads`, `storage`, `offscreen`, `host_permissions: ["https://*/*", "http://*/*"]`
- **构建**：Vite bundled（React + Tailwind + Zustand + Radix UI）

### 3.2 核心功能

**认证同步**：Content script 注入 `acadwrite.cn/*`，从 localStorage/sessionStorage/cookie 中自动提取 token（搜索 8 个常见 key 名），通过 `chrome.storage.local` 同步给 background。窗口 focus / visibilitychange / storage event 触发自动刷新。

**文献收集**：
- 通过 `window.postMessage` 从 acadwrite.cn 页面接收收集指令
- 支持 5 种消息类型：`PAPERS_COLLECTED`, `GROUPED_PAPERS_COLLECTED`, `PAPER_SINGLE_COLLECTED`, `ARXIV_ID_COLLECTED`, `ARXIV_IDS_COLLECTED`
- Zustand store 管理收集列表，上限 50 篇
- 支持按 section_name 分组收集

**PDF 获取管线**（6 源级联）：
```
arxiv（直接 URL）
  ↓ 失败
Unpaywall（OA 查询，email: team@ourresearch.org）
  ↓ 失败
Semantic Scholar（openAccessPdf 字段）
  ↓ 失败
OpenAlex（best_oa_location / primary_location / locations）
  ↓ 失败
CrossRef（link 字段，content-type=application/pdf）
  ↓ 失败
PMC（通过 S2 查 PMCID → PMC OA API）
  ↓ 失败
CORE（搜索 DOI，15s 超时）
```

**PDF 解析**：使用 Offscreen Document + pdf.worker.mjs (PDF.js)，在 service worker 外解析 PDF 提取文本。

**上传工作区**：解析后的文本通过 `addByContent` API 上传到工作区。支持全文（PDF 解析成功）和摘要 fallback（PDF 获取失败时，标题加"(摘要)"前缀）。

**支持平台**：arxiv / DOI / Hanspub（汉斯出版社），Hanspub 有专门的 content script proxy 抓取全文。

### 3.3 扩展与 CiteMine Browser Download 对比

| 维度 | Acadwrite 扩展 | CiteMine Browser Download |
|------|-------------|-------------------------|
| **定位** | 扩展是网站功能的补充 | 独立下载通道 |
| **认证** | 自动从页面提取 token | WebSocket 连接 |
| **PDF 获取** | 6 源级联（全在扩展内） | 通过用户浏览器 session 下载 |
| **全文提取** | PDF.js 提取纯文本 | 服务端 @citemine/docext |
| **上传目标** | acadwrite 云端工作区 | 本地 SQLite + LanceDB |
| **MV3** | 是 | 是 |
| **离线能力** | 无（云 SaaS） | 完整离线 |

---

## 4. 与 CiteMine 能力矩阵对比

### 4.1 核心能力对比

| 能力 | CiteMine | Acadwrite | 备注 |
|------|----------|-----------|------|
| **文献检索** | 7 源（S2/PubMed/OpenAlex/CrossRef/arxiv/CNKI/WanFang） | 3 源按钮（期刊/arXiv/PubMed）+ 中文期刊 | Acadwrite 数据源不透明，可能也用 S2/OpenAlex |
| **全文获取** | API 管线 + Browser Extension | 扩展内 6 源级联 + PDF.js | CiteMine 提取质量更高（native OCR） |
| **语义检索** | FTS5 + LanceDB ANN + RRF + Reranker | 工作区 RAG（chunk + embed + 段落级引用） | CiteMine 检索管线更复杂（多路召回+融合+reranker） |
| **Deep Research** | 多 Agent（coordinator→researcher→evaluator→writer→reviewer→revision） | 单管线 18 步 survey_pipeline | CiteMine 架构更复杂、质量更可控 |
| **快搜** | 流式证据 + 回答（<30s） | 文献列表 + 方向分类 + 趋势（~60s） | 定位不同：CiteMine 回答问题，Acadwrite 列文献 |
| **文献综述写作** | DR writer（段落级引用溯源） | survey_pipeline（13K chars 综述） | 均生成带引用的综述 |
| **引文匹配** | 无 | 有（输入文本→匹配引文→导出） | Acadwrite 独占功能 |
| **降重/AI率** | 无 | 有（降重复率 / 降 AIGC 率） | 中国学术圈刚需 |
| **润色** | 无 | 有（深度思考/快速修改） | 通用 LLM 能力封装 |
| **学术PPT** | 无 | 有（PDF→PPTX，6 场景模板） | |
| **模拟审稿** | DR 内置 reviewer agent | 毒舌教授（独立功能） | |
| **工作区/Library** | Library（tag 模型，多对多） | Workspace（文档列表） | CiteMine 更结构化 |
| **本地部署** | 完全本地（Node.js + SQLite） | 纯云 SaaS | CiteMine 隐私+离线优势 |
| **中文支持** | 搜索/结果支持中文 | 原生中文界面 + 中文期刊分区 | Acadwrite 中文体验更好 |
| **跨源关联** | 计划中（ClinicalTrials.gov/PubChem/ChEMBL） | 无 | CiteMine 差异化方向 |

### 4.2 Acadwrite 独占能力（CiteMine 未覆盖）

1. **引文匹配**：输入已写文本 → 自动为每句观点匹配真实文献 → BibTeX/RIS/docx 导出
2. **降重/降 AI 率**：中国学术圈核心痛点（查重系统 + AIGC 检测）
3. **学术 PPT 生成**：从论文生成汇报 PPT
4. **观点研究 (Essay)**：给定观点 → 搜索正反文献 → 生成对比研究
5. **引言写作**：给定主题+发现 → 自动组织研究背景和引言

### 4.3 CiteMine 独占能力（Acadwrite 未覆盖）

1. **多路融合检索**：FTS5 AND/OR + ANN + RRF + Reranker 四层管线（Acadwrite 有 RAG 但检索管线复杂度未知）
2. **本地部署 + 数据主权**：用户数据不出本地
3. **Native OCR 提取**：@citemine/docext（MuPDF + PP-DocLayoutV3 + TATR），表格/图片/公式精确提取
4. **跨源证据关联**：论文 + 临床试验 + 监管数据（规划中）
5. **多 Agent DR 架构**：coordinator/researcher/evaluator/writer/reviewer/revision 六角色
6. **Provenance 追踪**：evidence → answer 的完整证据链

---

## 5. 产品洞察

### 5.1 Acadwrite 的策略

**面向中国学术写作全流程**：不是"检索工具"而是"写作工具"。检索只是写作的前置步骤。功能链：检索 → 综述/引言/观点 → 润色 → 降重 → 审稿。这条链覆盖了中国研究生从开题到投稿的几乎所有环节。

**积分制 + VIP 的混合定价**：轻度用户用积分（¥1.5/次），重度用户用 VIP（¥99/月 ≈ ¥3.3/天）。注册送积分引导试用。分享领积分做裂变增长。

**LangGraph Cloud 的选择**：后端直接用 LangGraph Cloud 托管 agent workflow，thread/run/stream 标准化。说明团队核心能力在 prompt engineering + 产品设计而非基础设施。

**中文期刊分区显示**：CAS/JCR/CSCD/北大核心/CSSCI 五套体系 + 预警期刊标识。这是中国学术用户的刚需——选刊、避雷预警期刊、向导师汇报。

### 5.2 对 CiteMine 的启示

**引文匹配是高价值功能**：用户写完一段后自动匹配引文，直接解决"引用幻觉"问题。这与社媒调研中 56% 提及率的痛点完全对应。CiteMine 有全文语义检索能力，实现引文匹配的基础设施更好（本地 chunk + reranker vs 云端搜索）。

**降重/AI率是中国学术刚需但不是 CiteMine 该做的**：这是纯 LLM 改写功能，与 CiteMine 的检索引擎定位不符。属于第一原则 #0 "该不该做"的范畴——有大量现有工具已覆盖。

**中文期刊分区数据值得借鉴**：CiteMine 已有 23,442 本期刊数据。可以在搜索结果和 DR 中展示 CAS 分区和预警标识，对中国用户价值很高。

**Human-in-the-loop 的 UX 模式**：Acadwrite 的文献搜索是 3 步确认（查询策略 → 文献筛选 → 方向分类），每步用户可干预。CiteMine DR 目前是全自动的。在前端开发时可以考虑类似的 wizard 流程给用户更多控制感。

### 5.3 Acadwrite 的弱点

1. **无本地检索能力**：每次都是云端搜索，无法检索用户已有文献库。CiteMine 的段落级语义检索是独占优势
2. **全文提取质量低**：PDF.js 纯文本提取 vs CiteMine native OCR（表格/图片/公式）
3. **单管线架构**：18 步线性 pipeline vs CiteMine 6 角色多 Agent。无 evaluator 评估文献覆盖度、无 reviewer 评审质量、无 revision 迭代
4. **纯云依赖**：数据全在服务端，隐私风险。对于药企/医院用户是硬伤
5. **无跨源关联**：只有论文，没有临床试验/监管数据/化合物数据库交叉检索
6. **浏览器扩展 PDF 管线脆弱**：6 源级联全走公开 OA API，付费期刊获取不了。没有利用用户浏览器的机构订阅 session

---

## 6. 能力矩阵判断

按第一原则 #18，Acadwrite 和 CiteMine 不是完全重叠——各自有独占格子：

| 场景 | Acadwrite | CiteMine |
|------|-----------|----------|
| 中文学术写作全流程（检索→写→润色→降重→审稿） | **独占** | 部分覆盖（检索+DR） |
| 即开即用 SaaS（零部署） | **独占** | 需本地运行 |
| 本地数据主权 + 离线运行 | 不能 | **独占** |
| 段落级已有文献语义检索 | 有（工作区 RAG，50篇上限） | 有（无上限，多路融合+reranker） |
| 跨源证据关联（论文+临床+监管） | 不能 | **独占**（规划中） |
| 高质量 PDF 提取（表格/图片/公式） | 不能 | **独占** |
| 引文匹配（输入文本→匹配引文） | 有 | 可实现（基础设施更好） |
| 中文期刊分区 + 预警 | 有 | 有数据，待展示 |

**结论**：两者定位差异明显。Acadwrite 是面向中国学生的一站式 AI 写作 SaaS；CiteMine 是面向严肃研究者的证据检索引擎。重叠区域是"文献检索 + 综述生成"，但实现路径和质量追求不同。Acadwrite 的引文匹配功能值得 CiteMine 实现（独占格子 + 真需求 + 基础设施更好 = 应该做）。

---

## 7. 安全审计 & 内部架构深度分析

### 7.1 LLM 模型泄露

从 LangGraph thread state 的 `response_metadata` 中直接暴露了使用的 LLM：

| 管线 | assistant_id | LLM 模型 | 验证方式 |
|------|-------------|---------|---------|
| 工作区 RAG 对话 | `knowledge_assistant` | **`gemini-3-flash-preview`** | thread state → messages → response_metadata.model_name |
| 文献综述 | `survey_pipeline` | 未暴露（messages 无 response_metadata） | — |
| 文献搜索 | 未知 | 未暴露 | — |

RAG 对话的 token 统计也完全暴露：`prompt_tokens: 19591, completion_tokens: 229, reasoning_tokens: 193`。

### 7.2 CRITICAL: LangGraph Thread State 无鉴权

**严重程度：CRITICAL**

`/v1/lgThreads/threads/{threadId}/state` 端点**完全不需要认证**。任何人只要知道 thread UUID 就能读取完整状态：

```bash
# 不带任何 Authorization header，直接访问
curl https://api.acadwrite.cn/v1/lgThreads/threads/{uuid}/state
# → 返回完整 thread state（所有论文、查询、生成的综述全文、token 统计等）
```

**泄露的数据**：
- 用户的搜索主题和查询
- 所有检索到的论文（标题/摘要/DOI/期刊/分区/引用数）
- 生成的综述全文（13K+ chars）
- LLM 模型名称和 token 用量
- 工作区 ID（metadata.workspace_id）

**利用前提**：需要知道 thread UUID。**实际可枚举**——sitemap.xml 公开了 **810 个搜索结果 UUID**（`/apps/papersearch/result/{uuid}`），每个都是 LangGraph thread ID，无鉴权可读取完整 state。已验证 `curl api.acadwrite.cn/v1/lgThreads/threads/{sitemap_uuid}/state` 返回其他用户的完整数据。

### 7.3 MinerU CDN 内容公开可访问

**严重程度：HIGH**

用户上传的 PDF 经 MinerU 解析后，输出存储在 `cdn-mineru.openxlab.org.cn`，**完全公开可下载**：

```
https://cdn-mineru.openxlab.org.cn/pdf/{date}/{taskId}.zip
```

ZIP 内容：
- `_origin.pdf` — 用户上传的**原始 PDF 文件**
- `full.md` — 完整 Markdown 全文
- `layout.json` — 页面布局分析
- `_content_list.json` / `_content_list_v2.json` — 结构化内容
- `_model.json` — 模型分析结果
- `images/` — 所有提取的图片

**风险**：如果用户上传未发表的论文稿件或机密研究数据，这些内容会在公开 CDN 上持久存储。taskId 是 UUID 不可枚举，但 URL 会出现在 API 响应中（`parse_file/getParseState`），配合 7.2 的鉴权缺失可以链式利用。

### 7.4 Thread ID 为递增数字（运营数据泄露）

`userThreads/getThreadById` 返回的 `id` 字段是**递增整数**：

```json
{"id": "29198", "threadId": "9c4191d2-...", "assistantId": "survey_pipeline"}
{"id": "29216", "threadId": "aa4176ba-...", "assistantId": "knowledge_assistant"}
```

在 ~30 分钟内从 29198 → 29216（+18），说明：
- 总使用次数约 29,000+
- 单位时间使用频率可推算

### 7.5 扩展安全问题

1. **全局变量暴露**：Content script 将 `window.authStore` 和 `window.paperStore` 暴露为全局变量，同页面的任何 JS 都能读取用户的 auth token 和收集的论文列表
2. **Token 暴力搜索**：Content script 在 localStorage/sessionStorage/cookie 中搜索 9 个通用 token key 名（`"token"`, `"auth_token"`, `"access_token"` 等），如果扩展的 matches 扩展到其他域名，可能误抓其他网站的 token
3. **Unpaywall email 冒用**：使用 `team@ourresearch.org`（OurResearch 官方邮箱）调用 Unpaywall API，非自己的邮箱
4. **Staging/Lab 端点暴露**：生产代码中硬编码了 staging 和 lab 环境的完整 API URL，可通过开发者设置切换

### 7.6 CORS 配置

CORS 白名单正确限制为三个域名：
- `https://acadwrite.cn`
- `https://staging.acadwrite.cn`
- `https://lab.acadwrite.cn`

恶意域名（`https://evil.com`）不返回 `Access-Control-Allow-Origin`。✅ 安全

### 7.7 API 鉴权总结

| 端点 | 需要 Auth | 有 IDOR 防护 | 风险 |
|------|----------|-------------|------|
| `/v1/user/info` | ✅ 是 | N/A | 低 |
| `/v1/knowledgeBase/workspace` | ✅ 是 | ✅ 只返回自己的 | 低 |
| `/v1/knowledgeBase/workspace/{id}` | ✅ 是 | ✅ 404 for 他人 | 低 |
| `/v1/userThreads/getThreadById` | ✅ 是 | ✅ null for 他人 | 低 |
| `/v1/parse_file/getParseState` | ✅ 是 | 未测 | 低 |
| **`/v1/lgThreads/threads/{id}/state`** | **❌ 否** | **❌ 无** | **CRITICAL** |
| **`/v1/lgThreads/threads/{id}/runs`** | **❌ 否** | **❌ 无** | **HIGH** |
| MinerU CDN `cdn-mineru.openxlab.org.cn` | **❌ 否** | **❌ 无** | **HIGH** |

### 7.8 技术栈总结

| 层 | 技术 | 依据 |
|----|------|------|
| 前端框架 | React (Vite) | 扩展 content script 用 React + Tailwind + Radix UI + Zustand |
| 后端 API | 未暴露 Server header | 响应头无 Server/X-Powered-By |
| Agent 引擎 | LangGraph Cloud | API 路径 `lgThreads` + thread/run/state 标准 LangGraph 接口 |
| LLM | Gemini 3 Flash Preview | thread state response_metadata |
| PDF 解析 | MinerU (openxlab.org.cn) | parse_file API 响应 URL |
| PDF 解析 CDN | 阿里云 OSS (Tengine) | CDN 响应头 `Server: Tengine` |
| 向量化/RAG | 未知（确认存在 `/v2/ingest`） | API 端点名称 |
| 分析追踪 | Google Analytics (G-M6B9KHZNZZ) + Sentry | cookie `_ga` + sessionStorage `sentryReplaySession` |
| 客户端存储 | Zustand (user-store) | localStorage 结构 |

### 7.9 全部 14 个 LangGraph Assistant IDs（前端 bundle 提取）

| 内部 Key | assistant_id | 功能 |
|---------|-------------|------|
| PAPER_SEARCH | `search_and_group` | 文献检索 |
| SURVEY_PIPELINE | `survey_pipeline` | 文献综述 |
| PPT_GENERATION | `ppt_generation` | PPT 生成 |
| INTRODUCTION_WRITING | `introduction_writing` | 引言 |
| CITATION_AUTO_FINDER | `citation_auto_finder` | 引文匹配 |
| OPINION_PARAGRAPH | `opinion_paragraph` | 观点段落 |
| ARBITRARY_WRITING | `arbitrary_writing` | 任意写作 |
| VIEWPOINT_SUGGESTION | `viewpoint_suggestion` | 观点推荐 |
| CRITIC_REVIEW | `critic_review` | 毒舌教授 |
| AIGC_HARMONIZER | `aigc_harmonizer` | 降 AIGC 率 |
| AIGC_DETECTOR | `aigc_detector` | AIGC 检测 |
| POLISH_TEXT | `polish_text` | 文段润色 |
| REDUCE_SIMILARITY | `reduce_similarity` | 降重 |
| KNOWLEDGE_ASSISTANT | `knowledge_assistant` | 知识库问答 |

### 7.10 运营信息泄露

| 信息 | 值 | 来源 |
|------|------|------|
| 公司名 | **清屿科技有限公司 (Tsingyu AI Tech Ltd)** | 前端 bundle + ICP |
| ICP 备案 | 京ICP备20240537274 | 页面底部 |
| Sentry org | `tsingyuai-tech-ltd` | Sentry DSN + sentry-example-page |
| Sentry DSN | `81671763d22...@o4510777006620672.ingest.us.sentry.io/4510777030344704` | 前端 bundle |
| GA4 ID | `G-M6B9KHZNZZ` | script tag |
| 飞书租户 | `tsingyuai` | 反馈表单 URL |
| 微信公众号 | `acadwrite` | 前端 bundle |
| 微信客服 | `tsingyuai` | 前端 bundle |
| sitemap 索引 | **810 个搜索结果页** | sitemap.xml (`/apps/papersearch/result/{uuid}`) |
| Thread 递增 ID | ~29,000+（2026-05-16 时点） | API 响应 |
| 构建时间 | 2026-05-15 05:43:58 GMT | HTTP Last-Modified |
| LLM 模型 | `gemini-3-flash-preview` | LangGraph thread state |
| PDF 解析 | MinerU (openxlab.org.cn) + 阿里云 OSS CDN | parse_file API 响应 |
| 付费 thread | `payForThread` 端点存在 | 前端 bundle |
| RAG chunking | `/v1/knowledgeBase/chunk/text/{wid}/{did}` 端点存在 | 前端 bundle |

### 7.11 完整技术栈（更新）

```
Browser (Next.js 16 + Turbopack + React 19 + RSC)
  ├─ Zustand stores (auth, UI state, paper search)
  ├─ Axios → api.acadwrite.cn/v1/* (REST API, JWT auth)
  ├─ LangGraph SDK → api.acadwrite.cn/v1/lgThreads/* (14 assistants, SSE streaming)
  ├─ Sentry → /monitoring (tunnel) → sentry.io
  └─ GA4 → G-M6B9KHZNZZ

api.acadwrite.cn
  ├─ /v1/login|register/* — Auth (SMS/email)
  ├─ /v1/user|userVip/* — User management
  ├─ /v1/payment/* — WeChat Pay (native QR)
  ├─ /v1/knowledgeBase/* — Workspace CRUD + RAG (v1 legacy + v2 ingest)
  ├─ /v1/parse_file/* — PDF 解析 (MinerU → 阿里云 OSS)
  ├─ /v1/userThreads/* — 历史记录 + payForThread
  ├─ /v1/lgThreads/* — LangGraph Cloud proxy (14 assistants)
  ├─ /v1/textEditor/* — 编辑器
  ├─ /v1/featureScore/* — 功能评分
  └─ /v1/pointFlow|points-grant/* — 积分流水 + 申请

Chrome Extension (MV3)
  ├─ Content Script → acadwrite.cn (token 提取 + 浮动面板 UI)
  ├─ Background SW → 6 源 OA PDF 级联 + 工作区上传
  ├─ Offscreen Document → PDF.js 解析
  └─ Popup → React 管理界面
```

详细前端分析见 `docs/research/acadwrite-frontend-analysis.md`。

---

## 8. 商业模式深度分析

### 8.1 付费模型缺陷："先跑再收钱"

Acadwrite 的综述功能是**先完整运行管线（消耗 LLM tokens + LangGraph 计算），再截断前端展示要求付费**。`payForThread` 端点证实了这一流程。

致命组合：
1. 管线跑完后 `final_content` 完整存在于 thread state
2. Thread state 端点无鉴权
3. Sitemap 公开了 810 个 thread UUID
4. → **付费墙形同虚设**，任何人可通过 API 直接读取完整综述

这意味着每次白嫖用户触发管线，平台单方面承担成本，且无法限制重复触发（无速率限制 + 临时邮箱注册）。

### 8.2 技术自研 vs 外包比例

| 层 | 方案 | 自研？ |
|---|---|---|
| 前端 | Next.js 16 + shadcn/ui | ✅（标准组件拼装） |
| 后端 API | CRUD + LangGraph proxy | ✅（极薄转发层） |
| Agent 引擎 | LangGraph Platform（14 assistants） | ❌ 外包 |
| LLM | Gemini 3 Flash Preview | ❌ 外包 |
| PDF 解析 | MinerU (openxlab.org.cn) | ❌ 外包 |
| CDN/存储 | 阿里云 OSS | ❌ 外包 |
| 监控 | Sentry + LangSmith | ❌ 外包 |
| 支付 | 微信支付 | ❌ 外包 |
| 客服 | 飞书表单 | ❌ 外包 |

**核心资产仅为 14 个 LangGraph assistant 的 prompt + tool 配置**，其余全是胶水代码。高度疑似 vibe coding 产出（Sentry example page 未删、全局变量未清理、Unpaywall email 直接复制官方示例）。

### 8.3 14 个功能的真实技术分层

```
纯 LLM 文本处理（零检索，用户输入 → LLM 输出）
  ├─ polish_text        （润色）
  ├─ reduce_similarity  （降重）
  ├─ aigc_harmonizer    （降 AIGC 率）
  ├─ aigc_detector      （AIGC 检测）
  └─ critic_review      （毒舌教授）

Abstract 级搜索 + LLM 生成（不获取全文，full_text 全是 null）
  ├─ search_and_group       （文献搜索）
  ├─ survey_pipeline        （文献综述）
  ├─ introduction_writing   （引言）
  ├─ citation_auto_finder   （引文匹配）
  ├─ opinion_paragraph      （观点段落）
  ├─ viewpoint_suggestion   （观点推荐）
  ├─ arbitrary_writing      （任意写作）
  └─ ppt_generation         （PPT）

真 RAG（chunk + embed + 向量检索，唯一一个）
  └─ knowledge_assistant    （工作区对话）
```

14 个功能中 **5 个是纯 LLM 改写**（零技术含量），**8 个基于 abstract 搜索**（不获取全文），**仅 1 个有 RAG**。综述质量天花板 = abstract 拼接文，无法引用论文中的具体实验数据和方法细节。

### 8.4 运营数据估算

| 指标 | 估算值 | 依据 |
|------|--------|------|
| 累计注册 | ~3,000-6,000 | 29K threads ÷ 5-10 次/用户 |
| 付费用户 | ~数百 | 注册→付费转化率低（临时邮箱+免费积分） |
| ARPU | ~¥15 | 大部分买一次 ¥15 积分包 |
| 累计收入 | ~¥50,000-100,000 | 推测值 |
| 单次 LLM 成本 | ~¥0.05 | Gemini 3 Flash，极低 |
| 月运营成本 | ~¥1,500-3,000 | LangGraph + 阿里云 + 杂项（合伙人模式无人力成本） |
| 毛利率 | ~80-90% | 边际成本极低 |

**合伙人模式下可持续**：无固定人力成本，运营成本 ¥2,000/月，月收入几千到一万即可覆盖。全外包架构是唯一理性选择——养不起也不需要工程师。

### 8.5 对 CiteMine 商业化的核心启示

1. **"能交差"市场 vs "可信赖"市场是两个世界**：Acadwrite 用 abstract 拼接文服务学生"能交差"的需求，CiteMine 的段落级全文引用服务研究者"可信赖"的需求。两者不竞争
2. **不需要等到完美再发布**：Acadwrite 安全漏洞百出、质量上限低，但已有几千用户验证了需求。CiteMine 引擎已完成，差的只是前端这层皮
3. **BYOK + 开源 + aff 是最合理的模型**：开源吸引用户 → 推荐 SiliconFlow 等中转站赚 aff 返佣 → docext OCR API + 期刊数据 + 浏览器扩展规则作为增值服务。运营成本接近零，无需做付费墙和用户管理
4. **Acadwrite 验证了中国学术 AI 市场有付费意愿**：¥15 积分包 + ¥99 月卡的定价在学生群体中有转化，说明需求真实存在
5. **前端是当前最大阻塞项**：后端引擎已完成，前端做完即可发布。Acadwrite 从 0 到上线大约 2-3 个月（Sentry example page + 版权 2025），CiteMine 前端不需要比他们更复杂
