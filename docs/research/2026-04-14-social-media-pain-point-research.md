# 社媒痛点调研：学术文献检索需求分析

> 创建日期：2026-04-14
> 状态：进行中
> 目的：从社交媒体（小红书、知乎、B站、Reddit 等）收集真实用户痛点，指导 CiteMine 的开发优先级和产品定位

## 为什么做这个调研

### 动机

竞品调研（`2026-04-06-commercial-competitive-landscape.md`、`2026-03-30-open-source-landscape-survey.md`）覆盖了 90+ 开源项目和 49 家 SaaS，但视角是**产品→产品**的横向对比。缺少的维度是**用户→需求**的纵向挖掘——用户在社媒上自发描述的痛点，是未被产品文档和 README 过滤的原始信号。

### 调研目标

1. **了解用户怎么描述需求**——用户的语言 ≠ 开发者的语言。"扒干净论文"比"high recall retrieval"更能指导文案和 UI 设计
2. **发现未预料的功能方向**——用户的需求组合可能超出我们的预设（如"只要特定会议的论文"这种过滤需求）
3. **竞品在用户眼中的真实口碑**——README 说"comprehensive"，用户说"很不全"，后者是真相
4. **识别不同学科的需求差异**——CS/AI（论文公开获取）vs 药学/生医（付费墙）的痛点结构不同

### 不是什么

- 不是验证"需求是否存在"——我们自己就是用户，实验室同学是前 5 个
- 不是做 GTM 或获客——0 用户阶段不做商业化（参见 `feedback_no_premature_business_models.md`）
- 不是系统化的用户研究——是灵感收集 + 定位校准

## 调研范围

### 平台

| 平台 | 特征 | 价值 |
|------|------|------|
| 小红书 | 中文学术用户，偏实用，痛点直白 | 痛点密度高，评论区对话有深度 |
| 知乎 | 中文深度讨论，长回答 | 方案对比、工具推荐、原理讨论 |
| B 站 | 视频演示为主 | 评论区偶有痛点，但密度低于文字平台 |
| Reddit | r/AcademicPaper, r/MachineLearning, r/bioinformatics | 英文社区，更技术化，药学/生医子版块 |
| Twitter/X | 学术圈 KOL、工具作者 | 短评 + 链接，适合追踪新工具动态 |

### 关键词

中文：论文检索 AI、deep research 文献、学术搜索工具、文献综述工具、论文管理、AI 读论文、全文检索
英文：academic search tool、literature review AI、paper discovery、deep research papers、full-text retrieval

### 关注维度

每篇帖子/讨论提取：
- **用户画像**：学科背景、使用场景（写综述/选题调研/日常追踪）
- **痛点原声**：用户原话，不做意译
- **试过的工具 + 评价**：正面和负面都记录
- **未被满足的需求**：工具没做到但用户想要的
- **与 CiteMine 的关系**：已解决 / 部分解决 / 未覆盖

---

## 帖子分析

### #1 小红书：Linkelda —— "或许有没有更好的替代方案"

**来源**：https://www.xiaohongshu.com/discovery/item/69db43e80000000022003852
**发布**：2026-04-13（采集时 1 天前）| 天津
**互动**：77 评论 / 944 赞 / 1205 收藏（收藏 > 赞 = 典型工具型内容）
**标签**：#ai #ai顶会 #acl #iclr #icml #claudecode

#### 帖子原文

> 想求问各位大佬们，当想要了解一个小领域论文的时候，现在有没有什么开源的deep research的东西能找这些论文找的很全的？比如针对p1的问题，我要把这方面的文章扒干净且严格遵循我的指令（只要这几个会议的）。
>
> 个人观点：
> 1. 图中是GPT-5.4-pro做的，非常全非常全，它运行了60min。运行结果见p2-3
> 2. 然后Gemini pro的deep research的话个人认为很不全。
> 3. 我之前也尝试过wispaper，但感觉其实也没有完全扒到我预期的程度
> 4. 但我认为这个问题的难度其实并不大。。。或许没必要上GPT-pro。或许最近很火的有没有什么开源auto-research能够达到一个效果？有没有uu们知道有什么也能调研到扒干净这方面论文的程度、且严格遵循我指令要求（比如只要什么什么会议的）？

#### 用户画像

CS/AI 方向研究者（关注 ACL/ICLR/ICML 顶会），有付费能力（用过 GPT-pro $200/月），对工具有判断力（能区分 recall 差异），偏好开源方案。

#### 评论区关键声音

