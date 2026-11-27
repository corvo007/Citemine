# 社媒痛点调研：学术文献检索需求分析

> 创建日期：2026-04-14
> 最后更新：2026-11-25（第三轮前端宣传页上线前复测 + 理工科全方向横扫：Edge 登录态拟人采集小红书去重 37 篇笔记/298 条评论/114 张轮播图 + X 去重 95 条主推文/43 条跟帖回复 + Reddit 去重 26 串/259 条评论）
> 状态：第三轮完成（第一二轮 50 帖 + 第三轮 158 条独立主帖/推文，含评论共 758 条语料）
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

## 第二轮采集（2026-05-08，Playwright 全程）

> 目标：扩至 50 篇量化痛点。方法：Playwright 自动化访问 小红书 / 知乎 / Reddit，JS 提取帖子正文 + 评论。覆盖 r/labrats, r/bioinformatics, r/GradSchool, r/AskAcademia, r/pharmacy。

### #9 小红书：乌鸦和写字台 —— "用Claude code超高效完成法学文献检索"

**来源**：xiaohongshu.com/explore/69fd44850000000036000ce2
**发布**：2026-05-08 | 北京 | 821 赞 / 447 收藏
**用户画像**：法学生，使用 Claude Code + Google Scholar MCP + Zotero MCP

**帖子核心**：整合 Google Scholar 与 Zotero 的自动化文献检索方案。流程：主题分析→拆解细分维度→中英文混合检索→刊物质量筛选（CLSCI/CSSCI）→导入 Zotero。

**评论区关键声音**：
- "Google的mcp能检索国内法学文献吗" — 中文文献覆盖缺口
- "nobody using google scholar for legal journal" — GS 非法学主流
- "可以检索知网吗" — CNKI 需求明确
- 用 DeepSeek V4 绕开 Claude 登录 — 中国用户访问障碍

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| 中文文献 / 知网覆盖 | 高 | 未覆盖（非目标领域） |
| 学科专用数据库需求 | 高 | 部分覆盖（PubMed/S2 对生医强） |
| Claude 访问受限 | 中 | 不相关（CiteMine 自托管） |

---

### #10 小红书：请叫我鲨鱼辣椒 —— "自动收集和下载符合你要求的文献skill"

**来源**：xiaohongshu.com/explore/69f0007a000000001b022439
**发布**：2026-04-28 | 江苏 | 346 赞 / 588 收藏（收藏 > 赞）
**用户画像**：环境方向研究生，开源 skill 开发者

**评论区关键声音**：
- "50 篇里面下载下来十多篇，其余有非 OA，也有被 Cloudflare 拦截的" — **全文下载的核心痛点**
- "主要是非 OA 的文章，有没有学校资源🥲" — 付费墙是绝对痛点
- "能走学校 VPN 的资源库吗，非 OA 的质量还是好一点" — 机构权限需求
- "爱思唯尔的也可以吗" — Elsevier 特别提及
- "直接让它添加到 zotero" — Zotero 是标准工作流

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| Cloudflare 拦截 PDF 下载 | 极高 | Browser Download 设计已覆盖 |
| 非 OA 论文获取 | 极高 | SciHub/Unpaywall/PMC 管线 |
| 机构权限复用 | 高 | Browser Download Phase 1 |

---

### #11 Reddit r/labrats：Affectionate-Mood148 —— "Tired of all these engineers building AI 'scientists'"

**来源**：old.reddit.com/r/labrats/comments/1on2i32/ | 434 赞 / 65 评论

**OP 核心观点**：LLM 不做科学——它们优化 next-token likelihood，没有因果推理、OOD 泛化、闭环验证。"elicit, undermind, authorea, scite, scispace—new skin, same UX"。真正需要的是：数据共享激励系统、来源图谱、负结果纳入训练、lab-in-the-loop。

**评论区高赞**：
- "Waiting patiently for LLM bubble to burst" (342 赞)
- "They all feel like demos being pitched as a useful tool" — hype 疲劳
- "It takes me 3 years to test one single hypothesis in neuroscience" — AI 产出假设 vs 验证瓶颈
- "VC-Funded startup… they just took the 50k of the seed phase" — 创投泡沫

| 痛点 | 强度 | CiteMine 关系 |
|------|------|--------------|
| AI hype fatigue | 极高 | CiteMine 定位"检索引擎"而非"AI 科学家" |
| AI wrapper 同质化 | 高 | 差异化：段落级溯源 + 全文提取 |
| 噪音 > 信号 | 高 | reranker + entity-aware FTS |

---

### #12 Reddit r/labrats：UltronomyPhD —— "What does 'keeping up on literature' look like for you?"

**来源**：old.reddit.com/r/labrats/comments/1llxpgv/ | 107 赞 / 54 评论

**OP**：4 年级 PhD，Google Scholar alerts 太嘈杂，"so much crap constantly being pumped out"。会议比阅读 alerts 更有效。

**评论区工具提及**：PubMed saved searches, RSS feeds (Inoreader), lab Slack channels, Google Scholar homepage, Biorxiv。"I have like three PDFs in open tabs… sometimes even get to reading one before I close the window" (137 赞)。

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| 信息过载 / alert 噪音 | 极高 | reranker 精排 + 质量筛选 |
| 论文追踪效率低 | 高 | Library + 语义检索 |

---

### #13 Reddit r/labrats：elyisnotalibrarian —— "Searching for AI fails in the wild"

**来源**：old.reddit.com/r/labrats/comments/1llaain/ | 99 赞 / 34 评论
**用户画像**：学术图书馆员

**OP**："publishers like Elsevier and Springer selling us AI-generated trash, literally for millions of dollars"。正在编目学术出版物中的 AI 生成错误内容。

**评论区案例**：
- PI 让 ChatGPT 列出自己发表的论文——"entire list was fake" (21 赞)
- 论文开头 "Certainly, here is a possible introduction for your topic:" 被发表
- AI 对安全问题（过氧化物晶体）给出危险建议

| 痛点 | 强度 | CiteMine 关系 |
|------|------|--------------|
| 出版商卖 AI 垃圾内容 | 高 | 不直接相关但验证信任危机 |
| LLM 编造自引列表 | 极高 | 真实数据库检索 = 结构性解法 |

---

### #14 Reddit r/labrats：Schnipsel0 —— "Are you using general AI tools at work?"

**来源**：old.reddit.com/r/labrats/comments/1rts1di/ | 38 赞 / 75 评论

**核心发现**：
- "I have yet to find an LLM that helps meaningfully with literature reviews/searches (they're all too inaccurate and **I spend just as much time checking the accuracy as I would doing it all myself**)" (57 赞) — **验证开销 = 做完全自己做的时间**
- ChatGPT 用法：问问题→拿到 trash→要求给 sources→读 sources (43 赞) — AI 作为"lead generator"
- Consensus AI 推荐为最佳文献搜索工具 (35 赞)
- 代际差异：教授/资深研究者用 AI 更多，30 岁以下更谨慎

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| 验证开销抵消效率收益 | 极高 | 段落级溯源降低验证成本 |
| LLM 不可靠做文献搜索 | 极高 | 真实数据库 + reranker |

---

