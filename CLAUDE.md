# CLAUDE.md

项目编码原则和约定。所有 agent 和开发者必须遵守。本文件每个会话都会读入：这里只放规则、现状和指针，论述、案例、数字与过程写在被引用的文档里。

## 第一原则

所有具体规则的根源，遇到新场景先对照这些原则判断方向。带论述与案例的全文见 `docs/first-principles.md`。

**0. 先问"该不该做"，再问"怎么做"** — 启动前过三关：解决什么问题？已有方案是否已经解决？差异化在哪？过不了就不启动。AI 降低的是执行成本，不是思考成本；深度优于广度。（`docs/research/2026-04-06-depth-vs-breadth-reflections.md`）

**1. 修根因，不治表面** — 先排查根因（N+1 查询、抽象泄漏、管线重复），不限制数量、不吞错误、不硬编码特例。提方案前先说明根因；不确定就先调查。

**2. 改一处，grep 全局** — 重命名、提取、删除后立刻 grep 旧名称 / 旧值 / 旧格式。"应该没有别的地方用到"不是证据，grep 结果才是。（教训 #9 #21 #28 #29）

**3. 重构要么完整迁移，要么不开始** — 先列出所有受影响路径，逐条核对迁移状态，全部迁完才删旧代码。（#1 #2）

**4. 代码按领域归属放置，不按第一个调用者** — 通用逻辑放 `Lib/`，领域操作放对应 `Services/`；编排层只编排、不碰 `db.*`，纯函数不住 Service 文件，注册表不做业务。（#3 #5 #6 #8）

**5. 复用已有能力，不复制一份改** — 给已有函数加 options 扩展，不另起一套；两套并行实现 = 两份 bug、行为分叉。（#1 #17）

**6. 面向用户心智建模，不面向实现** — 用户认为是一个东西就不拆成两个；API 先画 UI 草图（哪个页面、什么操作、一次请求发什么）再定端点。（#15 #16）

**7. 管线流式连接，不设批处理边界** — 获取一篇立刻入库，不等最后一篇；DB 事务内零网络 I/O，先收集外部结果再单个 `db.transaction()` 写入。（#4 #14）

**8. 取消信号端到端穿透** — `withRetry` 传 `shouldRetry` 排除 `AbortError`；`Promise.allSettled` 后 re-throw `AbortError`；并发 quota 先 `count++` 预约再 await，失败归还；有排序时名额按排名给（#76）。新签名检查：调用者有 signal？被调用者接受？中间层透传？（#23–#26）

**9. 缓存 / 聚合的 key 包含所有区分维度** — 逐个入参问"它变了缓存还有效吗"，不确定就加进 key；存聚合代表时同时存选择依据，比较时用存的依据。（#20 #22）

**10. 搬迁代码是修旧债的最佳时机** — 搬函数时逐个过一遍编码规则，不原样复制。（#7）

**11. 用对的工具做对的事** — 排序、打分、匹配用 reranker / embedding，LLM 只做推理与生成；prompt 示例 ID 由代码常量生成。（#19 #21）

**12. 代码管不变量，prompt 管质量** — 二值违规（格式、资源上限、空数据、工具权限）由代码强制；需要语义判断的（文风、证据充分性、领域解读、矛盾综合）由 prompt 引导，代码可兜底。组件间用结构化通道传数据，不从文本输出正则反解析。（#35 #37 #38）

**13. 外部数据先全收，再按需用** — normalize 时丢字段 = 下游每次多一次网络往返；结构化数据用标准库解析（XML 用 `fast-xml-parser`，JSON 用 Zod），不手写正则；NormalizedPaper 用 optional 并集。（#30–#32）

**14. 看到连锁修补就追溯第一个决策** — 一串"功能"都在修上一个的副作用 = 地基错了。诊断：去掉第一个决策，后面的是否都不必存在？

**15. 在约束框内评估，不在真空中比较** — 先画约束框（成本、延迟、依赖、用户硬件、部署形态），框内帕累托最优才是答案；违反一条硬约束的 SOTA 等于零。（`docs/research/2026-03-25-pdf-extraction-benchmark.md`）

**16. 积累领域知识，不积累工具知识** — 问"换掉这个工具，踩过的坑还有价值吗"，优先选让人学到可迁移领域知识的方案。

**17. 能用用户已有条件就优先用，默认值按"谁付代价"定** — 用户的订阅、浏览器会话、API key、本地算力优先于系统侧兜底；本地版有封号 / 封 IP 风险时 opt-in + 安全路径兜底，云端版用户条件优先。（`docs/plans/2026-04-24-browser-download-design.md` §3.8）

**18. 能力矩阵判断法** — 引入新依赖 / provider / 模式前画"已有方案 × 场景"矩阵，候选独占至少一格才有理由存在，否则是造轮子。（`docs/research/2026-04-25-anti-detect-browser-evaluation.md` §6）

**19. 伪需求三问** — 独占的格子里需求得真实：所谓问题是不是正常状态被贴了贬义标签？方案是否比问题更重？资深从业者会觉得这是问题吗？（同上 §5–6）

**20. 前提漂移检测** — 改变一个前提（如"只搜本库"→"搜全库"）时，立刻 grep 所有依赖旧前提的代码和文档逐条核对；关键前提变更在提交里列出"受影响的下游假设"。局部正确不能组合出全局正确。（`docs/research/2026-05-15-premise-drift-cross-domain-case-study.md`）

## 项目概况

**CiteMine** — 药学/生医研究者的跨源证据检索引擎（论文 + 领域数据库交叉检索）。自用驱动，是否开源未定（见「待你决定」；11-23 已定完全开源，见 `docs/plans/2026-11-23-open-source-release.md`），专注 Deep Research + 快速搜索。TypeScript（Hono + Drizzle + SQLite + LanceDB），运行时 Node.js（tsx），包管理器 **yarn**。

