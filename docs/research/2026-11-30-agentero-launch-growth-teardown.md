# Agentero 发布、宣传与 Star 增长拆解（Antigravity × GPT 联合复盘）

> 日期：2026-11-30
> 协作方式：Antigravity（GitHub API / Trendshift / Star History SVG / 浏览器子代理 / Edge 登录态 AppleScript 采集小红书、Linux.do、X）与本地 GPT（Codex `gpt-6.2-sol` xhigh 独立联网查证 + 源码与下载口径复核）双轨交叉验证
> 关联文档：产品与源码深度审计见 [`2026-11-18-agentero-coolpapers-competitor-scan.md`](./2026-11-18-agentero-coolpapers-competitor-scan.md)；CiteMine 开源与宣传页规划见 [`../plans/2026-11-23-open-source-release.md`](../plans/2026-11-23-open-source-release.md)、[`../plans/2026-11-25-landing-page-design-brief.md`](../plans/2026-11-25-landing-page-design-brief.md)

---

## 核心结论（先破除幻觉）

截至 `2026-11-30`，`poco-ai/Agentero` 累计 **2,982★ / 199 forks / 77 个正式 Release**（剔除 `.sig` / `.json` / `.sha256` 校验与更新元数据后，非元数据资产总下载 **46,750 次**，其中 Windows 占 66.9%）。

但还原精确时间轴后，会发现一个**反直觉的事实**：

1. **它并不是“一路飞涨”，而是“慢熬 4 个月到 1,070★，随后 9 天核爆 +1,408★（占总量 47.2%）”**：
   - `07-07` 至 `11-04`（近 4 个月）：累计仅约 1,070★；尤其在 10 月完整 35 天（`10-01`–`11-04`），即便已拿了杭州 GOAI 大赛奖项、发了 9 个稳定版、上了 GOSIM 深圳展位，**日均 Star 也只有 6.7 个**（`11-01`–`04` 每天仅 `+4/+2/+4/+3`）。
   - `11-05` 至 `11-13`（9 天）：单波暴涨 **+1,408★**（峰值 `11-06` 单日 **+470★ / +24 forks**、`11-09` 次峰 **+189★**），并把此后日均基线永久抬升了 **4.6 倍**（`11-14`–`29` 日均 **30.6★**）。
2. **引爆 11 月核爆的不是某一个孤立动作，而是“超级生态官方背书 × 社区养成系回访 × 榜单飞轮”的三级火箭**：
   - **第一级（11-05 22:33–23:29 CST）**：坐拥 **28.9 万★ / 154 万 DAU** 的 DeepSeek Harness（`dsh`）团队在官方公众号点名推荐仅 **4 款社区精选插件**，其中科研场景唯一代表即 `Phil-Fan` 的 `agentero-dsh`；当晚 `PhilFan` 与队友 `ffy` 立刻双号发小红书接力，X 上中文 AI KOL（`@realchendahuang` 4.7 万浏览）跟进扩散。
   - **第二级（11-06 17:19–22:09 CST，全天 +470★）**：联合创始人 `qychen` 精准回到最早种子的 **Linux DO** 发回访爆帖《从 L 站出发，拿了 30 万奖金，还被 DeepSeek 官方推荐了！回来给佬友们交个作业》（**21.8k 浏览、3.7k 总赞 / 主楼 2,727 赞、505 回复**），明牌双次求 Star；独立快照显示发帖前 1 小时 **1,169★** → 次日早 08:04 飙至 **1,591★**。当晚 22:04/22:09 DeepSeek 官方又在 B 站专栏（41.8 万计数）与微博（15 万+阅读）双端同题放大。
   - **第三级（11-08–09，次峰 +189★）**：首波冲星把仓库送上 **Trendshift TypeScript #8（11-06）** 与 **GitHub Trending TypeScript #13（11-08 20:11）**；2 小时后 `@DeepSeekHarness` 英文官方 X 长文再次点名（23 万 → 69 万浏览），叠加小红书野生千赞帖（`平躺の仙人` 11-07 **1,296 赞**、`智猩猩` 11-09 **257 赞**）、X 独立测评与掘金/知乎教程，将势能锁定为持续长尾。