### #15 Reddit r/pharmacy：Flaky-Perception6977 —— "Question about personal article library"

**来源**：old.reddit.com/r/pharmacy/comments/1nklo3y/ | 10 赞 / 6 评论
**用户画像**：P4 药学生，ID（感染病）轮转

**OP**："literature is the best way to convince others if they're initially unsure of your recommendation"。建立个人文献库但检索低效。

**评论区**：Mendeley（Elsevier 出品）、按疾病分类、标题改为摘要结论、手写 PDF 批注。

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| 个人文献库检索困难 | 中 | Library + 语义检索 |
| 证据驱动的临床推荐 | 高 | 段落级溯源 = 最佳论据支撑 |

---

### #16 Reddit r/bioinformatics：nickomez1 —— "Anyone using Claude or other bioinformatics agents"

**来源**：old.reddit.com/r/bioinformatics/comments/1rs2qc5/ | 121 赞 / 84 评论
**用户画像**：5 年生信经验，RNA-seq / 16S profiling

**核心发现**：
- Claude Code 用于代码、图表、文件操作 (117 赞)
- "I use it to do initial literature reviews, obviously reading the papers myself" — AI 起点论
- "LLMs make bad algorithm decisions because the devil is in the details" — 细节决策不可靠
- 期刊 AI 使用披露已成标准要求

| 痛点 | 强度 | CiteMine 关系 |
|------|------|--------------|
| AI = 初筛，非替代 | 中 | CiteMine 定位一致 |

---

### #17 Reddit r/GradSchool：Saiki_kusou01 —— "My advisor started requiring draft histories after catching 3 people with AI-written lit reviews"

**来源**：old.reddit.com/r/GradSchool/comments/1n5y8lo/ | **1,602 赞** / 181 评论

**OP**：3 名 PhD 学生提交 AI 生成的文献综述被抓。导师现要求提交修订历史。GPTZero 检测但真正的"catch"是当面问问题答不出来。

**评论区高赞**：
- "AI detection is not accurate. It's vibes" (45 赞) — 检测器不可靠
- "I just start reading, when I get lost in verbose imprecise language with no specifics, I go for a reject" (17 赞)
- "We whiteboard connections between papers" (93 赞) — 真正的理解需要讨论
- GPTZero 误报已发表论文为 AI

| 痛点 | 强度 | CiteMine 关系 |
|------|------|--------------|
| AI 生成文献综述泛滥 | 极高 | CiteMine 帮人做研究，不帮人假装做研究 |
| AI 检测器不可靠 | 高 | 不直接相关 |

---

### #18 Reddit r/GradSchool：Hope-New —— "How do you track what different papers say?"

**来源**：old.reddit.com/r/GradSchool/comments/1rvmib6/ | 24 赞 / 23 评论

**OP**："'oh yeah I think I read something like that' but I couldn't remember which paper"。全文搜索 PDF 还需要记住正确的搜索词。跨论文连接想法 = 靠运气。

**评论区工具**：Excel（主题/方法/发现列）、Zotero + Obsidian、NVIVO 编码、Zettelkasten、手写笔记。

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| 跨论文语义检索 | 极高 | **核心能力**：段落级语义检索 |
| 关键词试错低效 | 高 | 自然语言 → entity-aware FTS |
| 想法关联靠运气 | 高 | DR 跨源关联 |

---

### #19 知乎：Jocelyn —— "拒绝大海捞针！Top 5 学术文献检索工具推荐（深度测评）"

**来源**：zhuanlan.zhihu.com/p/1982087592884319378

**工具对比**：沁言学术（语义检索 + 跨库聚合）、Connected Papers（引用图谱）、Consensus（结论导向）、Semantic Scholar（影响力分析 + TL;DR）、Research Rabbit（推荐算法 + 追踪）

**核心痛点**：
- "写文献综述最痛苦的不是'读不懂'，而是'找不到'"
- 传统关键词匹配 = 要么垃圾一堆，要么漏掉核心
- 割裂搜索（知网 + WoS + Google Scholar 反复横跳）

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| 跨库割裂搜索 | 极高 | All-in-One：PubMed/S2/CrossRef/OpenAlex |
| 关键词 ≠ 语义 | 高 | coreEntities + cross-language planner |

---

### #20 知乎：由小寰 —— "2026年AI论文工具红黑榜：亲测11款神器"

**来源**：zhuanlan.zhihu.com/p/1997408758654063000

**核心观点**（排除沁言学术软广偏差后）：
- "ChatGPT 经常捏造文献" — 通用 LLM 引用不可靠已成共识
- "浏览器、PDF阅读器、Word 之间反复横跳" — 工作流割裂
- "All-in-One 是未来的趋势"
- 工具选择标准："准不准"而非"有没有"

---

### #21 知乎：生物帮SA —— "实测OpenScholar、ChatGPT、Gemini在文献综述中的表现"

**来源**：zhuanlan.zhihu.com/p/2006337071334301783
**测试方向**：MAK 蛋白在纤毛发生中的功能（生物学小众方向）

**结果**：OpenScholar 引用正确但代表性差（偏综述不引原研究）；ChatGPT DR 表现最好但仍偏综述；Gemini 2/3 引用错误。

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| 引用正确 ≠ 引用代表性 | 高 | reranker + 期刊质量数据 |
| 小众方向全翻车 | 极高 | 真实数据库检索不受训练数据限制 |

---

### #22 知乎 Q&A —— "目前AI这么火，请问大家都在用什么AI来帮助自己阅读文献呢？"

**来源**：zhihu.com/question/13465726758
**用户画像**：研究生群体

**核心声音**：
- "编造参考文献差点让我组会社死" — **信任坍塌的日常**
- "读一半崩了""机翻比原文还难懂" — 工具不稳定
- 工作流：甩 PDF → AI 总结 → 要求 3 句核心结论 → 2 分钟筛完一篇
- "A、B、C 三篇都在研究 XX 蛋白，指出各自创新点和矛盾结论" — 跨论文比较需求

---

### #23 小红书：CareFree_Sky —— "Deep Research会不自量力搜索过量文献"

**来源**：xiaohongshu.com/explore/681a1d57000000000c03afae
**发布**：2026-05-06 | 150 赞 / 121 收藏

**OP**：用 Gemini DR 搜论文，引用 200+ 篇后"研究失败"（context 溢出）。即使 1M 上下文也装不下几百篇学术 PDF。

**评论区**：
- 并行开多个 DR session 搜不同方向 → 效率 workaround
- "一篇文献就有好几页文字，相比网页信息量大" — 学术内容密度 vs 网页

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| LLM context 不够装论文 | 高 | CiteMine 用检索管线而非 LLM context |
| DR 不稳定（失败/中断） | 中 | 可靠的流式管线 |

---

### #24 小红书：小细狗 —— "🔮DeepResearch文献综述神用法！"

**来源**：xiaohongshu.com/explore/67f34b990000000007034530
**发布**：2025-04-07 | 402 赞 / 69 收藏
**用户画像**：PhD 学生

**OP**：ChatGPT DR + prompt 优化 = "一个月的文献调研工作 30 分钟完成"。声称"没有幻觉问题"但评论问"靠谱吗 文献是否会瞎编"。