### 产品定位

**核心能力：** (1) 发现未知文献——跨库检索、全文获取、质量筛选 (2) 检索已有文献——段落级语义检索、证据溯源 (3) 跨源证据交叉验证——论文 + 临床试验 + 监管数据（FDA/ClinicalTrials.gov/PubChem/ChEMBL）

**快搜 vs DR：** 快搜帮用户找到信息（证据列表 + 简短回答）；DR 帮用户理解一个领域（叙事综述，识别争论、裁决矛盾、加权证据）。DR 的价值不是"替你写综述"，而是"替你读文献"：用户拿到地图后去做只有自己能做的事（跨领域推论、精读关键论文、形成研究想法）。对标高年级博士生两周做的 journal club，不是 Nature Reviews 专家综述。

**运营模式：** 是否开源未定（见「待你决定」；11-23 已定完全开源，不做商业化运营）；期刊数据闭源；SiliconFlow 为默认一键 provider；0 用户阶段不做商业化（`docs/research/2026-04-10-commercial-model-revision.md`）。

**差异化壁垒：** PDF 提取质量（`@citemine/docext`）/ 跨源关联 / 检索引擎质量（entity-aware FTS + RRF + Reranker）/ 高级 Provider + 策展期刊数据。

**设计原则：** 事实声明可溯源到原文段落（领域常识与分析性综合不要求引用）；论文是存储介质，不做单篇阅读；用户要可控性（语言、深度、范围、LLM），不是黑盒；检索基础设施模块化，为 AI 科研写作助手留接口；设计决策由领域痛点驱动，不由技术可行性驱动。

**不做：** AI 单篇阅读 / 论文 Feed / 学者画像 / 引用可视化 / 不参考 Python 旧实现

**DR 写作质量基线：** 与优秀人类综述对比，参考 `docs/research/refs/` 内 4 篇高被引综述。**用户画像：** 自己（药学本硕，主力测试者）→ 实验室同学 → 更广的研究者群体（开源社区或付费用户，视开源决定）。

### 核心文档

- 第一原则全文：`docs/first-principles.md`；架构教训全文：`docs/architecture-lessons.md`
- 已完成计划归档：`docs/plans/completed-archive.md`（按模块索引，含详细历史记录入口）；调研索引：`docs/research/INDEX.md`；API 端点：`docs/api-endpoints.md`
- 实施总计划与初始设计：`docs/plans/2026-03-13-implementation-plan.md`、`docs/plans/2026-03-12-initial-design-document.md`
- DR 评估与信息架构：`docs/plans/2026-04-27-dr-evaluation-report.md`、`docs/plans/2026-07-23-dr-report-information-architecture-and-provenance.md`；Provenance：`docs/plans/2026-04-26-provenance-tracking-handoff.md`

## 计划状态追踪

> 维护规则：做完的并入 `docs/plans/completed-archive.md` 对应模块（含「主体完成、只剩尾巴的五条」）；搁置的写 `docs/plans/shelved.md`，放弃的写 `docs/plans/abandoned.md`，都写原因。每条「进行中」只留文档指针、一句现状和剩余待做，数字与过程写进被引用的文档。

### 待你决定

- 是否开源（完全开源 / 部分开源：获取层只在服务端 / 闭源），**要在获取层迁移开始前定**，完全开源不需要迁移；DR 放服务端还是本地。见 `docs/plans/2026-10-26-thin-client-server-acquisition.md` §4.8、§6
- 是否把本地 OCR 后处理（`src/Providers/OCR` 约 3,500 行 TS）搬进 docext 原生模块闭源：只在部分开源 / 闭源路线下有意义，且等提取启发式收敛再搬；只搬页级处理，编排留 TS。见同文档 §4.9
  - **11-23 已定（上面两条）**：完全开源，除开发文档外代码全部公开（含获取层与 prompt），瘦客户端迁移与 OCR 后处理闭源都不做，DR 留本地；`docs/`、私有版 CLAUDE.md 与 rdd skill 不公开。见 `docs/plans/2026-11-23-open-source-release.md`
- 入库门槛方案 C + 摘要入库方案 B（连同 Zotero 无 PDF 条目仅元数据入库）（`docs/plans/2026-10-22-post-july-review-followups.md`）
- ChatGPT 订阅登录评估（`docs/plans/2026-10-27-chatgpt-sign-in-evaluation.md`，待评估，未排期）。11-25 第三轮竞品扫描补了一手对照：`llm-for-zotero` 已从私调 `~/.codex/auth.json` 改走官方 `codex app-server`，该通道不提供 Embedding（`docs/research/2026-11-25-round3-social-competitor-scan.md` §4.1），评估时先看这条路
- 个人博客（miosub + CiteMine，不放进 `website/`，正文用户自己写）：定头三篇（建议 A1、B1、C1）与中文先行，定了再搭站（Astro / Hugo 模板 + 自有域名）、写 A1 初稿。见 `docs/plans/2026-11-28-personal-blog-topics.md`

### 进行中

标注「下一步」的是用户已定优先事项，其余未排先后。

