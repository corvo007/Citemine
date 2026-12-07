# 个人博客选题清单（miosub + CiteMine）

> 2026-11-28。状态：选题清单已列，博客未搭、未开写。正文由用户自己写，AI 只负责提纲、核对事实和数字。

## Why

11-23 定了 CiteMine 完全开源、`docs/` 私有（`2026-11-23-open-source-release.md`）。11-25 用户想到：开源仓库是作品集，赞助、工作机会和关注度都从这里来。讨论后的结论是：

- `docs/` 维持私有。原样公开有三个问题：逆向、商业、个人内容不能公开；几百份过程文档没人读；AI 写的文风会让读者低估作者的判断力。
- 单独开一个**个人博客**（不放进 `website/`，项目会换，博客跟着人走）。从 miosub 和 CiteMine 里挑出能讲的内容，由用户慢慢写、慢慢更新，在 X 上宣传项目时一并宣传博客。
- 定位不说「比 CS 科班的人懂」，而是「领域判断 + 工程纪律 + 指挥 AI 把东西做出来」，让作品自己说话。

## How（已讨论的做法）

- 搭建尽量轻：用 Astro 或 Hugo 的现成模板，部署到 GitHub Pages 或 Cloudflare Pages，早点买自己的域名。
- 先写中文，有反响的文章再改写成英文，不一开始就承诺双语。
- X 上先发一个能独立读完的 thread，博客链接放在最后一条或回复里，因为 X 会给带外链的帖子降权。
- 节奏宁慢勿断：两周一篇，开站前先攒两三篇存稿。

## 底牌（核对过的数字）

| 事实 | 出处 |
|---|---|
| miosub：GitHub 公开仓库，**846 star**；2025-11-23 到 2026-07-19 共 743 个提交，发到 v3.1.9 | `gh repo view`、miosub `git log` |
| miosub 2026-06：30 日用户 1,064 人（5 月 249），DAU 峰值 111，中国大陆用户 85.4%，Windows 94.9% | miosub `docs/sentry-investigations/reports/user-behavior-report-2026-06/…md` |
| miosub Sentry：63 个修复已发布，126 个决定不修 | miosub `docs/sentry-investigations/README.md` |
| CiteMine：2026-03-13 到 2026-11-27 共 2,200 个提交；`src/` + `frontend/src/` 约 11.1 万行，docext C++ 约 1.28 万行 | `git rev-list --count HEAD`、`wc` |
| 时间线：半年里做了三个项目（MioSub → Akari → CiteMine）；CiteMine 7–9 月几乎停工，10–11 月提交 1,671 次 | `docs/research/2026-04-06-depth-vs-breadth-reflections.md`、`git log` |

## 选题

按系列分组。标 ★ 的是建议的头三篇。隐私一列的含义：**可公开** = 可以直接讲；**脱敏** = 去掉标识信息后再讲；**换例子** = 方法可以讲，案例要换掉。

### A. 总叙事（置顶）

| # | 题目 | 核心观点 | 素材 | 隐私 |
|---|---|---|---|---|
| A1 ★ | 一个药学硕士，用 AI 做了一个 846 star 的字幕软件和一个 10 万行的检索引擎 | AI 降低的是执行成本，不是思考成本；非 CS 背景的长处在于定义问题、构建论证 | 上面的底牌；depth-vs-breadth 反思 §2–3；`docs/first-principles.md` #0 | 脱敏：反思原文点评了具名的第三方开发者，要删掉 |
| A2 | 不做清单：我砍掉的二十件事 | 伪需求三问，加上能力矩阵（独占某一格才有理由存在） | `docs/plans/abandoned.md`；Elasticsearch：精确率持平、延迟 +51%，删掉后腾出 27 GiB（`2026-10-20-elasticsearch-retirement.md`）；不做阅读页、独立聊天页 | 脱敏：删掉期刊推荐和中文监管源两行；第一原则 #18、#19 原文的例子是反检测浏览器，要换例子 |

### B. 真实用户教我的事（miosub）