| 用户 | 原声 | 分析 |
|------|------|------|
| **momo**（置顶） | "我帮你用自己写的开源工具做了一下，找到58篇文献…被xhs识别为广告，被折叠了" | 有人已经在做类似工具，说明需求真实且有人愿意投入开发 |
| **Linkelda**（OP） | "给你顶上去了 看了下确实可以" | OP 验证了该工具的效果 |
| **菜狗Neo** | "我不理解为啥要用ai干这个，其实arxiv,google学术，搜一下关键词然后自己筛选一下不花时间的" | 反方观点：低频用户觉得手动搜索够用 |
| **MOMO** | "别人一下午做完的事，你自己搜一周。" | 对反方的反驳：高频用户（写综述/系统性回顾）痛感强烈 |
| **粽** | "写一系列skill能做，正在给老板干这活" | 有人用 Claude Code skill 在做，说明 agent 方案可行 |
| **Linkelda** | "蹲蹲你们开源" | 开源需求明确 |
| **Cgamer** | "codex的web search能力全面领先。" | Codex（OpenAI）被认为搜索能力强 |
| **消失的圆子** | "请问gpt5.4还会出现造文献的情况嘛" | **引用幻觉是核心顾虑**——用户不信任 LLM 生成的参考文献 |
| **observer** | "codex 5.4 medium + exa paper search skill 或许还可以加上 alphaxiv skill 和 huggingface paper skill 绝对够用了吧，做ai的一大好处就是绝大多数论文都可以通过公开途径搜索到，省去了对接学术数据库的麻烦" | CS/AI 论文公开获取是该领域的结构性优势；组合 skill 方案已有实践 |
| **momo**（另一位） | "有一个开源的ai reader项目能搜25年及之前的顶会" | 市面上已有部分解决方案 |

#### 提炼的痛点

| # | 痛点 | 用户原话 | 强度 | CiteMine 覆盖度 |
|---|------|---------|------|----------------|
| 1 | **全面性（Recall）** | "扒干净"、"非常全" | 极高 | DR 管线设计目标就是 high recall |
| 2 | **可控性** | "严格遵循我的指令，只要这几个会议的" | 高 | 部分覆盖：有 library 筛选，但无会议/期刊级过滤（待开发） |
| 3 | **引用可信度** | "还会出现造文献的情况吗" | 高 | 完全覆盖：证据溯源到原文段落，不存在幻觉引用 |
| 4 | **成本** | "没必要上 GPT-pro" | 中 | 完全覆盖：开源 + 自选 LLM，可用便宜模型 |
| 5 | **开源** | "蹲蹲你们开源" | 中 | 完全覆盖：CiteMine 100% 开源 |
| 6 | **速度** | GPT-pro 跑了 60 分钟 | 低（用户可接受） | CiteMine DR 30-60 分钟，快搜 ≤30s |

#### 关键洞察

**1. CS/AI vs 药学/生医 的结构性差异**

observer 的评论一针见血："做 AI 的一大好处就是绝大多数论文都可以通过公开途径搜索到，省去了对接学术数据库的麻烦。"

这恰好**反证了 CiteMine 在药学/生医领域的定位**：
- CS/AI：大部分论文在 arXiv 公开获取 → Codex + Exa skill 就够用
- 药学/生医：大量论文在 Nature/Elsevier/Wiley 付费墙后 → 需要全文提取管线（SciHub/Unpaywall/PMC/Elsevier XML/Wiley TDM）

CS 用户的痛点是"搜全"，药学用户的痛点是"搜全 **+ 拿到全文**"——后者门槛更高，竞品更少。

**2. 合法全文获取的方向——Zotero 模式**

付费墙论文无法合法公开获取，但用户往往有机构权限（大学图书馆订阅）。Zotero 的做法是连接用户已有的浏览器（带机构登录态）来下载论文——不帮用户偷论文，帮用户用已有的权限下载。

CiteMine 已有 Patchright（headless browser），技术上可复用。这个方向可以解决全文获取的合法性问题，同时覆盖用户已有但懒得手动用的机构权限。后续探索方向，非当前优先级。

**3. "收藏 > 点赞"的信号**

1205 收藏 vs 944 赞——用户在收藏这个帖子以备后用，说明这是一个"等待解决方案"的需求，而不是一个"看看就好"的话题。工具型内容的典型特征。

**4. 会议/期刊级过滤是刚需**

OP 明确要求"只要 ACL/ICLR/ICML 的论文"。这不是 nice-to-have——在 CS/AI 领域，会议等级直接决定论文质量（顶会 vs 非顶会）。CiteMine 当前有 journal quality 数据（23,442 本期刊），但没有 venue-level 过滤的 UI/API 暴露。待前端开发时考虑。

**5. "难度不大"的判断是对的**