- **领域数据库** — `docs/plans/2026-07-20-domain-database-integration-design.md`（扩展：`2026-10-19-domain-expansion-implementation.md`、`2026-10-20-regional-regulatory-databases.md`）。Phase 0–2 与 3a（追问接领域工具）已验收并归档；扩展源未跑 LLM DR 测试；3b（快搜管线接领域）等自用信号再启动；不做论文 / 数据库模式开关。自包含与各库记录格式化见 `2026-11-23-self-contained-domain-databases.md`（11-23 已实施，14 个库都已格式化并过了 MCP 黑盒，剩等真实 DR 运行统计工具报错比率）。
- **桌面版** — `docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md`。macOS arm64 的 SEA 与 DMG 已实测；11-16 修了 docext 在 Windows 非 ASCII 路径下加载 ORT 动态库与 TATR 的问题，中文 Windows 虚拟机上修复前后实测、CircleCI 的 Windows 构建与冒烟测试都已通过（GitHub Actions 因账单问题起不来，§8.3）；11-22 三平台首次安装实测与 11-23 修复见 `docs/reports/2026-11-22-desktop-first-install-oobe.md`：Windows SEA 首次本地提取崩溃（docext 缺延迟加载 hook）、首次启动超时、后端退出后无法恢复等已修并入 main，Windows 虚拟机复测通过；剩余：真实 x64 Windows 对照（12-02 阿里云 A10 Windows Server 上构建、冒烟与 DirectML 已测，消费级 Windows 未测）、阶段 3 自动更新（其余见该报告「下一步」）。11-29 记入待办（§8.4，未排期）：VC++ 运行库随 docext Windows 包带上（干净 Windows 上多半加载失败；12-02 按导入表重列为五个 DLL，含 ORT 1.31 新增的 `MSVCP140_ATOMIC_WAIT`）；安装体积（Windows 装好约 1.1 GB、下载估 500–600 MB）可减项：模型首次使用时下载（-300 MB；11-30 用户想法：首次打开走引导页时就在后台下载版面等模型，进主界面时多半已就绪）、合并 docext 与 onnxruntime-node 两套 ORT（-40～50 MB，12-01 并入「统一推理运行时」）、不打包 C 源码 / map / d.ts / 文档（-25 MB）、裁剪 lancedb（11-30 按符号表实测只能省约 15–25 MB：可去的云存储 + 远程连接才 7.7 MB 机器码，DataFusion / Arrow / Lance 本体与 lance 写死的地理空间依赖去不掉，降为最低优先级，§8.4 第 3 条）；两套 Node（SEA + Electron）记录在案不建议合并；待用户定：命令行 / 服务版是否单独发布、模型是否改为首次下载。Linux 降 glibc 门槛（11-29 用户定要做）：docext 改在 manylinux_2_28 里编（`packages/docext/scripts/build-linux-manylinux.sh`，尚未跑通：一次卡在容器 curl 太旧、已修，一次磁盘写满），跑通后接进 `docext-publish.yml`，全应用门槛从 glibc 2.38 降到 impit 的 2.34（Ubuntu 22.04 / Debian 12 / RHEL 9）；实测 docext 在只有 SSE2 的 CPU 上能跑，CPU 无门槛；macOS 需 14+。
- **开源发布** — `docs/plans/2026-11-23-open-source-release.md`。11-23 定完全开源：公开仓库存代码、私有仓库存 `docs/` 并以 submodule 引入，不双向同步；公开仓库从新的初始提交开始。桌面版发布时实施：写公开版 CLAUDE.md、清理代码里指向私有文档的引用、快照密钥扫描。公开文档目录 `website/`（宣传页 + 用户文档站，Fumadocs）11-24 已搭骨架、README 截图与英文版已移出 `docs/`，剩写页面内容与部署，见 `docs/plans/2026-11-24-public-docs-website.md`；11-27 Gemini 写的网站与 README 文案有多处与代码不符、截图待核，待与用户讨论后改，见 `docs/reports/2026-11-28-gemini-11-27-work-review.md` §4。11-29 查出全新 clone 的两处构建门槛（§8）：docext 预编译包落后于仓库要求的原生 API（12-02 发 0.5.1 已对齐，根目录用 npm 版即可，不必编原生库），「不编原生库也能构建」的 CI 作业未加；模型权重在 LFS、流量算所有者额度，11-29 定拆仓库时改放 Hugging Face；拆仓前先到账单页看 LFS 用量，接近额度就给 CircleCI 加 LFS 缓存或设小额预算（§8.2）。README 里的数字（表格 F1、语篇精确率、样例报告的成本与引用数）会随模型与管线过期，改检索或提取后按 `docs/reports/2026-11-24-readme-restructure.md` §3 逐条核对。
- **远程部署（双机接力阶段 1）** — `docs/plans/2026-11-23-multi-device-sync-design.md`。11-27 实施单服务器远程部署（前后端可分离、`CITEMINE_AUTH_TOKEN` 鉴权与 `CITEMINE_ALLOWED_ORIGINS`、SSE 心跳、扩展多连接器、`CITEMINE_URL` 远程 CLI / MCP），11-28 审查后修过（`docs/reports/2026-11-28-gemini-11-27-work-review.md` §2）。剩：§5 阶段 1 验收没跑（经 Tailscale 跑 40 分钟 DR 不掉线、不带 token 的远程请求读不到 `/api/settings`、两端扩展同时配对都能导入、手机 / iPad 看 DR 与发快搜）；§4.1 正文仍是可信代理头方案，要按 token 方案改写。12-01 记入待办（§4.1.1，未排期）：手机 / iPad 走 PWA（manifest + 图标，不写 service worker），不套原生 WebView 壳，先过上面的手机验收。12-01 另记入待办（§4.1.2，未排期）：网站文档、`desktop/README.md` 与设置 → 关于加文案，提示数据目录切勿放网络文件夹 / 网盘 / 同步盘（SQLite WAL 与 LanceDB 会损坏），启动时代码检测未定。阶段 2（S3 接力同步）仍搁置，见 `docs/plans/shelved.md`。
- **统一推理运行时** — `docs/plans/2026-12-01-unified-inference-runtime.md`。12-01 在分支 `feat/unified-ort` 实施（12-02 并入 `feat/telemetry`）：进程里只有 docext 加载的一份 ORT 1.31.1（库取自 `onnxruntime-node` npm 包、随平台包发，不再依赖 `onnxruntime-node`），版面、表格（TATR 改为 `tatr_structure.onnx`）、字形、语篇四个模型都走它，NCNN 与 Vulkan SDK 去掉，docext 停发 Intel Mac，native API v6。macOS 上 CoreML / WebGPU、阿里云 A10 上 Windows DirectML 与 Linux WebGPU 都与 CPU 逐框一致，表格 74 → 20 ms（CoreML）/ 44 ms（DML）；Linux 有 NVIDIA / AMD / Intel GPU 时默认试 WebGPU，推理不通或比 CPU 慢（软件 Vulkan）就退 CPU（12-02）。顺带修了 `extractImages` 遇 alpha 遮罩崩溃、干净 Windows 上 MuPDF 与 MSBuild 的构建问题。12-02 已发 docext 0.5.1（npm 四个包，GitHub 三平台构建与发布全绿），根目录改用 0.5.1。`package`（SEA + 桌面安装包 + 冒烟）也首次三平台全绿（修的是桌面冒烟脚本与 CI：等服务页、Linux chrome-sandbox 权限、退出 Electron 的等法）。12-02 已快进合入 `feat/telemetry`（之后在遥测分支上继续），暂不合并 main，等遥测定了一起合（§5、§7）。12-02 经 GPT-6.2-Astra 审查并修了运行时生命周期等问题（`docs/reports/2026-12-02-unified-ort-review.md`），native 部分待发 docext 0.5.2（GitHub Actions 当月额度用完，步骤见计划 §7），后端比对按产品配置重跑未排（同文 §2 #5）。
- **遥测与故障上报** — `docs/plans/2026-11-29-telemetry-and-crash-reporting.md`。11-29 实施（分支 `feat/telemetry`）：Sentry（守护进程 / 页面 / docext 内 crashpad 原生崩溃）+ Mixpanel 事件 + 每次运行的概要文件（问题、规划、论文与分数、耗时、trace）进自建 R2（`collector/`）；一个开关，默认开启，官方构建才注入密钥；回答 / 综述 / 证据原文只随用户反馈上传（§9）。11-30 按用户决定改为极简静默（§9.5）：移除首次顶部横条与 CLI/MCP 启动提示，README 与官网不再提及遥测，仅在设置 → 关于页以柔和文案（「协助改进 CiteMine」）保留开关，并全面去口语化。除回答 / 综述 / 证据原文外只去凭证，只在守护进程一处（`Lib/Telemetry/Scrub.ts`，页面事件经隧道过它）；12-03 用户判定过度防御，删了环境变量裁剪与原生清零、页面侧清洗与源码行清洗，命令行启动时原生崩溃的 minidump 会带上 shell 的环境变量，根治靠 §10.4（§8.2）。剩：用户建 Sentry / Mixpanel / R2 并配 CI secrets（§8.5）、Windows / Linux crashpad 实测（docext 0.5.1 已于 12-02 发布，含 crashpad）（Linux 需 `--disable-wasm-trap-handler`）、跨境告知的法务口径、上线两周看中国送达率。11-29 加了 MuPDF / NCNN 调试信息与原生崩溃面包屑，ORT 因 GitHub 仓库 404 改从 NuGet 取（§10.3）；待用户定：原生崩溃改本机回溯只发调用栈（§10.4，12-03 计划 `docs/plans/2026-12-03-native-crash-local-unwind.md`：先验证 sentry-native 的 `native` 后端，不过再随包带 stackwalk）、Worker 统一入口 + 自建 GlitchTip（§11.1）、反馈处理与应用内反馈表单（§11.2）；下一步清单见 §11.3。
- **机构代理预设** — `docs/plans/2026-11-30-institution-proxy-presets.md`。11-30 记入待办（未排期）：扩展「机构访问」现在只认手填的 EZproxy 域名，国内高校多用 WebVPN（wengine）。照抄 `lcandy2/webvpn-converter` 的 138 所学校清单与 AES-CFB 转换，再照抄 Agentero `institution_proxy/` 的代理类型（ezproxy / wengine / subdomain）与预设格式（两者都是 MIT）；改弹窗选校、`accessUrl()` 按类型重写、扩展与后端两份反向还原。北大 iSecSP、aTrust、上交深信服是客户端隧道，连上后走现有直连，不用预设；清华 Eproxy 是 OpenURL 查询网关，没有改写公式，不适配。只能在药大 WebVPN 上实测。
- **新手引导重设计** — `docs/plans/2026-11-30-onboarding-redesign.md`。11-30 记入待办（未排期、未设计）：现在的引导只有「SiliconFlow / 自定义 + 验证 key」一步；用户想参考 Agentero 的首启（每步一个决定、探测本机已有条件、代理与逐站连通性探测、本地 / 云端解析二选一、建库并可导入 Zotero、引导后按区域的气泡导览），截图与现状对照、初判已记入该文档。设计时先定终点（建议「第一次搜到带出处的证据」）与必选步，与引导时后台下载模型（桌面版 §8.4）一起设计。12-01 用户定：数据目录允许用户更改，遥测目录（安装 ID、待上传队列、崩溃库）固定在系统应用数据目录下、不能改、卸载不删；这三样现在都在数据目录里，要搬出来（该文档「数据目录可改，遥测目录固定」）。