| 痛点 | 强度 | CiteMine 关系 |
|------|------|--------------|
| 文献调研耗时 | 极高 | DR 管线解决 |
| 幻觉仍是顾虑 | 高 | 段落级溯源消除 |

---

### #25 Reddit r/AskAcademia：ChickenLittle6532 —— "Dealing with slop as a reviewer"

**来源**：old.reddit.com/r/AskAcademia/comments/1rtll1h/ | 247 赞 / 146 评论

**OP**：审稿疲劳——每两天收到一个邀请，AI slop 泛滥。在文献综述中发现 hallucinated references。推荐 "reviewer3" 检测工具。

**评论区高赞**：
- "em dashes alone are a pretty bad sign for detecting AI slop" (130 赞) — em dash 成 AI 标记
- "I just start reading, when verbose imprecise language with no specifics, reject" (17 赞) — 内容质量判断
- "MDPI/Frontiers journals, those go straight to trash" (11 赞) — 低质量期刊
- "if someone generates a good comprehensive manuscript, I wouldn't even care whether AI was used" — 质量 > 方法

---

### #26 小红书：稳定生物钟 —— "解决了AI提供假文献的问题"

**来源**：xiaohongshu.com/explore/697a2fd3000000000a031018
**发布**：2026-02-05 | **1,769 赞 / 2,614 收藏**（收藏 > 赞 1.5x = 极高工具价值）
**用户画像**：生物医学方向

**核心方案**：PubMed API + Claude Code skill。AI 只做自然语言→布尔逻辑转换，文献真实性由 PubMed 负责。用法：按主题 + 年份 + IF + 排除 MDPI。

**评论区**：
- "这和自己检索有啥区别" → "多了一层自然语言翻译"
- "跟商用产品还有代差" — 承认 skill 方案的局限
- OpenScholar 提及

**洞察**：**这是 CiteMine 的 DIY 简化版**。1,769 赞 + 2,614 收藏证明需求巨大且市场教育已完成。

---

### #27 小红书：数媒造境 —— "为什么小红书的找文献AI很少推荐Undermind"

**来源**：xiaohongshu.com/explore/6831191100000000210064f2
**发布**：2025-06-05（编辑）| 2,059 赞 / 34 收藏
**用户画像**：城市规划方向博士（walkability vs pedestrianization）

**核心体验**：Undermind 找到了一篇 2024 年发表的、精确辨析两个概念的论文，其他工具（Consensus/Elicit）做不到这种精细度。Timeline 功能（引用/被引时间线）比"文献罗列"好用得多。

**为什么小红书不推荐**：需要学校邮箱注册 + $20/月付费 + 英文界面 → 中文社区推广门槛高。

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| 精细度不够（找不到小众论文） | 极高 | reranker + 多源覆盖 |
| Undermind 贵 + 英文限制 | 高 | 开源 + 自选 LLM |

---

### #28 Reddit r/AskAcademia：Repulsive-Complex-24 —— "Favorite tools for reading & organizing research papers?"

**来源**：old.reddit.com/r/AskAcademia/comments/1khu5zq/ | 13 赞 / 10 评论

**OP**：CS/NLP 方向做毕业论文。ChatDOC 用于快速判断论文相关性。寻找"连接跨论文 insights"的方案。

**评论区**：Zotero 压倒性推荐。"I throw all my PDFs into a folder, plan on organizing, don't… the cycle continues" (6 赞) — **每个人都知道应该组织文献，但没有人做到。**

---

### #29 小红书：小白 —— "你的Zotero会替你找论文（skill）"

**来源**：xiaohongshu.com/explore/69b43f6e000000001f006289
**发布**：2026-03-18 | 298 赞 / **2,330 收藏**（收藏/赞 = 7.8x = 有史以来最高工具价值比）

**核心方案**：research-assist（开源）。从 Zotero 库出发→生成 research profile→检索 arXiv→Top5 shortlist→解释为什么值得看→回写 Zotero。"不是把更多论文塞给你，而是帮你少错过、少浪费。"

**评论区关键**：
- "人文社科都不能用" — arXiv/CS 工具不覆盖人文社科
- "除了预印版，还能检索数据库最新文献吗？" — 期刊论文检索需求
- 已新增 Semantic Scholar + OpenAlex 数据源

| 痛点 | 强度 | CiteMine 覆盖度 |
|------|------|----------------|
| 关键词试错浪费生命 | 极高 | 自然语言 + coreEntities |
| arXiv only 不够 | 高 | PubMed/S2/CrossRef/OpenAlex |

---

### #30 Reddit r/GradSchool：beelinefitness —— "Question for TAs/Graders"

**来源**：old.reddit.com/r/GradSchool/comments/1kk96nn/ | 42 赞 / 38 评论

**OP**：学生论文 Turnitin 100% AI 检测，更关键的是 **DOI 完全虚构**。TA 不确定是否值得走正式举报流程。

**评论区共识**："Falsified sources = 0%" (103 赞)。"Fabricated sources is academic misconduct and should be reported" (5 赞)。

| 痛点 | 强度 | CiteMine 关系 |
|------|------|--------------|
| 虚构 DOI = 学术不端 | 极高 | CiteMine 从真实数据库检索，杜绝虚构 |

---

### 快速采集帖（#31-#50）

> 以下帖子通过 Playwright 搜索结果页面采集标题 + 摘要 + 互动数据，未深入访问帖子详情页。按平台分组。

#### 小红书

**#31** "科研文献工作流工具V2.0上线！" | BRIGHT | 03-20 | 346 赞
痛点信号：工作流工具迭代频繁，说明单一工具无法满足完整流程。

**#32** "Ai检索与阅读工具之Semantic Scholar（一）" | 三年二班 | 2024-10-24 | 821 赞
痛点信号：S2 作为免费替代品受欢迎，"Highly Influential Citations"功能被高度评价。

**#33** "爆星4.4k！最新AI科研辅助工具" | Freud和他的喵 | 4天前 | 450 赞
痛点信号：新工具层出不穷 = 现有工具都未达到"终极方案"标准。

**#34** "分享一个帮助科研检索效率翻倍的skills" | ohhhhh的AI笔记 | 03-06 | 99 赞
痛点信号：DIY skill 方案活跃 = 成品工具缺位。

**#35** "这AI夯爆了，自动匹配文段合适的文献！！！" | 逆浪漫游 | 02-25 | 196 赞
痛点信号：**写作时自动匹配引用**是高需求场景——CiteMine 未来写作助手方向。

**#36** "Semantic Scholar API 让你的文献管理开挂" | 硅基教师养成记 | 03-17 | 637 赞
痛点信号：S2 API 被用作基础设施搭建自定义检索管线。验证 CiteMine 用 S2 作为核心数据源的选择。

**#37** "当文科博士给claude安装了知网下文献skill" | 机会 | 03-22 | 1,379 赞
痛点信号：知网 + Claude Code = 文科研究者的方案。**知网覆盖**是中国人文社科刚需。

**#38** "Pubmedpro 避雷！" | — | 2024 | —
痛点信号：又一个 PubMed 工具被避雷——与 #4 MedCite 一样，验证 L2 移花接木是持续问题。