3. **同时证伪三个常见误判**：
   - ❌ **不是靠阮一峰《科技爱好者周刊》**：`08-27` 自荐 Issue `#11376` 仅 1 赞 0 评，核查 `#407`–`#421` 全期 **0 刊载**。
   - ❌ **不是靠海外英文社区冷启**：Hacker News = 0、Product Hunt = 0，Reddit 仅后期 1 条 12 赞转载贴；这是一场 **95% 由中文开发者与科研生态驱动**的增长。
   - ❌ **不是靠 B 站官号或 V2EX**：B 站官号 `狗头读论文` 仅 94 粉 / 391 播放；`11-26` V2EX 自荐帖仅 384 浏览 0 回复。

---

## 一、精确发展脉络与 Star 拐点归因

### 1.1 五阶段增长全景

| 阶段 | 时间窗口 | Star 区间（日均） | 核心外部事件与团队动作 | 关键转化证据 |
|---|---|---|---|---|
| **0. 潜行与改名** | `07-07` – `07-24` | `0 → ~11` | `07-07` 建仓原名 **Motif**；`07-14` `philfan.cn` 发初心文；`07-16` 改名 **Agentero**；`07-19` 发 `v0.1.0`；`07-20` 上 Homebrew tap + README 截图 | `07-16` 命名锚定 Zotero 降低认知门槛 |
| **1. 种子社区内测** | `07-25` – `09-17` | `~11 → ~549` (~10★/天) | `07-29/30` Linux DO 首发帖《科研佬看过来，搓了一个狗头论文阅读器，Agent时代的Zotero》（`#2676732`）；README 致谢 Linux DO 与魔搭；`08-11` 加英文 README + 顶部 `Give me a star` 大图；`08-13`（dsh 建仓当日）桌面端首日接入 dsh；`08-24` Linux DO 资源站置顶（226 赞）；`08-27` 同日多投小众软件（登发现榜 #6）、阮刊、独立开发者清单；`08-30` 小红书主号发帖（158 赞） | `#2676732` 累计 **9.6k 浏览 / 583 赞 / 477 回复 / 1,240 次 GitHub 外链点击**；9 月采访披露已达 **1,000+ MAU、2 个满员微信群** |
| **2. 赛事官媒首波放大** | `09-18` – `09-29` | `~549 → ~847`（`09-18`–`26` **+204★**） | `09-19` 杭州《都市快报·九千光年》整版专访（直给官网下载）；`09-21` InfoQ 专题；`09-22`–`23` 杭州 **GOAI 世界人工智能开源大赛**总决赛获二等奖（**30 万元奖金**），杭州日报/新浪/网易/杭州共青团转载；`09-22` 加 AtomGit/GitCode 镜像；`09-29` 重写 README 为“人机上下文断点”叙事 | Trendshift 记 `09-20` (+46)、`21` (+32)、`23` (+33)、`24` (+32)；`v0.11.2` 单版有效下载跳至 **1,091**（含校验 1,161） |
| **3. 10 月平缓蓄势** | `10-01` – `11-04` | `~847 → ~1,070` (**6.7★/天**) | 发 9 个稳定版；`10-16` 参加 GOSIM 深圳 Spotlight #16；`10-20` 破千星发小红书庆祝；`10-27` 起每版自动同步 `microsoft/winget-pkgs`；**`10-30` 抢跑建仓 `agentero-dsh-plugin`**；`11-03` 写入主仓快速开始并给主仓贴 `dsh-plugin` Topic；`11-04` 发 `v0.15.0` | 高频发版与线下展位并未打破 6.7★/天瓶颈，真正改写斜率的是 **10-30 提前押中 dsh 插件生态** |
| **4. 超级核爆期** | `11-05` – `11-13` | `~1,070 → ~2,445` (**+1,408★ / 9 天**) | `11-05` README 紧急挂微信群二维码；当晚 DeepSeek 官方公众号点名 4 款插件（含 `agentero-dsh`）；`11-06` 17:19 Linux DO 3.7k 赞回访帖 + 22:04 B 站/微博官号同题发文 + 开放原子大赛决赛名单；`11-08` 登 **GitHub Trending TypeScript #13** + `@DeepSeekHarness` 英文官推；`11-09` 挂 Trendshift 徽章 + X/小红书/知乎/掘金二次发酵 | `11-05` +38 → **`11-06` +470** → `11-07` +269 → `11-08` +144 → **`11-09` +189** → `11-10` +117 → `11-11~13` +65/+65/+51；`v0.15.0` 有效下载跳至 **2,478** |
| **5. 爆后高位长尾** | `11-14` – `11-30` | `~2,445 → 2,982` (**30.6★/天**) | `11-16` X 独立推荐（`@fhwofjow51260` 5.5k 浏览/40 赞）+ Reddit（12 赞）→ `11-17` +49★；`11-18` Tech 星球/36 氪深度专访 `Phil-Fan` + 站长之家/新浪财经转载 → `11-19` +42★；`11-22`–`24` X 连续推荐（`@geekbb`、`@dapeng667`、`@shenxiankk` 38 赞）+ `v0.18.0` / `dsh-plugin v0.2.0` + GOAI 第二批奖金公示 → `11-23` +55★、`11-25` +43★；`11-26` V2EX 补发帖（384 浏览 0 回复） | `agentero-dsh` + `@poco-ai/agentero-dsh` 首月 npm 合计下载 **12,831 次**；微信群从 2 个扩至 **6 个**；小红书出现非 CS 野生用户（11-29 医学论文用户） |