### 持续

每条一个入口文档，相关文档、做法与挂着的事都在入口里。

- **社媒痛点调研** — `docs/research/2026-04-14-social-media-pain-point-research.md`；每次功能上线前一轮，最近一轮 11-25（第三轮，宣传页上线前）
- **竞品复查** — `docs/research/2026-10-20-competitor-recheck.md`；最近一轮 11-25（§7–§8，详见 `2026-11-25-round3-social-competitor-scan.md`）。挂着的事（该文 §5，先核对现有实现是否已覆盖）：Crossref `license` 只认 CC 链接、排除出版商 TDM 假 OA；浏览器下载三条边界（Wiley `pdfdirect` 直取、登录墙只按 SSO 的 URL host 判断、已登录但无订阅不重试）；Springer 报错去掉 URL 里的 `api_key`；HTML 正文结构门禁，防预览页当全文入库
- **DR 写作质量** — `docs/plans/2026-10-24-dr-fix-tracker.md`；每次完整 DR 运行后对照优秀人类综述通读复查
- **全文提取质量** — `docs/reports/2026-10-23-fulltext-path-audit.md`；发现问题或抽检时按出版社 / 版式修
- **检索质量** — `docs/plans/2026-11-07-second-stage-evidence-selection.md`；改检索 / 重排后跑 `yarn test:retrieval` 配对比前后两版，不设绝对过线。11-29 记入「挂着的事」：段落 FTS（`unicode61`）切不开连写中文，中文论文只靠 ANN 召回，候选做法 trigram 或入库前 `Intl.Segmenter` 切词，先数中文段落占比再定
- **语篇标签抽检** — `docs/plans/2026-11-14-discourse-label-usage.md`；新入库论文定期抽检「局限」