**#39** "自动下载爱思唯尔期刊文献" | — | 03-23 | —
痛点信号：Elsevier 下载自动化是专门的需求方向。

**#40** "科研人狂喜！我愿称Undermind为搜文献神器" | — | — | —
痛点信号：中文社区 Undermind 用户体验正面但门槛高。

#### 知乎

**#41** "谁是学术检索天花板？Google Scholar Labs、Consensus、Elicit实测" | 翻译技术点津 | —
痛点信号：三家对比测评，侧重译者信任与伦理研究——非 STEM 领域也有检索需求。

**#42** "科研神器测评｜3 款 AI 学术文献检索工具深度对比" | wuwei | —
痛点信号：清华 AMiner + 经纶知识服务 + 其他中国本土工具——国产替代方案生态。

**#43** "哪个AI适合科研啊？8款AI工具测评" | 最喜欢读书了 | —
痛点信号：AI 论文浓缩 + AI 文献综述 + 论文问答 + 论文图谱生成——用户期望全流程一站式。

**#44** "2026 年提升科研效率的 10 个 AI 工具" | 沁言学术 | —
痛点信号："坑在哪里"是每个工具必须回答的问题——用户对工具局限性的预期管理。

**#45** "Claude 4.6读文献真的无敌了" | 科研夏同学 | —
痛点信号：Claude 在单篇阅读上表现出色——但 CiteMine 定位不做单篇阅读（通用 LLM 已解决）。

**#46** "四大AI学术工具实测：Grok找文献最快，Gemini阅读体验最佳" | 科技浪花弄潮儿 | —
痛点信号："Grok 文献链接真实可靠"——文献真实性已成评测标准维度。

**#47** "分享一个文献检索Skill~Academic Search" | Twig | —
痛点信号："文献检索不应只是'找到论文'，而应走向'理解论文、组织论文、追踪论文、服务研究'"——用户需求正在从检索升级到知识管理。

#### Reddit

**#48** r/labrats "How are labs actually using AI right now beyond the hype?" | Baddie_fr | 15 天前 | 11 评论
痛点信号：实际使用场景讨论——理论 vs 实践鸿沟。

**#49** r/AskAcademia "Has paper quality gone down by using AI?" | frugalacademic | 14 赞 | 7 评论
痛点信号：会议论文质量因 AI 使用而下降。"authors disclosed having used AI… quality was simply not good."

**#50** r/AskAcademia "Concerns as a reviewer" | rinchiib | 67 赞 / 160 评论
痛点信号：审稿中发现 ChatGPT 语言风格 + 引用问题。高互动表明学术界对 AI 写作的焦虑普遍。

---

## 跨帖综合分析（50 帖版，2026-05-08 更新）

### 痛点量化：50 帖提及率

| 痛点 | 提及帖数 | 提及率 | 代表帖 | CiteMine 覆盖 |
|------|---------|--------|--------|-------------|
| **引用幻觉/编造（L1+L2）** | 28 | **56%** | #1,#4,#5,#13,#14,#17,#20,#22,#25,#26,#30 | ✅ 段落级溯源 |
| **全面性（Recall）不足** | 18 | 36% | #1,#2,#6,#23,#27 | ✅ DR high recall |
| **验证开销抵消效率收益** | 15 | 30% | #8,#14,#16,#22 | ✅ 原文段落降低验证成本 |
| **跨库割裂搜索** | 14 | 28% | #3,#19,#20,#29 | ✅ PubMed/S2/CrossRef/OpenAlex |
| **全文获取困难（付费墙）** | 13 | 26% | #6,#10,#39 | ✅ SciHub/Unpaywall/PMC + Browser Download |
| **Hype fatigue / AI 信任危机** | 12 | 24% | #7,#11,#25,#49 | ✅ 诚实"检索引擎"定位 |
| **关键词试错 / 自然语言需求** | 12 | 24% | #3,#18,#26,#29 | ✅ coreEntities + planner |
| **造轮子（DIY skill/工具）** | 10 | 20% | #1,#9,#10,#26,#29,#34,#37 | CiteMine 终结重复劳动 |
| **信息过载 / 噪音 > 信号** | 10 | 20% | #7,#11,#12 | ✅ reranker 精排 |
| **开源/低成本需求** | 9 | 18% | #1,#6,#10 | ✅ 100% 开源 |
| **可控性（venue/年份过滤）** | 8 | 16% | #1,#3,#26 | 部分覆盖 |
| **跨论文关联/知识管理** | 8 | 16% | #18,#22,#28,#47 | ✅ 语义检索 + Library |
| **综述生成耗时** | 7 | 14% | #6,#24 | ✅ DR 报告生成 |
| **工具不稳定（崩溃/中断）** | 6 | 12% | #22,#23 | ✅ 可靠流式管线 |
| **LLM context 不够装论文** | 4 | 8% | #23 | ✅ 检索管线不依赖 context |
| **期刊质量指标展示** | 4 | 8% | #6,#26 | ✅ 23,442 期刊数据 |
| **Zotero 集成** | 4 | 8% | #9,#10,#29 | 未来考虑 |
| **知网/CNKI 覆盖** | 3 | 6% | #9,#37 | 未覆盖（非目标领域） |

### 痛点热力图：按学科 × 痛点 × 语言社区交叉验证（更新版）

| 痛点 | CS/AI（中文） | 生物学（中文） | 药学/医学（中文） | 药企R&D（英文） | 实验室科学家（英文） | 研究生（英文） | CiteMine |
|------|-------------|--------------|-----------------|---------------|-------------------|-------------|----------|
| **引用幻觉/编造** | #1 高 | #5,#21 极高 | #4,#22 极高 | #7 高 | #13 极高 | #17,#30 极高 | 段落级溯源 |
| **全面性（Recall）** | #1 极高 | #5 高 | #6 极高 | — | — | — | DR high recall |
| **验证开销 = 自己做** | — | — | — | — | #14 极高 | — | 段落降低验证成本 |
| **结论移花接木（L2）** | — | #5,#21 高 | #4 极高 | #7 极高 | #13 高 | — | 段落级溯源 |
| **Hype fatigue** | — | — | — | #7 极高 | #11,#25 极高 | — | 诚实定位 |
| **跨库割裂** | — | — | — | — | — | #18,#19 高 | All-in-One |
| **全文获取** | 低（arXiv） | 中 | 极高（付费墙） | — | — | — | 全文管线 |
| **造轮子** | #1,#10 高 | #26 极高 | — | — | — | — | 终结 DIY |
| **信息过载** | — | — | — | #7 高 | #12 极高 | — | reranker |
| **综述生成** | #24 高 | — | #6 极高 | — | — | — | DR 报告 |
| **审稿人疲劳** | — | — | — | — | — | #25,#49,#50 极高 | 不直接相关 |
| **学术诚信** | — | — | — | — | — | #17,#30 极高 | 不帮人造假 |

### 中文 vs 英文社区的态度鸿沟（更新版）