### 1.2 小红书隐蔽战线实测清单（Edge 登录态一手采集，补全公网搜索盲区）

全网搜索引擎对小红书几乎零索引，但 Edge 实测检索 `Agentero` 暴露了团队从 8 月起持续经营的完整矩阵与 11 月的野生爆款：

| 日期 | 账号 | 类型 | 标题 | 点赞 | 作用 |
|---|---|---|---|---|---|
| `08-17` | `狗头读论文` | 团队官号 | Agentero支持苏神网站Cool Paper了！ | 8 | 借势 Cool Papers |
| `08-30` | `PhilFan` | 主创本人 | 搓了一个Agent友好的文献阅读器Agentero！ | **158** | 早期直客冷启 |
| `09-01` / `09-14` | `PhilFan` | 主创本人 | Agentero实机演示1 —— 文献管理 / 双栏翻译 | 9 / 9 | 持续切片演示 |
| `09-04` / `10-20` | `PhilFan` / `炼丹与摸鱼齐飞` | 团队成员 | Agentero 400star啦！ / 1000 🌟啦 | 7 / 1 | 里程碑节点仪式感 |
| `09-21` | `九千光年` | 都市快报号 | 浙大三位博士做了个Agent打通读论文全流程 | 14 | GOAI 赛事报道同步 |
| **`11-05`** | `PhilFan` + `ffy` | **双主创齐发** | `Agentero x DSH：被官方报道啦` / `agentero 插件被 dsh 官方推荐了` | **334 + 54** | **官宣当晚多号同步承接** |
| `11-06` | `船长` | 科技博主 | 🔥DSH 桌面端 + 4 个官方推荐神级插件｜三 | 55 | 二次盘点 |
| **`11-07`** | `平躺の仙人` | **野生爆款** | **DeepSeek Harness官方推荐的四个插件** | **1,296** | **小红书最高单帖爆点** |
| `11-09` | `智猩猩` / `Agent碎碎念` | 科技媒体/博主 | DeepSeek Harness官方点名插件，来抄作业！/ 这4款值得收藏 | **257 / 61** | 周一二次放大 |
| `11-23` / `11-29` | `一起追🌟人` / `多巴胺科研狗` | 野生科研用户 | `2.8k+🌟Agentero` / `用DSH+Agentero读英文医学论文` | 7 / 7 | 破圈至医学等非 CS 学科 |