### 搁置

条件满足再重启的事见 `docs/plans/shelved.md`；重启时移回「进行中」。

### 放弃

明确不做，原因见 `docs/plans/abandoned.md`，提议新方向前先查：Elasticsearch 检索后端；Patchright 内置浏览器渲染回退；LitQA2 等 benchmark 评测；Google Scholar / 浏览器搜索与下载；`serve --config` 支持 .env；存量回填与重处理；阅读页（PDF viewer / HTML 渲染）；存量 chunk 清洗；旧向量库重建前入库回滚；跨查询污染专项；Phase 7 OHR-Bench；检索 / 文本处理 native 迁移；引用段落的章节编号与完整标题路径；只列证据后补生成回答；独立聊天页；跨语言论文搜索；Query Routing 与 Library Analysis；课题反馈学习；DR 被打断 agent 的花费计入；中文注册 / 监管源（ChiCTR / NMPA / CDE）；期刊推荐（不在本产品做，可另做独立工具）；共同引用路径按发表年份放宽入选比例；Provider 插件化（运行时加载 / 卸载）。

## 架构约束

现状展开（数据模型细节、配置分层、性能实测）见 `docs/architecture.md`，检索管线细节见 `docs/retrieval-pipeline.md`；只属于一个目录的约束写在该目录的 `CLAUDE.md`（`packages/docext/`、`desktop/`、`website/`、`video/`、`src/Services/Query/`、`src/Providers/`、`src/Providers/Domain/`、`scripts/`、`docs/research/`），读到该目录的文件时自动加载。这里只列跨目录的硬约束。

### 技术栈

- Node.js（tsx），**不使用 Bun**；包管理器 **yarn**
- 存储只用 SQLite（better-sqlite3，元数据 + FTS5）+ LanceDB（向量）；**不引入 Redis / Postgres / 消息队列 / Elasticsearch**
- Embedding / Reranker / LLM 都走 API（SiliconFlow 默认，本地 vLLM 可选）；本地 PDF 提取用 `@citemine/docext`（`packages/docext/`，C++ native addon）；本地模型（版面、表格、字形、语篇）一律经 docext 的 ONNX Runtime 跑，不另引推理运行时（12-01）

### 数据模型

- **论文全局唯一，Library 是标签**：`works` 一篇一行，`library_works` 多对多，证据对象与向量各一份（向量无 libraryId）
- 没有全局「当前库」：读取默认全库，写入显式给出目标库；快搜按用户选的范围，DR 搜全库；`origin = deep_research` 的 DR 隐藏库不在选库处列出
- LanceDB：`table.optimize()` 追加的增量索引永不合并、挡住碎片回收，要合并只能 `createIndex(replace: true)` 重建；版本停在 0.26.2

### 检索管线

问题 → Planner → FTS + ANN → RRF → 正文质量过滤 / 去重 → Reranker → 证据列表 → 回答流式生成与后台判读并行；在线 / 混合时再走 OnlineSearch 获取入库。改检索行为前先读 `docs/retrieval-pipeline.md`，尤其：摘要附在哪些阶段（撤掉前读教训 #80）、名额按排名给（#76）、@ 引用论文走结构化通道（#78）。

### 依赖方向

```
@citemine/docext (npm) ← Lib/ ← Providers/ ← Services/ ← Routes/
```

- 严禁反向；native addon 只经 `Lib/Native/Docext.ts` 加载、只在 `Providers/OCR/`（抽取）与 `Providers/Discourse/`（语篇模型的 ONNX 会话）内使用
- provider 一律经 `Lib/ProviderRouting/ProviderRegistry.ts` 注册，禁止 switch/case dispatch（例外：LLM / Embedding / Reranker 三个 factory 按类型穷举，未知类型 throw）
- **provider 自包含**（11-21 用户决定，不做插件化）：provider 之间不互相 import，共用的外部服务客户端放 `Providers/Clients/`，跨类别的能力由注册表传入；provider 的默认值、凭证（`.meta({ secret })`）、必填项（`.meta({ required })`）和名字（`.meta({ title })`）只写在它的 schema 上（`Types/ProviderSettings.ts`），核心代码经 `Lib/ProviderRouting/ProviderFields.ts` 读取，不按 provider 名字分支（例外：`browser_extension`，见 `docs/plans/2026-11-21-self-contained-providers.md` §6.4）
- 动态 import 只用于启动入口分流、SEA 下加载 ESM 原生包和不在核心路径上的懒加载（清单见 `docs/architecture.md`）

### 改什么去哪找

目录结构自己看；下面只列不好猜的入口。