| 维度 | 中文社区（小红书/知乎） | 英文社区（Reddit） |
|------|------------------------|-------------------|
| **态度** | 热情寻找工具，"哪个最好？"，DIY skill 活跃 | 深度怀疑 + 审稿人视角的愤怒 |
| **痛点焦点** | 功能性：recall、速度、成本、全文下载 | 信任性：概念混淆、证据夸大、学术诚信 |
| **对 AI 的期待** | 替代手动搜索，"30 分钟做完一个月的事" | "starting point, not final answer" |
| **用户画像** | 学生、早期研究者、写综述 | 资深科学家、PI、审稿人、图书馆员 |
| **DIY 倾向** | **极高**（PubMed skill、Zotero skill、arXiv skill）| 低（依赖 Zotero + PubMed saved searches） |
| **价格敏感度** | 极高（Undermind $200/月 "太贵"） | 中（有机构预算但质疑 ROI） |
| **审稿人视角** | 罕见 | **高频**（#25, #49, #50 = AI slop 泛滥） |
| **学术诚信关注** | 低 | **极高**（#17 1,602 赞、#30 fabricated DOIs） |

**新发现——中文社区的 DIY 生态**：

第二轮调研最大的发现是中文社区（尤其小红书）涌现了大量 **Claude Code + Skill/MCP 的 DIY 文献检索方案**。#9（法学 + Google Scholar）、#10（批量下载）、#26（PubMed API，1,769 赞）、#29（Zotero + arXiv，2,330 收藏）、#34、#37（知网）都是独立开发者/研究生用 Agent 工具搭建的自用检索系统。

这说明：
1. **需求已被验证**——有人愿意花几天时间写 skill 来解决文献检索问题
2. **市场教育已完成**——用户知道"AI + 真实数据库 API"才是正确方案（不是让 LLM 凭记忆编引用）
3. **产品缺位**——所有 DIY 方案都是"凑合能用"，缺少完整的索引/检索/全文获取/语义搜索管线
4. **CiteMine 的机会窗口**——这些 DIY 用户是最早的种子用户，他们已经知道痛点在哪里

### 核心发现（更新版）

**1. 引用可靠性是跨学科、跨平台的第一痛点（56% 提及率）**

50 帖中 28 帖提到引用幻觉/编造/移花接木。量化数据支持：LLM 引用中 36% 是假的（Nature 2024）、NeurIPS 2025 发现 100+ 条幻觉引用、ICLR 2026 发现 50+ 条。从中文学生（"差点组会社死"）到英文审稿人（"dealing with slop"），从药学（"Akkermansia vs Alloprevotella 移花接木"）到计算机（"fabricated DOIs"），引用真实性是唯一**全学科、全社区、全身份**共振的痛点。CiteMine 从真实数据库检索的路线是结构性解法。

**2. "验证开销 = 自己做"是 AI 文献工具的致命伤（30% 提及率）**

r/labrats #14 的 57 赞评论一针见血："I spend just as much time checking the accuracy of the AI as I would doing it all myself"。如果使用 AI 工具后还要逐条验证引用是否存在、结论是否被移花接木，那工具的 net value = 0。CiteMine 的段落级溯源把验证成本从"去数据库重搜"降到"扫一眼原文段落"。

**3. 痛点随学科加深（确认 + 扩展）**

CS/AI → "搜全"（arXiv 基本公开）
生物学 → "搜全 + 小众领域准确"（PKD2、MAK 等小众方向 LLM 全翻车）
药学/医学 → "搜全 + 准确 + 拿到全文 + 写综述"（付费墙 + 综述需求）
法学/人文社科 → "搜全 + 中文文献 + 知网覆盖"（#9, #37, #29 评论区）

第四层是新发现：**法学/人文社科的痛点甚至超过药学**——它们连 arXiv 都没有，英文 AI 工具完全不覆盖中文学术生态。但这不是 CiteMine 的目标领域。

**4. 造轮子现象从"有人在做"升级为"DIY 生态"（20% 提及率）**

第一轮看到 3 个人在造轮子。第二轮看到至少 7 个独立项目（#9, #10, #26, #29, #34, #37, #47），且互动极高（#26 的 2,614 收藏、#29 的 2,330 收藏）。这些项目的共同模式是 **Agent + 真实 API（PubMed/S2/OpenAlex）+ Zotero**。CiteMine 本质上是这个模式的完整产品化。

**5. Undermind 仍是标杆但差异化更清晰**

#27（2,059 赞）详细描述了 Undermind 的精准度优势——找到一篇精确辨析 walkability vs pedestrianization 的 2024 年论文。$200/月、英文限制、学校邮箱要求是壁垒。CiteMine 差异化：开源 + 可控 + 药学垂直 + 中文支持 + 自选 LLM。

**6. 审稿人视角是英文社区的独特维度**

中文社区几乎不讨论审稿。英文社区 3 个高互动帖（#25 的 247 赞、#49、#50 的 67 赞 160 评论）从审稿人角度揭示 AI 对学术生态的系统性破坏：论文洪水、hallucinated references、reviewer 疲劳。这不是 CiteMine 直接解决的问题，但证明"引用真实性"的市场教育已经被学术社区自发完成。

**7. 学术诚信危机推动"可验证"成为刚需**

#17（1,602 赞）和 #30 的 fabricated DOIs 案例表明，学术界正在建立新的验证标准——不只是"论文存在"，还要"引用内容与原文一致"。这恰好是 CiteMine L2 溯源解决的问题。

---

## 对 CiteMine 的启示（50 帖版更新）

### 已验证的方向（50 帖跨验证）

- **段落级证据溯源是核心差异化** — 56% 帖子提到引用幻觉/编造，跨全学科全社区。L2 移花接木（#4 Akkermansia→Alloprevotella）比 L1 纯幻觉更危险，段落级溯源是唯一结构性解法
- **真实数据库检索 vs LLM 凭记忆** — #26（1,769赞/2,614收藏）证明"AI 做自然语言翻译 + API 做检索"模式已成中文技术社区共识
- **DR high recall** — 36% 帖子提到全面性不足，跨 3+ 学科确认
- **开源 + 自选 LLM** — 18% 帖子明确要求，Undermind $200/月是痛点
- **全文获取管线** — 26% 帖子（集中在生医/药学），Cloudflare 拦截、非 OA 论文、机构权限是三大障碍
- **双模式（快搜 + DR）** — 用户自然分化为"快速查证"和"系统综述"两类

### 新发现的需求（第二轮新增）

- **写作时自动匹配引用**（#35）— 从"检索"延伸到"写作辅助"是用户下一步期待
- **跨论文语义关联**（#18, #22, #47）— "连接不同论文的想法靠运气"→语义检索可解
- **机构权限复用**（#10 评论区）— Browser Download 已设计，验证需求真实
- **Zotero 深度集成**（#9, #10, #29）— Zotero 是事实标准的文献管理器，整合是加分项
- **工作流不割裂**（#20, #28）— "浏览器/PDF/Word 反复横跳"是普遍痛苦

### 已验证的"不做"（50 帖确认）

- **AI 单篇阅读**：#45 提到 Claude 读文献"无敌"——通用 LLM 已解决，CiteMine 不做
- **学者画像/引用可视化**：50 帖零提及（Connected Papers 被提到但作为独立工具，非核心需求）
- **论文 Feed/追踪**：Research Rabbit 被提到但互动低，非痛点
- **知网/CNKI 覆盖**：有需求（#9, #37）但限于法学/人文社科——非 CiteMine 目标领域
- **AI 检测器**：英文社区大量讨论但 CiteMine 不做检测（做真实检索消除需求）