| # | 题目 | 核心观点 | 素材 | 隐私 |
|---|---|---|---|---|
| B1 ★ | 中文用户名让我的 C++ 子进程全部崩溃，两个项目踩了两次 | Windows 窄字符 API 会把 UTF-8 路径按 CP936 解读，`chcp 65001` 修不好；用户名、TEMP、argv 每一层都会出错 | miosub MIOSUB-A（215+ 次事件、122+ 个用户）、J、43、6；CiteMine 的 docext ORT/TATR 加载问题与延迟加载 hook 崩溃（`0xC06D007E`），见 `2026-10-26-desktop-app-and-hosted-frontend.md` §8.3、`docs/reports/2026-11-22-desktop-first-install-oobe.md` | 脱敏：去掉用户 ID、路径、虚拟机用户名、内网 IP |
| B2 | 最大的失败源是第三方 API 中转站 | 给普通用户的产品要假设用户会填错：`/v1/v1beta` 双前缀 327 次，429 限流占失败的 50.6%；API key 里混入不可见字符（MIOSUB-Q） | 6 月月报；MIOSUB-54、Q | 可公开，不点名中转商 |
| B3 | Sentry 的盲区：53 次开始，0 次完成，0 次报错 | 错误过滤会把系统级 kill 一起吞掉，要用埋点漏斗交叉验证 | miosub `issues/LOCAL-L2.md`：mac 包里漏了 `libwhisper.dylib`，SIGABRT 被"用户取消"的过滤规则屏蔽 | 可公开 |
| B4 | 监控代码自己制造了 bug | 可观测性代码也是代码：Sentry 钩子造成日志无限递归（一个用户 259 次事件）；3 秒的版本探测在冷启动时超时 | MIOSUB-1J、4K | 可公开 |
| B5 | 流量洪峰来了，产品没接住 | 用户最多的一个月，转化从 21.8% 降到 7.2%，次日留存 4.8%，但同时出现了两位月启动 150 次以上的重度用户；瓶颈在新用户的配置门槛 | 6 月月报 | 只用汇总数字 |
| B6 | 我的软件被公众号二次打包分发 | 重打包版本没装 VC++ 运行库，新电脑上 9 次开始 9 次失败；分发渠道不受你控制 | MIOSUB-7J、`week-2026-W23/W29.md` | 脱敏：不点名公众号 |
| B7 | 25 天发 16 个版本 | 首日采纳率约 70%；macOS 签名、ZIP 和 DMG 哈希不一致、自动更新都是坑；可以和 CiteMine 三平台首装实测合成一篇 | miosub `reports/2026-02-18-version-migration.md`；CiteMine OOBE 报告（Gatekeeper、SmartScreen、libfuse2） | 脱敏：同 B1 |

### C. 怎么指挥 AI 写代码

| # | 题目 | 核心观点 | 素材 | 隐私 |
|---|---|---|---|---|
| C1 ★ | 我给 AI 编程助手定的规矩，以及每条背后的翻车 | 规则从事故里长出来：改一处要 grep 全局、修根因、单次修改不超过 50 行、git 安全纪律 | miosub `CLAUDE.md`、`coding_guidelines.md`、`.claude/hooks/`；CiteMine CLAUDE.md 的原则和教训（要重写成公开版） | 可公开，要写成文章，不贴原文件 |
| C2 | 让 AI 按流程排查线上报错 | 硬规则：先 `git show <tag>` 看出事那个版本的代码，不对着最新代码推理 | miosub `.claude/rules/sentry-investigation.md` | 规则可公开；排查日志不公开（含用户信息，而且 sentry-investigations 是私有仓库） |
| C3 | 让一个不认识你代码的 agent 来测你的工具 | MCP 黑盒测试能暴露前提漂移；要故意用较弱的模型，因为强模型会替工具补上 workaround | `docs/research/2026-05-11-mcp-tool-feedback-investigation.md`：`ingest_papers` 的失败信息在 5 层链路里逐层丢失，最后硬编码成 `failed: []` | 可公开 |
| C4 | 局部都正确，组合起来却错 | 改了一个前提，就要 grep 所有依赖它的地方 | 第一原则 #20：`search_library` 一直搜全库，其余设计却假设只搜本库，两个月后以 38% 存储重复暴露；教训 #45：英文查询召回中文论文为零 | 可公开 |
| C5 | 补丁螺旋：同一个修复写了四版规则 | 信号本身区分不了两种情况时，规则只能在两类错误之间互换；遇到这种情况应该回去换信号 | 教训 #70、第一原则 #14：表格单元格换行写了 v1 到 v4，最后改用 PDF 上实际画出的横线 | 可公开 |

### D. 评测方法论（CiteMine，最有差异化的一组）

| # | 题目 | 核心观点 | 素材 | 隐私 |
|---|---|---|---|---|
| D1 | LLM 判官是度量工具，不是闸门 | 判官分数到了天花板、或者分差落在生成波动里时，不能一票否决；要读配对输出 | `docs/reports/2026-11-15-judge-gated-decisions-review.md`：回溯 23 条决定，其中 3 条恢复或采用 | 可公开 |
| D2 | 判官的"幻觉"一半是材料没对齐 | 74 条被标为不支持的论断里，38 条的数字就在被引段落里，只是落在判官材料截断的 1,500 字之后 | 教训 #77 | 可公开 |
| D3 | 考卷精确率 0.86，线上只有 0.48 | 为测召回而分层多抽稀有类的考卷，量不出线上精确率 | 教训 #84 | 可公开 |
| D4 | 43 张表撑不起一个根因 | 分桶之后先数每桶有几个样本：那个"退步"在新抽的 600 篇论文上消失了，而在此之前已经按它白重训了两次 | 教训 #85 | 可公开 |
| D5 | 评测说它没用，可能只是评测看不见它的用途 | 撤掉一个输入前，先 `git log -S` 查清它当初是为什么加的 | 教训 #80 | 可公开 |

