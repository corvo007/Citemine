# ClawsGO Science 与「单 agent 基线」同题对比

> 日期：2026-12-02
> 起因：用户在讨论 ClawsGO Science 时问两件事：它是不是二道贩子；它 10 分钟出的综述是不是「调过的单 agent」的常规水平。用户 12-01 贴出它的一篇综述（题：PG–B₄C 在肿瘤组织中的细胞与亚细胞分布），我们用库里 10-28 跑过的同题 DR 对照，并让 Codex 在干净环境里写一篇作基线。
> 状态：单题单次，结论只用于校准竞品判断，不作泛化。

## 1. ClawsGO Science 是什么

只记公开可查的事实，来源见 §6。

- **公司与产品**：BitMiracle AI（BitMiracle Technology Limited，香港，数据放阿里云香港）。Product Hunt 2026-11-01 上线，当日第二。比 Claude Science（2026-06-30 beta）晚四个月，形态高度重合。
- **架构**：每个团队一台云端 Linux 主机（图形桌面 + 预装科研软件），单次任务最长 24 小时（本地设备 72 小时），关机不停；Quick / Solo / Delegate / Cluster 四种模式；云端浏览器、LaTeX 工作台、可复现图表、SSH 接实验室 GPU、macOS / Windows 桌面端。
- **模型**：自研 ClawsGO 1.5（Lithium / Silicon / Titanium，据第三方评测是开源基座后训练，基座未公开）+ Claude Sonnet / Opus / Fable + GPT 6.x。自研档只用在低价套餐，官网首页主推 Claude 与 GPT。按 token 计积分，主机不另收费。
- **有国内版**（clawsgo.cn）。Claude Science 要求 Anthropic 支持地区，国内用不了，所以它在国内的实际卖点是「可用的 Claude Science」。可持续性取决于上游对转售与地区的政策。
- **与 Claude Science 的差别只有两点**：云主机（Claude Science 跑在用户自己的机器、集群或 Modal 上，关机即停）；多模型加国内可用。其余（审查 agent、可复现图表、SSH、多 agent）两边都有。
- **没查到**的说法：「自研矢量图模型」。其隐私政策第 4 节写图片生成「runs on specialized model providers」，定价里图片按张单独计费，与调用外部生图服务一致。「已开源」的说法（ai123 一篇新闻）与 aiagentslist 标的闭源互相矛盾，未核实；搜索结果里的 `lsyfish/clawsgo-opensource` 自称是对 clawsgo.cn 的第三方复刻，不是官方仓库。

**skill 的价值**：SkillsBench（arXiv 2602.12670）上人写的 skill 平均提升约 16 个百分点，模型自己生成的 skill 无收益甚至为负；复核（arXiv 2611.33943）修正评分后提升约 15 个点，但 83 个任务里只有 30 个显著变好。含工具细节、踩坑经验、强制检查的 skill 有用，含教科书知识的没用。这些测试用的是上一代模型，当前代还剩多少未见数据。

## 2. 同题对比

**题目**：「PG–B₄C 在肿瘤组织中的细胞与亚细胞分布研究进展」（我们 10-28 跑过，`q-1793152592476-2wojeg`）。选它的理由：核心原始研究只有一两篇，模型难靠记忆写；关键数字在正文；库里有 2025–2026 年新文献。

**三份稿子**：

| 稿子 | 来源 | 存档 |
|---|---|---|
| CiteMine DR | 本库 10-28 运行，约 38 分钟，$0.85，69 篇引用 | 库内 `queries` 表 |
| ClawsGO Science | 用户 12-01 在其产品里用同一题生成，10 分 24 秒，52 篇引用（47 带 DOI） | `2026-12-02-clawsgo-pgb4c-review.md` |
| Codex 干净基线 | `codex exec`，模型 `gpt-6.2-sol`、`xhigh`，仅题目加「写一篇中文综述，保存为 .md」，7 分 46 秒，16 篇引用 | `2026-12-02-codex-clean-pgb4c-review.md` |