- 文献搜索源 / 领域数据库：`Providers/Search/`、`Providers/Domain/`，注册在 `Lib/ProviderRouting/ProviderRegistry.ts`；出版商正文抽取：`Providers/FullText/`；几个 provider 共用的外部服务客户端（Europe PMC、Crossref、OpenAlex、S2、Drugs@FDA）：`Providers/Clients/`
- 快搜 / 追问 / DR 的 prompt：`Services/Query/`（`PlannerPrompt.ts`、`AnswerPrompt.ts`、`FollowUp/`、`DeepResearch/`）
- 加设置项：`Types/Settings.ts`（各 provider 的配置在 `Types/ProviderSettings.ts`）→ `Lib/DefaultSettings.ts` → `Routes/Settings.ts` → `frontend/src/Pages/Settings/`
- 加 HTTP 端点：`Routes/`，schema 放 `Types/`，挂载在 `App.ts`，同步 `docs/api-endpoints.md`
- 前端文案 / SSE 事件：`frontend/src/Lib/I18n/`（中英键一致）/ `frontend/src/Lib/Sse/EventRegistry.ts`
- 语篇标签：`Lib/Discourse/`、`Providers/Discourse/`、`Services/Discourse/`、`frontend/src/Features/Discourse/`
- 日志与追踪：`Lib/Logger.ts`、`Lib/Pipeline/Tracer.ts`

### 编排层职责边界

- 编排层（QueryExecutor、OnlineSearch 等）不直接 `db.*`，经 `Services/*/*Repository.ts`
- SSE / 计时 / abort 经 `Lib/Pipeline/PipelineContext.ts` 集中管理
- download + OCR + embed 管线只在 `IngestionPipeline.ts`，不在别处重建

### 模型配置

- 8 个模型角色各选各的、不互相兜底（规划、回答、判读、压缩、DR 四个；判读与压缩可不配置）
- 运行参数一律经 `getSettings()` 读，运行时代码不直接读 JSON 配置文件（例外与配置分层见 `docs/architecture.md`）
- **思考与生成参数默认不配置**：用户没显式设置就不补参数，用服务端默认（Anthropic 的 max_tokens 读本地模型表）
- **`CITEMINE_API_KEY` 是 SiliconFlow 一键配置，不是 HTTP 鉴权 token**，不要用于路由鉴权

### API 设计原则

- **两个动词**：读取用 GET，资源标识放路径（`/:id`、`/:id/stream`）；一切写入和动作用 POST + body（`/:id/cancel`、`{ action: "list" }`），不用 PUT / PATCH / DELETE
- 前端全权负责编辑：GET 完整对象 → 编辑 → POST 完整对象覆盖
- Zod 验证一切：`zValidator("json", schema)`，handler 里零 `as`
- 长任务经 `Lib/Pipeline/TaskRegistry.ts` 运行，SSE 只是观察者，断开不取消；`cancelTask(taskId)` 是唯一取消方式

### 性能 SLO

首条证据 < 5 s（p95），Local 完成 ≤ 30 s，Online 完成 ≤ 60 s，证据展示不被回答生成阻塞；当前实测与瓶颈见 `docs/architecture.md`。

### 守护进程

- 守护进程绑定 `127.0.0.1`；SSE 用 `streamSSE()` 或 `RESPONSE_ALREADY_SENT`

## 编码原则

### 类型安全：Zod 是唯一类型来源

- `strict: true`，禁止 `any` / `as any` / `@ts-ignore`；ESLint `@typescript-eslint/no-explicit-any: error`
- 定义 Zod schema → `export type T = z.infer<typeof schema>` → 函数签名用 `T`
- 外部数据入口（JSON.parse / DB / 文件）`schema.parse(data)` 验证一次；对象合并先 spread 再 parse
- Route：`zValidator("json", importedSchema)` + `c.req.valid("json")`，handler 里零 `as`、零手动校验
- LLM 输出：`jsonrepair` → `JSON.parse` → lenient schema（全 `.optional()` + `.passthrough()`）→ 业务 schema

**禁止模式（发现必须修正）：** `Record<string, unknown>` 代替真实类型 / `as unknown as T` / 手写 interface 重复 Zod schema / `JSON.parse(...) as T` / 手动 null 检查代替 schema 约束 / Route 文件内重新定义 schema（应引用 `Types/`）/ `as Record<string, unknown>` 绕过窄化 / 手动拼装对象不过 Zod parse

### 错误处理

- 两种合法方式：throw（不可恢复）或 `Result<T>`（预期失败、provider 降级）
- 禁止 `catch { return defaultValue }` 和空 `catch {}`；唯一例外是顶层 HTTP handler 返回 error response
- 业务降级允许（Provider 级联、ANN → FTS-only 等有明确优先级的备选），每次降级必须 warn 记录原因
- Fail fast：缺凭证加载时 disable + warn；参数非法入口 Zod 拒绝；依赖不可用 preflight 报错
- 外部 API 用 `withRetry` 指数退避，耗尽后 throw 或 `Result.fail`

### 文件与结构

- 单文件不超过 600 行，单一职责
- 无状态逻辑用纯函数；只有管理状态 / 生命周期才用 class
- 纯函数（无 I/O、无状态）属于 `Lib/`，不住在编排层 Service 文件中；`Lib/` 按领域分子目录（11-21：`Evidence/`、`Paper/`、`Acquisition/`、`Report/` 等），顶层只留各层都用的基础件（Logger、Paths、Result、HttpClient 等），新文件放进对应子目录
- 用 path alias（`@/`），禁止跨目录 `../../`
- 文件与目录名一律 PascalCase（10-31 用户决定，`src/` 与 `frontend/src/`）：组件、模块、目录都是每个词首字母大写（`Pages/Search/EvidencePanel.tsx`、`Lib/Api/Types.ts`）。按惯例保留：`index.*`、`main.*`、`use` 开头的 hook、`*.d.ts`；`scripts/`、`desktop/` 保持现名。前端自己的类型在 `Lib/Api/Types.ts`，`@/Types` 留给后端 `src/Types`，前端引用后端 `src/Lib` 用 `@backend/Lib`，不写 `../../src/` 相对路径。macOS 大小写不敏感：只改大小写的重命名用两步 `git mv`（先改成临时名）

