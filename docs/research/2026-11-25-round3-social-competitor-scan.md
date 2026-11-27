# 第三轮社媒监测竞品与 `nature-skills` 深度扫描

> 日期：2026-11-25
> 触发：第三轮社媒痛点监测（158 条独立主帖 / 758 条语料）中浮现一批高频新工具与开源仓库，连同用户点名的 [`Yuan1z0825/nature-skills`](https://github.com/Yuan1z0825/nature-skills)（重点 `skills/nature-downloader`）一并按 `docs/research/CLAUDE.md` 纪律（代码价值与领域知识分开打分、按消费者蒸馏、能力矩阵判断法 #18 + 伪需求三问 #19）做源码级与产品级排查。

---

## 1. 全景结论与能力矩阵（第一原则 #18）

先看**有没有任何一个新冒出来的项目踏进了 CiteMine 的独占格**：

| 产品 / 仓库 | 形态与热度 | 检索粒度 | 本地自有 PDF 库 + 表格解析 | 个人机构权限取付费全文 | 外部全文自动入库与本库合流 | 临床试验 + 监管库交叉核对 | 对 CiteMine 威胁与定位关系 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **CiteMine** | 开源桌面端 + CLI + MCP | **正文段落 + 原生表格** | ✅ `@citemine/docext` 本机解析 | ✅ 日常浏览器扩展借用会话（零密码/零改指纹） | ✅ 流式下载→解析→向量化合流 | ✅ 18 个试验与 FDA/EMA/FAERS/PMDA 库 | 基准 |
| **`Yuan1z0825/nature-skills`** | 54.9K★ Apache-2.0（24 个 Codex/Claude 技能） | 无本地索引（仅 5 源 API 现搜） | ❌ 无索引，单篇精读靠脚本抽文本 | ⚠️ `nature-downloader` 走 CDP 远程调试 + 自动滑块/验证码脚本 | ❌ 只落盘文件夹 + `manifest.json` | ❌ 无 | **零检索竞争**；纯 Agent 技能包（写作/审稿/作图/下载） |
| **`Rimagination/scansci-harness`**（+ `scansci-pdf`） | `scansci-pdf` 1.27K★ / `harness` 35★ | 句子 + 父段落块（**仅限 Clean HTML**） | ❌ **明确拒存 PDF**（`never save PDF`），不吃存量 PDF 库 | ⚠️ `CloakBrowser` 535MB 独立持久化浏览器 + 出版商 recipe | 部分（仅 HTML 捕获入 SQLite） | ❌ 无 | **架构路线分叉**：HTML-only 放弃了用户存量 Zotero PDF 与无 HTML 论文 |
| **`yilewang/llm-for-zotero`** | 3.62K★ AGPL-3.0（Zotero 7 插件） | 单篇/多篇上下文 + Zotero 内置检索 | ⚠️ 需外部自建 GPU `mineru-api` 才有高精度表/图 | ❌ 依赖 Zotero 自身已有附件 | ⚠️ 调 OpenAlex/arXiv/EPMC 搜摘要，无全文流式入库管线 | ❌ 无 | **上下游互补**：偏「Zotero 阅读器侧边栏对话 + 笔记整理」 |
| **`introfini/ZotSeek` / `oscardvs/zoteus`** | 244★ / 68★（Zotero 语义检索 + MCP） | 本地段落分块（WASM ONNX / SQLite 二值码） | ⚠️ 吃 Zotero `pdftotext` 纯文本，无表格结构还原，无重排器 | ❌ 不管下载 | ❌ 纯离线搜已有库 | ❌ 无 | 验证 Zotero 大库需要混合检索，但卡在纯本库且无表格解析 |
| **玻尔 `Bohrium` + `SciMaster`**（深势 × 交大） | 闭源云端 AI4S 空间站 | 云端论文库（引用多停在篇级） | ⚠️ 上传文件后**不与外网文献联搜**（社媒实测槽点） | ❌ 云端无个人高校会话 | ❌ 知识库与外网检索割裂 | ❌ 偏分子/材料计算工具 | 云端 AI4S 重平台，证明「本库 + 外网合流」与「点回原文段落」是真缺口 |
| **深度原理 `Mira`**（`agentmira.io`） | 闭源云端积分制 AI Scientist | 云端检索 + `LLM WIKI` | ❌ 云端画布 | ❌ 无个人机构会话 | 云端黑盒 | ❌ 偏材料 DFT / 过渡态计算 | 材料方向自动化实验闭环，积分焦虑明显，与本地证据引擎不同赛道 |
| **`WisPaper`**（复旦 `WisModel`） | 闭源桌面/Web 一体化 | 摘要/篇级 RL 筛查 + 单篇阅读 | 内置 PDF 阅读器与批注 | ❌ 无机构会话下载 | 手动加入书库 | ❌ 无 | 走「AI Feed + 单篇阅读器」路线（CiteMine 明确不做这两项） |
| **`AnswerThis`**（`answerthis.io`） | 闭源海外订阅 SaaS | 平台索引片段 + 矩阵填表 | 上传 PDF 对话 | ❌ 无机构会话 | SaaS 托管 | 含 ClinicalTrials，无监管说明书/警戒 | 典型海外软广驱动的「综述+代写」SaaS |
| **`SoMark OXR` / `thu-digitizer`** | 1.3B 文档解析 VLM / 95★ 曲线取点 | 单文档解析 / 单图取数 | OXR 为 1.3B VLM 转 Markdown | — | — | — | 组件级工具，非检索引擎 |

**核心判断**：第三轮监测到的所有新玩家，**没有任何一家同时做穿「本地存量 PDF + 个人浏览器会话拿付费全文 + 本机表格级解析 + 段落级混合检索重排 + 临床监管库交叉核对」**。相反，社媒评论区里用户手搓 `llm-for-zotero + codex + minerU + scansci-pdf / nature-downloader` 四件套的折腾成本，恰恰证明把这条链路收敛进一个开箱即用的桌面端（CiteMine）踩在了正中心。

---

## 2. `Yuan1z0825/nature-skills`（54.9K★）代码与领域知识拆解

- **仓库概况**：2026-04-24 创建，Apache-2.0，截至 2026-11-25 达 **54,910★ / 2,844 forks**（即 X 上热议的「5.5 万星科研 skill 头牌」）。包含 **24 个子技能**，覆盖写作（`nature-writing` / `polishing` / `response` / `proposal-writer`）、单篇精读与翻译（`nature-reader` / `paper-xray` / `paper-trans` / `paper-card`）、图表统计（`nature-figure` / `statistics` / `paper2ppt`）及文献检索下载核验（`nature-downloader` / `nature-academic-search` / `nature-ref-verifier` / `nature-citation` / `nature-literature-pipeline`）。
- **爆火原因**：抓住了中文研究生第一次用 Codex / Claude Code 操作本地电脑做科研的破圈红利，用 `manifest.yaml` 按需路由把庞大的 Nature 写作/作图 checklist 拆成低 token 开销的片段。

### 2.1 `skills/nature-downloader` 深度源码审计（代码分：3/10；边界设计分：7/10）

阅读了 `scripts/batch_download.mjs`（843 行）、`scripts/lib/publisher-providers.mjs`、`open-access-provider.mjs`、`anti-bot.mjs`（791 行）、`status-codes.mjs`、`pdf-utils.mjs`、`wos-supporting-information.mjs` 及重构研究笔记（`2026-07-15`）：

1. **真实工作流**：
   - 先强制卡一道 `--si` / `--no-si`（是否下载补充材料，未指定直接退出返回 `si_confirmation_required`）。
   - **中文文献**：强制走知网（CNKI），通过 Chrome CDP 操控已登录浏览器抓 PDF 或 CAJ。
   - **英文文献**：若属于 Elsevier / Springer Nature / IEEE 且本地 `~/.config/lit-dl/credentials.json` 配了官方 API Key，优先调出版商全文 API；失败后查 EuropePMC（DOI→PMCID）→ Unpaywall → Crossref 开放许可直链；仍失败则暂停返回 `api_fallback_confirmation_required`，经用户确认后才通过外部 `web-access-main` CDP 代理（`127.0.0.1:3456`）驱动用户开启了 `chrome://inspect/#remote-debugging` 的 Chrome 去跑 Web of Science / 出版商落地页，在页面上下文内 `fetch(url, { credentials: 'include' })` 后按 1 MB Base64 分块回传落盘。
2. **相对 CiteMine 的三大硬伤（绝不照搬）**：
   - **极高的普通用户配置门槛与攻击面**：要求用户安装 Node 22 + Python 3 + 第三方 `web-access-main` CDP 代理，并手动开启 Chrome 全局远程调试端口（`127.0.0.1:3456` 暴露全部已登录标签页的任意 JS 执行权）。CiteMine 的 `browser-extension` 只做受控的下载通信，且桌面端内置运行环境，体验和安全边界高出一代。
   - **既危险又无效的「AI 幻觉级」过盾脚本（`scripts/lib/anti-bot.mjs`，791 行）**：细看源码全是不可能生效的注入点击与幻觉代码——① 对 `challenges.cloudflare.com`（Turnstile 闭合 Shadow DOM + 跨域 iframe）和 `google.com/recaptcha` 跨域 iframe 直接调 `frame.contentDocument`（必抛同源策略 `SecurityError` 被空 `catch` 吞掉）；② 用页面内 `el.click()` / `new MouseEvent('click')` 派发 `isTrusted: false` 的合成事件（不仅过不了任何现代风控，反而直接拉高账号风险分）；③ 滑块拖拽 `simulateDrag` 甚至在网页上下文里调 `fetch('http://localhost:0/cdp', ...).catch(()=>{})`（端口 `0` 根本不存在，鼠标一像素都没动，最后靠页面标题含 `"搜索"`/`"article"` 误判 `passed: true`）。属于典型的「大模型脑补出来的伪过盾代码」，既过不了真盾又容易触发风控封号。CiteMine 坚守「检测到挑战立即停手交还用户」。
   - **下载完即终点**：只产出散落磁盘的 `PDFs/`、`FullText/`、`CNKI/` 和 `manifest.json`，没有解析、分块、建索引与跨文献问答管线。
3. **值得吸收的 4 个工程细节（见 §5 消费者清单）**：
   - **Crossref `license` 假 OA 陷阱过滤（`open-access-provider.mjs` L10–16）**：付费墙论文在 Crossref 元数据里经常带 `elsevier.com/tdm/userlicense` 等文本挖掘许可 URL，不能见 `license` 字段非空就当 OA，必须校验匹配 `creativecommons.org/(licenses|publicdomain)/` 或 `^cc[-_ ]?(by|0|zero)`。
   - **Wiley 浏览器会话内 PDF 直链改写（`batch_download.mjs` L305–312）**：Wiley 的 `citation_pdf_url` 或 `/doi/epdf/` 打开的是 HTML 阅读壳而非二进制流；在同一已认证会话中改请求 `https://onlinelibrary.wiley.com/doi/pdfdirect/${doi}?download=true` 可直接拿到 `%PDF-` 字节。
   - **Springer API 三类 Key 区分（`publisher-providers.mjs` L28–36, L117–137）**：Springer 的 `metadata` Key（`/meta/v2/json`）不能下全文；`openaccess` Key 走 `/openaccess/jats`；签约机构 `fulltext` Key 走 `/xmldata/jats`，先试 `fulltext` 失败再自动降级 `openaccess`，且报错时抹除 URL query 里的 `api_key` 防日志泄漏。
   - **登录墙与无权限的精确状态区分（`status-codes.mjs` L93–125）**：判断「跳到了高校统一认证页」**只看 URL host**（`carsi.edu|/authserver/|/idp/|/shibboleth|/samlsso|/wayf|/sso\b`），绝不看正文是否含 `"Log in"`（所有出版商正常正文页右上角都有 `"Institutional Log in"` 按钮，看正文会大量误报）；同时把「已登录但本校未购买该刊（`library_no_permission`）」标为 `do_not_auto_retry`，避免无意义重试触发风控。

### 2.2 `nature-skills` 其余 23 个子技能评估（代码分：1/10；领域知识分：8/10）

- **`nature-academic-search`**：Python `FastMCP` 简单包装 CrossRef / PubMed / arXiv / Scopus / ScienceDirect 五个源并发查询，代码对 CiteMine 零增量；其 `wf6-strict-other-citation-impact-audit.md`（严格他引五级判定 + 大牛/院士/杰青施引者核验表）切中了国内报奖/申帽子的特殊痛点，但属于「学者画像/引文审计」，不在 CiteMine 边界内（留作个人科研参考 🔬）。
- **`nature-ref-verifier`**：整理了真实投稿前参考文献核查的高频错误分布（35 条抽检里 7/9 错误是「DOI 可 200 解析但张冠李戴指向同卷另一篇」，另有 IEEE Early Access 转正式出版后卷期页漂移、SPIE 文章号末尾字母 `101880T` 被误作 `1018807`）。印证 CiteMine 在 DOI 归一化合并元数据时的标题一致性校验价值。
- **`nature-reviewer` / `nature-writing` / `nature-paper-xray`**：写作与审稿指令工程质量很高（与此前深研的 `DeepScientist` 同级）。特别是 `nature-reviewer` 要求**「3 个独立上下文盲审冻结报告 → 再跑独立的算术/表文一致性法医审计（`forensic-consistency-audit`：正文最高值被自家表格推翻、误差棒重叠却宣称显著占优、方法样本量与结果不一致）→ 最后汇总共识」**，与我们 `2026-11-18` DR 表文一致性调研结论高度同构。

---

## 3. `ScanSci` 新生态（`scansci-harness` + `scansci-pdf`）对比

我们在 `2026-06-21` 已深研过 `scansci-pdf v1.6.1`（其推荐的 Nature 直链、EuropePMC OA、Semantic Scholar OA 均已在 CiteMine [`OaDirect.ts`](../../src/Providers/PdfSource/OaDirect.ts) 落地，EMA 源评分也已上线）。本轮跟进发现作者 `@川柏同学`（`Rimagination`）新建了 **`scansci-harness`**（证据优先本地科研工作台）与 20+ 周边技能仓库：

1. **核心差异：HTML-first 洁癖导致的产品自限**
   - `scansci-harness/docs/architecture.md` 写死契约：`save clean, readable .html ... never save PDF or Markdown`。
   - **代价**：现实中研究者 Zotero 里躺着几百上千篇存量 PDF，arXiv 老论文、补充材料与大量工程会议只有 PDF，且 `CloakBrowser` 独立持久化浏览器在社媒评论区被频繁反馈卡高校统一认证或人工验证。CiteMine「有出版商 XML/HTML 就优先抽结构化全文，只有 PDF 就用本机 C++ `docext` 精准还原双栏与表格」才是无死角方案。
2. **极具价值的独立实测情报：`OpenScholar_Reranker` 公开跑分否定默认替换**
   - 在 `docs/research/2026-10-20-openscholar-component-integration.md` 中我们曾把「试接 `OpenScholar` 重排器」列为候选。`scansci-harness` 在 `2026-06-24` 用 `Qwen3-Embedding-0.6B + OpenSciLM/OpenScholar_Reranker`（`k=20, candidate=200`）实测了 5 个公开集（`evidence-retrieval-leaderboard.zh.md` & `mistake-ledger.zh.md`）：
     - QASPER：`0.6245` vs MiniLM `0.6215`（微弱 +0.003，单题耗时 **2.30s**）
     - SciFact：`0.8333` vs MiniLM `0.8388`（负收益，单题 **3.18s**）
     - NFCorpus / SciDocs：`0.0737` vs `0.0931`、`0.2029` vs `0.2346`（**显著倒退**，单题 **7.1s–8.8s**）
   - **直接结论**：省去我们在 `OpenScholar_Reranker` 上重跑一轮的实验成本，保持现有高速 API 重排器路线。
3. **可借鉴点：`Article Structure Gate`（正文结构门禁）**
   - `scansci-harness` 的 `SS-CAPTURE-20260620-HTML-SAVED-NOT-FULLTEXT` 总结：不能只靠 HTTP 200、标题存在或文本长度 >500 字判定 HTML 全文抓取成功——部分期刊预览页带长摘要+完整参考文献就能过字数阈值，或者像 `Science.org` 默认折叠参考文献（含 `SHOW ALL REFERENCES` 按钮）。在 `HtmlContentExtractor.ts` / 浏览器抓取侧检查「是否含正文节标题且不含订阅预览门禁词」是低成本高收益的质量守卫。

---

## 4. Zotero AI 插件潮、解析模型与新商业竞品速评

### 4.1 Zotero 本地 AI / MCP 三代表
1. **`yilewang/llm-for-zotero`（3,619★，AGPL-3.0）**：
   - 定位 Zotero 阅读器内嵌对话 + 书库整理 Agent，支持挂载 `Codex App Server` 与 `Claude Code Bridge`，可选接外部 `mineru-api` 和 Tavily 网页搜索。
   - **与 CiteMine 边界**：强项在单篇边读边记笔记，弱项在大规模跨文献段落混合检索与外网付费全文自动入库（所以小红书用户才说「不能一次性跨文件夹总结，得配 codex + minerU」）。
   - **技术参考价值**：它刚完成了从旧版读取 `~/.codex/auth.json` 直连 `chatgpt.com/backend-api/codex/responses` 到官方 **`codex app-server`** 的迁移，并记录了该模式下不支持 Embedding、上下文窗口计量方式不同等实战坑点——可直接供我们后续评估 `docs/plans/2026-10-27-chatgpt-sign-in-evaluation.md`（待你决定项）时做一手对照。
2. **`introfini/ZotSeek`（244★）与 `oscardvs/zoteus`（68★）**：
   - 纯本地 Zotero 语义检索 + MCP（前者在插件内跑 WASM 量化 `nomic-embed-text-v1.5` + RRF；后者在 SQLite 里用 Hamming 二值码做 25 万段落两阶段粗精筛）。均无重排器、无表格结构解析、无外网检索下载。
   - `ZotSeek` 文档有一条好经验：若对语义检索设最低余弦阈值，**只能在进 RRF 前过滤语义路，绝不能过滤 RRF 融合后的结果**，否则生僻基因名/化合物编号在 FTS 精确命中但向量余弦只有 0.2 时会被误杀（CiteMine 走 RRF → Reranker，无融合后余弦硬截断，机制安全）。

### 4.2 文档与图表解析工具（`SoMark OXR`、`thu-digitizer`）
- **`SoMark OXR`（1.3B 文档解析 VLM）**：主打 `OmniDocBench` 榜单与公式/化学式转 Markdown。但在我们的约束框（第一原则 #15：桌面单包分发、无独显笔记本几十篇 PDF 流式快速入库、绝不因自回归生成猜错数字）下，`@citemine/docext`（C++ MuPDF 原生字符流 + 字体乱码映射还原 + ONNX TATR 表格结构，拿不准不猜）仍是帕累托最优，不引入 1.3B VLM。
- **`Rimagination/thu-digitizer`（95★）**：确定性像素级曲线坐标提取（类 WebPlotDigitizer），面向 Meta 分析抠折线图数据，与文献检索引擎正交。

### 4.3 商业与 AI4S 平台新动向
- **玻尔 `Bohrium` + `SciMaster`（深势科技 × 上海交大）**：云端 AI4S「读算做写」一体化平台。社媒真实反馈暴露其文献侧短板：上传自有文件后不再联搜外网文献、外部来源覆盖偏窄、缺乏一键跳回原文段落的直观核验。
- **深度原理 `Mira`（`agentmira.io`）**：面向材料/催化的云端积分制 AI Scientist（`Agent Squad` + `LLM WIKI` + 自研过渡态/物性模型），重心在「假设→计算模拟→高通量实验」，不在通用个人文献库与溯源检索。
- **`WisPaper`（复旦团队）**：基于 SFT+GRPO 训练的 `WisModel` 做摘要级多步筛查 + 内置 PDF 阅读器 + 个性化每日推荐流，走的是传统「阅读器 + Feed」一体化路线。
- **`AnswerThis`（`answerthis.io`）**：海外软广投放密集的「检索 + 矩阵表 + AI 写作初稿」订阅制 SaaS，无本地优先、无机构订阅全文、无药物警戒库。
- **`Consensus` 2026-09 功能更新**（社媒截获，同步补入 `2026-10-20-competitor-recheck.md`）：新增 **Research Gap Matrix**（按人群/暴露/干预/结局组合看证据密度空白）与**检索结果内直接展示论文原始图表**（限于其开放获取及 ACS/Wiley 等合作出版商数据），仍不支持用户自有高校订阅会话、本地建库与自选模型。

---

## 5. 按消费者归档的蒸馏清单（什么值得借、什么明确不做）

| 消费者模块 | 蒸馏点 | 来源 | 处置建议 |
| --- | --- | --- | --- |
| **获取层：`Unpaywall` / `OaDirect` / Crossref 归一化** | 校验 Crossref `license` URL 时只认 `creativecommons.org/(licenses\|publicdomain)/` 或 `^cc-(by\|0\|zero)`，排除 `elsevier.com/tdm/userlicense` 等假 OA 链接 | `nature-downloader` (`open-access-provider.mjs`) | 可在排查 OA 误判时核对现有过滤逻辑（几行纯函数） |
| **获取层：浏览器扩展下载 (`browser-extension` + `Providers/FullText`)** | ① Wiley 会话内优先用 `/doi/pdfdirect/${doi}?download=true` 直取二进制 PDF 而非 `/doi/epdf/` 阅读壳；② 登录墙识别只匹配 SSO/CARSI/Shibboleth 的 **URL host**，不扫页面正文 `"Log in"`；③ 区分「未登录待接管」与「已登录但本校无订阅权限（不重试）」 | `nature-downloader` (`batch_download.mjs`, `status-codes.mjs`) | 检查现有浏览器下载策略是否已覆盖这三条边界 |
| **获取层：`Springer` API (`ApiExtractor.ts`)** | 若未来用户填的是 Springer OpenAccess Key 而非签约 FullText Key，区分 `/xmldata/jats` 与 `/openaccess/jats` 并在报错信息中剥离 URL 里的 `api_key` 参数 | `nature-downloader` (`publisher-providers.mjs`) | 低优细节改进（报错脱敏值得顺手检查） |
| **正文提取：`HtmlContentExtractor.ts`** | 正文结构门禁（确认含正文节标题、非「长摘要+参考文献」预览页），防止半截预览 HTML 被当成全文入库 | `scansci-harness` (`mistake-ledger.zh.md`) | 与 `2026-10-23-fulltext-path-audit.md` 抽检结合核对 |
| **待决定项：`ChatGPT 订阅登录评估`** | 优先评估官方 `codex app-server` 桥接而非私调 `~/.codex/auth.json` 的 `backend-api/codex/responses`，并注意该通道不提供 Embedding | `llm-for-zotero` (`README.md`) | 写入 `2026-10-27-chatgpt-sign-in-evaluation.md` 参考源 |
| **检索重排选型** | `OpenScholar_Reranker` 在 QASPER/SciFact/NFCorpus/SciDocs 实测慢（2.3–12.5s/题）且多集负收益，**不作为默认重排器候选** | `scansci-harness` (`evidence-retrieval-leaderboard.zh.md`) | 直接结案，省去重复评测 |
| **明确拒绝（过不了红线或伪需求三问）** | ❌ 自动拖拽滑块/点机器人验证（`anti-bot.mjs`）<br>❌ 让用户开 `chrome://inspect/#remote-debugging` 挂 CDP 代理<br>❌ HTML-only 拒收 PDF（`scansci-harness`）<br>❌ 知网 CNKI 下载、严格他引与学者帽子核查（`wf6`）、内置 PDF 阅读器与每日 Feed（`WisPaper`） | 本轮各项目 | **全部不做**，保持现有边界 |