OP 说"这个问题的难度其实并不大，没必要上 GPT-pro"。他是对的——文献检索本质是信息检索（搜索 + 过滤 + 排序），不是推理任务。这验证了 CiteMine 的架构选择：用 reranker/embedding 等专用模型做检索，LLM 只用于需要推理和生成的任务（教训 #19）。

### #2 小红书：ata —— "文献检索AI工具测评总结（个人向）"

**来源**：https://www.xiaohongshu.com/explore/67d7800b000000000900c00b
**发布**：2025-03-17 | 互动：1891 赞 / 2943 收藏 / 63 评论
**标签**：#文献查找 #论文 #文献综述 #SCI论文

#### 用户画像

跨学科研究者（测试主题含兽医/动物科学方向"Postpartum sow care"，非纯 CS）。有付费工具使用经验（Undermind、Elicit）。

#### 核心内容：11 个工具对比表（图片提取）

| 工具 | 文献真实 | 相关度 | 质量 | 数量 | 速度 | 详细度 |
|------|---------|-------|------|------|------|-------|
| **Undermind** | 真实 | 高 | 高(含付费文献) | 几十至100+ | 5-8min | 非常详细 |
| ChatGPT DR | **偶尔编造** | 较高 | 较高 | 几十至100+ | 10-20min | 较详细 |
| Gemini 2.0 DR | 真实 | 较高 | 一般 | 几十至100+ | 5min | 较详细 |
| Grok 3 DS | **偶尔编造** | 较高 | 较高 | ≤10 | 2min内 | 一般 |
| Perplexity DS | 真实 | 较高 | 一般 | 几十 | 3min | 一般 |
| DeepSeek-R1 | **偶尔编造** | 较高 | 一般 | ≤10 | 看卡不卡 | 一般 |
| ScienceDirect AI | 真实 | 一般 | 高(含付费文献) | ≤5 | 0.5min内 | 一般 |
| Elicit | 真实 | 较高 | 较高 | 免费4/付费8 | 5-8min | 一般 |
| Consensus | 真实 | 较高 | 较高 | 几十至100+ | 0.5min内 | 一般 |
| 秘塔AI | 真实 | 较高 | 一般 | 几十至100+ | 3min | 较详细 |
| Storm AI | 真实 | 较高 | — | ≤15 | 3min | — |

#### 帖子原文心得

> 1. Undermind最适合做大量文献的综述，尤其是刚进入一个领域
> 2. 想要经常快速找几篇文献，可以用Grok，ScienceDirect AI，Consensus这些快速、免费、量大、文献质量较高的AI工具
> 3. 其他AI工具，包括ChatGPT，Gemini，适合在上述情况没找到合适的文献时进行补充
>
> ⚠️ 避坑提醒
> 1. 所有AI就算文献真实，回答都可能胡编乱造！
> 2. 关键文献务必溯源原始数据库！

#### 评论区关键声音

| 用户 | 原声 |
|------|------|
| 芦苇荡 | "Undermind永远的神" |
| momo | "在哪些学科领域用undermind更合适呢？" |
| 不懂也没事君（92赞） | "牛排（Undermind）管饱，汉堡（Grok）快餐救急，刺身（ScienceDirect AI）新鲜但得排队，实在不行就去小吃摊（ChatGPT）凑合两口，但回家拉不拉肚子就不好说了" |

#### 提炼的痛点

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| **Undermind 是标杆但贵**（$200/月） | 高 | CiteMine 开源免费，DR 管线对标 Undermind |
| **引用真实 ≠ 回答正确**："文献真实，回答都可能胡编乱造" | 高 | CiteMine 证据溯源到段落，回答基于原文而非 LLM 知识 |
| **速度 vs 质量 tradeoff**：只有 Undermind 是"非常详细" | 中 | DR 30-60min 符合 deep 场景；快搜 ≤30s 覆盖快速场景 |
| **通用 LLM 不可靠**：ChatGPT/Grok/DeepSeek 偶尔编造 | 极高 | 不依赖 LLM 生成引用，从真实数据库检索 |

---

### #3 小红书：一只医学图像帕鲁 —— "arxivsub-skill找论文还是太好用了"

**来源**：https://www.xiaohongshu.com/explore/69d84751000000001a036418
**发布**：2026-04-10（采集时 4 天前）| 互动：225 赞 / 329 收藏 / 1 评论

#### 用户画像

医学图像方向研究者，但搜的是 CS/AI 论文（多模态融合）。使用 Cursor + arxivsub-skill。

#### 帖子原文（节选）