---

## 二、拆解 Agentero 的六层推广打法体系

### 1. 团队先发肌理：不是第一次做爆款
Poco-AI 早在 Agentero 之前就已经跑通了完整的“校园实用工具 → 开源热点借势 → Linux DO 首发”运营链路：
- `Phil-Fan`（浙大控制学院博士生）坚持 *Learn in Public*，此前做过 5,000+ 浙大人用的 `ZJU-Charger`、`awesome-zju-tools`（220★），并参与 1K★ 的 `AutoGLM-GUI`；
- 组织前置仓 `poco-claw`（`2026-01-08` 建仓，借势 OpenClaw 定位“更美观易用的替代品”，**1,356★**）与 `TokenArena`（`03-24`，`qychen` 在 Linux DO 首发获 126 赞，**130★**）已经帮团队练熟了截图包装、社区互动与跨平台宣发。

### 2. 命名与一句话心智锚点
- **战略改名**：建仓 9 天即从毫无辨识度的 `Motif` 改为 `Agentero`（`Agent + Zotero`），省掉 80% 的品类教育成本。
- **反对手叙事 + 尊重老工具**：先给传统流派贴标签（“论文在 Zotero、笔记在 Obsidian、对话在网页、写作在 Overleaf —— 上下文碎裂”），再明确表态“**并非要取代 Zotero**，兼容导入、Connector 与 BibTeX”，既切中痛点又消解了老用户的迁移抵触。
- **文案持续去行话化**：对比 `09-29` 与 `11-20` 两版 README，主标题从偏技术黑话的“为人与 Agent 协作而生的一站式科研工作台 / 为模型提供纯净的结构化上下文”，被主动改写成大白话“**用来找论文、做笔记和跟 Agent 一起读文献的科研工作台**”。

### 3. “核心主阵地养成系”而非“全网撒网广告”
Agentero 同样试过全网撒网（阮一峰周刊、小众软件、B 站、V2EX），结果绝大多数零水花；真正打出爆发的，是在 **Linux DO 一个高浓度社区做“养成系长线运营”**：
- **遵循社区潜规则**：Linux DO 开源推广区要求项目在 README 反向链接认可社区，团队早在 `07-30` 就把致谢写进 README，合规拿满信任分；
- **把早期吐槽变成集体荣誉感**：7 月原帖（`#2676732`）连续维护近 4 个月（477 楼），11 月 6 日带着 **30 万奖金 + 报纸截图 + 舞台照 + DeepSeek 官推截图** 回来“交作业”，配合一句自嘲“**穷老博这辈子没见过这么多钱**”，把一次硬广转化成了“社区共同养大好项目”的庆功帖，直接换来 **3.7k 总赞、21.8k 浏览、一夜 +422★**。

### 4. 三层生态借势（从“引流内容”到“超级宿主分发”）
- **入库体验借势（留存层）**：内置 Cool Papers、魔搭社区论文、arXiv Daily、Zotero 迁移，让新用户装完打开就有东西点，不会面对空库发呆。
- **杭州本土开源赛事与镜像借势（背书层）**：扎根杭州/浙大主场，连续吃满 **GOAI（魔搭/阿里云/之江实验室）30 万二等奖** + **都市快报/杭州日报官媒** + **GOSIM 深圳** + **开放原子大赛决赛 & AtomGit/GitCode 镜像**（12.95K 浏览），为后续进社区讲故事攒足了硬核筹码。
- **超级宿主提前押注 + 双向漏斗（引爆层）**：
  - `deepseek-ai/deepseek-harness` `08-13` 建仓，Agentero **当天就接入 dsh**，10 月底又抢在生态初期做出科研场景几乎唯一的完整 UI+本地库插件 `agentero-dsh` —— 这才拿到 11 月 5 日官方 4 选 1 的黄金推荐位；
  - **强回流设计**：`agentero-dsh` 运行时直接下载 `poco-ai/Agentero` Release 里的 CLI、共用本地 Vault、README 显眼导流主仓桌面端；团队甚至把 `dsh-plugin` Topic 直接挂到主仓上，吃掉了第三方 DSH 插件聚合站的首页流量（但也因“通用产品蹭 Topic”被独立审榜员 `bruc3van/awesome-dsh-plugin-pro` 剔除）。

