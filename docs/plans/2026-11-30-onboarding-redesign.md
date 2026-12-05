# 新手引导重设计（参考 Agentero）

状态：11-30 记入待办，未排期、未设计。用户看了 Agentero 的首次启动引导，认为值得学，要求先记下、之后再设计。本文只记参考材料、现状对照与初步判断，不是设计方案。

## 为什么

- **现在的引导只有一步**：`frontend/src/Pages/OnboardingPage.tsx` 只问「SiliconFlow 一键 / 自定义 Provider」，填 key、验证、保存，进主界面就结束。之后新用户面对空库，不知道在线搜索、浏览器连接器、本地提取和 Zotero 导入。
- **首装实测里的问题多数在第一次使用时才暴露**：key 填错、Semantic Scholar 429、网络不通（`docs/reports/2026-11-22-desktop-first-install-oobe.md`）。key 校验已经挪进引导，网络与数据源还没有。
- **竞品复查已提过入门路径**：定一条「第一次搜到带出处的证据」的最短路径，写明前提（`docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §8.2）。

## Agentero 的引导（0.19.x，macOS，用户 11-30 截图）

截图在 `docs/reports/assets/2026-11-30-agentero-onboarding/`。

| 步 | 截图 | 内容 |
|---|---|---|
| 1 欢迎 | `1-welcome.webp` | 图标 + 一句话讲清这里做什么，「接下来几步，帮你把工作台调成顺手的样子」，只有「开始配置」一个按钮 |
| 2 主题色 | `2-theme.webp` | 二十多款主题的迷你界面预览，右上角跟随系统 / 浅色 / 深色；写明「之后随时可以在设置里改」 |
| 3 网络访问 | `3-network.webp` | 代理地址 + 开关 + 「探测」；下方逐站连通性（百度、谷歌、谷歌学术、GitHub、arXiv、Semantic Scholar…）带延迟，汇总「0 个问题」 |
| 4 AI 助手 | `4-agent.webp` | 扫描本机已装的 CLI agent（Claude、Codex、Antigravity 等十几个），已装亮绿点、未装给下载图标，「默认」角标，可「重新扫描」；「不用额外申请 API，选中一个就能用」 |
| 5 翻译 | `5-translation.webp` | 内置免费翻译（推荐）/ 自己的 DeepL 等 API |
| 6 公式与图表解析 | `6-layout-parsing.webp` | 云端（推荐：Paddle、MinerU 或兼容 OpenAI 的 key）/ 本地免费模型（离线可用，但占性能、慢）；底部说明自建 MinerU 走哪个设置项。截图里「下一步」是灰的，看起来要先选一项 |
| 7 文献库 | `7-vault.webp` | 新建 Vault：说明它就是本机的普通文件夹，创建后可选从 Zotero 导入；「完成设置」 |
| 引导后 | `8-tour-main.webp` | 主界面气泡导览「文献库与 Vault」1/8，指向侧栏，可上一步 / 下一步 / 关闭；新库里预置三篇说明笔记（论文导入与管理、Agent 与 Skill、Markdown），Agent 面板给四个建议提问 |
| 首次进阅读页 | `9-tour-reader.webp` | 该页自己的导览「阅读论文」1/7 |

## 值得学的做法

1. **每步只做一个决定**：推荐项预选并标「推荐」/「默认」，写明之后能在设置里改；进度点 + 上一步。
2. **先探测用户已有的，再让用户选**：本机已装的 agent、代理、各站连通性。与第一原则 #17（优先用用户已有条件）一致。
3. **网络问题在引导里暴露**：代理 + 逐站探测，不等第一次搜索失败。
4. **本地 / 云端二选一时把代价写在卡片上**：离线可用 vs 占性能、慢。
5. **引导结束不是空界面**：预置说明内容、建议提问、按区域的气泡导览（首次进入该页才出现，可跳过、可回退）。

## 对到 CiteMine（初判，设计时重议）

| 环节 | CiteMine 现状 | 初判 |
|---|---|---|
| 欢迎页 | 没有，直接进「配置研究引擎」 | 可加，成本低 |
| 模型与 key | 已有：SiliconFlow 一键（国内版 / 国际版）或自定义，保存前验证 key | 保留，是唯一必选的一步 |
| 网络与连通性 | 后端已有 `POST /api/settings/healthcheck`（LLM、Embedding、Reranker、各搜索源，带耗时），引导页没用；没有全局代理设置项，只有 Semantic Scholar Internal 的 `proxyUrl` | 值得做：国内用户访问 PubMed、S2、Hugging Face 不通是常见情况。要不要加全局代理另议 |
| 正文提取（本地 / 云端） | 默认本地 docext；云端有 MinerU、PaddleOCR、GLM-OCR | 候选。与「引导时后台下载版面等模型」放在一起设计（`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md` §8.4 第 2 条） |
| 文献库与 Zotero 导入 | 有建库与 Zotero 导入（`src/Routes/Zotero.ts`） | 候选：建第一个库，可选从 Zotero 导入 |
| 浏览器连接器 / 机构访问 | 扩展配对；机构访问只能手填 EZproxy | 候选，也可以放到引导后的导览里；学校预设见 `docs/plans/2026-11-30-institution-proxy-presets.md` |
| AI 助手 | Agentero 调用本机 agent；CiteMine 方向相反，是给 agent 提供 MCP / skill | 待定：可以探测本机已装的 Claude Code、Codex、Cursor，一键写入 CiteMine 的 MCP 配置（12-05 单列待办：`docs/plans/2026-12-05-one-click-mcp-setup.md`）。用本机 agent 当 LLM：12-05 评估建议不做，订阅只评估 ChatGPT 与 Copilot SDK（`docs/plans/2026-10-27-chatgpt-sign-in-evaluation.md`） |
| 引导后导览 | 没有 | 候选：首次快搜时讲证据卡（出处段落怎么看、怎么回到原文）、首次 DR；给空库的建议问题 |
| 主题色 | 浅色 / 深色两套 | 不做：只有两套，单独一步收益小 |
| 翻译 | 不做单篇阅读（CLAUDE.md「不做」） | 不做 |
| 遥测 | 11-30 定为只在设置 → 关于保留开关（`docs/plans/2026-11-29-telemetry-and-crash-reporting.md` §9.5） | 不进引导 |

## 数据目录可改，遥测目录固定（12-01 用户定）

**决定**：用户可以更改数据目录；遥测数据所在的目录不跟着移动、用户不能改，卸载时也不删。

**现状**：
- 数据目录只能用环境变量 `CITEMINE_DATA_DIR` 改（`src/Lib/Paths.ts` 的 `resolveDataDir()`），界面里没有入口；发布版默认用系统应用数据目录。
- 遥测相关的三样都在数据目录里，换目录会跟着走：`telemetry.json`（安装 ID 与开关，`src/Lib/Telemetry/State.ts`）、`telemetry-outbox/`（待上传的运行概要，`src/Lib/Telemetry/RunUpload.ts`）、`crash-reports/`（crashpad 崩溃库，`src/Lib/Native/CrashReporting.ts`）。
- 卸载：Windows NSIS 安装包（`desktop/package.json`）没有开 `deleteAppDataOnUninstall`，卸载本来就不删应用数据；macOS、Linux 没有卸载程序。

**实施时要改的**：
1. 这三样改为固定放在系统应用数据目录下的单独子目录，不读 `CITEMINE_DATA_DIR`，也不读用户设置。遥测尚未上线，不用迁移旧文件；开发构建放哪里实施时再定（开发构建不注入密钥，不上报）。
2. 用户选的数据目录要记在数据目录之外：设置存在数据目录里的库中，读不到自己的位置。用固定位置的一个小文件记下（可以与遥测放在同一个固定目录），`resolveDataDir()` 先读它，优先级为 `CITEMINE_DATA_DIR` > 用户选的目录 > 默认。守护进程、CLI、MCP 都经 `resolveDataDir()` 找库和 `daemon.port`，改这一处就都跟上。
3. 卸载：以后如果给卸载程序加「同时删除数据」，只删数据目录，不碰遥测目录。
4. 界面：引导的「建库」一步与设置 → 关于的数据目录一行提供更改入口；选目录处带上「数据目录勿放网络文件夹、网盘或同步盘」的提示（`docs/plans/2026-11-23-multi-device-sync-design.md` §4.1.2 第 5 条）。已有数据时换目录，是先停后端再整目录搬过去，还是只指向新目录（空目录就新建），设计时定。

**效果**：换数据目录或重装后，安装 ID 与遥测开关都不变，用户关掉遥测后重装仍是关的；把数据目录拷到另一台机器，不会带走这台机器的安装 ID（`State.ts` 注释里原本的意图）。

## 设计时先回答

1. **终点是什么**：建议定为「第一次搜到带出处的证据」，每一步都问它是否挡在这条路上；不挡的移到引导后的导览或设置里。每多一步都可能有人在这一步放弃。
2. **哪些步能跳过**，跳过后用什么默认值。
3. **引导期间后台做什么**：模型下载、连通性探测，它们的失败在哪里显示。
4. **什么时候做**：0 用户阶段，实验室同学试用前（用户画像第二阶段）做完即可；设计前用 research-driven-design 再看一轮同类产品的首启。

## 下一步

用户排期后：定终点与必选步 → 画草图（每步一个决定）→ 与用户确认 → 实施。