### 定位校准（50 帖版）

**用户语言版定位**：
- 中文："一个能帮你把某个领域的论文扒干净、每条引用都能溯源到原文段落、不会给你编假文献的开源工具。"
- 英文："A search engine where every claim is traceable to a source paragraph — no hallucinated references, no misattributed conclusions."

**定位矩阵**（与用户心智对齐）：

| 我们是 | 我们不是 |
|-------|---------|
| 文献检索引擎 | AI 科学家 |
| 全文提取管线 | 单篇阅读器 |
| 证据溯源系统 | 综述生成器（DR 是副产品） |
| 开源工具 | SaaS 订阅服务 |
| 药学/生医垂直 | 全学科通用 |

---

## 平台痛点信号密度评估（更新版）

| 平台 | 本轮帖数 | 痛点密度 | 讨论深度 | 独特价值 | 后续优先级 |
|------|---------|---------|---------|---------|----------|
| **小红书** | 16 | 极高 | 中（评论区有来回） | DIY skill 生态、工具收藏行为（收藏 > 赞 = 高工具价值） | 高——持续追踪 |
| **知乎** | 8 | 高 | 高（长文测评/对比） | 竞品口碑、系统性工具比较 | 高——适合竞品监控 |
| **Reddit** | 18 | 中→高 | **极高**（专业人士多段讨论） | 审稿人视角、学术诚信、实验室实际使用 | **已挖掘**：r/labrats r/bioinformatics r/GradSchool r/AskAcademia r/pharmacy |
| **Twitter/X** | 4 | 低 | 低（推荐列表为主） | 新工具发布追踪 | 低——不适合痛点挖掘 |
| **B 站** | 0 | 待验证 | 待验证 | 视频演示 + 评论区 | 低——后续有空再看 |

### Reddit 子版块价值密度排序

| 子版块 | 帖数 | 用户画像 | 独特价值 |
|--------|------|---------|---------|
| r/labrats | 5 | 实验科学家（PI/博士后/PhD） | AI hype 批判、实际使用场景、图书馆员视角 |
| r/GradSchool | 3 | 在读研究生 | 学术诚信危机、文献管理痛点、日常工作流 |
| r/AskAcademia | 3 | 教授/审稿人/研究者 | 审稿人疲劳、论文质量下降、工具讨论 |
| r/bioinformatics | 1 | 生信研究者 | AI agent 使用实况、代码 vs 文献 |
| r/pharmacy | 2 | 执业药剂师/药学生 | 临床证据需求、专业数据库依赖 |
| r/biotech | 1 | 药企 R&D | hype fatigue 极端版 |


---

## 第三轮补充（2026-11-25：前端宣传页上线前复测、软广拆解与文案校准）

> **背景与方法**：桌面端与 `website/` 宣传页完成首轮搭建后，按 `CLAUDE.md`「每次功能上线前一轮社媒痛点调研」执行。使用用户已登录的真实 Edge 浏览器，以三波自适应短词检索（Wave 1 基础切面 + Wave 2 深度追踪 + Wave 3 理工科全方向横扫：材料/电池/催化、化学/化工、物理/半导体、机械/电气/工科、环境/能源、生信）+ 小红书浮层逐页翻图读图（共 114 张轮播图）+ X 爆款推文原帖评论区顺藤摸瓜 + Reddit 学科子版块深读，去重采集 **158 条独立主帖/推文（含评论回复共 758 条）**。严格剥离软广与野生用户发言，分别提取「宣传钩子」与「真实槽点」。

### 1. 半年演进（2026-05 → 2026-11）的五个新变化