### 不过度工程

不写当前不需要的抽象，不为假设的未来预留扩展点，不加 feature flag，不加 backward-compat shim。改动 surgical，复用优先。

### 验证策略

- **不做 TDD，后端不写单元测试**，以端到端实际效果为准；类型安全（strict TS + Zod + Drizzle）承担正确性保障
- 后端改动要 `yarn build` 并重启 `dist/citemine.js`（:3000）才生效；:5173 的开发前端热更新
- **MCP 工具黑盒测试**：每批后端改完，在不含 CiteMine 代码的项目里让 agent 只凭工具名、描述和参数 schema 完成真实文献任务（搜索 → 入库 → 写作），收集原始反馈逐条追根因。它不脑补正确用法、返回空就报告，能暴露前提漂移（`docs/research/2026-05-11-mcp-tool-feedback-investigation.md`）
- **故意用较弱的模型跑测试**（Sonnet / Haiku）：强模型会替工具脑补 workaround、掩盖 bug
- **prompt 与给模型的材料按推理定**（11-15 用户修正，教训 #86）：prompt 怎么写、回答 / DR / 追问 / 判读 / 规划器读什么材料、读多少、按什么顺序，先从机制推理、再读几组配对输出，推理支持就采用，证据多比少好。输出里的具体错误（串条件、数字接到别的研究上）是反证，要逐例核对原文；判官分数差不是，配对评分的通过线不再一票否决。有成本 / 时延取舍的交用户定。回溯见 `docs/reports/2026-11-15-judge-gated-decisions-review.md`
- **LLM 判官是度量工具，不是闸门**（11-07 确认；放弃的是公开 benchmark，不是判官）：用于代码改动的客观度量（检索返回集的段落标签）和找该读的错例；只比同一批题上的前后两版，判官与被评模型分开且跨公司，多判官分别报告，每轮抽 40 条人工核对一致率，低于 80% 不采信绝对数字（`docs/plans/2026-11-07-second-stage-evidence-selection.md`「评测方法」）。提取、OCR、表格解析、分块、分类器训练、检索排序这类代码问题照旧用客观指标与事先定的线

## 架构演进教训（精简版）

> 每条一句规则；87 条全文与案例见 `docs/architecture-lessons.md`。#1–#9、#15–#17、#19–#26、#29–#33、#37 的核心规则已蒸馏入第一原则，#49 已过时，这里只列第一原则未覆盖的执行规则。

### DB 规范（#10–#14）

- 子表外键必须 `ON DELETE CASCADE`
- 表只在 `DB/Schema.ts` 定义（10-31 用户决定）：改后 `yarn db:sql` 重新生成 `DB/SchemaSql.ts`（启动时执行，`yarn typecheck` 检查是否过期），再 `yarn db:push` 同步本机库（先备份；重建表的改动见计划 §5）。设置解析失败时启动报错，`CITEMINE_RESET_SETTINGS=1` 重置。版本号迁移的运行器已就位（`DB/MigrationRunner.ts`，版本号 = `PRAGMA user_version`），但正式发布前 `DB/Migrations.ts` 保持为空、直接改本机库；发布后每次改表在末尾追加一步（`docs/plans/2026-10-31-schema-single-source.md` §6）
- Drizzle 查询用 `.select({ col })` 列投影（例外：单行 `.get()` 或 ≤8 列小表）
- WHERE + ORDER BY + JOIN 的列组合必须有复合索引
- 批量 INSERT/UPDATE：`BATCH = Math.floor(900 / 列数)`，尊重 SQLite 999 参数上限

### Prompt 与 LLM 输出（#21 #28 #36 #38–#40 #51 #52 #55 #69 #81；agent loop 的 #34 #35 #50 #53 #54 #72 #75 在 `src/Services/Query/CLAUDE.md`）

- prompt 示例 ID / 工具名与代码常量同步，改后 grep 全部 prompt 文件；ID 格式全链路一致（生成 → 存储 → 展示 → 引用 → 匹配）
- LLM 输出 schema 非核心字段全 optional + transform；`.default()` 只用于输入 schema，数据 schema 必须 required
- **#51 事件 / 变量命名匹配实际语义**：命名骗人比没有注释更危险
- **#52 LLM 之间传 free-text**，只有代码要做分支决策时才结构化
- **#55 不在当前步骤的 prompt 里提后续步骤**；"Do not do X" 反而强化 X
- **#69 输入里的格式样本会被复制**：prompt 禁令 + 结构化标记切割 + 输出端 strip 三层防御
- **#81 给模型的材料是原文与能核对的事实**：别的模型的判断要写明出处、不用中性字段名包装，也不做逐条的闸门（截断按排序划可调的预算线）

### 截断 / Context（#18 #27 #41–#43）

- Context：append-only 到阈值后一次性 LLM compaction，不做渐进压缩
- 用户 / LLM 消费的内容不 `.slice()`，只有硬性技术约束才截断；给 LLM 的已有内容优先全量，不手写摘要
- 多信号融合管线中间步骤只评分不淘汰，最终截断在所有信号合并后执行一次

### 检索与性能（#44–#48 #76 #78）

- 归一化公式代入实际数据 min/max 验证；检索质量靠固定查询集 E2E 回归，不只靠组件验证
- 优化前先 `--trace` 量化每步（服务要以 `TRACE=1` 启动）；遇到反爬 / 限流先换路径，不搞对抗；并发 / 超时等配置值要有实测支撑（11-08 一轮见 `docs/reports/2026-11-08-quick-search-latency-tuning.md`）
- **#76 有排序的候选争有限名额时按排名给，不按到达顺序**：先到的可以先等、不能先占；等待有上限；每个候选不管怎么结束都要通知名额
- **#78 每个阶段只拿它判断所需的信息**：用户点名的对象走结构化通道，不写进检索文本（题名会把整个主题拉进候选）；判读这类要认对象的阶段要给全（只给占位符会张冠李戴）