> 此时我的核心目标是找"多模态"+"对齐"+"融合"……已经不想像浏览器搜索那样做关键词搜索了，于是又打开cursor并拿出arxivsub-skill来试试，直接说人话："你帮我找找论文，我不记得具体的名字，我只知道是一个很大的多模态融合框架那种，什么视频，图像，语音，文字，等等等等"
>
> 这么模糊的提示词，但还真的能准确找到相关的论文

#### 提炼的痛点

| 痛点 | 原声 | CiteMine 覆盖度 |
|------|------|----------------|
| **自然语言搜索** | "说人话"、"不想做关键词搜索" | 部分覆盖：Planner 做跨语言 rewrite，但 UI 未暴露"模糊搜索"模式 |
| **时效性过滤** | "有2025顶会或者2026arxiv最新的吗" | 部分覆盖：有时间排序，但无显式"只看最近N年"过滤 |
| **arXiv 局限性** | skill 只能搜 arXiv，不覆盖期刊 | CiteMine 优势：PubMed/S2/CrossRef/OpenAlex 全覆盖 |

---

### #4 小红书：猫薄荷不好吃 —— "Pubmedpro（MedCite）的AI部分不好用！"

**来源**：https://www.xiaohongshu.com/explore/69c0b799000000002103b47c
**发布**：2026-03-23 | 广东 | 互动：9 评论
**标签**：#文献查找 #医学SCI #pubmed #MedCite

#### 用户画像

**医学/微生物学方向研究者**，搜索 Alloprevotella 和 NAFLD（非酒精性脂肪肝）。正在做肠道菌群方向的文献综述。

#### 帖子原文

> 它的确不会乱编不存在的文献，但它的学术AI会移花接木啊！我通过学术AI搜Alloprevotella和NAFLD，想的是帮我汇总下，让我更新一下近5年的研究，结果它根本就是乱编的，把Akkermansia的文献结论，给我编成Alloprevotella。亲，你都拿到具体文献了，你睁眼看看这是一个细菌吗？

#### 评论区关键声音

| 用户 | 原声 | 分析 |
|------|------|------|
| **猫薄荷不好吃**（OP） | "我之前用着也还行。然后就这样了……我现在很担心，以前的有没有问题，因为之前发现没问题，所以有个别没有去验证……" | **信任坍塌效应**：一次错误 → 怀疑全部历史结果 |
| 飙着拖拉机 | "我做了一个用自然语言来查询pubmed论文的工具" | 又一个自己造轮子的人 |
| 飙着拖拉机 | "正常没有用中间键钩子和约束性回复，大模型最喜欢的事儿就是胡编乱造" | 技术用户：无约束的 LLM = 必然幻觉 |

#### 核心洞察：引用可靠性的三层模型

| 层级 | 描述 | 危险程度 | 可发现性 |
|------|------|---------|---------|
| L1 | 论文根本不存在（纯幻觉） | 中 | 高（查 DOI 即知） |
| **L2** | **论文存在但结论被张冠李戴（移花接木）** | **极高** | **极低（需逐篇核实原文）** |
| L3 | 论文存在且结论正确 | — | — |

MedCite 的问题在 L2——论文真实存在，但把 Akkermansia（阿克曼氏菌）的研究结论移花接木到 Alloprevotella 上。这比纯幻觉更危险，因为用户看到真实 DOI 后会放松警惕。

**CiteMine 的段落级证据溯源恰好解决 L2**：用户可以看到引用的原文段落，立刻发现"这段话说的是 Akkermansia，不是 Alloprevotella"。

#### 提炼的痛点

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| **结论移花接木（L2 幻觉）** | 极高 | 完全覆盖：段落级证据溯源 |
| **信任坍塌** | 极高 | 覆盖：每条引用可独立验证 |
| **近 5 年文献汇总** | 高 | 覆盖：时间范围检索 |
| **小众微生物方向** | 中 | 取决于 PubMed/S2 的覆盖 |

---

### #5 知乎：生物帮SA —— "测评几款常用AI工具在文献检索中的表现"

**来源**：https://zhuanlan.zhihu.com/p/1991077212233962531
**发布**：2026-01-04 | 北京 | 5 赞
**作者**：生物帮SA（清华博士团队创建的生物领域平台）

#### 测试设计

两个任务覆盖主流 + 小众领域：
- **Task 1**：检索近 5 年 CRISPR 领域主刊文献（主流领域）
- **Task 2**：综述果蝇 PKD2 蛋白研究进展（小众领域）

#### 测试结果

