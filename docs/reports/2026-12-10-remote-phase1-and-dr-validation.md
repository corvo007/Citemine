# 远程部署阶段 1 完整验收与端到端 Deep Research 实测报告

日期：2026-12-10  
测试环境：macOS arm64，真实编译产物 `dist/citemine.js`（内嵌 `dist/resources/frontend`），隔离数据目录（`/tmp/citemine-remote-phase1`、`/tmp/citemine-dr-e2e`，测后均已删除，生产 `data/app.db` 零修改）。

---

## 一、远程部署（双机接力阶段 1）完整验收

对应计划：[docs/plans/2026-11-23-multi-device-sync-design.md](../plans/2026-11-23-multi-device-sync-design.md) §4.1、§4.3、§5。

### 1.1 验收矩阵（7/7 通过）

| 验收项 | 测试条件与命令 | 实测结果 | 结论 |
| --- | --- | --- | --- |
| 启动安全护栏 | `CITEMINE_ALLOWED_HOSTS="*"` 且不设 `CITEMINE_AUTH_TOKEN` 启动 daemon | 进程退出码 `1`，报错 `Error: CITEMINE_ALLOWED_HOSTS=* requires CITEMINE_AUTH_TOKEN...` | 通过 |
| `0.0.0.0` + Token + Host / Origin / CSRF 防护 | `0.0.0.0:3412`，`CITEMINE_AUTH_TOKEN` + `CITEMINE_ALLOWED_HOSTS=remote.example.test,127.0.0.1,localhost` + `CITEMINE_ALLOWED_ORIGINS=https://app.example.test` | `GET /health` 免鉴权 `200`（`authRequired: true, frontend: true`）；非法 `Host: evil.example` → `403`；非法 `Origin: https://evil.example` → `403`；跨站写入 `Sec-Fetch-Site: cross-site` → `403`；允许来源 `OPTIONS` 预检 → `204`；`GET /api/settings` 在 `remote.example.test` 与 `localhost:3412` 下无令牌 `401`、错令牌 `401`、正确 Bearer `200`；`POST /shutdown` 无令牌 `401`、正确 Bearer `200` 并干净退出 | 通过 |
| SSE 20 s 心跳与反代缓冲头 | 连接运行中 DR 查询 `q-1796902354152-28vyq0` 的 `/api/queries/:id/stream` 持续 25 s | 响应头含 `content-type: text/event-stream`、`cache-control: no-cache`、`x-accel-buffering: no`；实测同时收到 `: replayed`（100 ms WebKit 触发帧）与 `: ping`（20 s 保活注释帧） | 通过 |
| 双机多浏览器连接器并发配对 | 同一 daemon 下分别以 `chrome-extension://aaaa...`（A）与 `chrome-extension://bbbb...`（B）执行配对与状态检查 | 未配对 `GET /api/browser-connector/next` → `403`；`POST /api/browser-connector/pairing` 无管理员令牌 `401`、带令牌 `200`；A 与 B 各自配对后 `statusA` / `statusB` 均返回 `{"paired":true,"connected":true,"pending":0,"pairedCount":2,"connectedCount":2,"authRequired":true}`（互不顶掉）；两者均可正常调用 `/libraries`（`200`）；交叉冒用（`origA` + `tokB`）被拒 `403` | 通过 |
| 远端 CLI / MCP 指向 | `CITEMINE_URL=http://127.0.0.1:3412` + `CITEMINE_AUTH_TOKEN` 执行 `node dist/citemine.js library list` | 正确令牌退出码 `0`（直连远端列出文库，未拉起本地 daemon）；错误令牌退出码 `1`（`Error: Authentication required`） | 通过 |
| 移动端响应式 Web UI（390×844） | Playwright Chromium（iPhone 14 Pro 视口 `390×844`）访问远端前端 | 未登录触发 7 次 401 后稳定弹出中文令牌门禁弹窗；输错令牌行内提示 `访问令牌不正确，请核对后重试。`；输对令牌后正常进入 `/search` 与 `/dr`，两页均测得 `scrollWidth = 390, clientWidth = 390`（零水平溢出） | 通过 |
| 计划文档同步 | 对照实际代码更新 `docs/plans/2026-11-23-multi-device-sync-design.md` | 已按 `CITEMINE_AUTH_TOKEN` + Host/Origin 白名单 + 前端登录弹窗 + 多连接器 + `CITEMINE_URL` 方案同步 §4.1、§4.3、§5 | 通过 |

---

## 二、端到端完整 Deep Research 实测（含调研入库 + 领域数据库扩展源）

### 2.1 运行配置与总览