### 5. 漏斗转化与高频迭代接住流量
- **中文默认 README + 显性 Star CTA**：默认 `README.md` 始终是中文，首屏即挂满屏 Hero 图 + 480px `Give me a star` 引导图；上榜次日（`11-09`）立刻把 Trendshift 徽章贴到首屏；`11-05` 爆发前夜立刻把 7 天刷新的微信群二维码补进 README（最终沉淀 **6 个微信群**）。
- **下载零摩擦**：全平台安装包 + Homebrew tap + `winget-pkgs` 每版自动发布 + AtomGit 镜像；77 个高密度 Release（约每 1.9 天 1 版）虽然自己制造不了流量（10 月日均仍仅 6.7★），但一旦大流量进来，用户提的 Bug 24–48 小时内就发版修好，**极大提高了星标和群聊留存**。

---

## 三、冷静审视：Star 为什么涨得快，有多少结构性红利与“剪刀差”？

1. **视觉广度 vs 检索深度的“剪刀差”依然存在**：
   - 核对最新 `v0.19.2` 的 `crates/agentero-core/src/features/markdown/search.rs`，其全库搜索仍为 `fs::read_dir` 无索引扫盘、空白分词（对连写中文整句失效）、硬编码跳过 arXiv TeX `source/` 目录；本地默认仍是无原生表格重建的 `liteparse`。
   - **为什么不妨碍 Star 暴涨？** 因为 **Star 买单的是“30 秒看得懂的愿景和第一眼 Demo 爽感”**（分屏 PDF + 划词翻译 + 双链笔记 + LaTeX + 接 Claude Code/DSH），而**跨百篇论文精准召回段落/表格证据、防幻觉溯源、机构付费全文反爬**这类硬核工程，只有在深度科研使用第 2 周才会暴露差距。
2. **CS/AI 研究者的渠道重合红利**：
   - arXiv + LaTeX + Claude Code / Codex / DSH + Zotero 的演示语境，精准命中 GitHub 活跃度最高、最习惯随手点 Star 且最爱在 X / Linux DO 转发的 CS/AI 研究生群体（虽然 9 月/11 月采访和 11-29 小红书已出现生物、建筑、文科与医学用户，但冷启和爆破 90% 靠 CS 圈完成）。
3. **数据口径防误判**：
   - 未发现买星/刷星证据（`11-06` 同步 +24 forks，Linux DO 评论区与 GitHub Issues 有大量真实报错和试用反馈）；
   - 但 Release 资产下载量需严格去噪：剔除 `.json`（34,406 次，含自动更新检测）、`.sha256`（10,824 次）、`.sig`（1,571 次）后，46,750 次非元数据下载中仍混有自动更新包、CLI 侧车与重复下载，**适合观察各版本之间的相对放量（如 `v0.11.2` 1,091 → `v0.15.0` 2,478），不能等同于独立装机用户数**。

---

## 四、给 CiteMine 开源发布与推广的实操建议

结合 CiteMine 已确定的路线（桌面版发布同步 AGPL-3.0 开源、专注药学/生医跨源证据检索与 Deep Research、不做阅读器/翻译壳），提炼**三张清单**：