| 工具 | Task 1（CRISPR） | Task 2（PKD2） |
|------|------------------|----------------|
| **ChatGPT** | 无编造，但偏好子刊非主刊 | 第 3 篇不存在；追问后换了一篇还是错的 |
| **DeepSeek** | 理解"主刊"更准确；但拒绝给出标题列表 | 标题与 DOI 不匹配（论文存在但标题编造） |
| **Gemini** | 第 1 篇标题就错；纠正后还是错 | 第 1 篇错，纠正后仍错 |

#### 核心洞察

**小众/垂直领域是 LLM 文献检索的死穴。** CRISPR（主流 + 大量训练数据）三个工具勉强可用，PKD2（小众 + 训练数据稀疏）全部翻车。这不是个别模型的问题，是 LLM 架构的固有缺陷——生成式模型无法保证检索到真实存在的论文。

**CiteMine 的结构性优势**：从 PubMed/S2/CrossRef 真实检索，不依赖 LLM 的参数记忆。小众领域只要论文在数据库中存在，就能被检索到。

---

### #6 知乎：zhaohongxin0 —— "2026年了，AI写综述哪家强？横评 Consensus、CNKI、chatPubMed"

**来源**：https://zhuanlan.zhihu.com/p/2006075579796039368
**发布**：2026-02-14 | 上海 | 12 赞
**注意**：疑似 chatPubMed 软广，但痛点描述真实

#### 测试主题

**"SGLT2抑制剂在糖尿病肾病中的肾脏保护作用"** —— 精确命中 CiteMine 的药学定位。

#### 各工具评价

| 工具 | 定位 | 致命问题 |
|------|------|---------|
| **Consensus** | 学术问答，不是综述工具 | 最多 50 篇，无章节结构，只生成几百字回答 |
| **Open Evidence** | 临床问答 | 仅限美国执业医生注册，国内无法使用 |
| **CNKI 研究助手** | 中文综述 | 60+ 元/篇，英文文献覆盖不足，篇幅短 |
| **ChatGPT/DeepSeek** | 通用 LLM | 引用编造，无法溯源 |
| **chatPubMed** | PubMed 综述生成 | 3 元/篇，但可能是广告宣传 |

#### 提炼的痛点（排除广告偏差后）

| 痛点 | 原声 | 强度 |
|------|------|------|
| **综述写作极耗时** | "没有两三周别想搞定" | 极高 |
| **问答 ≠ 综述** | Consensus/Open Evidence "根本不能生成综述" | 高 |
| **中文工具英文覆盖差** | CNKI "做SCI论文综述需要的英文文献覆盖不足" | 高 |
| **PDF 下载是痛点** | chatPubMed 宣传"8源并发下载" | 中 |
| **期刊质量指标** | 用户要看 IF、JCR 分区、中科院分区 | 中 |
| **导出格式** | Word + Zotero 兼容性 | 中 |
| **价格敏感** | CNKI 60 元 vs chatPubMed 3 元 | 高（学生用户） |
| **目标用户画像** | 医学研究生、临床医生、SCI 写作者、PI | — |

---

### #7 Reddit r/biotech —— "Pharma R&D people - What's your opinion of these AI Co-Scientist platforms?"

**来源**：https://old.reddit.com/r/biotech/comments/1qm3apo/
**互动**：22 赞 / 59 评论

#### OP 原文（节选）

> I have yet to find a single senior scientist who uses these tools in their job. You hear about the deals being signed and partnership announced but I'm looking for the "in-the-trenches" review of what this tech allows you to do.
>
> It feels like there is a lot of marketing hype, but in practice, it's just literature mining tools?
>
> P.S. Does "reading 10 million publications and abstracts" sound impressive, or sound like it's going to be mostly irrelevant noise.

#### 评论区关键声音

| 用户 | 原声 | 赞 |
|------|------|-----|
| Aviri | "Hammers searching desperately for nails." | 73 |
| Certain-Anxiety-6786 | "They all feel like demos being pitched as a useful tool" | 72 |
| sciliz | "legitimate innovation in the reasoning and agent aspects of AI... We are using KOSMOS from FutureHouse to analyze data" | 37 |
| **cLignite** | 引述高级科学家："**It is very difficult to convince me of something that I don't already know in my field. Especially when they cite my own papers back to me.**" | 11 |
| unusually_awkward | "Generative AI for target discovery is basically an undergrad figuring out the cure for cancer because they discovered publication abstracts on Pubmed two weeks ago" | 21 |
| halfchemhalfbio | "AI could be stupider than actual human intelligent" / "trash in and trash out" | 18 |
| **AtomicBananaSplit** | "I sat in a room and **explained to someone all the ways their ChatGPT had combined different concepts incorrectly**" | 14 |
| Prettylittleprotist | "Elizabeth Holmes all over again" | 10 |

#### 提炼的痛点

