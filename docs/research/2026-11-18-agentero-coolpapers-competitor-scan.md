# Agentero 与 Cool Papers 竞品分析（源码 + Issue/PR + 线上实测）

> 日期：2026-11-18
> 目的：核查新出现的开源科研工作台 [`poco-ai/Agentero`](https://github.com/poco-ai/Agentero) 与沉浸式刷论文站点 [`papers.cool`](https://papers.cool)（[`bojone/papers.cool`](https://github.com/bojone/papers.cool)）的产品定位、真实检索与解析实现、Issue/PR 暴露的工程痛点，以及对 CiteMine 护城河与路线图的影响
> 方法：浅克隆 `poco-ai/Agentero`（固定提交 `c159bd2d`，2026-11-18）与 `bojone/papers.cool` 逐模块读源码与架构文档；`gh` 拉取两边全部高热及近期 Issue / PR（Agentero 至 `#1158`，Cool Papers 至 `#108`）；内置浏览器访问 `https://papers.cool` 实测分类、检索粒度与 Kimi 解读
> 状态：调研完成；无需新立项，保持现有路线图与边界不变（§6）

---

## 1. 是什么（产品形态与两者关系）

两者直接关联：**Cool Papers 是上游的 arXiv / AI 顶会每日刷选站点**；**Agentero 是下游的本地科研工作台（Zotero + Obsidian + LaTeX IDE + BYOA Agent 宿主）**，在应用内把 Cool Papers 作为「广场」入口，并抓取其 Kimi 单篇 FAQ 追加进本地 `NOTES.md`。

| 维度 | **Agentero**（`poco-ai/Agentero`） | **Cool Papers**（`papers.cool` / `bojone/papers.cool`） |
| --- | --- | --- |
| **团队与活跃度** | 浙大背景学生团队 Poco-AI（`Phil-Fan` 2,378 commits、`qychen2001` 699、`ffy6511` 648、`JiaheChen2002` 434）；2026-07-07 建仓，4.5 个月 **2,624★ / 167 forks / 4,100+ commits / 1,158 Issues+PRs**（重度 Claude Code / Codex 辅助开发） | 苏剑林（`bojone`，科学空间 `kexue.fm` / 月之暗面）个人维护；仓库仅含更新日志、Issue 收集与 Chrome 重定向插件（**服务端闭源**），821★，仓库最近更新 2026-07-06 |
| **技术栈与授权** | Tauri 2（Rust `agentero-core` + `agentero-mcp` + `src-tauri`）+ React 19 + Plate Markdown + EmbedPDF（PDFium）+ 本地文件 Vault + `.agentero/catalog.sqlite`；MIT（内置两个第三方 Skill 为 CC BY-NC-SA 4.0，见 §4.2） | 服务端渲染 HTML + Tantivy（BM25）+ PDF.js + MathJax + Kimi API；免费免登录，无公开 JSON API |
| **核心定位** | 「为人与 Agent 协作的一站式科研工作台」：PDF 阅读批注与对照翻译 + 双链笔记 `NOTES.md` + 科研表格 `*.table.json` + `thesis/` LaTeX 编译同步 + ACP 协议挂载本地 Coding Agent | 「沉浸式刷论文（筛论文）」：每日同步 arXiv 与人工整理 AI 顶会列表，点 `[Kimi]` 看单篇预生成 FAQ 辅助快速筛文 |
| **文献覆盖** | 以 arXiv / CS 顶会为主（内置 arXiv RSS、Cool Papers、Papers with Code），兼顾 Crossref / S2 / OpenAlex / PubMed / bioRxiv 元数据导入与 Zotero 迁移 | `arXiv` 分支（166 个分类，工作日约 T+10 min 同步 + Kaggle 历史库）+ `Venue` 分支（23 个 CS/AI/系统/安全会议：`NeurIPS`/`ICML`/`ICLR`/`ACL`/`CVPR`/`OSDI`/`USENIX-Sec`/`MICCAI` 等，**零学术期刊**）。**2025-06-04 因 Cloudflare 反爬主动下架 bioRxiv**，无 PubMed / 药学 / 临床源 |

---

## 2. 源码与线上核实：宣传口径 vs. 真实能力（#62 #63）

### 2.1 Agentero：标了 `rag` / `literature-review` topic，但**没有检索引擎**

对照 `Cargo.toml`、`crates/agentero-core` 与 `crates/agentero-mcp` 源码逐项核实：

1. **无 FTS5、无正文向量库、无 Reranker**：
   - `catalog.sqlite` 只存论文元数据与 `embed_cache`（`BAAI/bge-m3` 等），而 embedding **唯一用途是 `recommend_arxiv` 对每日 arXiv RSS 标题/摘要做推荐排序**（`docs/backend/builtin-provider.md` §Embedding）。正文不切块、不入向量库、无交叉编码器重排。
2. **全库搜索 `vault_search` 是无索引磁盘遍历，且存在「前提漂移」漏检（第一原则 #20）**：
   - 实现见 `crates/agentero-core/src/features/markdown/search.rs`：每次查询实时 `fs::read_dir` 遍历最多 20,000 个 `≤ 2 MiB` 的 `*.md` 与 `*.table.json`，按 `query.to_lowercase().split_whitespace()` 切词（**无空格的中文整句会被当成单个字面子串**），要求所有词在文件内某处同时出现（`AND`），**每个文件最多返回 1 条命中**（第一处匹配行截 200 字符），打分仅为 `标题含词 × 50 + min(词频, 20)`。
   - **前提漂移 bug**：入库管线（`docs/backend/paper-import.md` L84）规定 arXiv 论文解压了 `source/`（TeX 源码）就视为已有可读正文，**「优先 TeX；不强制 `PAPER.md`」**；但 `vault_search`（`search.rs:255`）硬编码跳过 `source` 目录（`if name == "source" { continue; }`）。结果：**占其主力场景绝大多数的 arXiv TeX 论文，只要用户还没跑过单篇精读生成 `NOTES.md`，在 `vault_search` 里全文完全不可搜**。
3. **会话内检索 `context_search` 只扫已点名文件，且硬截断前 64 KB**：
   - 实现见 `crates/agentero-core/src/features/context/service.rs`：只检索当前轮已被用户显式 `@` 授权进 `grant.json` 的来源（不能跨全库发现未知文献）；扫 `NOTES.md` / `PAPER.md` 时调用 `fs_read_capped(&path, 64 * 1024)`（`service.rs:641`），**超过 64 KB 的后半篇论文（常见于 Experiments / Discussion / Appendix）直接读不到**；`layout.json` 分支每篇论文只取 `best_region` **最多 1 个框**。
4. **本地 PDF 正文提取默认是 `liteparse`（无原生表格结构）**（11-30 实测 0.19.2 已升到 2.21.3 并会猜表格，更正与配对结果见 §9）：
   - 本地默认用 `liteparse 2.17` + PDFium 子进程转 `PAPER.md`（`body_quality = medium/low`），EmbedPDF 侧 `tableStructure: false`。CiteMine 在 `2026-06-06-liteparse-evaluation.md` 已实测过 `liteparse`：存在致命词合并 bug（破坏 FTS），且不做语义表格结构重建。Agentero 要拿高质量表格与公式，必须把整份 PDF 上传到云端 **MinerU / Paddle AI Studio / 多模态 VLM OCR**（`PaddleOCR-VL-1.5`、`DeepSeek-OCR`）。
   - 版面检测（`src/lib/pdf/layout/`）用 `onnxruntime-web` 在 WebView 内跑 `PP-DocLayoutV3`（无本地表格识别模型），手写 21 条几何规则做联图/图注/公式编号框合并，服务于阅读器右栏「Figures 导航」与整页覆盖翻译，而非检索切块。
5. **实验性「智能高亮」`jEV` 按句打云端 API，成本高且丢章节语境**：
   - 实现见 `src-tauri/src/features/jev/service.rs`：提取 40–250 字符的句子，每 12 句一批（16 并发），向云端校准决策接口（TypeSafe `jEV` / Cloudflare `Clef` / OpenAI `/v1/decisions`）对每句发 **5 道评分题**（`method`/`claim`/`novelty`/`effect`/`limitation`，一篇 200 句论文 = 1,000 道题），且输入是无序 `HashMap<id, sentence>` + `paper_title`，不含章节标题与上下文句。对比 CiteMine 11-14 语篇分类器方案（本地 INT8 ONNX 离线推理 + 章节标题直给 + 上下文窗口提分 +3–8 F1），Agentero 的做法仅适合单篇尝鲜。

### 2.2 Cool Papers：线上实测确认仅标题/摘要 BM25 + 单篇固定 6 问 FAQ

内置浏览器实测 `https://papers.cool`（核验页面：首页、`/arxiv/search`、`/venue/search`、`/arxiv/2602.01203`、`/arxiv/2603.14337`）并与 `Agentero` 的抓取器 `coolpapers.rs` 交叉印证：

1. **检索单位严格限于 `title` + `summary`（Tantivy BM25），不搜正文**：
   - 对照实验：论文 `2603.14337` 的正文实验与 Kimi FAQ 明确评测了 `AVHBench`，但其标题和摘要未出现该词；在 `/arxiv/search?highlight=1&query=AVHBench` 检索返回 `Total: 10`（全部在标题或摘要含 `AVHBench`），**`2603.14337` 未被召回**。
   - 多词查询即使加英文引号（如 `"boron neutron capture therapy"`），在 `/venue/search` 仍按词法分词匹配并返回固定上限 `Total: 1000`，第 1 名落到仅命中 `Therapy` 一词的语音治疗平台论文（*MoPAReST*）——无短语精确约束、无语义重排、不生成跨论文回答。
2. **AI 能力是单篇预生成/缓存的 6 问 FAQ，无跨文献综合**：
   - 点击 `[Kimi]` 请求 `/{branch}/kimi?paper={id}`，页内展开固定 `Q1–Q6`（解决什么问题、相关工作、方法、实验结果、未来方向、总结），`Q7` 为外跳 `kimi.com/_prefill_chat` 开启单篇对话的导流链接（Agentero 的 `coolpapers.rs:365` 专门写了 `is_kimi_web_cta_question` 剥除 `Q7`）。
   - 无 BYOK（`bojone/papers.cool#102` 明确回复「支持自己的 key 会比较麻烦，暂时不考虑」）。

---

## 3. Issue 与 PR 深度扫描：真实用户痛点与工程教训

### 3.1 Agentero（`#1`–`#1158`）：重心在「CS 学生读/译/写工作台」，机构代理踩中连锁修补陷阱

1. **用户画像与路线图完全落在阅读/翻译/写作/ACP 适配**：
   - 高热 Issue 与近期密集 PR 集中在四块：① **PDF 保排版全文/划词翻译**（`#515`、`#1035`、`#1051`、`#1071`、`#1081`、`#1146`、`#1156`）；② **多窗口 / 分屏 / 笔记长文卡顿**（`#174`、`#777`、`#784`）；③ **十余种本地 Coding Agent 的 ACP 握手、权限、模型切换与 Windows 进程残留适配**（`claude`/`codex`/`opencode`/`dsh`/`kimi`/`pi`/`zcode`/`agy`，见 `#563`、`#638`、`#727`、`#774`、`#793`、`#1087`、`#1090`——大量精力消耗在外部 CLI 升级改参数导致的兼容性修补上）；④ **从 AI 聊天记录粘贴提取 DOI/arXiv 批量入库**（`#652` / PR `#814`）与 LaTeX 写作模式（`#1053`、`#1158`）。
   - **最新官方 ROADMAP（`#1096`，2026-11-13，5 天前发布）**：PDF 翻译保排版与 bbox 合并、`scholar_api` 元数据重构（`#1056`）、阅读上的 Agent 参与（Zen 对话、HTML 式讲解）、实验本与远端服务器 Agent 联动、Proactive 机器人、推荐流（整合 PwC / Cool Papers / ModelScope → 视频流媒体）。**没有任何段落级检索引擎、自主多轮综述管线或生物医药/监管数据库的规划**。
2. **机构代理下载链（`#677` → `#685` → `#848` → 昨日 PR `#1147`）完美印证 CiteMine 04-24 决策（第一原则 #14）**：
   - Agentero 选择在桌面 Rust 进程内做 **URL 重写 + 登录窗抓 Cookie + 落地页 HTML 挖 PDF 链接**（支持 `ezproxy`、网瑞达 `wengine` 的 `wrdvpnisthebest!` AES-128-CTR 路径加密、北大医学部 Astraeus `subdomain`）。
   - 随即陷入连锁修补：
     - `#848`（10-27 至今未关）承认 C9 高校中清华 `eproxy`（OpenURL）、北大 `WPN`/`ArrayVPN`、南大/哈工大 `aTrust`、上交深信服均无法靠现有预设覆盖；且 `presets.json` 中全部 7 所高校预设的 `subscriptionVerified` **至今全为 `false`**（仅验证了入口指纹，未完成授权账号实测）。
     - **PR `#1147`（昨日 2026-11-17 提交，仍 Open）**暴露 HTML 挖链的脆弱性：在 RSNA（Atypon 平台）上把 13 页补充材料 `/suppl_file/*.pdf` 当成主论文存进 `{id}.pdf`；在 Wiley 上 `/doi/pdf/` 返回 HTML 阅读器而非 PDF（需 `/doi/pdfdirect/`），导致明明有订阅却报下载失败；且 Rust `reqwest` 在 ScienceDirect（Akamai）与 T&F（Cloudflare Turnstile）面前依然无法突破。
   - 对照 CiteMine `2026-04-24-browser-download-design.md` §3.1–3.3：CiteMine 早在 4 月实测完中国药科大学 `wengine` 后就判定「应用内重写 WebVPN URL」是错误抽象，转而采用 **session-agnostic 浏览器扩展通道 + Zotero DOM 提取**（05-17 连最难的 Elsevier ScienceDirect 也已打通）。Agentero 过去一个半月的踩坑过程，是第一原则 #14（「看到连锁修补就追溯第一个决策」）的现场教材。
3. **元数据重构 RFC（`#1056`，11-10）暴露的旧债与 CiteMine 教训同构**：
   - 其自查列出的痛点——常规 Translator 路径丢 `citation_count`（对应我们第一原则 #13 / 教训 #56）、模糊标题合并未先否决冲突 DOI、单源空结果掩盖其余源 429——CiteMine 已在 `OnlineSearch` 去重合并与 `NormalizedPaper` 契约中解决。

### 3.2 Cool Papers（`#1`–`#108`）：纯个人维护型 AI/CS 信息流工具

- Issue 构成高度单一：① 求增补 CS 会议（`USENIX FAST` `#75`、`ECCV/SIGGRAPH` `#40`、`MICCAI` `#93`、语音/安全顶会 `#14`/`#15`）；② 列表筛选/排序/暗黑模式细节（`#21`、`#59`、`#71`、`#101`）；③ 单机服务偶发 502 宕机需作者手动重启（`#106`、`#108`）及高峰期 Kimi 排队拥堵（`#102`）。
- `#104`（请求 MCP / Skill 支持）官方未做，仅社区用户用爬虫包了一层标题搜索。

### 3.3 工程方法论反例十条（逐条印证 CiteMine 第一原则）

2026-11-18～19 持续翻查 Agentero 源码与近期高频 Issue / RFC 后，整理出十个典型反面案例。它们几乎逐条对应 CiteMine `CLAUDE.md` 中确立的第一原则与架构教训，具有很高的复盘警示价值：

| # | Agentero 实证现场（源码 / Issue / PR） | 印证的 CiteMine 第一原则 / 教训 |
| --- | --- | --- |
| **1. 全品类摊大饼，复杂度相乘爆炸** | 4.5 个月内在一个壳里同时堆砌 Zotero + Obsidian（Plate 双链笔记）+ Overleaf（LaTeX IDE）+ BabelDOC（全文译文）+ 科研表格 + 15+ 家外部 CLI 调度器 + 移动端信息流/微信推文（`#417`）+ 论文短视频流媒体（`#1096`）+ 高校/公司 Logo 实体链接与商标包（`#1018`），核心检索却停留在无索引扫盘 | **第一原则 #0**（先问该不该做，深度优于广度）、**#19**（伪需求三问） |
| **2. 胖前端锁死无头能力与多窗口重复计费** | 前端 `src/` 散布 **507 处 `isTauri()`** 并直连 `@tauri-apps/plugin-fs`；Rust 侧已打包原生 `libpdfium`，却把 `PP-DocLayoutV3` 和 21 条联图/文字层逻辑锁死在浏览器 WASM 中，导致无头服务器 CLI / MCP 无法生成 `layout.json`（`#1123`）、移动端必须配对开机电脑、多窗口广播 `job:offer` 把同一份 PDF 重复上传 N 次扣 N 倍配额（`#1153`）、Rust 写缓存因怕触发前端 watcher 误报而不敢原子 `rename`（`citing.rs:236`） | **第一原则 #4**（按领域归属放置）、**#14**（追溯第一个决策）、**MioSub 教训**（Day 1 独立无头守护进程 + 纯视图瘦前端） |
| **3. 用 Rust 却弃守边界：371 处裸 `Value` + 万物手搓切字符串** | `agentero-core` 未引 XML / HTML / YAML / `regex` 解析库（已装的 `roxmltree` 被锁在 `cfg(windows)`）；外部 JSON 全是裸 `serde_json::Value` 手掏字段；`pubmed.rs:123` 用 `xml.split("<Author>")` 对不上真实 NCBI 的 `<Author ValidYN="Y">`，**线上 PubMed 作者 100% 丢失**；路径不用 `std::path::Path` 而手写 `split_once('/')`（`#1166`）；手写 4 套 YAML frontmatter 行扫描器、36 行裸字节扫 JPEG SOF 帧头（`paddle.rs:54`）、`find("href=")` 挖链误下 13 页附件（`#1147`），还曾切片劈断中文 UTF-8 直接 `panic`（`coolpapers.rs:559`） | **第一原则 #13**（外部数据先全收，结构化数据用标准库解析，不手写切分）、**Zod 唯一类型来源** |
| **4. 拿 Tag 字符串当数据库列，且靠「过渡兼容层」埋永久双头债** | 明明有 `catalog.sqlite`，却把 IF/分区/venue/投稿模板/Zotero 全部拼成 `#easyscholar:if=` / `#venue:` / `#submitted:` / `@zotero:` 塞进 `tags_json`（`#719`）；Agent 聊天框与笔记编辑器各跑一套 Markdown 公式管线致 `\[...\]` 失效（`#1171`）；`#1056` 方案 C 主张保留旧 `ApiPaper` / `meta_source` 与新证据层并存维护过渡适配层 | **第一原则 #3**（重构要么完整迁移要么不开始）、**#5**（不并行两套实现）、**不过度工程**（不留 backward-compat shim） |
| **5. 改前提不 grep 全局，酿成死代码与静默失效** | `#1165`：10-23 大 PR 改了 UI/CLI/文档支持 Git 同步排除，却漏删 10-18 留在 `config.rs:248` 的 `if backend == Git { self.scope = SyncScope::all(); }`，致整个功能成 100% 死代码、界面开关点保存自动弹回全开；`#1166`：支持多层目录后未改两层假设，致体积统计恒 `0 B`、`.gitignore` 排除全失效；`vault_search` 跳过 `source/` 致 arXiv TeX 论文全库不可搜 | **第一原则 #2**（改一处 grep 全局）、**#20**（前提漂移检测） |
| **6. Agent 自写 mock 单测掩护真 Bug、固化错行为、替代真机 E2E** | `pubmed.rs:376` 用 Agent 自己捏的不含 `ValidYN` 假 XML 跑绿；`frontmatter.rs:57` 单测断言「BOM 必须翻倍出现两次」把切片偏移 Bug 焊成契约；`config.rs:898` 单测 `git_config_forces_full_scope` 锁死过时逻辑护航死代码（`#1165`）；`#1151` 纯 UI 交互改动以“同一 worktree 有其他会话占着 dev server”跳过桌面实测，凭 130 个 mock 单测结案；且 `AGENTS.md` 规定先写单测跑绿再删掉，白烧双倍 Token | **验证策略**（后端不写自嗨单测，靠严格类型 + 边界 Schema + 真实端到端 / 黑盒实测） |
| **7. 裸写盘覆盖 + 反向重载与 WYSIWYG 往返，直接毁坏用户数据** | `#1169`：带空格/标点的双链 slug 化后无法回解析，二次点击走裸 `writeVaultFile`（无 `create_new` 排他保护）截断清空已保存笔记，且绕过自写登记触发 watcher 原地刷白编辑器（无版本历史，按了保存反而全军覆没）；`#1171` / `#1168` / `#1170`：Plate WYSIWYG 往返把公式静默改烂写回磁盘、标记互相吞并、`__下划线__` 变粗体 | **第一原则 #6**（面向用户心智建模）、**教训 #59**（函数自验前提，不信任调用者） |
| **8. 违背单点真源，在网盘 WebDAV 与 Git 上手搓「一主三备」灾备同步** | 在坚果云 WebDAV 上手搓类 Git 对象库（`blobs/` + `manifests/` + `HEAD`），导致客户端镜像回本地后触发引擎自同步无限套娃（`#625`）；连接测试把坚果云根目录 `PUT 404` 吞成“无结论”放行保存（`#681`）；单后端尚未修稳即在 `#1048` 规划「1 主 + 3 只读镜像按后端分片」分布式同步 RFC，并在 `#1056` 规划字段级血缘表 | **第一原则 #14**（看到连锁修补追溯第一个决策）、**错误处理**（严禁吞错 / Fail Fast）；CiteMine 采用数据库为本体 + 无头服务端真源，PDF 仅可选 |
| **9. 核心链路不啃原生根因，靠重型云端与二次 LLM 糊补丁** | `#1153`：为拿几个版面框把整本 PDF 传百度云跑完整 `PP-StructureV3`（含表格/公式/印章识别 + 1.7 MB/页 Base64 废图）再扔掉 99% 结果；`#848`/`#1147`：在后端重写高校 WebVPN URL 陷入无尽适配；`#1152`：因缺段落级索引，点一个引用要现拉起外部 ACP CLI 调快模型流式编 2 句二手简介；`#515`：前端 JS 硬搓低配版 BabelDOC 一天连翻 5 次车、升 3 版 schema 仍坏 | **第一原则 #1**（修根因）、**#15**（约束框内评估）、**教训 #81**（给原文不改写） |
| **10. 温室小样本 Benchmark + 零消费者极客自嗨抽象** | `#788` 把脚本匿名下不下来的 4 篇付费期刊踢出局，仅凑 14 篇 OA 预印本当目标（实际版面回归仅 4 篇 / 20 页），却在其上堆 21 条手写几何规则；`#1054` / PR `#1058` 为极少数人的 PDF Vim `j/k` 快捷键，往主干合入 43 KB RFC 对应的 `keyboard ownership`、调外部云模型猜划词意图的 `Decision Gateway` 及**零 UI 入口、纯内存空转的 `Proactive Suggestion Coordinator`** | **教训 #70 #84 #85**（大样本异构语料 + 独立留出集定线，如 CiteMine 300/600/50,000 篇）、**第一原则 #19**（伪需求三问） |

---

## 4. 代码与领域知识分开打分（调研纪律 #2）

| 项目 | 代码 / 架构参考分 | Prompt / 领域知识分 | 评分依据 |
| --- | --- | --- | --- |
| **Cool Papers** | **0 / 5** | **0 / 5** | 服务端与 Kimi prompt 均闭源（`#35`）；覆盖限 arXiv + 23 个 CS 会议（主动弃 bioRxiv）；单篇二手 FAQ 与 CiteMine「不做单篇阅读」「给模型原文（教训 #81）」相反 |
| **Agentero** | **2.5 / 5**（桌面工程 4/5，检索 0.5/5） | **1.5 / 5**（有版权红线） | 检索/提取/高亮均弱于 CiteMine 现行方案；唯有 **S2 反向引用中心化 SPECTER2 筛选**与**错峰投机并发 fallback** 写法干净，可留作算法备忘（见 §4.1） |

### 4.1 代码层唯一值得留档的两个小设计（仅记录，当前不立项）

1. **S2 反向引用发现的三层过滤（`crates/agentero-core/src/features/paper/analyze/refs/citing.rs`）**：
   - 解决「库里论文被哪些新论文引用」时的噪音爆炸：
     - **L0**：跳过被引 `> 2000` 的奠基经典种子（否则全是跨学科噪音），`POST /paper/batch` 一次拉全库 `citationCount` + `embedding.specter_v2`；
     - **L1**：IDF 重叠权重 $\sum 1 / \log_{10}(\text{citations} + 10)$（同引一篇刚发的新论文权重 `1.0`，引 19 万次经典仅 `0.19`）；
     - **L2**：**去均值中心化 SPECTER2 最大相似度**——裸 SPECTER2 余弦全挤在 `0.80–0.96` 无区分度，先减去「库内非经典论文 + 候选池」均值向量再归一化，取候选对库内**任意单篇**的 `max-sim`（适配多主题库，不取质心），阈值用库内论文 leave-one-out `max-sim` 的 `p10` 自校准，最后接 `MMR (λ=0.7)` 去同质化。
   - **对 CiteMine 判断（第一原则 #0）**：整库「谁引用了我」属学术雷达/Feed，CiteMine 明确不做，**不立项**；未来若 DR 引文雪球扩展需要无重排器的轻量语义预筛，「SPECTER2 先减背景均值 + 单篇 max-sim + LOO p10 自校准」可直接参考此处公式。
2. **标识符解析的错峰投机并发链（`identifiers/fallback.rs`）**：
   - 对有序备选源（如 `Crossref → S2 → OpenAlex`）同时 spawn，第 $i$ 个源先 `sleep(i × 600ms)` 再发请求，外层严格按优先级顺序 `await`，首个非空成功立即 `abort` 后续在途任务；整趟含 429 且全空时冷却 2s 重跑一趟，区分 `rate_limited` 与 `not_found`。主源健康时零额外请求，主源慢/限流时延迟取 $\max$ 而非 $\sum$。CiteMine 当前 DOI 补全不是延迟瓶颈（瓶颈在重排与 PDF OCR），无需改动。

### 4.2 内置 Skill 审计与许可证红线（`templates/vault/.agents/skills/`）

Agentero 随新 Vault 打包了 6 个 Skill：
- `agentero-cli` / `vault-normalizer` / `openui-blocks`：应用自用命令说明，无通用价值。
- `research-paper-writing`：直接打包浙大 `Master-cai/Research-Paper-Writing-Skills`（MIT，彭思达组论文写作方法论）——**CiteMine 已在 `2026-04-05-domain-knowledge-distillation.md` 完成蒸馏**，零增量。
- `paper-reader`：改自 `Hydrofoooil` 的单篇中文讲义模板——CiteMine 不做单篇阅读，跳过。
- `deep-research` 与 `idea-evaluator`：署名为 **Yuyu Luo（骆昱宇，HKUST-GZ）**。
  - **⚠️ 许可证红线**：两个目录下的 `LICENSE` 文件均为 **CC BY-NC-SA 4.0（非商业性使用 + 相同方式共享）**（注：Agentero 在 `idea-evaluator/SKILL.md` frontmatter 里误标成了 `CC-BY-4.0`，与同目录 `LICENSE` 冲突，且包进了 MIT 仓库）。**CiteMine 严禁复制或衍生这两份文件中的任何文本**。
  - **方法论对比（纯概念核查）**：其 `deep-research` 规定的问题冻结、主题式 MECE 分类、句内跨文献对比（禁 `A did X. B did Y.`）、矛盾条件归因、对比表图注写结论、语气校准阶梯，**CiteMine 的 DR Prompt 与 `04-05` / `07-25` / `10-24` 文档均已覆盖**；且其引文核验靠提示词让模型拿标题/摘要自查（含 `PAYWALL` 降级标 `[unconfirmed]`），而 CiteMine 由代码强制段落级证据绑定（第一原则 #12）。无需向当前 DR Prompt 搬入任何规则。

---

## 5. 能力矩阵（第一原则 #18）

| 场景 | CiteMine | Agentero | Cool Papers | 谁独占 / 关系 |
| --- | --- | --- | --- | --- |
| **每日 arXiv / AI 顶会速览与单篇 FAQ 筛文** | 不做（「不做论文 Feed / 单篇阅读」） | 内置广场（接 Cool Papers + arXiv RSS + PwC） | 核心场景（免费免登、极轻量） | Cool Papers / Agentero；**不同赛道** |
| **PDF 阅读器、双栏对照翻译、双链笔记、LaTeX 写作 IDE** | 不做（10-27 放弃阅读页，论文仅作存储介质） | **核心强项**（Tauri 桌面一体化） | 仅内嵌 PDF.js + 标题摘要机翻 | **Agentero 独占**；与 CiteMine 互补 |
| **挂载外部本地 Coding Agent（ACP 协议）** | 作为 **MCP Server** 被外部 Agent 调用 | 作为 **ACP Host** 拉起 Claude/Codex/Dsh 等，同时暴露 Vault MCP | 无 | **上下游互补**（Agentero 内的 Agent 可直接挂载 CiteMine MCP） |
| **跨论文全文段落 + 原生表格混合检索与重排** | **核心壁垒**（FTS5 + ANN + RRF + 非证据分类器 + Cross-Encoder 重排，每篇限额） | 无索引磁盘扫 `.md`（跳过 TeX `source/`，`context_search` 截 64 KB，无向量/重排） | 仅 `title + summary` BM25（上限 1000 条） | **CiteMine 独占** |
| **本地离线 PDF 表格结构解析** | **`@citemine/docext`**（MuPDF + PPV3 + PubTables-v2 微调 TATR + 字形修复） | 本地 `liteparse` 无表格结构；高质量需整篇上传 MinerU / Paddle 云端 | 服务端闭源抽取喂给 Kimi | **CiteMine 独占（离线约束内）** |
| **机构权限付费全文批量获取** | 浏览器扩展 session 借用 + Zotero DOM 提取（含 ScienceDirect） | 应用内 WebVPN URL 重写（C9 缺 5 所 `#848`，Atypon/Wiley 修补中 `#1147`，不过反爬）+ `:23119` 单篇手动保存（与 Zotero 桌面端口互斥） | 无（仅开放获取 arXiv / 会议） | **CiteMine 在批量与防封/反爬侧显著领先** |
| **药学/生医跨源证据综合（论文 + 临床试验 + FDA/EMA/PMDA 监管库）与自主 DR** | **核心定位**（多角色 DR + 句级/段落级可核对溯源） | 无领域数据库；仅附一份静态第三方 `deep-research` Skill 提示词 | 零生医/期刊覆盖（已下架 bioRxiv） | **CiteMine 独占** |

---

## 6. 结论与下一步

### 6.1 战略判断

1. **两者都不是 CiteMine 的正面替代品，不改变 `2026-10-20` 复查的护城河结论**：
   - **Cool Papers** 是 CS/AI 研究者的「早报筛文器」（Feed + 单篇二手 FAQ），已主动退出生医预印本（bioRxiv），与 CiteMine 零交集。
   - **Agentero** 是迄今完成度很高的国产开源 **「AI 时代 Zotero + Obsidian + Overleaf 桌面壳」**（与 04-02 调研的 `ScholarAIO` 同属「个人阅读笔记与 Coding Agent 工作区」赛道，工程执行力远强于 ScholarAIO）。但它**把精力全投在了阅读器、翻译、双链笔记、LaTeX 编译和 15+ 个 ACP CLI 适配上，检索层几乎为空**（无索引扫盘 + 跳过 TeX `source/` + 64 KB 截断）。
2. **反向验证了 CiteMine 的三项关键产品克制**：
   - **不造 PDF 阅读器 / 翻译器 / LaTeX 编辑器 / 通用 Agent 壳**（`abandoned.md` 10-27、11-08）：Agentero 4,100+ 次提交与上千个 Issue 证明，把 PDF 缩放/选区/重排翻译、双链冲突、Windows/Linux WebView 渲染和各家 CLI 升级兼容做顺，本身就是一个重型桌面团队的全部带宽；一旦踏进去，检索引擎与综述质量必然荒废。
   - **机构全文走浏览器扩展借用 session，不在后端重写高校 WebVPN URL**：Agentero `#848` 与 `#1147` 正在重演我们 04-24 避开的泥潭。
   - **模块化 MCP 定位成立**：Agentero 的用户恰恰缺一个真正能做「跨文献全文段落检索 + 外部学术/监管库查证」的引擎；CiteMine 作为独立本地守护进程 + MCP Server，天然能被挂进 Agentero 所连接的 Claude Code / Codex / Antigravity 会话里协同工作，而不是去和它争桌面阅读入口（注：Agentero 的 Zotero Connector 监听占用了 `23119` 端口，与 Zotero 桌面端互斥；CiteMine 独立端口无此冲突）。

### 6.2 下一步（零新增待办）

- **Cool Papers**：**不接入、不抓取**（覆盖仅 CS arXiv/会议，无 JSON API，Kimi FAQ 为二手改写且消耗他人配额）。
- **Agentero**：**不跟进工作台/阅读/翻译功能**；不复制其 `CC BY-NC-SA 4.0` Skill 文本；将其 `citing.rs` 的「去均值 SPECTER2 单篇 max-sim + LOO p10 自校准」留在本文 §4.1 作算法备查。
- 同步归档至 `docs/research/INDEX.md` 已调研项目清单，防止后续重复调研。

---

## 7. 官网宣传页（2026-11-23 补记）

用户认为 [`agentero.app`](https://agentero.app) 宣传页做得好，内置浏览器通读后记下可借鉴的写法（页面版本 v0.18.1）。

### 7.1 做得好的地方

1. **标题写关系，不写功能**：主标题「与 Agent 共建文献库」；副标题一句话答完目标用户的三个顾虑——用自己的 Agent、数据留本地 Vault、可从 Zotero 迁移并沿用 BibTeX。
2. **先立观点，再列功能**：独立一屏大字「AI PDF 对话，在对话结束时终止。研究上下文不应该。」→「科研不是一次对话，而是一条持续积累的上下文」。先把竞品归为一类（一次性对话），再把自己放到对立面，后面的功能都在论证这一句。
3. **功能按研究流程排，不按模块排**：01 发现 → 02 深度阅读 → 03 与 Agent 一起理解 → 04 把阅读变成知识 → 05 复用；每步左侧一句话，右侧一个用占位条画的精简窗口示意（不是真截图），读者按自己的一天去理解产品。
4. **正面处理迁移成本**：单独一屏「保留你的 Zotero 肌肉记忆」，FAQ 第一条就是「它是 Zotero 的替代品吗？」。
5. **信任背书用 logo 墙**：十余个本地 Agent（Claude Code、Codex、Gemini CLI 等）滚动展示，配「不绑定任何模型」。
6. **转化路径完整**：首屏下载按钮；页尾按平台 / 架构列全安装包，另附 Homebrew 命令。
7. **视觉克制**：深色底、衬线大标题、大留白、单色示意图，无渐变与插画堆砌。

### 7.2 对 CiteMine 的判断（第一原则 #0）

- **可借的是第 2、3 条的叙事结构**：CiteMine 的差异化（段落级溯源、论文 + 临床试验 + 监管库交叉验证）已在根 `CLAUDE.md` 写清，缺的是一句能被记住的对立观点（方向如「AI 帮你找到论文，却不告诉你证据在哪一段」），以及按「提问 → 证据 → 交叉核对 → 综述」的流程排功能。
- **现在不做宣传页**：Agentero 已开源、2.6K★、全平台安装包，页面是在转化现成流量；CiteMine 处于 0 用户阶段且开源未定（根 `CLAUDE.md`「待你决定」），没有可转化的流量。等开源决定与桌面版发布后再做，届时回读本节。
- **视觉不照搬**：用户偏好浅色底，只借结构与文案节奏。
- **宣传口径不等于能力**：页面写「Agent 跨文献工作」，但 §2.1 源码核实其无检索引擎；写我们自己的页面时，每条宣传都要能对应到已实测的能力。

---

## 8. 用户文档站（2026-11-23 补记）

用户认为 [`docs.agentero.app`](https://docs.agentero.app) 也值得看。MkDocs Material 搭建，通读了首页、「开始使用」、「和 Agent 做研究」、「遇到问题」四页。

### 8.1 做得好的地方

1. **目录按用户要做的事命名，不按功能模块**：开始使用 / 发现与管理文献 / 阅读、标注与翻译 / 和 Agent 做研究 / 笔记、实验与写作 / 工作区与效率 / 资料、设备与外部工具 / 遇到问题。没有「设置项说明」「架构介绍」这类开发者视角的页。
2. **首页是四个研究场景，不是功能清单**：「持续跟踪一条研究线」「看懂一张图或一条公式」「让一条笔记能回到证据」「从实验记录走到稿件」，每个场景一段话 + 一张截图 + 链到对应页。和宣传页「按研究流程讲功能」同一思路（§7.1 第 3 条）。
3. **入门页只有一个可完成的目标**：标题就叫「读完第一篇论文」。开头说清前提（「有 PDF 就可以开始，无需 Zotero、Agent 或模型账号」），四步走完：安装 → 建知识库 → 导入并打开 → 留第一条高亮和笔记；还给了现成的试用输入（arXiv `1706.03762`）和一个示例问题。
4. **每段操作以「确认结果」收尾**：「下载完成后，重新打开论文，确认能看到正文」「成功后，试存一篇公开论文，并在当前知识库确认条目出现」。用户知道什么时候算做完了。
5. **排错页按症状写标题**：「论文已入库，但打不开 PDF」「PDF 能看，但选不中字」「Agent 安装了，仍显示未就绪」。每条给诊断顺序（先看后台任务 → 再看设置 → 问题诊断里的哪一项），并指向应用内的诊断面板，不让用户读日志。末条「提交一个可复现的问题」写明要附什么、提交前去掉密钥与私人路径。
6. **讲清有后果的选项**：Agent 权限三档（受限 / 每次询问 / 自动批准）各自会发生什么；「载入磁盘版会舍弃本地草稿，保留草稿会覆盖磁盘上的新版」；「发送消息时，你的问题和选入的材料都会交给所用的 Agent」。
7. **文风**：短句、第二人称、界面名词加粗对应真实按钮，没有营销词。

### 8.2 对 CiteMine 的判断

- **现状**：CiteMine 只有 `README.md` / `docs/README_en.md`，没有面向用户的指南；`docs/` 下全是开发文档。
- **现在不单独立项**：和 §7.2 同理，0 用户阶段写全套用户文档没有读者；实验室同学试用时（用户画像第二阶段）再写，届时回读本节。
- **有两条现在就值得留意，成本低**：
  - **入门路径**：桌面版首次安装实测（`docs/reports/2026-11-22-desktop-first-install-oobe.md`）可以对照第 3 条，定一个「第一次搜到带出处的证据」的最短路径，写明前提（需要哪个 API key）。
  - **排错按症状、指向应用内诊断**：首装报告里修过的几类问题（首次启动超时、后端退出无法恢复、首次本地提取崩溃）正好是这类条目的素材；写之前先看应用里有没有对应的状态 / 诊断入口，没有的话缺的是产品能力，不是文档。

---

## 9. 本地正文提取配对实测（2026-11-30 补记）

用户在 Agentero 0.19.2（macOS）导入一篇 JACS Communication（`10.1021/jacs.6c05318`，8 页双栏，含 Scheme 与多张图），觉得 `PAPER.md` 效果不好。同一 PDF 用 docext 跑配对，疑点对照 PDFKit 渲染的原页核过。

**更正 §2.1 第 4 条**：本地正文现在是 Rust crate `liteparse-2.21.3`（打进主二进制，附 `libpdfium` 与 `tesseract-rs`），已带 `markdown_layout/tables.rs` 与 `table_model/`，会猜表格。`PAPER.md` 由 Rust 侧 `ParseBody` 任务在导入后约 8 s 写出；WebView 里的 PP-DocLayoutV3（`layout.json`，28.6 s）在其后才完成，只供阅读器侧栏与翻译用，不回写正文。该篇 `metadata.json` 自评 `body_source: ocr`、`body_quality: low`。云端可选 MinerU、Paddle（`PaddleOCR-VL-1.6`）与 SiliconFlow 上的 `deepseek-ocr` / `paddleocr`。

| | Agentero（liteparse） | docext |
|---|---|---|
| 整栏连续的正文 | 基本正确 | 正确 |
| 首页与图 / Scheme 穿插的页 | 左右栏逐行交错（"attracted significant" 插进右栏句子，"incorpo…rating" 中间插入右栏词） | 顺序正确 |
| 伪表格 | 双栏正文被识别成两列表格 | 无 |
| Scheme 1 反应条件 | 与正文串在一起 | 独立成段、完整 |
| 图内文字 | 坐标轴与 OCR 乱码进正文（"mz He He"、"Q27 £02 224"） | 图作为图片区域，不进正文 |
| 页眉页码 | 页眉三次成 `###` 标题，页码 "21242" 夹进句中 | p1 漏过一次 "Communication pubs.acs.org/JACS" |
| 参考文献 | 保留（带链接） | 按版面标签丢弃（设计如此） |

两边共同：首字下沉 "A" 与 "s representative" 断开；"HOMO and LUMO energies are − 5.32 and 3.04 eV" 的 LUMO 缺负号是原文如此，不是提取错误。

**docext 自己暴露的问题（11-30 已修，`4ee3d74b`，OCR 缓存 v23）**：p3 的 Figure 2（被切成 3 个图片区域）与 Figure 3 上下相邻，Figure 2 的图注夹在两图之间（距上图约 9–11 pt、距下图约 8 pt）。结果 Figure 2 的三个区域都没有图注，Figure 3 的区域挂了两条。图注文本另有 Caption 区域，检索不受影响，影响图卡展示与图注归属。根因是图注只按垂直距离挑最近的对象、不看方向；改为同页同类图注（figure / scheme / table）按只有一侧有对象的图注投票定方向，夹在两个对象之间的跟随多数（`src/Providers/OCR/CaptionMatching.ts`）。库里按固定种子抽的 40 篇加这篇：4 篇 8 个区域的图注改变，全部是从邻居挪回自己的图表，逐页对照原页核过。同批发现的另一类问题（页面大小的嵌入图被当成插图）记在 `docs/reports/2026-10-23-fulltext-path-audit.md`「挂着的问题」。

**源码核实（11-30，Agentero `v0.19.2` 标签 + crates.io 上的 liteparse 2.21.3）**：

- 调用链：`ParseBody` → `parse_paper_body_inner`（有 TeX 源码就不解析 PDF；已有 `PAPER.md` 且非强制时跳过）→ `parse_body_with_engine`，`parserBackend` 默认 `local`（`src/lib/pdf/layout/settings.ts`），用户这台也是 `local` → 子进程跑 `run_liteparse_markdown_direct`（`crates/agentero-core/src/features/paper/analyze/parse/mod.rs`）。给 liteparse 的配置只有：开 OCR、OCR 失败不报错、Markdown 输出、不出图、最多 500 页、保留链接，其余默认。
- 质量标签不是质量评估：先跑 liteparse 的 `is_complex`，任一页 `needs_ocr` 就标 `ocr` / `low`，否则 `pdf` / `medium`；云端 MinerU、Paddle 标 `high`，VLM 标 `vlm` / `medium`。
- liteparse 不是「简单文字提取」，而是约 6.1 万行 Rust 的规则引擎：PDFium 取文字与矢量图元 → 判定哪些页要 OCR（未被原生文字覆盖的深色矢量面积 ≥ 400 pt²、嵌入图等）→ 整页渲染、涂掉原生文字后交 Tesseract，OCR 结果并回文字 → 投影到字符网格并做 XY-cut 分栏，障碍物只有矢量图元聚出的图框和带线表格（嵌入位图不参与）→ 页眉页脚按重复去除 → 按字号直方图认标题、规则认列表与表格 → Markdown。它自带一个学习型表格模型 TableNet（小型 transformer），但只在配置模型路径或装了 `ocria-nano` 时加载；Agentero 在 Cargo.toml 里关掉了 `ocria-nano`、也没配 `table_model`，所以表格全走规则。占页面 ≥ 90% 的单张图被当成整页背景跳过（`MAX_IMAGE_PAGE_COVERAGE`），和我们 `coversPage` 的门槛相同。
- 版面模型 PP-DocLayoutV3 只在 WebView 里服务阅读器（`LAYOUT_BACKENDS` 的 `local`），正文链路里没有。0.19 新增内置云端解析 `agentero`：经自建网关 `api.qiyuanchen.top` 逐页调 `PaddleOCR-VL-1.5`，凭证编译进发行版，需用户在设置里切换，默认不开。
- 对上 JACS 的错误：图内乱码（"CNT! (1991)"、"Low strain ener"、"Q27 £02 224"）来自 Tesseract 读位图（p2 Figure 1、p3 Figure 3、p4 Figure 4 都是嵌入位图），liteparse 的设计就是在有文字层的页上「OCR 补充图内容」并输出，只把这些行排除出标题候选；矢量图（p2 Scheme 1、p3 Figure 2）里的原生文字（"R R R"、"Bpin"）同样作为正文行输出。分栏交错没有逐页复现原因，候选是 XY-cut 的障碍物不含嵌入位图、首页摘要框与首字下沉打乱了切分。

**判断**：不改变 §5 能力矩阵的结论。差距集中在非规整版面，即有无版面模型参与正文组装的差别。

---

## 10. 代码结构（2026-11-30 补记）

用户想看整体结构。读的是 `main` `30002d32`（11-30，`package.json` 0.19.2，3,001★），另看了本机 0.19.2 建的测试库 `~/Documents/test`。11-18 读过的 `docs/architecture.md` 与 `docs/backend/*.md` 已从公开仓库移除，`docs/` 只剩用户文档站（`docs/usage/` 9 页），开发约定只剩 38 行的 `AGENTS.md`。

### 10.1 包与分层

一个 Cargo workspace 四个成员，加一个 React 前端（pnpm）。行数只数 `.rs` / `.ts` / `.tsx`：

| 目录 | 作用 | 行数 |
| --- | --- | --- |
| `crates/agentero-core` | 不依赖 Tauri 的业务核心：论文导入 / 元数据 / 发现、Markdown 与双链、PDF 文字与版面索引、同步引擎、翻译、科研表格、证据层、`ops/` 操作清单 | 10.3 万 |
| `src-tauri` | 桌面宿主：308 个 IPC 命令、任务队列、ACP Agent 宿主、窗口与 Vault 会话、各类集成 | 9.1 万 |
| `crates/agentero-mcp` | MCP 服务的工具与资源 | 1,691 |
| `cli` | 无头 CLI `agentero`（`vault` / `sync` / `mcp serve` 等），与桌面、MCP 共用 core 的数据操作 | 4,255 |
| `src/` | React 19 前端：Dockview 7.0.4 多面板、EmbedPDF（PDFium WASM）阅读器、Plate 编辑器、CodeMirror、onnxruntime-web | 27.6 万（`components/` 15.4 万，其中阅读器 `viewer/` 4.6 万；`lib/` 11.6 万，其中 `lib/pdf/` 3.7 万） |

IPC 类型由 specta 从 Rust 导出到 `src/lib/core/bindings.ts`。

前端跑在系统 WebView 里（macOS 是 WKWebView），和宿主同属一个应用进程组，没有网络端口，四条通道都由 Tauri 注入的 JS 桥接到宿主：命令（`invoke`，308 个）、事件（宿主推给前端，`events_contract.rs` 登记 52 种，如 `job:offer`、`agent:*`）、流式通道（`ipc::Channel`，翻译与 Zotero 同步 3 处）、5 个自定义 URI scheme（`agentero-web` / `-html` / `-model` / `-arxiv` / `-pwc`，供嵌入网页、加载模型文件）。「前端直接写盘」也是 IPC：`@tauri-apps/plugin-fs` 的 `writeTextFile` 等是 fs 插件暴露的通用命令，真正落盘的是宿主，但写什么、写到哪由前端代码决定。授权在 `src-tauri/capabilities/default.json`：主窗口及各子窗口有读、写、删除、改名、建目录权限，范围是 `$HOME/**`、`$DOCUMENT/**`、`$DESKTOP/**`、`$DOWNLOAD/**`，打开家目录外的库时再由 `vault_session/fs_scope.rs` 追加；`tauri.conf.json` 的 `csp` 为 `null`。也就是说前端一旦被注入脚本，影响面是整个家目录；嵌入的外部论文页能否调到 IPC 没有核实。CiteMine 对照：前端是普通网页，经 HTTP 与 SSE 访问 `127.0.0.1:3000` 的守护进程，碰不到磁盘；Electron 壳开了 `contextIsolation`、`sandbox`、关了 `nodeIntegration`，`preload.cts` 只暴露一个函数（界面语言变化通知外壳）。所以我们的前端能单独托管、能放进 Docker，它的不能（§10.3）。

**前端写盘和磁盘监听怎么不打架**（用户问，12-01）：宿主每个窗口开一个递归监听（`features/vault/watcher/`，`notify-debouncer-full`，防抖 300 ms），把改动以 `vault:file-changed` 发回该窗口；监听本身不分辨是谁写的，分辨全在前端，而且各模块各写一套：批注记「3 秒内我写过这个路径」（`pdf/selection/marks-io.ts` `markSelfWrite`），双链记「4 秒内我写过、写的是这段内容」（`wiki/store.ts` `trackSelfWrittenPath`），另记应用内改名事务涉及的路径；窗口失焦时事件先缓存，回到前台再处理（`vault/file-change-gate.ts`）。编辑器存盘是「先读盘、比对、再写」两次 IPC（`workspace/persistence.ts` `persistTextLike`）：盘上内容既不是上次存的、也不是本窗口刚写的，就不写并弹「已被外部修改：载入磁盘版 / 保留草稿」。读和写之间没有锁，Agent 恰好在这个间隙写入会被覆盖；而 Agent 与 CLI 经 core 写文件时用的是 `if_revision` 版本比较（§10.3），同一份文件有两套并发规则。按时间窗口判回声，慢盘或网盘同步目录上回声晚于 3–4 秒就会被当成外部修改。这一块出过的事：`#278`（批注回声抑制）、`#276`（自动保存触发全量双链重建）、`#842`（导入触发多轮全库重扫，OneDrive 库卡顿）、`#965`（同一笔记分屏保存静默覆盖另一面板）、`#1169`（点双链覆盖已写内容），均已关闭。CiteMine 没有这层问题：写入都在守护进程里，前端不写盘，也没有监听库目录。

对照 VS Code（`src/vs/platform/files/common/fileService.ts`，12-01 读 main）：打开文件时记下 mtime 与 etag（mtime + 大小），存盘时由唯一的文件服务先 `stat`，mtime 前进且 etag 不同就再比一次内容，不同则报 `FILE_MODIFIED_SINCE`，界面给「比较 / 覆盖」；同一文件的写入在服务里排队；自己写入的回声按存盘后的 stat 认，不按时间窗口；临时文件加改名的原子写是可选项，由文件系统提供方决定。它的检查和写入之间同样没有锁，外部进程照样能挤进来，差别是只在一处做、窗口小、不靠计时。Agentero 其实已有对的零件：core 的 `fs/store.rs` `atomic_write`（临时文件 + 改名，19 个文件在用，另有 `research_table` 与 `wiki/edit_txn.rs` 各一份自己的实现）和 CLI / MCP 的 `if_revision`；编辑器存盘没用它们，走 `plugin-fs` 原地覆盖。监听还反过来妨碍原子写：临时文件加改名会被报成「未核实的改名」提示，于是 `citing.rs:234` 的缓存索性原地写，`edit_txn.rs` 则给临时文件起 `.agentero-rename-` 前缀让监听认出来。要补的是把编辑器存盘收进宿主的一个命令（按路径排队、比版本、原子写），回声按写后版本认。但在「文件夹即本体」的设计下，外部编辑器、网盘同步和 Agent 自带的文件工具（Claude Code 的 Edit 直接改 `NOTES.md`）都绕过应用，丢失更新只能事后发现，不能防住。前端行数约为全部 Rust 的 1.4 倍：PDF 阅读、版面分析、翻译叠层仍在 WebView 里（§3.3 第 2 条）。测试：Rust 有 290 个文件带 `#[cfg(test)]`，前端 441 个测试文件放在根目录 `test/`。

core 按领域分目录：`paper/` 4.6 万（`import/` 1.7 万，含机构代理、下载、元数据识别、Zotero / 网页 / OpenReview 导入；`analyze/` 8.6k，含正文解析、引用解析、反向引用扫描；`catalog/` 6.4k；`scholar_api/` 5.7k；`discovery/` 5.3k，含 arXiv RSS、Cool Papers、PwC），`markdown/` 1.1 万，`pdf/` 9.7k，`sync/` 8.5k，`vault/` 5.7k，`translate/` 4.3k，`research_table/` 2.6k，`evidence/` 1.9k，`context/` 1.4k，`decision/` 1.9k（jEV / Clef 决策层，模块注释写明目前没有宿主模块注册使用）。

宿主里最大的一块是 `src-tauri/src/features/agent/`（2.8 万行）：`registry/` 6.7k（内置与自动发现的 Agent 清单、安装、版本检查）、`session/` 5.8k、`acp/` 5.1k（ACP 客户端、权限询问、终端）。注册表能认的 Agent 有 Claude Code、Codex、DeepSeek Harness（`dsh`）、Qoder（国际 / 国内）、Pi、ZCode、OpenCode、Kimi Code、Cursor Agent、Grok、Antigravity（`agy`）、Gemini。

### 10.2 Vault：文件是本体，SQLite 存元数据

本机测试库导入一篇 JACS 并跑过一次 Agent 对话后的样子：

```
<vault>/
├── AGENTS.md                      给 Agent 的库说明
├── .agents/skills/                随库下发 7 个 Skill（.claude/skills 另放一份）
├── .agentero/
│   ├── catalog.sqlite             论文元数据（schema_version 13）
│   └── context-sessions/          每轮 Agent 对话的来源授权指纹
├── papers/10_1021_jacs_6c05318/   一篇论文一个目录，目录名由 DOI 生成
│   ├── 10_1021_jacs_6c05318.pdf
│   ├── PAPER.md                   正文（liteparse，见 §9）
│   ├── NOTES.md                   笔记，frontmatter 存别名
│   ├── Related Work.md            Agent 对话写出的产物
│   ├── metadata.json              catalog 中这一行的文件副本
│   └── source/                    layout.json、layout-index.json、layout-translate.json、agentero-cite.json；arXiv 论文还放 TeX 源码
│   （另有 marks/ 批注、translations/ 整篇译文，用到才建）
└── notes/  thesis/main.tex  data/
```

- `catalog.sqlite` 共 8 张表：`papers`（44 列，含 Zotero 条目字段，作者与标签存 JSON 列）、`embed_cache`、`arxiv_rec_state`、`discovery_runs`、`custom_properties`、`pdf_page_counts`、`pending_sidecars`（catalog 已改、`metadata.json` 还没写回的队列）、`schema_meta`。**没有正文、段落或 FTS 表**。
- Vault 之外：`~/.config/agentero/`（`settings.json`、`agents.json`，开启 MCP 后有 `mcp.token`）与 `~/.local/share/agentero/`（RSS 的 `feeds.sqlite`、用量 `usage.sqlite`、ACP 会话记录）。
- `AGENTS.md` 定的是「Markdown 与源文件以文件为准，论文结构化元数据以 catalog 为准」；`metadata.json` 是同一份元数据的第二个落点，靠 `pending_sidecars` 补写保持一致。

### 10.3 对外接口：一份操作清单生成 CLI 与 MCP

`crates/agentero-core/src/ops/` 用 `cli.json` 与 `mcp.json` 声明操作，CLI 帮助和 MCP 工具发现都从清单生成，执行层共用；读全文、写入、联网三项权限在执行层检查（MCP 默认都关）。MCP 现有 30 个工具：`evidence_search` / `evidence_read`，`paper_*` 13 个（列表、详情、更新、发现、导入、版面区域、关系、标签 4 个、笔记追加 / 替换），`file_*` 4 个，`trash_*` 2 个，`annotation_*` 5 个，`table_*` 3 个，`vault_list`。连接方式两种：桌面内的 HTTP（Bearer token，可经 ChatGPT 隧道），或 `agentero mcp serve --vault` 走 stdio。

11-18 之后新增的 `features/evidence/`（模块注释：CLI 与 MCP 共用的带版本研究来源）修了 §2.1 第 2 条的 TeX 漏检：有 TeX 源码的论文按 `.tex` 文件带真实行号检索，有 `layout.json` 的按版面框检索，没有 `PAPER.md` 时现场抽 PDF 文字按页检索。打分仍是每次查询实时 `WalkDir` 遍历加词频计数（每词封顶 10，默认所有词都要出现，`limit` 1–50），按空格切词，没有索引、没有向量。应用内的 `markdown/search.rs`（`vault_search`）仍跳过 `source/`（`search.rs:255`）。

**工具为什么比我们多**（用户问；CiteMine MCP 22 个：核心 15、领域库 7）。数量差的来源是 Agent 被允许做的事不同，不是拆得碎：

- **它的 Agent 要改用户的东西**：30 个里 16 个是写入（题录、标签、笔记、批注、科研表格、任意文件、回收站），而且按动词拆（标签 `list / add / remove / set` 四个，批注五个），每个都带 `if_revision` 或 `request_id` 防并发覆盖与重复提交，因为用户在桌面里同时编辑同一批文件。我们的 Agent 只找证据、读原文、入库和管库归属，写入只有 5 个（`ingest_papers`、`create_library`、`add_to_library`、`remove_paper`、`browser_download`）；笔记和批注不是我们的产品范围。
- **我们靠合并省数量**：14 个领域库合成 `search_database` / `get_database_record` 两个、用 `source` 区分；`get_references` 用 `direction` 合正反向；`get_paper_details` 同时收 `paperId` 与 `candidateId`。单个工具更重，`search_library` 一个 `filters` 就有 10 个字段，所以上下文体积并不小多少；它的输入 schema 约 2.9 万字符，另有每个工具的 `outputSchema` 约 2.1 万字符，我们不发 `outputSchema`。
- **它按读写拆，配合工具注解**：每个工具都标了 `readOnlyHint` / `destructiveHint` / `openWorldHint`（13 个只读，11 个破坏性），客户端可以按工具决定是否逐次确认。我们 22 个工具都没标注解。
- **代价**：`file_write` 能直接覆盖 `NOTES.md` 与 `*.table.json`（`reject_managed` 不拦这两类），「改笔记和表格请用专用工具」只写在描述里，同一个文件有两条写入路径。

**CLI 与 MCP 的覆盖面**（用户问是不是阉割版）。`cli.json` 有 72 个叶子操作，按 `stability` 分：19 个 `stable` 与 11 个 `internal` 是 MCP 工具，另 42 个 `internal` 只在 CLI。缺口有四层，性质不同：

1. **有意收窄的权限**：MCP 的三项授权（`write` / `online` / `full-text`）默认全关，`desktop` 与 `sync` 类操作在执行层写死不给 MCP（`ops/execute/registry.rs` `authorize`）。默认只能搜索、看题录与笔记；`evidence_read` 读正文要 `full-text`，导入与发现要 `online`，任何写入要 `write`。`evidence_search` 不受 `full-text` 约束，命中仍带 260 字的正文摘录。
2. **只在 CLI 的维护命令**：PDF / BibTeX 批量导入、导出、补下载、`paper extract`、`paper analyze`、回收站清空、库的创建 / 检查 / 修复、`feed`、`sync`、操纵桌面窗口的 `app *`、向 SSH 工作区派任务的 `delegate *`。
3. **无头运行再降一级**（`agentero mcp serve`，或 CLI 时桌面没开）：`McpHost` 的默认实现不进任务队列，导入后的正文解析与版面分析只记一行日志就跳过（`agentero-mcp/src/host.rs`），所以经无头 MCP 导入的论文没有 `PAPER.md`，检索时只能现场抽 PDF 文字层；没有实时 wiki 索引；`app *` 与 Agent 回合内的授权命令要求桌面进程在线。
4. **实现锁在前端或宿主，CLI 做不到**：本地版面分析（模型在 WebView 里跑，`paper analyze` 只能调云端或自建服务，注释写明「提供方可能收到整个 PDF」）、整篇 PDF 翻译与双语 PDF（前端 `lib/pdf/reflow/`，CLI 的 `translate` 只译一段文字）、Agent 对话宿主、Zotero 双向同步、Connector、Word 引文、LaTeX 编译与预览。

另有一项看着像第 4 层、其实是迁移没做完：**云端正文引擎 CLI 用不了**。引擎框架（trait、按后端名查找的运行时注册表、本地 liteparse）在 core；MinerU、Paddle、OpenAI 兼容 VLM 和内置云端四个引擎的实现留在 `src-tauri/src/features/paper/analyze/body_engines/`，只在桌面启动和每次改设置时由 `register_body_engines()` 与 `configure_parser()` 登记。CLI 只依赖 `agentero-core`，不链接这几个文件，也不调登记；`paper extract` 调同一个 `parse_paper_body`，进程里配置为空，`engine_for("")` 查不到就回退 liteparse，不报错也不 warn，且 `extract` 没有 `--provider` 参数。这几个文件已不碰 Tauri：它们依赖的 `crate::core::*`、`layout::hosted::*` 都只是 core 的再导出，共用的凭证池 `layout.providerConfigs` 也已能由 core 的 `layout_analyze/settings.rs` 无头读取。来由是 `#1123`（11-14 提、11-18 关，commit `97d0c8fb7`）只要求无头版面分析，作者把 Paddle / MinerU 的云端任务执行器从宿主迁到 core；正文引擎正是这两个执行器上的薄层（同一个云端任务，读结果的方式不同），却没跟着搬。说得通的例外只有内置云端：它的 API key 在编译时注入桌面版，注释写明 key 不出宿主进程。对照第一原则 #3（迁移要完整）与我们「降级必须 warn」的规则。

**能不能进 Docker**（用户问，12-01）：仓库里没有 Dockerfile 或官方镜像；0.19.2 的发行包有 Linux x86_64 / aarch64 的无头 CLI。能装进容器的只是「库目录 + CLI + MCP」这一半：DOI 导入、`paper extract`（liteparse）、`paper analyze`（云端版面）、搜索与读取、同步都能跑，但导入后不会自动处理（没有任务队列），第 4 层那些也都没有。界面进不去：前端靠 308 个 Tauri IPC 命令和 `plugin-fs` 直接读写磁盘，没有 HTTP API，换成网页版等于重写这一层；它的「服务器」方案是 SSH 远程库加 SSH 工作区派任务（`delegate`）。另一个硬限制：MCP 的 HTTP 只允许绑定回环地址（`agentero-mcp/src/server.rs` `parse_loopback_listen` 拒绝 `0.0.0.0`），容器的端口映射到不了容器内的回环，只能 `docker exec -i … agentero mcp serve` 走 stdio，或在容器里另加转发。CiteMine 这边已有 `Dockerfile` 与 `compose.yaml`（守护进程、网页界面与 MCP 同一个进程，`CITEMINE_HOST=0.0.0.0`，远程访问用 `CITEMINE_AUTH_TOKEN`），按 `docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md` 已在 Colima 容器里验证；镜像目前只出 amd64，Docker Desktop 与原生 Linux Docker 未测。

前三层是设计选择：MCP 面向外部 Agent，按最小权限给、按稳定性分级，说得通。第四层才是真缺口，和 §3.3 第 2 条（`#1123`：无头 CLI / MCP 生成不了 `layout.json`）是同一个根因。CiteMine 的提取与检索都在守护进程里，前端只做界面，没有这种「只有界面能做」的功能。

### 10.4 任务与集成

- **任务队列**（`src-tauri/src/features/jobs/`）：16 种任务（`ParseBody`、`ParseRefs`、`LayoutAnalyze`、`LayoutTranslate`、`DownloadAssets`、`Import`、`ConnectorSync`、`CitingScan`、`LatexCompile`、`JevSmartHighlights`、`ModelDownload` 等），分宿主执行与 WebView 执行两类。后者（版面分析、版面翻译）经 `job:offer` 发给窗口，由一个窗口认领执行，超时 15 分钟；§3.3 第 2 条引的 `#1153`（多窗口重复执行）现在有「只在一个窗口执行」的测试。

  `JobCenter` 共约 3,800 行业务代码（`mod.rs` 前 2,140 行 + `commands.rs` 1,474 行 + `layout_readiness.rs` 206 行；`mod.rs` 后 1,640 行是 52 个测试），只在内存里，不落盘，重启后靠「补跑探测」（`register_backfill_probe`）找出缺产物的论文重新入队。它管的事：三条优先级通道（`Focus` / `Normal` / `Idle`，用户打开论文时 `promote_paper` 把这篇的任务提到 `Focus`，后台任务面板可拖动排序）；按「种类 + 库 + 论文 + 参数指纹」去重；任务间依赖（翻译等版面分析，`AllSettled` / `AllSucceeded` 两种策略）；按种类限并发（正文解析 1、本地版面分析 1、云端版面按服务放开、下载 3、编译 1 等）；按任务、论文或整库取消；交给窗口执行的认领与超时。复杂度的来源：一篇论文入库后拆成五六个独立的补充产物（参考文献、正文、版面、附件、元数据识别、翻译），每个都可能从导入、Connector、目录监听、打开论文、改设置等多处触发，又各有资源上限和先后关系；其中两种还要在前端窗口里跑。

  CiteMine 没有这一层，因为对应的事不存在或另有归处：入库是一条流式管线（`Services/Ingestion/IngestionPipeline.ts`：下载 → OCR → 分块 → 嵌入，信号量控并发、有界队列做背压，第一原则 #7），一篇论文出管线就是完整的，没有事后补的独立产物；同一篇论文并发入库在 `Ingestion.ts` 按在途去重；查询、DR、入库这类长任务走 `Lib/Pipeline/TaskRegistry.ts`（204 行，任务独立于 SSE、只能显式取消）；没有前端计算、翻译、LaTeX 编译；存量补跑已明确放弃（`docs/plans/abandoned.md`）。
- **集成**（`src-tauri/src/integration/`）：`connector`（兼容 Zotero Connector 的 `:23119`）、`mcp`、`sync`（S3 / WebDAV / Git，三方合并、CAS、冲突副本；引擎在 core，CLI 也能跑）、`remote`（经 SSH / SFTP 打开服务器上的库，并在远端跑 Agent）、`bridge`（手机 / iPad 经 WebSocket 中继与桌面配对）、`word`（借 Zotero Word 插件插引文，原型）。
- **机构代理**（`paper/import/institution_proxy/`：`detect`、`probe`、`rewrite`、`session`、`registry` 与 `presets.json`）：预设 8 个（7 个 `wengine`、1 个 `subdomain`），`subscriptionVerified` 仍全为 `false`。预设字段为 `id`、`kind`、`prefix`、`loginPath`、`campusProbe`、`protocolVerifiedAt`、`subscriptionVerified`，即 `docs/plans/2026-11-30-institution-proxy-presets.md` 要照抄的格式。

### 10.5 四部分按子系统的分工

总的分法：core 放不依赖 Tauri 的领域逻辑，宿主只做外壳（IPC 命令、任务调度、进程与窗口、需要桌面权限的集成），CLI 与 MCP 是 core 的两个无头出口，前端除了全部界面，还承担只能在浏览器里跑的重计算。宿主模块注释里反复出现「已整体迁到 core」「搬到 core 让无头 CLI 也能跑」「旧路径保留再导出」，说明这是一次仍在进行的从宿主往 core 的迁移。

| 子系统 | core | 宿主（`src-tauri`） | CLI / MCP | 前端 |
| --- | --- | --- | --- | --- |
| 导入与元数据 | 导入管线（标识符查询、Translator、Zotero 迁移、本地 PDF）、`scholar_api`（S2 / Crossref / arXiv / OpenAlex / Unpaywall / EasyScholar）、`catalog.sqlite` | IPC 与任务执行、Zotero 双向同步（4.6k）、`:23119` Connector 服务、`papers/` 目录监听自动入库 | `import`；MCP `paper_import` 等 | 库表格、导入对话框 |
| 正文 `PAPER.md` | liteparse 引擎：每篇 PDF 由当前进程（桌面主程序或 CLI）用**自己的可执行文件**加内部参数 `--agentero-internal-pdf-parse-worker` 起一个子进程解析（`main()` 第一行先认这个参数，命中就不启动界面），结果写进临时目录的 `response.json`；超时 120 s、任务取消或崩溃时只杀子进程。元数据识别、页面渲染、引文定位也走同一机制 | `ParseBody` 任务；云端引擎（MinerU、Paddle、OpenAI 兼容 VLM）只在桌面注册 | `paper extract` 调同一解析入口，但云端引擎只在桌面登记，静默回退 liteparse（见 §10.3） | 无 |
| 版面分析与阅读器 | 版面框索引、引文定位（引文 → 页面矩形）、阅读标记；云端版面服务 | 模型文件下载与管理、`LayoutAnalyze` 发给窗口；`agentero-web://` 代理嵌入 HTML 论文（去掉 `X-Frame-Options` / CSP、注入划词脚本） | `layout` 只能走云端或自建服务 | PDFium WASM 阅读器；PP-DocLayoutV3 在 Web Worker 里用 onnxruntime-web 推理，结果由前端直接写 `source/layout.json` |
| 翻译 | 免费机翻与 BYOK 大模型后端、术语表 / 词典 | IPC 外壳 | `translate` | 划词翻译、版面覆盖翻译（`LayoutTranslate` 在窗口执行）；整篇译文 PDF 的重排与写出（pdf-lib + 字体子集）也在前端；翻译 prompt 在 TS 与 Rust 各写一份，注释要求「两边同步」 |
| 笔记、双链、科研表格 | frontmatter、笔记追加、wiki 索引 / 解析 / 改名、`vault_search`；表格行操作（给 Agent 与 CLI，带版本比较） | Vault 文件监听 | 笔记与表格的 MCP 工具 | Plate 所见即所得编辑与 Markdown 往返，经 `plugin-fs` 直接写盘；表格网格直接改 `*.table.json`（与 core 同一格式两套实现） |
| 证据检索 | `evidence/`（CLI 与 MCP 用）、`context/`（每轮对话的来源授权与预算） | 无 | `evidence_search` / `evidence_read` | 无 |
| Agent 对话 | 生成本轮上下文计划与授权指纹 | ACP 宿主（2.8 万行）：拉起外部 Agent、权限询问、会话恢复、Agent 安装与版本检查；内置知乎 Agent 直连开放平台 | Agent 进程里的 `agentero` 带 `AGENTERO_CONTEXT_GRANT`，只放行 `evidence_read` / `evidence_search` / `paper_relations`，经文件信箱转交运行中的桌面进程执行 | 对话面板（`components/agent` 2.3 万 + `lib/agent` 1.2 万）、`@` 选来源、引用跳转 |
| MCP 本身 | `ops/` 清单生成工具列表与参数校验 | 设置、状态事件、ChatGPT 隧道；经 `McpHost` 补上任务队列、实时 wiki 索引、正文开关 | `agentero-mcp` 持有工具与监听；CLI `mcp serve` 支持 stdio / HTTP，无头时不进任务队列、默认不给正文 | 设置页 |
| LaTeX 写作 | 无 | `latexmk` 编译任务（日志流、取消）；LuaLaTeX 实时预览（`rtex`，Lua 脚本常驻引擎）；写作项目同步 | 无 | CodeMirror LaTeX 编辑器、TeX 与 PDF 同一面板、历史快照存应用数据目录 |
| 同步、远程、移动端 | 同步引擎：官方云 / S3 / WebDAV（内容寻址 blob + 不可变 manifest + CAS `HEAD`）、Git 另走整库工作树；凭证在 XDG `sync.json` | 自动同步调度与运行租约；SSH / SFTP 远程库（目录镜像、远端跑 Agent）；`bridge` 手机配对（WebSocket 中继，宿主持有身份与配对表） | `sync` | 同一套 React 与 Tauri 也打 iOS / Android 包（`components/mobile`），与桌面共用命令注册表；远程库的写入在前端按路径转给 SFTP |
| 发现（广场） | arXiv RSS、Cool Papers、PwC 等源，订阅存 `feeds.sqlite` | 推荐排序；广场站点代理（arXiv、PwC、ModelScope 各一个私有 URI scheme，让嵌入页与面板同源） | `feed` | 广场页 |

前端与宿主之间：321 处 `commands.*` 调用走 specta 生成的类型化 IPC，另有 25 个文件直接 `import @tauri-apps/plugin-fs` 读写 Vault，`isTauri()` 判断 388 处（11-18 是 507 处）。

### 10.6 双链笔记

core `features/markdown/wiki/`（约 9,700 行）管语法、索引、解析与改名，前端 `lib/wiki/` 与 Plate 编辑器管输入、渲染与跳转。

- **语法**：Obsidian 风格的 `[[目标|显示文字]]` 与 `![[目标]]` 嵌入，也认标准 Markdown 链接 `[文字](路径)`。锚点三类：标题（完整标题路径 `#外层#内层`）、块（`#^id`）、PDF 批注（`#@id`，糖写法 `NOTES@<id>`）。目标是 PDF、`PAPER.md` 或 TeX 时还可写 `#page=3`、`#figure=1`、`#table=2`、`#formula=3`、`#region=figure-1`、`#section=2.3`，由 `pdf/citation.rs` 按 `layout.json` 换算成页码与框；Agent 回答里的引用跳转用的是同一个解析器。
- **解析**：目标依次按精确路径 → 不分大小写的路径 → 路径后缀 → 文件名 → frontmatter `aliases` 查找；结果只有四种状态（已解析、缺失、歧义、锚点无效），注释写明不许退成「尽力跳转」。论文 `NOTES.md` 在导入时写入别名（论文 ID、短别名、标题），所以 `[[论文标题]]` 能链到论文；改标题时把新标题追加进别名，旧链接不断。前端序列化要去掉 mdast 自动加的 `\_` 转义，否则 `papers/10_1021…/NOTES` 会退成按文件名 `NOTES` 匹配，全库歧义（`wikilink-model.ts`）。
- **索引**：`WikiIndex` 是内存里的图（全部出边、目标 → 入链的反查表、每篇的标题与块锚点），可从 Markdown 全量重建。磁盘缓存在 Vault 外的 `~/.cache/agentero/wiki/<库路径 SHA-256>.sqlite`，只存每个文件的解析产物（锚点与链接出现的字节位置），按 size + mtime 指纹只重读改过的文件；链接指向谁在加载时对全量文档重算，所以无关文件的变化不会让缓存行失效。桌面进程持有实时索引，MCP 经 `McpHost` 借用，无头时临时建快照。
- **改名**：在应用里移动文件或目录走 `wiki_move`：按移动前的索引只改已解析链接的目标字节区间，连同 `::research-table` 的 `path` 属性，多文件原子写、失败回滚（`edit_txn.rs`）。在 Finder 里改名由文件监听发现，先出修复预览，`autoUpdateInternalLinks` 默认 `ask`。标题改名是单独的显式操作，普通保存不触发跨文件改写。`doctor` 生成坏链修复计划，Agent 给的修复建议也走同一条校验路径。
- **界面**：`[[` 触发补全（`completion.ts`，PDF 锚点另有 `pdf-anchor-completion.ts`），链接是 Plate 内联节点；嵌入用只读子渲染器显示，按目标文件路径订阅刷新；反向链接只在编辑器底栏列出（`editor-status-info.tsx`）。依赖里没有图可视化库，没找到关系图谱视图。§3.3 第 7 条记的 `#1169`（点双链重复建同名笔记、清空内容）已于 11-20 关闭。

- **双链拖出来的功能做到哪**（用户问，12-01）：正向与反向链接有，都不走数据库查询：反向是内存反查表的一次查找，正向是这篇的出边列表。每次有文件变化，先重读这几个文件，再在内存里把全部链接重新解析一遍（`apply_known_paths`），没建出来的页面一旦建好，指向它的链接下一轮就变成已解析；反查表按已解析的目标路径建，未建页面在表里查不到「谁链向我」。点不存在的链接会新建笔记，`#1169` 正是这里出的事：新建路径由链接文字 slug 化（`[[foo bar]]` → `notes/foo-bar.md`），解析器不把空格与 `-` 视为等价，建完仍解析不到，每次点击都重新创建、截断覆盖；这次写入又绕过了编辑器的自写登记，监听把它当外部修改，打开的笔记被原地重载成空白。没有未链接提及（源码与界面文案都搜不到）：这要对每个页面的标题和别名全库做文本匹配，并排除已链接的位置，在按空格切词、无索引的检索上做，中文标题既慢又不准。
- **内存索引的代价与循环风险**（用户问，12-01）：笔记类产品把链接图放内存是常规做法，问题不在这里。§10.7 实测 3,000 篇加 300 篇概念笔记、约 2.3 万条链接全量重建 0.46 s、CLI 峰值内存 77 MB（含约 15 MB 进程底数）；线性外推 3 万篇约 5 s、六七百 MB，属外推。真正的成本是每次文件变化都把全部链接重解析一遍，以及监听触发的重建风暴（`#276` 自动保存触发全量重建、`#842` 导入触发多轮全库重扫）。循环风险分三处：嵌入互相包含有防护（`lib/wiki/embed.ts` 按祖先链判环，最深 4 层）；链接解析只查表、不顺着链接走，不会循环；风险在「写盘 → 监听 → 处理 → 又写盘」的反馈环，防线只有按时间窗口认回声和各功能自己的标记，不是结构上的不变量，历史上出的是重建风暴而非死循环。另一类是任务状态机的重试循环：`#1059` 把 arXiv 源码包的 404 / 410 记成可重试，每次准备都重放同一个 404，正文解析一直被挡住，11-10 改成终态。CiteMine 没有监听库目录，检索索引由守护进程这一个写入者在事务里写，不存在文件事件引起的反馈环。

对 CiteMine 无可借用之处：我们不做笔记。

### 10.7 性能实测（2026-12-01）

用本机安装的 CLI 0.19.2，`XDG_*` 指向临时目录、不碰用户配置；合成库每篇 `PAPER.md` 约 52 KB（Zipf 分布的词，1% 的论文注入罕见词）、`NOTES.md` 约 0.9 KB（7 条双链），另有篇数 1/10 的概念笔记；catalog 行从一次真实的无头导入复制。取 3 次中位，文件刚写入、在页缓存里（首次列在括号里）。脚本在 `docs/reports/assets/2026-12-01-agentero-cli-perf/`，合成库测完已删。

| 库 | 全库搜索 | 链接检查（双链索引重建） |
| --- | --- | --- |
| 300 篇 | 0.09 s（首次 0.20 s） | 0.06 s，334 个文件 2,346 条链接，22 MB |
| 1,000 篇 | 0.20 s（0.42 s） | 0.15 s，37 MB |
| 3,000 篇 | 0.55–0.67 s（1.2 s） | 0.46 s，77 MB |
| 50 篇只有 PDF（8 页） | 2.54 s | — |

- **纯文本扫描是线性的**：约 0.18 ms / 篇（约 280 MB/s），常见词比罕见词只多 0.1 s（排序更多命中）。翻页不省事：`list_page` 每次都先算完全部命中再切片，每翻一页都是一次全库扫描。
- **没有正文的论文是性能悬崖**：每次搜索都现场抽 PDF 文字、不缓存，约 50 ms / 篇（8 页）。经无头 MCP / CLI 导入的论文都没有 `PAPER.md`（§10.3 第 3 层），按此外推 1,000 篇约 50 s 一次搜索。
- **双链索引**：CLI 的检查走只读重建、不用磁盘缓存（冷热一样），3,000 篇加 300 篇概念笔记 0.46 s；`PAPER.md` 不进双链索引。桌面端的增量缓存没测。
- **正文提取**：`paper extract` 对这篇 8 页 JACS 约 0.93 s（含 Tesseract），峰值内存约 365 MB；与 docext 热态 126 ms / 页（`docs/architecture.md`）同一量级，差别在质量（§9）。
- **副发现（正确性）**：路径写错的 `[[papers/zzz/NOTES]]` 被判为「歧义」而不是「缺失」，候选列出全部 300 篇的 `NOTES.md`：按文件名那一级时所有论文笔记同名。候选列表随库线性变长。
- **对照 CiteMine**：我们本地召回 1.3–1.6 s，只列证据 p50 15.6 s（含规划与重排 API，`docs/architecture.md`）。3,000 篇以内它比我们快，因为只数子串、不调模型；差距在质量：按空格切词、同一行全词出现才算命中、无语义召回、无重排。
- **没测**：桌面界面的卡顿（`#174`、`#777`、`#784` 记的多窗口与长笔记卡顿）、真实冷盘、大 PDF 阅读。
- **快从哪来**：GitHub 提交搜索「perf」共 153 条，前 100 条里 89 条是 `perf(...)` 前缀，按范围分：`pdf` 31、`editor` 11、`agent` 9、`workspace` 6，多是阅读器位图内存、渲染、编辑器热路径与界面重渲染。双链索引有 7–8 月的 5 条（磁盘缓存、stat 指纹、增量重建、哈希查找替代 O(E×D) 线性扫描、自动保存不再触发全量重建 `#276`），上面 0.46 s 的重建速度有这部分功劳。检索（`evidence`）0 条，代码里也没有 `perf` 计时点：搜索快是因为 Rust 逐文件数子串、数据量小，不是优化出来的；每次全扫、翻页重扫、PDF 不缓存都还在。

### 10.8 代码组织（用户觉得乱）

顶层不乱：按「能否脱离 Tauri 运行」分 core 与宿主，CLI 与 MCP 共用 core，一份清单生成两种接口，IPC 类型自动生成并有契约测试，几乎每个模块开头都有写明职责与边界的注释。约 48 万行（`src/`、`src-tauri/src`、`crates`、`cli/src`，Rust 文件含内联测试）主要来自范围：光 PDF 阅读器就有 8.3 万（`lib/pdf` 3.7 万 + `components/viewer` 4.6 万），这是第一原则 #0 的广度问题，不是组织问题。乱在接缝处：

- **同一领域按运行位置切成三四份**：翻译 core 4.3k / 宿主 0.3k / 前端逻辑 8.5k / 组件 8.7k；PDF core 9.7k / 宿主 1.1k / 前端 3.7 万 / 组件 4.6 万；论文 core 4.6 万 / 宿主 1.3 万 / 前端 1.6 万。改一个功能要跨四个目录、两种语言。
- **迁移的过渡层**：宿主里 53 处 `pub use agentero_core::` 再导出，9 个文件注释写明保留旧路径；云端正文引擎没迁完（§10.3）。对应我们禁止的 backward-compat shim 与第一原则 #3。
- **同一规则两份实现**：翻译 prompt、科研表格格式、frontmatter 在 TS 与 Rust 各一份；两套搜索，`vault_search` 跳过 `source/`、`evidence_search` 不跳过。
- **命名漂移与空框架**：正文引擎的凭证叫 `layout.providerConfigs`（注释称名字是历史原因）；`decision/` 1,900 行，注释写明目前没有宿主模块注册使用。
- **大文件**：1,924 个文件里 190 个超过 600 行、12 个超过 2,000 行，最大的是任务队列 `jobs/mod.rs` 3,783 行、`pdf-viewer.tsx` 3,442 行。

根因按第一原则 #14 追到第一个决策：重活先放进 WebView，后来要无头运行，再一块块往 core 搬，每搬一块留一层再导出和一份 TS 副本。领域逻辑落在第一个需要它的运行环境里，是第一原则 #4（按领域归属放置，不按第一个调用者）的反例；4.5 个月 4,100 多次提交、大量 AI 辅助的速度放大了这一点。

### 10.9 判断

不改变 §5、§6 的结论。Agentero 的结构是「本地文件夹 + 元数据 SQLite + 桌面壳 + 外接 Agent」，正文与检索是给 Agent 读文件的辅助层；CiteMine 是「守护进程 + 证据库（段落、FTS、向量）」，论文文件只是来源。数据本体不同，是 §3.3 各条差异的源头。11-18 记的问题修了两条（TeX 进了 evidence 检索、WebView 任务改为单窗口认领），其余未变：无索引、按空格切词、元数据两处落点、重活在前端。§10.5 还能看到同一规则在 TS 与 Rust 各写一份（翻译 prompt、科研表格格式、frontmatter 解析），是第一原则 #5 的反例：前端能直接写盘，Agent / CLI 又要走 core，同一份文件就有了两个写入者。

用户的经验判断（12-01）：全家桶很少做得好，大而全、处处缺一点、稳定性差，不如小而精；笔记软件几百款都学双链，做好 all in one 的只有 Notion。本节给这条经验一个结构上的解释：all in one 做得好，是因为「全」都是同一个原语上的不同视图（Notion 的块与数据库，同步与权限只做一次）；做不好，是因为「全」是几个各有数据格式和写入者的子系统拼在一起。Agentero 属于后者：阅读器、翻译、编辑器、表格、LaTeX、Agent 宿主各有格式，同一个文件夹有三类写入者（前端、core、外部工具），§10.1 的监听回声、§10.3 的迁移残留、§10.8 的双份实现都出在接缝上。对 CiteMine 的含义不是「永远不扩」，而是只沿同一个原语扩：论文段落、临床试验记录、监管与领域库记录都是带出处的证据对象，走同一条检索与引用链；需要新原语的（笔记、阅读页、LaTeX）照旧不做。

---

## 来源

- 仓库源码与文档：[`poco-ai/Agentero`](https://github.com/poco-ai/Agentero)（commit `c159bd2d`，核查路径：`AGENTS.md`、`docs/architecture.md`、`docs/backend/{search,academic-search-apis,paper-import,institution-proxy,connector,builtin-provider,mcp,context,citation-parsing,decision,agent}.md`、`docs/frontend/{pdf-layout-analysis,research-tables,writing}.md`、`docs/development/rfc-scholarly-data-resolution.md`、`crates/agentero-core/src/features/{markdown/search.rs,context/service.rs,paper/import/institution_proxy/*,paper/discovery/coolpapers.rs,paper/analyze/refs/citing.rs,paper/scholar_api/identifiers/fallback.rs}`、`src-tauri/src/features/jev/service.rs`、`templates/vault/.agents/skills/*`）
- Agentero Issues / PRs：`#417`、`#515`、`#625`、`#652`、`#677`、`#681`、`#685`、`#719`、`#774`、`#788`、`#793`、`#814`、`#848`、`#973`、`#1018`、`#1048`、`#1053`、`#1054`、`#1056`、`#1058`、`#1071`、`#1096`（ROADMAP）、`#1123`、`#1147`、`#1151`、`#1152`、`#1153`、`#1165`、`#1166`、`#1168`、`#1169`、`#1170`、`#1171`
- Cool Papers 线上与仓库：[`https://papers.cool`](https://papers.cool)（2026-11-18 内置浏览器实测首页、`/arxiv/search`、`/venue/search`、`/arxiv/2602.01203`、`/arxiv/2603.14337`）· [`bojone/papers.cool`](https://github.com/bojone/papers.cool)（`README.md` 及 Issues `#35`、`#75`、`#102`、`#104`、`#106`、`#108`）
- 官网宣传页：[`https://agentero.app`](https://agentero.app)（2026-11-23 内置浏览器通读，v0.18.1）
- 用户文档站：[`https://docs.agentero.app`](https://docs.agentero.app)（2026-11-23 通读首页、`usage/getting-started`、`usage/agents`、`usage/help`）
- 代码结构（§10）：`main` `30002d32`（2026-11-30）源码包，核查 `Cargo.toml`、`package.json`、`AGENTS.md`、`docs/usage/vault.md`、`crates/agentero-core/src/{ops,evidence,decision,context}`、`src-tauri/src/{features/agent,features/jobs,integration}`、`paper/import/institution_proxy/presets.json`；本机 0.19.2 测试库 `~/Documents/test` 的目录与 `catalog.sqlite` 表结构（副本只读）
- 本项目对照文档：`docs/research/2026-10-20-competitor-recheck.md`、`docs/research/2026-04-02-scholaraio-competitive-analysis.md`、`docs/research/2026-06-06-liteparse-evaluation.md`、`docs/plans/2026-04-24-browser-download-design.md`、`docs/plans/abandoned.md`