### 1. 直接借用（高 ROI、完全契合原则）
- **首屏先立“一句对立观点 + 一个可点开核对的真样例”**：不用泛化的“AI 科研工作台”，直击 Agentero 乃至商业竞品都做不到的真痛点——如**「跨论文查证据，点开就能核对原文段落、表格与临床/监管库」**。首页和 README 首屏用已复核的真实 PROTAC 快搜与 Deep Research 成品（标明耗时、花费、版本与可点击原文跳转）替代空洞功能列表。
- **把“首装 3 分钟跑通第一条可核对证据”当作发布前置红线**：Agentero Windows 占了 67% 下载量，说明科研群体 Windows 占比极高。CiteMine 必须按首装报告完成**干净真机 x64 Windows** 从下载 → 配置 SiliconFlow Key → 首次本地提取与快搜的全链路实测，并把文档首页第一篇做成具体可验收任务（给现成试用问题和成功画面）。
- **README 中文/英文入口与显性 CTA + 反馈闭环**：README 放清晰的 Star 引导与用户群/Issue 入口；优先在 **1–2 个高浓度社区（如 Linux DO + 药学/生医科研群或小红书）** 做“持续反馈 → 带着修复与新样例回来交作业”的养成系迭代，而不是一次性发完广告就消失。

### 2. 改造后使用（适配药学/生医研究者，不盲从 CS 路径）
- **双轨渠道分众展示（不要指望药学生去 GitHub 找你）**：
  - **药学/生医科研圈（小红书、微信公众号、B 站、实验室组会/学术群）**：不讲架构和 MCP，直接演**一次具体查证**（例如：同一药物在论文 Results 表格里的 IC50/不良反应 + ClinicalTrials.gov 临床进展 + FDA 说明书/FAERS 安全信号如何在一份报告里交叉核对并一键回跳原文），落地页直指 **官网 `citemine` 样例与安装包下载**，不强求注册 GitHub；
  - **极客与工具党（Linux DO、GitHub、Zotero 社区、X 中文 AI 圈）**：讲本地无头守护进程、浏览器扩展安全复用机构订阅（对比 WebVPN 踩坑）、自研离线表格解析 `@citemine/docext`、以及 **MCP Server** 接入 Claude Code / Codex / Agentero。
- **借生态但不造重壳：用“MCP 互补叙事”蹭大宿主与工作台流量**：
  - Agentero / Claude Code / Codex / DeepSeek Harness 的用户恰恰缺一个**真能做跨百篇 PDF 全文段落 + 表格 + 临床/监管库检索**的底层引擎；CiteMine 可以直接做一个 60 秒真实演示——“在 Claude Code / DSH / Agentero 里挂上 CiteMine MCP，让 Agent 查证原文表格和 FDA 数据”，天然把它们变成上游流量入口，而不是去和它们拼工作台外壳。
- **追踪“真完成任务”而非只盯 Star**：在早期重点看「成功安装 → 跑通首个问题 → 点开原文核对 → 一周内用自己的课题再查」的闭环率；公开赛事（如杭州 GOAI / 开放原子等）若恰逢发布窗口可顺手报名换取官媒背书，但不为参赛改路线图。

### 3. 坚决不抄（会破坏护城河或透支信任）
- **绝不用“功能摊大饼”换 Demo 好看**：不跟风做 PDF 阅读器、全文翻译、双链笔记、LaTeX IDE 或论文 Feed（Agentero 4,100+ commits 证明这些外壳会吞噬全部带宽，导致核心检索荒废）。
- **绝不用蹭 Topic 或夸大标签透支口碑**：不贴名不副实的 GitHub Topic，不写“覆盖全部付费全文 / 全程离线 / 自动写完综述”这类遮蔽前提的口号；每一项宣传都对应已实测边界，保留学术工具最稀缺的**高信任感**。
- **绝不把高频发版或冲榜本身当目标**：10 月数据证明高频发版本身不产生爆发，真正决定留存和口碑的是**第一批真实药学/生医用户在自己的真实课题上用一次就回不去**。