**一次作废的运行**：第一次 Codex 用本机默认配置，命令记录显示它读了 ClawsGO 的稿子、调用了 citemine 与 Zotero 的 MCP、加载了本机 skill 与记忆，结果作废。重跑时 `HOME` 与 `CODEX_HOME` 指向空目录，只带登录凭证、模型与联网搜索，命令记录里无 MCP 调用也无本机文件读取。**教训**：用本机 agent 做基线先隔离环境。

### 2.1 核对方法与结果

- **引用真实性**：对每个 DOI 查 Crossref，比对题名前五词与年份。ClawsGO 47 个 DOI、Codex 13 个 DOI 全部真实（个别差异是网络首发年与卷期年不同、标题含 HTML 标签、限流重试后通过）。三份都没有编造文献。
- **关键数字与判断**（出自我们那份报告，我没有重新打开原文逐条核对）：

| 项 | CiteMine | ClawsGO | Codex 干净基线 |
|---|---|---|---|
| 24 h 瘤内 36.7 ppm、48 h 肿瘤/血 4.4 | 有 | 无 | 有（经 Google Patents 上的京都大学专利核对） |
| 细胞摄取 28 ± 1 pg/cell | 有 | 无 | 无 |
| 同批实验颗粒聚在瘤周基质、不在癌细胞 | 有 | 无 | 无 |
| 跨阈值配对照射实验，残瘤体积无差异（低置信反例） | 有 | 无 | 无 |
| 溶酶体 | 任何 B₄C 制剂都无溶酶体 ¹⁰B 定量；不能声称到达胞质或核；观察不到胞质信号不等于没进胞质（检测限） | 小节标题「默认归宿」，依据是 DOX 衍生物 | 列为「值得验证的候选位置」，写明仅接枝 PG 的制剂没有数据，DOX 荧光只支持该衍生物 |
| 2025–2026 新文献 | 有 | 有 | 有（Huang 2026、预印本、专利） |

### 2.2 ClawsGO 稿的具体问题

1. **标题与正文的克制程度不一致**：第 4.1 节标题把溶酶体写成 PG–B₄C 的「默认归宿」，正文又承认本体没有数据，推测靠 DOX 衍生物外推。
2. **核心判断借用了衍生物的数字**：总结写「PG–B₄C 的载硼量已不是瓶颈」，依据是 ¹⁰B₄C–PG–DOX 在 4T1 细胞内 (4.92±0.36)×10¹¹ 个原子。第一次（作废）Codex 运行读过该文全文，报告同条件下无 DOX 的 ¹⁰B₄C–PG 为 (2.25±0.32)×10⁹，约差 200 倍；**我没有自己打开原 PDF 核对**，这一条需要核对后才能当事实引用。
3. 关于「中文期刊质量」：这篇来自《科学通报》。用户判断中文期刊对 STEM 意义不大。我最初把「我们没引这篇」当成检索漏洞，已撤回（教训 #85：单个样本不是根因；放弃清单已有「跨语言论文搜索」「中文注册 / 监管源」）。这篇我们库里没有的原因没查，可能是检索未召回，也可能是被质量过滤挡掉。第二点的真正问题是证据类型（衍生物、培养细胞），不是期刊。

### 2.3 Codex 基线的弱点

篇幅约 1.6 万字符，是 ClawsGO 的一半；引用里有 2 条专利、1 条预印本（ResearchGate 链接）、1 份作者 PDF 直链；第 16 条（碳化硼纳米带合成，*Chinese Physics B*）被用来支撑「碳化硼的电子能量损失谱研究」，题名看不出与 EELS 的关系，未核对正文。

## 3. 结论