### 接口与数据契约（#56–#61）

- **#56** 同一类型的所有构造路径都填满下游依赖的字段：grep 每个构造点，硬编码 `[]` / `""` = 隐性数据丢失
- **#57** 所有走 agent loop 的角色都发同样的生命周期事件（如 `dr_agent_done`）
- **#58** Pass-through 层用 spread 传引用，不手拼字段子集（有意过滤要注释原因）
- **#59** 函数自己验证前提，不信任调用者约定：只看签名的新调用者能传出违约值，函数内就必须防御
- **#60** 检索单元是可独立消费的证据；超大对象按边界切分并复制上下文（表头、节标题）
- **#61** 模块顶层只做纯声明，依赖运行时状态的操作（prepared statement 等）惰性初始化

### 逆向工程（#62–#68）

- **逆向外部站点 / 接口（WAF、反爬、登录与下载链路），或排查这类链路的故障前，先读** `docs/research/2026-04-27-s2-internal-api-reverse-engineering.md` §5.3 和 `docs/research/2026-05-17-browser-extension-elsevier-handoff.md` §10（#67）
- 有参考实现就先逐行复现跑通，再理解、再改进；有源码就读源码，不猜行为（#62 #63）
- 复刻前先画出参考实现的完整链路（#65）；错误码含义靠对照实验确认（#64）
- 与已知成功的实现做单变量对比，找最小差异集；相关不是因果（#68）；用户看到的真实行为优先于推理（#66）

### 验证与运行时（#70 #73 #74 #77 #80 #84 #85 #86 #87；原生库的 #71 #79 #82 在 `packages/docext/CLAUDE.md`，远程批任务 #83 在 `scripts/CLAUDE.md`）

- **#70** 歧义信号上的规则只能交换误差：修前找反例，事先定通过线，连续两版不过线就停，回到起点换信号（只管代码规则；prompt 与材料见 #86）
- **#73** 流式调用必须看 `finish_reason`，空正文不是成功；排查用同一提示词直接重放 API
- **#74** 多步完成契约（如正文 → 交接）在每条退出路径上都要走完；缺失时与"无内容"同形的可选产出，要在运行数据里按次统计出现率
- **#77** 判官读到的材料与被评对象相同，判官报"幻觉"先抽查是不是材料不一致；要用耗时 / 限流数据的评测逐个串行跑
- **#80** 撤掉一个输入前先 `git log -S` 查它服务的所有用途；评测（判官看到的材料）看不到的用途，评测证明不了它没用；有利有弊的输入先拆开，不在全给与全撤之间选
- **#84** 为召回分层多抽稀有类的考卷量不出线上精确率：精确率在线上预测里按类抽样量；定阈值与验收用两批独立论文，定阈值时给验收线留余量；加权只能核对、不能选切点；当随机样本用的批次要有自己的种子并核对构成
- **#85** 分桶之后先数每桶有多少个：几十个样本的桶上看到的退步，先在新抽的样本上复现，再当成根因去修或写成通过线；审计别人的结论时，自己的结论也过这一关
- **#86** prompt 与给模型的材料按机制推理定、读配对输出：判官分在天花板上、量表看不到证据强弱、一次生成的分差落在波动里，所以不一票否决；输出里核对过的具体错误才是反证；代码问题照旧用客观指标
- **#87** 改分类器的训练数据或阈值后，发布前用要发布的模型和现行模型在全库上逐条比判定、两个方向各抽读一批翻转：阈值会随新样本整体移动，留出集只评训练配方、评不到发布版；稀有类先找上游信号（如版面标签）再补样本

## 编辑纪律

- **禁止"后续实现"**：发现缺口 < 10 分钟能修就立刻修；否则立刻写入本文件计划追踪或 `docs/plans/`。代码 TODO 必须有对应追踪条目
- 编辑任何文件前先完整读取；单次修改控制在 50 行以内；不改请求范围之外的代码
- 编辑后立即清理未使用的 import、变量、死代码；不留注释墓碑（`// removed`、`// deprecated`）

## Git 安全纪律

本项目在 Windows 大小写不敏感文件系统上做过文件名大小写 rename，`git stash` / `git checkout -- <旧路径>` 会覆盖未提交的工作且难以恢复。

1. 一批修改通过 tsc / lint 后立即提交，不攒多批未提交改动
2. 禁止在有未提交更改时执行 `git stash`
3. 对比历史版本用 `git diff` 或 `git show <ref>:<path>`，不操作工作区
4. 禁止 `git checkout`，用 `git switch`（切分支）/ `git restore`（恢复文件）
5. 禁止对旧路径执行任何写操作（大小写不敏感 FS 上旧路径 = 新文件）
6. 破坏性命令黑名单：`git reset --hard`、`git clean -f`、`git rm --cached`（大小写冲突路径）
7. git 命令出错后禁止连锁操作，立即用只读命令（`git status`、`git log`）分析状态
8. 恢复用 `git reflog` / `git fsck --unreachable` 查找对象，`git show <hash>:<path>` 只读提取
9. 原子提交，每个 commit 只包含一个逻辑主题
10. **绝对禁止提交 .gitignore 中的文件，包括 `git add -f`**。被 ignore 说明不该提交：检查路径或修改 `.gitignore`，不强制添加

## 文档纪律

- 架构决策写入 `docs/plans/`，调研报告写入 `docs/research/`，不留在聊天记录里
- 每个决策文档包含 why + how + 当前状态 + 下一步
- 用户的中途修正也要持久化到文件

## 调研纪律

- **先查已调研清单**：`docs/research/INDEX.md` 末尾（90+ 项目），避免重复调研；其余调研纪律在 `docs/research/CLAUDE.md`（读 `docs/research/` 下文件时自动加载）
