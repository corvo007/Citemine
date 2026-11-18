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
4. **本地 PDF 正文提取默认是 `liteparse`（无原生表格结构）**：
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

### 3.3 工程方法论反例（胖前端死锁、弱类型边界与 Agent 自写单测陷阱）

深度走读 Agentero 源码还印证了 CiteMine 三条底层工程纪律的必要性：

1. **胖前端改桌面再抽无头的「双头怪」死锁（对照 MioSub 教训 & `#1123`）**：
   - 前端 `src/` 散布 **507 处 `isTauri()`**、直接调 `@tauri-apps/plugin-fs` 读写磁盘；明明 Rust 侧为 `liteparse` 已随包分发原生 `libpdfium`，却图省事直接接入网页端 `@embedpdf/ai` 在浏览器 `onnxruntime-web` WASM 里跑 `PP-DocLayoutV3`（慢到每次启动弹窗警告用户），并把文字层抽取与 21 条联图合并规则全锁死在前端 `src/lib/pdf/layout/`。结果无头服务器 CLI / MCP 完全无法生成 `layout.json`（`#1123`），iOS/Android 解析 PDF 甚至必须配对一台开机的桌面电脑（`paper-import.md` L179）；Rust 写缓存还因怕触发前端目录 watcher 误报而不敢用 `tmp+rename` 原子写（`citing.rs:236`）。反证 CiteMine「Day 1 独立无头守护进程 + 纯视图瘦前端」架构的价值。
2. **用 Rust 却弃守系统边界：371 处裸 `serde_json::Value` + 零解析库手切 XML/YAML（违反第一原则 #13）**：
   - `agentero-core/Cargo.toml` 未引任何 XML / HTML / YAML 甚至 `regex` 库（`roxmltree` 被锁在 `cfg(windows)` 仅读一次应用清单）；外部 JSON 统一反序列化为裸 `serde_json::Value` 手掏字段，XML/HTML/frontmatter 全靠 `str::split` / `find` 硬切，同仓衍生出 **4 套互不相通的手搓 YAML frontmatter 行扫描器**（`markdown/frontmatter.rs`），还曾因字节切片劈断中文 UTF-8 触发 Rust 线程 `panic`（`coolpapers.rs:559`）。
3. **Agent 自写单测的「同义反复」与「焊死 Bug」（验证 CiteMine「后端不写单测，以边界 Schema + 真实 E2E 为准」）**：
   - **真 Bug 被假单测掩盖**：`scholar_api/sources/pubmed.rs:123` 用 `xml.split("<Author>")` 提取作者，但 NCBI PubMed `efetch` DTD 真实返回恒为 `<Author ValidYN="Y">`，导致**线上真实 PubMed 论文作者 100% 丢失为空数组 `[]`**；而同文件 `L376` 的单测由写同一段代码的 Agent 自造了不含 `ValidYN="Y"` 的假 XML `<Author>` 绿灯通过，从未跑过一次真实 API。
   - **把 Bug 焊成契约 + 双倍烧 Token**：`markdown/frontmatter.rs:57` 单测 `keeps_bom_in_frontmatter` 发现旧代码切片偏移算错导致 UTF-8 BOM 被重复拼接两次，Agent 不敢修反而写单测断言「BOM 必须翻倍」以“防止漂移”；其 `AGENTS.md` L28 甚至规定「先写单测跑通、提交前再把新增单测删掉」，白烧双倍 Token 却挡不住一次真实 `curl` 就能暴露的线上故障。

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

## 来源

- 仓库源码与文档：[`poco-ai/Agentero`](https://github.com/poco-ai/Agentero)（commit `c159bd2d`，核查路径：`AGENTS.md`、`docs/architecture.md`、`docs/backend/{search,academic-search-apis,paper-import,institution-proxy,connector,builtin-provider,mcp,context,citation-parsing,decision,agent}.md`、`docs/frontend/{pdf-layout-analysis,research-tables,writing}.md`、`docs/development/rfc-scholarly-data-resolution.md`、`crates/agentero-core/src/features/{markdown/search.rs,context/service.rs,paper/import/institution_proxy/*,paper/discovery/coolpapers.rs,paper/analyze/refs/citing.rs,paper/scholar_api/identifiers/fallback.rs}`、`src-tauri/src/features/jev/service.rs`、`templates/vault/.agents/skills/*`）
- Agentero Issues / PRs：`#515`、`#652`、`#677`、`#685`、`#774`、`#793`、`#814`、`#848`、`#973`、`#1053`、`#1056`、`#1071`、`#1096`（ROADMAP）、`#1147`
- Cool Papers 线上与仓库：[`https://papers.cool`](https://papers.cool)（2026-11-18 内置浏览器实测首页、`/arxiv/search`、`/venue/search`、`/arxiv/2602.01203`、`/arxiv/2603.14337`）· [`bojone/papers.cool`](https://github.com/bojone/papers.cool)（`README.md` 及 Issues `#35`、`#75`、`#102`、`#104`、`#106`、`#108`）
- 本项目对照文档：`docs/research/2026-10-20-competitor-recheck.md`、`docs/research/2026-04-02-scholaraio-competitive-analysis.md`、`docs/research/2026-06-06-liteparse-evaluation.md`、`docs/plans/2026-04-24-browser-download-design.md`、`docs/plans/abandoned.md`