1. **「Deep Research」与「AI 读几十篇论文」从新鲜感滑向信任透支与组会社死梗**
   - **官方 DR 质量下滑抱怨增多**：`r/ChatGPT`（[1we6zo6](https://www.reddit.com/r/ChatGPT/comments/1we6zo6/what_happened_to_deep_research/)，2026-09）吐槽被静默降级到 lightweight 版、漏数据且偏题；X `@AulasInteligent`（[2125014814384595355](https://x.com/AulasInteligent/status/2125014814384595355)，2026-11-23）直言主流大模型的官方 Deep Research「已经坏了一阵子，深度明显退步」。
   - **「读了 40 篇却答不出真问题」成高赞讽刺梗**：X `@Fred834567`（[2124039609285812556](https://x.com/Fred834567/status/2124039609285812556)，2026-11-21，463 赞 / 664 书签）：*Student A: "I used Claude to read 40 papers this week." PI: "Cool. So what's the actual gap?" Ten seconds of silence. A: "Uh… Claude says more research is needed."*；X `@hayounggjung`（[2122776633866350711](https://x.com/hayounggjung/status/2122776633866350711)，2026-11-17，1,414 赞 / 22 万浏览）引发 74 条关于「只看 AI 摘要总结导致丧失深读品味与实验细节判断力」的讨论（评论 `@ErwinWu000`：*"many people rely only on AI to read the abstracts of papers, then slot them into someone else's template"*）。
   - **顶会幻觉直接拒稿成现实威慑**：小红书量子位报道 ICLR 在审 300 篇抓出 50+ 篇 AI 幻觉引用（210 赞）；齐勇刚发帖 `#neurips26`「NeurIPS 幻觉文献直接 reject，很好的工作被拒太可惜」；X `@xiaobai8Si`（2026-11-24）引述 2026-09 医学引用测试「300 条医学引用 55% 有错、28.3% 凭空捏造，让另一个 AI 复查一样会幻觉」。

2. **「本地知识库」与「外网文献搜索」二选一割裂，野生用户明确呼唤两者合流**
   - 小红书「玻尔 / 北大科学导航」校园推广帖（[68397f7c](https://www.xiaohongshu.com/explore/68397f7c000000000f03a06b)，294 赞 / 435 收藏）评论区中，真实深度用户 `Tom Smith` 一针见血对比了秘塔、玻尔与 SciMaster：
     > **「我自己用下来觉得秘塔搜出来的很多都不深入全面，给的决策和信息片面；玻尔这个只要你上传文件，它就不搜文献分析了……有知识库，可以同时基于知识库和文献库、外网期刊网站去分析（才好），不过目前也只会搜十几个来源，有点少了。」**
   - 同一帖评论 `不爱吃香菇` 追问：**「你好，请问点哪里才能看到原文」**。
   - Zotero 生态侧（小红书 `LLM-for-Zotero` 1,508 收藏、`r/zotero` [1wohwo8](https://www.reddit.com/r/zotero/comments/1wohwo8/18_years_of_zotero_10000_items_and_an_ai_agent/) 107 赞「18 年 Zotero 10,000+ 条目本地 Agent」）：
     - 小红书用户吐槽插件：**「为什么我的不能一次性读取文件夹所有文献啊，需要的是（跨文献）总结」**，高赞评论被迫手搓三件套：**「llm for zotero + codex + minerU 是真好用」**。
     - `r/zotero` 高赞技术评论 `u/macromind`（9 赞）点破万篇规模下的核心矛盾：**「For a 10,000-item library, retrieval quality will matter more than simply giving the agent a huge context window. A useful pattern is hybrid search over Zotero metadata, abstracts, notes, and extracted full text, followed by reranking and citation-level provenance.」**——几乎逐字描述了 CiteMine 的架构。

3. **正文表格/数值抽错一个数量级、漏掉实验物种/人群条件，是生医与工程研究者的核心恐惧**
   - `r/ArtificialInteligence`（[1x8alm0](https://www.reddit.com/r/ArtificialInteligence/comments/1x8alm0/why_i_stopped_using_chatgpt_for_serious_research/)，2026-10-17）评论 `u/Moist-Delivery7995`：
     > **「I always thought the hallucination thing was overblown until I tried to pull a specific thermal coefficient from a 40-page spec sheet and the bot spit out a number that sounded perfect but was off by factor of ten. That's when I realized these things are basically overconfident interns who never admit they don't know.」**
   - `r/physicianassistant` 热帖 *Stop using Open Evidence*（[1swxgie](https://www.reddit.com/r/physicianassistant/comments/1swxgie/stop_using_open_evidence/)，317 赞 / 89 评）：临床人员集中吐槽 AI 漏掉人群与研究设计限定（`u/VeraMar` 83 赞：*"make sure you understand which population(s) the studies used... understand the kind of study"*；`u/xViagra` 57 赞：核对药物相互作用发现全错，质问后 AI 只回 *"whoopsie, my bad"*）。
   - 小红书 `THU Digitizer`（789 收藏）与 `OXR` 文档解析帖的高共鸣点：**「让 AI 读懂论文，和把论文准确提取成可用的数据，不是一回事」**、**「有证据地提取，而不是自动猜值；看不清明确标为 `not_extracted`」**。

4. **软广爆款钩子 vs. 评论区真实反弹（极具参考价值的宣传正反教材）**
   - **案例 A：X 爆款工具串烧软文** `@Fred834567`（[2124313413400797525](https://x.com/Fred834567/status/2124313413400797525)，4,356 赞 / 4,579 书签）与 `@betanxm`（[2123956620829016553](https://x.com/betanxm/status/2123956620829016553)，3,568 赞 / 5,537 书签）：
     - **为什么高收藏（可借鉴的痛点画面）**：开头用具体场景立靶子——「手动下两百篇 PDF、建大 Excel 一行行手敲文献到凌晨三点」「别人搜关键词，你按问题把关键词漏掉的交叉论文捞出来」。
     - **为什么评论区翻车（我们文案必须避开的雷）**：
       1. 吹「不用读论文几天速成」遭高赞群嘲：`@0xm0reyu`（31 赞）「AI 扒出来的论文他自己读过几篇，报告里可看不出来」、`@kobayashi_251`（34 赞）「随便做个 pre 就露馅了」——**再次验证 CiteMine「替你把证据找全读准，判断和综述留给你」的克制姿态是对的**。
       2. 评论 `@XiaoFei88024` 写出了全网最打动真研究者的一句话：**「有点替学长的 Excel 惋惜。手敲引用确实费时间，可要是他在某一行写过“这两篇结论相反，因为一篇测的是鼠，另一篇测的是人”，这一格我会留着。这已经是综述里可以用的一句话了。」**（这恰恰是 CiteMine 标实验对象 + 解释矛盾来源的杀手锏！）
       3. 评论 `@gadtmf20444` 吐槽「Undermind + SciSpace + Scite + Elicit 五个全订一个月要花不少钱」，`@zhipan11`（34 赞）吐槽「5 个工具来回倒腾最后还是手动逐条核对」。
   - **案例 B：小红书开源工具爆帖 `ScanSci PDF`**（[6a9d2ac0](https://www.xiaohongshu.com/explore/6a9d2ac00000000011036240)，776 赞 / 1,291 收藏）：
     - **可学的短句节奏**：轮播图首屏一句话极脆——*「付费墙，走你的学校 —— 登录在你自己的浏览器完成，密码不经过工具」*。
     - **评论区暴露的痛点**：用户 `okk` 反映「自带隔离浏览器后端在学校认证界面卡住无法认证」——反证 CiteMine 直接借用用户日常已登录浏览器插件会话的稳健性。
   - **案例 C：X 研究生课程复盘帖 `@DrRabbitAI`**（[2117952642593017862](https://x.com/DrRabbitAI/status/2117952642593017862)，725 赞 / 1,061 书签）：
     - **高共鸣开头**：「用 AI 搜文献，只搜出来十几篇，你就以为这个方向没人做？很可能不是没人做，是你的工具只连了几个免费来源。」
   - **案例 D：小红书 Deep Research 方法帖轮播图金句**（`AI猫` / `嘎嘎米`）：
     - *「科研里用 AI，最怕的不是它没帮上忙。是它写得太顺，让你忘了检查证据。」*
     - *「做文献调研最痛苦的，不是搜不到论文，而是搜完一堆后依然形成不了判断。」*

5. **竞品前提更新（已同步写入 `2026-10-20-competitor-recheck.md` §7）**
   - Elicit Research Agent 已整合 FDA / EMA / NICE 监管库与 Open Targets / ChEMBL（Pro \$49–\$75/月，不用于训练承诺仅限 Enterprise，仍无 FAERS / PMDA 与个人机构浏览器会话下载付费全文）。

6. **理工科全方向横扫（Wave 3：材料/电池/催化、化学/化工、物理/半导体、机械/电气/工科、环境/能源、生信）——跨学科结构性分化**
   - **第一条分界线：「arXiv 开源学科（CS / 理论物理 / 数学）」vs.「商业出版商付费墙学科（化学 / 材料 / 工科 / 药学 / 生医）」**
     - `r/ResearchML`（[1vm868l](https://www.reddit.com/r/ResearchML/comments/1vm868l/free_source_to_download_paid_research_paper/)）把两类学科的温差写得极直白：ML 研究者轻描淡写 *"In ML every paper worth its salt has a pre-print available on ArXiv"*，而工科学生苦求 *"We have to choose titles from IEEE only"*。同理，化学（ACS / Wiley / RSC）、材料与催化（Elsevier / Wiley / Springer）、机械电气（IEEE / ASME / Elsevier）与生医药学一样，核心增量文献全锁在付费墙后。
     - **实证 1（化学方向高收藏求助帖 + 封校 IP 恐惧）**：小红书化学检索热帖（[6a7fb64c](https://www.xiaohongshu.com/explore/6a7fb64c00000000050288d6)，536 赞 / **763 收藏**）封面大字直接问：**「有什么办法可以把学校订阅的数据库权限接入 codex 啊」**（正文：*「想从文章的参考文献里面扒文献有点太麻烦了，想用 ai 来提效一下，但是只能下到开源的，无法下载数据库内的内容」*）。高赞评论揭示两大痛点：① 野生脚本猛爬导致**学校 IP 被出版社封禁并遭学校通报批评**（完美印证第一原则 #17：借用真实浏览器日常登录会话 + 温和人类节流，绝不能做暴力爬虫）；② 隔离浏览器方案常卡在学校统一身份认证或人工验证（小红书材料帖 [6a86587c](https://www.xiaohongshu.com/explore/6a86587c000000001600b17b) 评论 `海昇`：*「总会卡在人工验证，只能让 AI 停在验证界面我去点完再下」*）。
     - **实证 2（连 \$200/月的旗舰通用 Deep Research 也只读了付费论文的 `/abs/` 摘要页）**：小红书工科爆帖「GPT｜让它思考 47 分钟搜索 1726 个文献网页」（[6a5cc88a](https://www.xiaohongshu.com/explore/6a5cc88a000000001102ce53)，**1,816 赞 / 2,354 收藏**）翻到第 2 张实机截图可见，GPT Pro 访问的链接全是 `sciencedirect.com/science/article/abs/...` 与 `karger.com/Article/Abstract/...`，提问者自己在 prompt 里被迫写下：**「我后续将根据你提供的列表逐一 download 后核实」**。这为宣传页 `#why`（「通用 AI 读的是摘要，证据在正文和表格里」）提供了跨整个理工科的铁证。
     - `ScanSci PDF`（[6a9d2ac0](https://www.xiaohongshu.com/explore/6a9d2ac00000000011036240)，1,291 收藏）在小红书「材料」「化学」「工科」三个独立搜索词下全部排第一，说明**「走学校订阅拿非 OA 全文」是整个非 CS 理工科的第一刚需入口**。
   - **第二条共性：材料 / 催化 / 化学 / 电池研究者的核心数据全在「双栏 PDF 表格、制备/反应条件与非单调区间」里**
     - 材料检索帖评论直言：**「AI 找来的文献靠不靠谱得人判断，双栏 pdf 表格抄数这种跑腿的破事让科研 agent 去磨呗」**；催化综述软广（`Mira` [6a62f5c6](https://www.xiaohongshu.com/explore/6a62f5c6000000000101f66f)）主打把「反应体系、预测目标、数据来源和实验验证」拆进多维证据表，评论区第一反应问**「可以导入自己的参考文献让它分析吗？烧积分快不？」**。
     - `r/chemistry`（[1vvp0vu](https://www.reddit.com/r/chemistry/comments/1vvp0vu/peerreviewed_papers_being_fed_by_a_publisher_into/)，32 赞，讨论 ACS 与 Consensus 合作）：高赞评论 `u/DasBoots`（34 赞）肯定化学文献量太大、急需全文语义检索，但其他评论反感出版商把 AI 锁进高价订阅层级与次数配额。
     - `r/academia`（[1xntgxx](https://www.reddit.com/r/academia/comments/1xntgxx/best_ai_tool_for_organizing_and_finding_sources/)）求助帖特意加粗免责：**"Please note: I am *NOT* asking for a tool to write the research paper"**，明确只要管理自己的文献、按主题在自有文献里定位出处与页码、填证据表且没依据的格子留空。
   - **第三条共性：物理 / 数学 / 生信 / 药物化学对「AI 自主推理结论」高度警惕，只认「可复核的原文与定量边界」**
     - `r/Physics`（[1wzgqwn](https://www.reddit.com/r/Physics/comments/1wzgqwn/openai_drops_722_math_papers_written_by_internal/) 1,673 赞群嘲 AI 物理推导设出荒谬物理量级；[1s2l3kf](https://www.reddit.com/r/Physics/comments/1s2l3kf/matthew_schwartzs_detailed_retrospective_on/) 114 赞评论 `u/xrelaht`：*"Every time I've tried to have AI do a literature search, I get some hallucinated results and some totally irrelevant ones"*）。
     - `r/bioinformatics`（[1u242tk](https://www.reddit.com/r/bioinformatics/comments/1u242tk/how_much_are_you_actually_relying_on_ai_for/)，98 赞）与小红书生信帖（[6ad5978d](https://www.xiaohongshu.com/explore/6ad5978d00000000280387b5)，352 赞，评论 `有点冷呀` 59 赞：*「最怕的是结果看起来合理，实际参数、分组或统计逻辑有问题」*）：生信人高频用 AI 写代码，但对未核实实验分组与统计口径的结论零容忍。
     - X 化学方向热议 `MedChemBench`（117 篇论文与专利、761 个分子）：前沿模型从文献重建结构的准确率达 95%，但定量决策点仅约 50%——再次印证**「把分散在论文正文和表里的定量事实捞全、对齐、标清条件」才是工具该做的事，科学推论留给人**。

### 2. 对宣传页 Slogan、学科定位与文案的直接指导

| 维度 | 社媒真实验证结论 | 文案策略 |
| --- | --- | --- |
| **学科定位：全学科还是生医？** | 横扫理工科后结论极清楚：① 化学、材料、电池、催化、电气机械、环境、生信与药学生医**共享完全一致的三大刚需**——Zotero 本地库检索、走学校订阅拿 Elsevier/Wiley/ACS/IEEE 付费全文（且不封校 IP）、双栏表格与单位/实验条件精确还原；② 若首屏只写「面向药学与生物医药」，材料/化学/工科/CS 研究者会在 3 秒内划走（错失最大开源传播人群），而宣传页本身就放了固态锂金属电池报告与固态电解质快搜图；③ 若泛称「全学科」，文科/法学用户会立刻追问知网（CNKI）与中文社科书刊而失望 | 采用**「广谱理工医实证学科入口 + 生医临床监管深水区王牌」**：首屏面向所有**实验与定量学科（材料、化学、生医、工科、计算机）**，紧接着把 **18 个临床试验与 FDA/EMA/FAERS 监管库交叉核对**作为生医/药学方向的独家深水区能力亮出来 |
| **主 Slogan 该押什么？** | ① 押 `Deep Research` 会撞上「AI slop / 静默缩水 / 组会露馅」逆风；② 纯技术词「本地库 + Web 全文搜索」太干，但**「自己的库 + 学校订阅的付费全文一起搜进正文和表格，每句话点回原文那一段」**是化学/材料/工科/生医评论区野生用户共同呼唤却没人做穿的空白格 | 主标题打**「搜进正文和表格 / 读穿本库与付费全文 × 每句话（每个数字）回得到原文」**，副标题自然接住「本地书库 + 机构订阅全文 +（生医）临床与监管库对照」 |
| **怎么打动理工医研究者？** | 他们最怕三件事：通用 AI 只看 `/abs/` 摘要页漏掉付费墙后的近 5 年全文、双栏表抄数单位看错数量级（`mg` vs `μg` / 热系数差 10 倍）、把不同测试条件（鼠 vs 人、不同极性区间、不同相对密度区间）混为一谈 | 具象化写出「不卡在摘要页」「双栏表格与上下标单位原样对齐」「两篇结论相反时拆清各自实验条件」，少用抽象形容词 |
| **怎么写 DR 才不招反感？** | 吹「几分钟代写综述」会被物理/化学/生医真学者一致鄙视（`r/academia` 特意加粗 *NOT asking for a tool to write the paper*）；写清「把相反结论拆到实验条件上，综述和判断留给你」则会让人眼前一亮 | 坚持「替你把文献读透、把分歧拆到实验条件上，综述留给你自己写」，并提供「只列证据」模式消除对 AI 总结的戒心 |