1. **「调过的单 agent」不比裸的 Codex 好**：这个题上 ClawsGO 的引用核对流程只保证文献存在，没有保证克制与证据强度；Codex 反而更克制，也拿到了 ClawsGO 没有的专利转引数字。用户「一般单 agent 差不多是这个水平」的判断，这次得到支持。
2. **单 agent 能写出可用综述**，所以 CiteMine 的价值不能放在「能写出像样的综述」。
3. **CiteMine 仍有的、两个对照都没有的**：从原论文正文读到的非摘要级数字（每细胞 pg 量）、同一批实验里相互矛盾的发现（瘤匀浆高、癌细胞低）、反例、69 篇的广度，以及每个数字可回到原文段落。这些懂行的人看得出，普通读者不一定看得出。
4. **ClawsGO 的壁垒在环境与渠道**：云主机、长任务、国内可用；不在检索深度，也不在模型。
5. 该产品是一个更通用的系统，我们没有拿它的非文献能力（算分析、跑 GPU）做对比，不应由此推出别的结论。

## 4. 局限

- 每个系统一个题一次运行，Codex 这次可能发挥偏好，ClawsGO 的溶酶体问题也可能是偶然。
- 「CiteMine 数字更深」基于我们报告的摘要与片段，我没有把三份稿子的所有数字逐一对回原论文。
- ClawsGO 的花费未知，Codex 的花费未记录，无法比成本。
- 对照的 CiteMine 稿是 10-28 版，之后写作 prompt 与管线有改动（W-25、W-24 回撤等），现在重跑结果会不同。

## 5. 对 CiteMine 的启示

- **可借鉴**：ClawsGO 写作后用脚本批量核对作者、卷期与 DOI、按首次引用顺序重编号。我们已有引用核查，是否缺这一步未对照，见下一步。
- **标题与正文的克制程度要一致**：这是写作规则可以加的一条软约定（写成「通常如此」，不挂 MAJOR；W-24 的教训是不把单个观察写成硬规则），先在下次完整 DR 里观察是否出现。
- **不做**：不为这一篇加中文期刊源；不追云主机与通用科研 agent 形态（07-01 能力矩阵第 ① 格，非 CiteMine 战场）。

## 6. 下一步

1. （待用户定）打开 Zhang 2022 原文，核对 (2.25±0.32)×10⁹ 与 (4.92±0.36)×10¹¹ 的归属，再决定 §2.2 第 2 条能否对外引用。
2. （待用户定）把 ClawsGO / Codex 两篇与我们的稿子做一次逐数字对回原文的核对。
3. 对照我们的引用核查与 ClawsGO 的批量核对，看缺不缺这一步（先读 `Lib/Report` 与 DR Reviewer 的现有检查再定）。
4. 换一个药学临床题（如「司美格鲁肽对慢性肾病患者肾脏结局的证据」，`q-1793461179384-9otlae`）再跑一轮，样本从 1 变 2；该题 FLOW 试验广为人知，难度偏低，更适合挑一个 2026 年有新临床事件的题。

## 来源

- [ClawsGO Science 官网](https://clawsgo.science) · [隐私政策](https://clawsgo.ai/privacy)（2026-11-01 更新）· [Product Hunt](https://producthunt.com/products/clawsgo-science)
- [AI Agents List: ClawsGO Science](https://www.aiagentslist.io/agents/clawsgo-science)（模型、套餐、限制）· [SourceForge: ClawsGO](https://sourceforge.net/software/product/ClawsGO/)
- [arXiv:2610.30808](https://arxiv.org/abs/2610.30808)（BitMiracle AI Lab，用 ClawsGO Science 写成：Claude Opus 5.5 做研究决策，GPT 6 Astra 执行，Lean 内核验证）
- [Claude Science 公告](https://anthropic.com/news/claude-science-ai-workbench)（2026-06-30）· [Claude Science 文档](https://claude.com/docs/claude-science/overview)
- [SkillsBench, arXiv:2602.12670](https://arxiv.org/abs/2602.12670) · [复核, arXiv:2611.33943](https://arxiv.org/abs/2611.33943)
- 同题对比对象：Wang 2022（*Small* 18(37):2204044）、Huang 2026（*J Control Release* 399:115445）、张玉财 2022（*科学通报* 67(14):1546）