| 痛点 | 强度 | 与 CiteMine 的关系 |
|------|------|-------------------|
| **Hype fatigue**：药企 R&D 对 AI 工具极度怀疑 | 极高 | CiteMine 定位不是"AI Co-Scientist"，是检索引擎——诚实的定位更能赢得信任 |
| **Expert knowledge gap**：AI 告诉专家他们已知的东西 | 高 | DR 的价值是帮人**进入**新领域，不是教专家自己的领域 |
| **概念混淆**：ChatGPT 把不同概念错误组合 | 极高 | = 小红书 #4 的"移花接木"，段落级溯源是解法 |
| **噪音 > 信号**："10 million publications = mostly irrelevant noise" | 高 | 精准检索比海量检索更重要——reranker + entity-aware FTS 是对的 |
| **"就是文献挖掘工具"**：OP 把 AI Co-Scientist 解构为 literature mining | 中 | 验证 CiteMine 专注检索而非假装"AI 科学家"的定位 |

---

### #8 Reddit r/pharmacy —— "Using AI to guide answers, find reliable studies and guidelines"

**来源**：https://old.reddit.com/r/pharmacy/comments/1sic8y1/
**互动**：约 13 条评论

#### OP 原文

> I still rely on Lexicomp, UpToDate, and Micromedex for solid drug and disease info, but I'm wondering if there are any AI tools you use for quick answers or to help guide your thinking.

#### 评论区关键声音

| 用户 | 原声 | 赞 |
|------|------|-----|
| **DrBosnak** | "I use AI mostly to **organize my thinking, not to make final decisions**... But I still always go back to Lexicomp, Micromedex, UpToDate, and the original guideline before trusting the answer. AI is useful as a starting point" | 14 |
| justdawdling | "I use OpenEvidence... It makes seemingly convincing write-ups but when you dive into the citations, **I find OE often overstates something stronger than it actually is or misinterprets it altogether**. It's also not an appraiser of the evidence" | 0 |
| LoogyHead | "Open Evidence is good when I want to find a paper... But **it's not able to think critically for me**" | 2 |
| **XmasTwinFallsIdaho** | "I've had **younger docs use it to justify dosing** rather than going to the source material. You should know how this works as somebody's going to **use it to do something dumb someday**" | 1 |
| NotSoEasyToControl | "Just get good at looking up guidelines and finding what you need" | 4 |
| shesbaaack | "We literally learn how to research and find studies in pharmacy school, stop being complacent" | -3 |

#### 提炼的痛点

| 痛点 | 强度 | 与 CiteMine 的关系 |
|------|------|-------------------|
| **AI 是起点不是终点**：每个评论都强调"starting point + verify" | 极高 | CiteMine 的段落级溯源让 verify 步骤更轻——不用再去数据库重搜 |
| **证据夸大/误读**：OpenEvidence "overstates or misinterprets" | 高 | = L2 移花接木的英文版。段落级溯源让用户立刻看到原文 |
| **专业数据库仍是金标准**：Lexicomp/UpToDate/Micromedex | 极高 | CiteMine 不是替代这些工具，是**论文检索层**的补充 |
| **年轻医生危险使用**：用 AI 结论做临床决策 | 中 | 超出 CiteMine 范围（临床决策支持 ≠ 文献检索） |

---

### Twitter/X 采集结果

Twitter 搜了三轮（通用关键词 / 幻觉专题 / 竞品名），痛点密度远低于小红书和 Reddit——推文以工具推荐列表和产品发布为主，缺少深度讨论。

**有价值的数据点**：