---

## 来源索引

- **GitHub 与下载/版本一手数据**：[`poco-ai/Agentero`](https://github.com/poco-ai/Agentero)（含 `README.md` 53 次提交历史、77 个 Release 资产计数、[`v0.19.2` `search.rs`](https://github.com/poco-ai/Agentero/blob/v0.19.2/crates/agentero-core/src/features/markdown/search.rs)）、[`poco-ai/agentero-dsh-plugin`](https://github.com/poco-ai/agentero-dsh-plugin)、[`poco-ai/poco-claw`](https://github.com/poco-ai/poco-claw)、[`deepseek-ai/deepseek-harness`](https://github.com/deepseek-ai/deepseek-harness)、npm 下载统计（`agentero-dsh` / `@poco-ai/agentero-dsh`）、[`bruc3van/awesome-dsh-plugin-pro` 2026-11-03 审榜记录](https://github.com/bruc3van/awesome-dsh-plugin-pro/blob/main/data/review/2026-11-03.md)、[`ruanyf/weekly#11376`](https://github.com/ruanyf/weekly/issues/11376)
- **趋势与榜单档案**：[Trendshift `#119836`](https://trendshift.io/repositories/119836)（`2026-10-01`–`11-30` 逐日数据与日榜记录）、[Star History SVG](https://www.star-history.com/?type=date&repos=poco-ai%2Fagentero)、[Trendoday](https://trendoday.com/github/repo/poco-ai/agentero)
- **关键社区与媒体原帖**：
  - Linux DO 首发帖（`07-30`）：[`linux.do/t/topic/2676732`](https://linux.do/t/topic/2676732)；11 月回访爆帖（`11-06`）：[`linux.do/t/topic/3132773`](https://linux.do/t/topic/3132773)
  - 赛事与官媒：《都市快报》（`09-19`）[`mdaily.hangzhou.com.cn`](https://mdaily.hangzhou.com.cn/dskb/2026/09/19/article_detail_2_20260919B011.html)、InfoQ（`09-21`）[`infoq.cn`](https://www.infoq.cn/article/te2qjg2J6Ausgc6vAeNy)、GOAI 颁奖与第二批奖金公示 [`goaihz.com`](https://www.goaihz.com/news/zongjuesaibanjiang)、GOSIM 深圳 [`spotlight.gosim.org/zh/`](https://spotlight.gosim.org/zh/)、开放原子大赛（`11-06`）[`oschina.net/news/503457`](https://www.oschina.net/news/503457)
  - DeepSeek 官方推荐与二次扩散：公众号原文（`11-05`）[`mp.weixin.qq.com/s/xqyrRaiBpIcf0jeJzP7W0g`](https://mp.weixin.qq.com/s/xqyrRaiBpIcf0jeJzP7W0g) / [同花顺转载](https://news.10jqka.com.cn/20261105/c681523749.shtml)、B 站专栏（`11-06`）[`cv53793248`](https://www.bilibili.com/read/cv53793248)、微博长文（`11-06`）[`weibo.com`](https://www.weibo.com/ttarticle/p/show?id=2309405362378673094696)、X 英文官推（`11-08`）[`@DeepSeekHarness`](https://x.com/DeepSeekHarness/status/2119431663642153128)、Tech 星球 / 36 氪专访（`11-18`）[`36kr.com/p/4074678604371081`](https://www.36kr.com/p/4074678604371081)、V2EX（`11-26`）[`v2ex.com/t/1260064`](https://www.v2ex.com/t/1260064)
  - 小红书一手采集（Edge 登录态，`2026-11-30`）：`PhilFan`（`08-30`、`11-05` 等）、`ffy`（`11-05`）、`平躺の仙人`（`11-07`，1,296 赞）、`智猩猩`（`11-09`，257 赞）、`多巴胺科研狗`（`11-29`）