### E. 领域与性能硬货

| # | 题目 | 核心观点 | 素材 | 隐私 |
|---|---|---|---|---|
| E1 | 在约束框里选 PDF 提取方案 | 违反一条硬约束的 SOTA 等于零；最终选的方案 82 MB、20 ms/页、表格 95.8% | `docs/research/2026-03-25-pdf-extraction-benchmark.md` | 脱敏：不贴论文原文样本 |
| E2 | 非 CS 背景的人自己写 CTC 强制对齐 | C++ 生态没有轻量的对齐库，Viterbi 自己写约 200 行；换模型后许可证从 NC 变成 Apache 2.0 | miosub `docs/plans/CTC强制对齐模型调研报告_2026-02-15.md`、`cpp-ort-aligner/` | 可公开 |
| E3 | 人声分离：先测再集成 | GPU 是硬约束（GPU 约 9 倍实时，CPU 约 0.1 倍）；降噪可能反而伤害识别；内存从 3 GB 降到 300 MB | miosub `docs/plans/2026-02-09-vocal-separation-research.md`、MelBandRoformer.cpp 的 Vulkan 日志 | 必须注明 fork 自上游作者，109 个提交里 53 个是上游作者的 |
| E4 | 构建选项写着 ON，不等于二进制里有这个能力 | 发布前用 `nm`/`otool` 核实：写的是 Vulkan + 4 线程，实际发出去的是单线程 CPU，修好后 282 → 74 ms/表；CoreML 实际只有 770/1,400 个节点落在加速器上 | 教训 #79、#71 | 可公开 |
| E5 | 改一处缓存写法，成本从 ¥7 降到 ¥1.2 | 前缀缓存是精确匹配，消息只能往后追加；并行起跑的 agent 要错开 | 教训 #50、#72 | 换例子：#72 的原题是实验室课题 |
| E6 | 名额该按排名给，不该按谁先到 | 30 次运行里有 27 篇排名更高的论文被挤掉，修复后 6 次全部正确 | 教训 #76 | 可公开 |
| E7 | LLM 输出不可信的两种方式 | 空正文也被记成"成功"（要看 `finish_reason`）；JSON 缺字段导致崩溃（类型守卫放在解析的边界） | 教训 #73；miosub MIOSUB-3A、76 | 可公开 |
| E8 | 一套 AI 管线最后长成了 CPU | 同一批约束长出同一批解法：只读工具调用并发而写入按序（乱序执行 + 按序提交）、多源竞速取先到（对冲请求，不是分支预测）、入库写攒批再落盘（写合并）、入库后只失效受影响的检索缓存条目而非整表（按行失效）、被端点截断的正文续写而非重写（可恢复指令 + 前进保证）。两处只有我们有：投机要花真钱且会占共享限流，所以必须有界并真的中止；而唯一能突破阿姆达尔上限的路是改产品语义（关思考、缩减篇幅），处理器绝不许这么做。还没做的那一项在硬件里有现成答案：章与章串行只因把前文全文拼进上下文，这是假依赖，对应寄存器重命名 | `docs/reports/2026-12-07-dr-and-quick-search-latency-work.md`、`docs/retrieval-pipeline.md`、`src/Lib/Concurrency/`、教训 #50、#54、#72、#73、#76 | 可公开（不贴库内论文原文与 trace 原始文件） |

## 绝对不写（也不据此改写）

- 逆向第三方接口、WAF、反爬、下载链路、机构订阅：`docs/research/2026-04-27-s2-internal-api-reverse-engineering.md`、教训 #62–#68、`2026-05-17-browser-extension-elsevier-handoff.md`、`2026-04-24-browser-download-design.md`、`2026-04-25-anti-detect-browser-evaluation.md`、`2026-10-20-regional-regulatory-databases.md`
- 期刊数据（`journal_data/` 不是公开来源）、商业与代码保护策略（`2026-04-10-commercial-model-revision.md`、`2026-10-26-thin-client-server-acquisition.md`、`2026-04-24-code-protection-and-distribution-strategy.md`）
- 实验室课题（BNCT 相关的 DR 运行）
- miosub：`.env`（有真实密钥，截图和录屏时避开）、`docs/sentry-investigations/` 里的用户 ID、城市、硬件、路径，`docs/user-feedback-log.md` 里的昵称，二次打包者的名字，`prompt_best_practice.md`（Google 文档的全文拷贝），`MelBandRoformer.cpp/autoresearch/`（karpathy 的项目）

## 下一步

1. 用户确认头三篇（建议 A1、B1、C1），以及中文先行
2. 搭博客骨架：选模板、买域名、部署
3. 用户写 A1 初稿，AI 核对里面的数字和出处