| 来源 | 内容 | 赞 | 分析 |
|------|------|-----|------|
| Mushtaq Bilal, PhD（2023-03） | "ChatGPT creates fake citations. Bing cites sources but not journal articles. So, you can't use them for literature review." 推荐 Inciteful | **8,712** | 2023 年至今仍是该话题最热推文——引用幻觉是持久叙事 |
| Rolf Degen（2023-03） | 引用研究："ChatGPT conjured up fabricated references when asked to perform a literature review, predominantly spat out non-existent papers" | 95 | 学术界对幻觉问题的早期警告 |
| Tahzib Mahmud Rifat（2026-04-14） | "Medical databases miss most engineering journals. Engineering databases miss most clinical literature. Search only one side. Find only one side." | — | **跨库盲区**：精确描述 CiteMine 多数据源架构解决的问题 |
| Faheem Ullah（2025-12，770赞） | AI 工具分类：Finding papers = Bohrium/Litmaps/**Undermind**；Reading = Outread/Scholarcy；Writing = Paperpal/Grammarly | 770 | Undermind 被归入"发现论文"类——与 CiteMine 同赛道 |

**平台评估**：Twitter 不适合痛点挖掘（280 字符 + 广播形态），但适合追踪新工具发布和 KOL 观点。后续如需持续监控可低频扫描，但不作为痛点调研的主要来源。

---

## 英文社区补充数据（WebSearch 采集）

### 引用幻觉的量化数据

| 来源 | 发现 |
|------|------|
| Nature（2024） | LLM 生成的引用中约 **36% 是编造的** |
| Fortune/GPTZero（2026-01） | NeurIPS 2025 论文包含 **100+ 条 AI 幻觉引用** |
| GPTZero（2026） | ICLR 2026 发现 **50+ 条幻觉引用**，被 3-5 个审稿人漏过 |
| 研究统计 | 科研人员**每周花约 7 小时**做文献检索 |

### 英文工具生态

- **Elicit**：138M+ 论文库，sentence-level citations，专注可验证性
- **Semantic Scholar**：AI 驱动搜索，免费，广泛使用
- **OpenEvidence**：临床证据问答，仅限美国 NPI 持有者
- **KOSMOS (FutureHouse)**：被 r/biotech 药企科学家提到的 tailored LLM
- **DistillerSR / EPPI-Reviewer**：系统综述专用工具，>80% 特性覆盖
- **71% 的系统综述工具**专为 healthcare/biomedical 设计

---

## 待分析（后续补充）

- [x] ~~Reddit~~：通过 Playwright 访问 old.reddit.com（2 个帖子已分析）
- [x] ~~Twitter/X~~：痛点密度低，已采集关键数据点
- [ ] B 站：视频评论区
- [ ] Reddit：更多子版块（r/MachineLearning, r/bioinformatics, r/labrats）

---

## 跨帖综合分析

### 痛点热力图：按学科 × 痛点 × 语言社区交叉验证

| 痛点 | CS/AI（中文） | 生物学（中文） | 药学/医学（中文） | 药企R&D（英文） | 药剂师（英文） | CiteMine |
|------|-------------|--------------|-----------------|---------------|-------------|----------|
| **全面性（Recall）** | #1 极高 | #5 高 | #6 极高 | — | — | DR high recall |
| **引用幻觉/编造** | #1 高 | #5 极高 | #4 极高 | #7 高 | — | 段落级溯源 |
| **结论移花接木（L2）** | — | #5 高 | #4 极高 | #7 极高 | #8 高 | 段落级溯源 |
| **Hype fatigue / 信任危机** | — | — | — | #7 极高 | #8 高 | 诚实定位 |
| **可控性（venue/年份）** | #1 极高 | #3 高 | #6 中 | — | — | 部分覆盖 |
| **开源/低成本** | #1 高 | — | #6 高 | — | — | 完全覆盖 |
| **全文获取** | 低（arXiv） | 中 | 极高（付费墙） | — | — | 管线已有 |
| **自然语言搜索** | #3 高 | — | — | — | — | 部分覆盖 |
| **噪音 > 信号** | — | — | — | #7 高 | — | reranker 精排 |
| **综述生成** | — | — | #6 极高 | — | — | DR 可生成报告 |
| **信任坍塌** | — | — | #4 极高 | — | #8 中 | 可独立验证 |
| **专业数据库 ≠ AI** | — | — | — | — | #8 极高 | 不替代，补充 |

### 中文 vs 英文社区的态度鸿沟

| 维度 | 中文社区（小红书/知乎） | 英文社区（Reddit r/biotech, r/pharmacy） |
|------|------------------------|----------------------------------------|
| **态度** | 热情寻找工具，"哪个最好？" | 深度怀疑，"Elizabeth Holmes all over again" |
| **痛点焦点** | 功能性：recall、速度、成本 | 信任性：概念混淆、证据夸大、噪音 > 信号 |
| **对 AI 的期待** | 替代手动搜索 | 仅作为 starting point，必须人工验证 |
| **用户画像** | 学生、早期研究者、写综述 | 资深科学家、执业药剂师、PI |
| **DIY 倾向** | 高（多人造轮子） | 低（依赖专业数据库 Lexicomp/UpToDate） |
| **价格敏感度** | 极高（CNKI 60 元太贵） | 低（有机构订阅预算） |

**对 CiteMine 的启示**：
- 中文用户强调"能做到"（recall + 覆盖度），英文用户强调"能信任"（可验证性 + 精准度）
- CiteMine 的段落级证据溯源同时满足两边需求——中文用户得到全面检索，英文用户得到可验证结果
- 产品文案需要分渠道：中文强调"扒干净 + 不编假文献"，英文强调"every claim traceable to source paragraph"
- 英文药企用户**明确说 AI 工具"就是文献挖掘工具"**——CiteMine 应该坦诚拥抱这个定位，而非假装是"AI Co-Scientist"

### 核心发现

**1. 引用可靠性是跨学科的第一痛点**

6 个帖子中 5 个提到引用幻觉/编造/移花接木。量化数据支持：LLM 引用中 36% 是假的。这不是个别模型的 bug，是生成式架构的固有缺陷。CiteMine 从真实数据库检索的路线是结构性解法。

**2. 痛点随学科加深**

CS/AI → 痛点是"搜全"（arXiv 基本公开）
生物学 → 痛点是"搜全 + 小众领域准确"（PKD2 等小众方向 LLM 全翻车）
药学/医学 → 痛点是"搜全 + 准确 + 拿到全文 + 写综述"（付费墙 + 综述需求）

**越是传统学科，痛点层次越深，竞品解决方案越少。** CiteMine 的药学定位站在了痛点最深的位置。

**3. 两类用户，两种产品**

| 用户类型 | 需求 | 频率 | 工具形态 |
|---------|------|------|---------|
| **快速查证型** | 找几篇支持某个观点的论文 | 高频/日常 | 快搜（Consensus/Grok/快搜模式） |
| **系统综述型** | 扒干净一个领域的所有文献 | 低频/项目制 | DR（Undermind/GPT-pro/DR模式） |

CiteMine 的双模式设计（快搜 + DR）恰好覆盖这两类场景。

**4. "造轮子"现象普遍**

至少 3 个帖子中有人在**自己造工具**：momo 的开源工具（58 篇文献）、飙着拖拉机的 PubMed 自然语言查询、粽在给老板写 skill。说明：(1) 需求真实，(2) 现有工具不满足，(3) 有技术能力的人在用 agent/skill 方案 DIY。CiteMine 如果做好了，可以终结这些重复劳动。

**5. Undermind 是当前用户心中的标杆**

小红书评测帖唯一全绿的工具。"Undermind永远的神"有 5 个赞。但痛点是 $200/月 + 不可定制（只出英文、不能混合本地库）。CiteMine 的差异化不是"比 Undermind 更好"，而是"开源 + 可控 + 药学垂直"。

---

## 对 CiteMine 的启示（更新）

### 已验证的方向

- DR 的 high recall 设计目标与用户需求一致（跨 3 个学科确认）
- **段落级证据溯源是核心差异化**——不只防 L1 幻觉，更防 L2 移花接木
- 开源 + 自选 LLM 的模式有明确需求
- 药学/生医的全文获取门槛是 CiteMine 的结构性优势
- 双模式（快搜 + DR）覆盖两类用户场景

### 新发现的需求

- **会议/期刊级过滤**：用户想限定检索范围到特定 venue（#1 ACL/ICLR/ICML）
- **Zotero 式浏览器连接**：借用用户机构权限合法下载付费论文
- **自然语言模糊搜索**：用户想"说人话"，不想构造关键词（#3）
- **期刊质量指标展示**：IF、JCR 分区、中科院分区（#6）
- **导出格式**：Word + Zotero 兼容（#6）——但这是综述生成需求，不是检索需求

### 已验证的"不做"

- **AI 单篇阅读**：无一帖子把它作为痛点（通用 LLM 已解决，符合 CLAUDE.md 北极星 #1）
- **学者画像/引用可视化**：零提及
- **论文 Feed/追踪**：零提及（#3 的时效性需求可以用搜索 + 时间过滤解决）

### 定位校准

用户语言中的 CiteMine 定位：**"一个能帮你把某个领域的论文扒干净、每条引用都能溯源到原文段落、不会给你编假文献的开源工具"。** 比现有的"跨源证据检索引擎"更直白，更贴近用户心智。

---

## 平台痛点信号密度评估

| 平台 | 痛点密度 | 讨论深度 | 适合场景 | 后续优先级 |
|------|---------|---------|---------|----------|
| **小红书** | 极高 | 中（评论区有来回） | 中文学术工具讨论主阵地 | 高——持续追踪 |
| **知乎** | 高 | 高（长文测评/对比） | 竞品口碑 + 深度分析 | 高——适合竞品监控 |
| **Reddit** | 中 | 极高（专业人士多段讨论） | 英文药企/药学专业视角 | 中——r/labrats r/bioinformatics 待挖 |
| **Twitter/X** | 低 | 低（推荐列表为主） | 新工具发布追踪 | 低——不适合痛点挖掘 |
| **B 站** | 待验证 | 待验证 | 视频演示 + 评论区 | 低——后续有空再看 |