- **查询 ID**：`q-1796902354152-28vyq0`（从空库 `0` 篇文献起步，`TRACE=1`，`CITEMINE_TELEMETRY_DISABLED=1`）
- **测试题目**：`"Compare the pharmacology, target binding mechanisms, clinical efficacy, and safety profiles of approved oral CGRP receptor antagonists (rimegepant, atogepant, and ubrogepant) for migraine prevention and acute treatment, including regulatory approval status across FDA/EMA/PMDA and structural/pharmacokinetic differences."`
- **模型配置**：沿用本机生产配置（主力 LLM `model_opencode_ds_v41_flash_nothink` + SiliconFlow Embedding / Reranker + 本地 `docext` ONNX OCR）
- **终态**：`status = done`，零崩溃、零人工干预（`dr_ask_user` 超时自动放行后进入 Round 1 研究员）

| 指标 | 实测值 |
| --- | --- |
| 总墙钟耗时 | **2,251.1 s（37.5 分钟）**（`11:32:34` → `12:10:05 UTC`） |
| 完成代理数 / 总步数 / 工具调用 | `47` 代理，`318` 步，`727` 次工具调用（`dr_agent_tool_result`） |
| Token 与 KV 缓存 | 输入 `19,325,235`（命中缓存 `16,403,840`，**KV 命中率 84.9%**），输出 `228,017` |
| 预估总费用 | **$2.43**（`2.4285`） |
| 入库文献总量 | **138 篇**（`pdf_ocr: 45`、`html_api: 33`、`abstract_only: 60`；`evidence_objects: 3,910`） |
| 成稿规模 | **58,269 字符**，8 章正文（+ Abstract / Data and evidence availability / References），17 个 H3 小节，3 张 Markdown 表格，1 张 Mermaid 图 |
| 引用与审计 | 总参考 **67 条**（论文 `59`、FDA 标签 `3`、临床试验 `2`、领域数据库记录 `3`：EMA Vydura / EMA Aquipta / PMDA 审批页）；库内论文覆盖率 `59/77 (76.6%)`；`unmatchedCitations = 0`；正文 `[E###]` 泄漏 **0**；终检 `0` stopFlags |

### 2.2 分阶段耗时

| 阶段 | 时间区间（UTC） | 墙钟耗时 | 说明 |
| --- | --- | --- | --- |
| Coordinator 预热 + 等待确认 | `11:32:34` → `11:35:52` | 198 s（含 95 s `dr_ask_user` 等待） | Coordinator 1 代理 103.3 s |
| Round 1 并行调研与入库 | `11:35:52` → `11:43:20` | **448 s（7.5 min）** | 8 个 `agent-r1-*` 并发（290.9–443.6 s，均 345.9 s） |
| Evaluator 评估 | `11:43:20` → `11:49:02` | 342 s（5.7 min） | 17 步、35 次工具调用 |
| 共引回溯（`CoCitedRecall`） | `11:49:04` → `11:49:19` | 15 s | 召回 2 篇库内缺失奠基文献 |
| 大纲规划（`writer-outline`） | `11:49:19` → `11:52:01` | 162 s（2.7 min） | 前 2 次大纲因 `anchorPaperIds > 3` / 规划 8 表超 5 表上限触发 Zod 自修，第 3 次通过 |
| 章节与小节写作 | `11:52:01` → `12:04:13` | **732 s（12.2 min）** | 8 章共 26 个写作代理（均 50.9 s），`manage_todo` 调用 **`0`** |
| 要点框补入（Callout boxes） | `12:04:13` → `12:04:30` | 17 s | 插入 3 个要点框 |
| 独立审稿（Reviewer） | `12:04:30` → `12:07:23` | 173 s（2.9 min） | D1=2, D2=2, D3=1, D4=1, D5=1；22 条 issues（2 critical） |
| 两步逐章修订（Revision） | `12:07:23` → `12:09:51` | **148 s（2.5 min）** | Step 1 协调器 61.3 s（22/22 `accepted`）；Step 2 8/8 章并行修订 86.0 s（0 回退、35 工具调用） |
| 并行收尾（摘要 + 可用性 + 审计） | `12:09:51` → `12:10:05` | **14 s** | 全部 stopFlags 归零 |

### 2.3 提速优化专项验证（搜索截止、获取重叠与子节重试率）

1. **搜索截止与元信息富化截断**：
   - 26 次 `search_online` 中，各检索源单次 span 耗时受控（OpenAlex 均 2.56 s / 最大 7.20 s；Crossref 均 4.99 s / 最大 8.70 s；S2 内部接口均 5.21 s / 最大 9.06 s；arXiv 均 2.96 s；bioRxiv 均 3.06 s；PubMed 6.31 s），未出现单源无限挂起。
   - 在线富化阶段（Enrichment / 引用数与摘要补齐）触发 **19 次** `15000 ms deadline` 硬截止（17 次 Enrichment + 2 次 Citation counts/abstracts），有效阻断了慢源尾延迟向上游扩散。
2. **全文抽取与 PDF 下载 / OCR 重叠收益**：
   - Trace 共记录 `147` 个 `fulltext` span（成功 34，均 13.8 s）、`113` 个 `download` span（成功 46，均 5.1 s）、`46` 个 `ocr:local_docling` span（均 6.85 s）。
   - 时间轴重叠度：**`110 / 113`（97.3%）** 的 PDF 下载 span 与活跃 `fulltext` span 重叠；**`44 / 46`（95.7%）** 的本地 `docext` OCR span 与活跃 `fulltext` span 重叠。流式流水线在真实批量入库中接近完全重叠。
   - 下载停滞自适应扩容触发 3 次（`Download stall → concurrency expanded to 7`）。
3. **子节失败隔离、截断续写与修订稳定性**：
   - **子节重试率**：全稿 17 个子节中仅 **1 个子节（`1/17 = 5.9%`）** 在第 3 章因非原子引用语法（`[E36], [E37]`）校验失败，波次隔离后仅重跑该 1 个子节（未重跑同章其余 2 个已通过子节）并一次通过。
   - **截断续写（`finishTruncatedProse`）**：`0` 次触发（本次未触及 8,192 单轮输出上限）。
   - **写作 `manage_todo` 归零**：`WriterSections` / `WriterSubsections` 代理调用 `manage_todo` 次数为 **`0`**。
   - **两步修订落地率**：Step 1 处置 `22/22` 项审稿议题，Step 2 并发修订 **`8/8`（100%）** 目标章节全部落地、`0` 保留原稿、`0` 整轮丢弃，总耗时 `148 s`；硬检查初始检出 1 条 `PMDA 未检索` 警告，经修订阶段补查 PMDA 并引用审批页后终检 `all stop flags resolved`。

### 2.4 领域数据库扩展源与真实 DR 工具报错率统计

全运行 `727` 次工具调用中，总成功 `692`、失败 `35`，**全局工具报错率 `4.81%`**。其中核心文献检索/阅读工具（`search_library` 256 次、`read_paper` 98 次、`batch_execute` 88 次、`search_online` 26 次、`ingest_papers` 19 次、`get_references` 15 次、`get_corpus_overview` 2 次）报错率均为 **`0.0%`**。

领域数据库相关工具共 **`137` 次调用**（成功 `104`、失败 `33`，**领域工具报错率 `24.09%`**），按来源拆解如下：

| 来源 | 调用数 | 成功 | 失败 | 报错率 | 分布与根因分析 |
| --- | ---: | ---: | ---: | ---: | --- |
| `openfda` | 72 | 61 | 11 | 15.3% | `get_drug_label` 69 次、`get_drug_safety` 3 次。失败全部为 LLM 传参问题：5 次因传 `"Nurtec ODT"` 触发 RxNorm 精确匹配拒绝（工具返回了 `Nurtec` 候选提示并随后自愈）；6 次因同时传 `drugName` 与 `setId` 触发 Zod 互斥校验失败 |
| `ema` | 21 | 21 | 0 | **0.0%** | `search_database` 11 次、`get_database_record` 10 次；最终引用 2 条 EPAR 记录（Vydura、Aquipta） |
| `pmda` | 19 | 3 | 16 | **84.2%** | **主要摩擦点**：`pmda` 数据源要求传入官方 `https://www.pmda.go.jp/drugs/...` 产品着陆页 URL，但多个代理反复按药名关键词调用 `search_database`（8 次 `BadRequestError`），随后尝试根路径触发 `403`（1 次）、拿 PDF 链接调 `search_database` 触发 `BadRequestError`（2 次）、猜拼不存在的 PDF URL 调 `get_database_record` 触发 `NotFoundError`（5 次）；仅 3 次成功并最终引用 1 条 PMDA 审批页 |
| `clinicaltrials_gov` | 14 | 14 | 0 | **0.0%** | `search_clinical_trials` 3 次、`get_trial_details` 11 次；最终引用 2 项关键试验（NCT03777059、NCT03855137） |
| `drugsfda` | 3 | 3 | 0 | **0.0%** | `search_database` 3 次全成功 |
| `eu_union` | 3 | 0 | 3 | **100.0%** | 3 次均为外部 TLS 证书链校验失败（`UNABLE_TO_GET_ISSUER_CERT_LOCALLY`） |
| `jrct` | 3 | 0 | 3 | **100.0%** | 3 次均为外部服务 `HTTP 503`（jRCT 站点当时不可用） |
| `database_guide` | 2 | 2 | 0 | **0.0%** | 均成功返回指南 |

### 2.5 暴露出的可改进项（记录供后续迭代）

1. **PMDA 工具契约与提示词摩擦（已于同日修复并实网验证）**：`Pmda.ts` 现支持按药名/商品名检索 PMDA 官方英文审评报告索引（`0001.html`，经 `RegulatoryData.regulatoryText` 10 分钟缓存，命中直接返回英文 `/files/<id>.pdf` 与日文 `/drugs/...pdf` 链接，并在 `coverage` 中明确披露仅覆盖英文审评列表、0 命中不代表日本未获批），`officialUrl()` 放行官方 `/files/<id>.pdf`，直接传入 PDF URL 给 `search_database` 改为返回 1 条命中而非 `BadRequestError`；`yarn test:domain pmda` 3 组样例全过（含 `semaglutide` 英文 PDF 78 页 240,776 字符抽取）。
2. **`get_drug_label` 互斥参数与 `RxNorm`/openFDA 品牌名匹配（已于同日修复并实网验证）**：`getDrugLabelBodySchema` 改为 `setId` 存在时忽略 `drugName`（不再因两者同传报 `ZodError`）；`RxNorm.ts` 在精确查找无果时仅对白名单剂型/缓释后缀（如 `ODT`/`ER`/`XR`）剥离后要求命中唯一精确 `BN`（保留原 `inputName`，严禁静默模糊匹配）；`OpenFda.ts` 品牌检索同时覆盖大小写与 `inputName` 变体并在 SPL 精确 0 命中时回退短语匹配，FAERS 品牌词合并 `inputName` 大写变体。实测 `scripts/test-openfda.ts` 23/23 通过，且 `Nurtec ODT`（SPL 2 条 / FAERS 13,010 条）、`Nurtec`、`Ubrelvy`、`{ drugName, setId }` 全部通过，拼写错误 `metforminx` 仍正常拒接。
3. **`eu_union` TLS 证书链（已于同日修复并实网验证）**：定位根因为 `NODE_EXTRA_CA_CERTS` 存在时 `HttpClient.ts` 切到 Node OpenSSL，而 Node 24 内置根库缺 `GlobalSign Root R46`（Impit `webpki-roots` 正常信任返回 `200`）；`HttpClient.ts` 现仅在 `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` / `UNABLE_TO_GET_ISSUER_CERT` 时 `warn` 并回退至严格校验 TLS 的 Impit。`NODE_EXTRA_CA_CERTS=/etc/ssl/cert.pem yarn test:domain eu_union` 实测通过。
4. **`jrct` HTTP 503 停服与 NIPH 门户回退（已于同日修复并实网验证）**：核实 `jrct.mhlw.go.jp` 自 12-04 因第三方安全事件官方停服（返回 503 维护公告并指引至 `rctportal.mhlw.go.jp`）；`Jrct.ts` 现对精确 jRCT ID 读取在 503 时自动 `warn` 并回退至 `https://rctportal.mhlw.go.jp/en/detail?trial_id=<id>`（实测 `jRCT2051260030` 0.15 s 成功返回 4 节结构化记录），自由文本搜索遇到 503 时返回不可重试的明确停服说明以阻止代理反复空转重试。
5. **要点框与图注引用检查**：终稿修订后仍有 4 条非阻塞 warn（3 个 callout box 与 1 个图注未带 `[E#]` 引用），可纳入后续提示词微调。
   - **2026-12-18 更正**：上述 4 条 warn 系 `settleEmbeddedBlocks` 的代码缺陷（审查条目 RPT-04）导致的误报，而非提示词问题。写作与修订流程先调用 `remapShortCitationsStrict` 将 `[E#]` 重映射为规范 ID（`[ctx-…]` 等），随后再调用 `settleEmbeddedBlocks`；但 `figureRuleIssue` 仅检查 `[E#]`、`EmbeddedBlocks.ts` 调用 `boxRuleIssue` 时未传入 `allowCanonicalCitations: true`，致使已携带规范引用的图注与要点框一律报“无 `[E#]` 引用”。现已修复。
6. **批量入库偶发向量队列报错**：`server.log` 记录 4 篇论文入库时 `Stopped after queueing 0 of N vectors`（未影响其余 138 篇入库与终稿完成，已由撤回机制兜底），可在高并发入库压测时复查。
