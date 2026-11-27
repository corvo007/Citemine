# 个人技术博客：别人怎么写（含大 KOL）

> 2026-11-28。服务于 `docs/plans/2026-11-28-personal-blog-topics.md`。状态：网页检索一轮，多数结论来自原文摘要和二手转述，没有逐篇精读原文；粉丝数等数字来自第三方统计页，可能已经过时。

## 为什么做这轮调研

用户准备开个人博客，内容由自己写，在 X 上和项目一起推广。用户想先看看别人怎么写，找些灵感。这里只回答一个问题：哪些写法适合「非 CS 背景、用 AI 做出两个真实项目」这个身份。不调研平台运营细节。

## 参考对象

### 英文

| 人 | 怎么写 | 对你的启发 |
|---|---|---|
| **Simon Willison**（simonwillison.net） | 三类内容：项目文章、TIL（今天学到的一个小知识点）、link blog（转一个链接，加几段自己的评论）。他把给项目写文章当成「做项目的代价」。另外两条建议：不要纠结博客设计，「每篇有日期和永久链接就算博客」；写给你想要的读者，而不是你现有的读者。[来源](https://simonwillison.net/2022/Nov/6/what-to-blog-about/)、[2026 访谈](https://simonwillison.net/2026/Aug/6/simon-willison-on-technical-blogging/) | TIL 正好填补长文之间的空档。B1、E7 这类小坑可以先发成 TIL，攒够了再合成长文。也印证了「先写、别搭太久」 |
| **Julia Evans**（jvns.ca） | 「写你挣扎过的东西」：你卡住的地方，别人多半也卡住。她还专门写过几条博客误区：不必原创、不必是专家、不必完全正确，写无聊的东西也没关系。[来源](https://jvns.ca/blog/2021/05/24/blog-about-what-you-ve-struggled-with/)、[误区](https://jvns.ca/blog/2023/06/05/some-blogging-myths/) | 你最大的心理门槛可能是「我不是 CS 科班，有资格讲吗」，她这几篇就是解药。B1 中文路径、E2 自己写 CTC 对齐，都是典型的「挣扎过」 |
| **Hamel Husain**（hamel.dev） | 《Your AI Product Needs Evals》从咨询客户的实战里提炼出来，分层次讲。核心论点之一：通过率是产品决策，不是固定目标。后来他把这个题目做成了 Maven 上收入最高的课程之一。[来源](https://hamel.dev/blog/posts/evals/)、[Lenny's](https://www.lennysnewsletter.com/p/building-eval-systems-that-improve) | **D 组（评测方法论）的直接对标**。他的结论和你的「判官是度量工具，不是闸门」同向，你的案例（23 条决定回溯、0.86 对 0.48）是很好的补充。写的时候引用他，蹭得到语境，也显得专业 |
| **Armin Ronacher**（lucumr.pocoo.org） | 资深工程师写用 AI 编程的一手经验，包括「没起作用的做法」这种反向文章，还有年终复盘《A Year of Vibes》。[来源](https://lucumr.pocoo.org/2025/11/21/agents-are-hard/)、[年终](https://lucumr.pocoo.org/2025/12/22/a-year-of-vibes/) | 「没起作用的做法」这个格式可以直接借来写 C5 补丁螺旋、A2 不做清单。年终复盘的格式适合 12 月写一篇 2026 年总结 |
| **Eugene Yan**（eugeneyan.com） | 写作首先是为自己理清思路；明确把读者定为同行、未来的同事和招聘经理。[来源](https://eugeneyan.com/writing/writing-faq/)、[访谈](https://eugeneyan.com/speaking/writing-for-a-tech-career/) | 他的读者定位和你的作品集目标完全一致：写给会招你的人看 |
| **swyx** | 《Learn in Public》：公开学习的人会吸引帮助和导师。后来他自己补充说，不是什么都要公开，只是「比默认更公开一点」。[来源](https://www.swyx.io/learn-in-public)、[补充](https://swyx.io/learn-in-private) | 支持用户已经定下的「docs 私有、精选公开」 |
| **Pieter Levels**（@levelsio） | build in public：在 X 上公开收入和进展。他公开结果，但实验在结束前不公开；公开数字既是分发手段，也是自我督促。数字是他自己报的，各处说法不一致。[汇总](https://jkevinxu.github.io/github-blog/entrepreneurship/development/2025/06/18/pieter-levels-lessons-for-individual-developers.html) | 你的公开数字是用户量、star、提交数（不是收入），可以照这个思路用 |
| **Dan Luu**（反面提醒） | 大部分写作建议其实是「照我的方式写」，照搬别人的方法未必适合你。[来源](https://danluu.com/writing-non-advice/) | 这份调研是用来找灵感的，不是模板 |

### 中文

| 人 | 怎么写 | 对你的启发 |
|---|---|---|
| **Tw93**（tw93.fun，《潮流周刊》） | 前端开发者兼开源作者（Pake、Mole 等），从 2021 年起一直写周刊，把周刊当成自己的技术交流圈。[来源](https://github.com/tw93/Weekly) | 和你的身份最接近：开源项目和个人写作互相引流。周刊太重，不建议照搬，但「项目带人、人带项目」这个结构可以学 |
| **宝玉**（@dotey，baoyu.io） | 翻译和转述海外好文章，解读 Claude Code、Agent 的实操，结尾一定加自己的判断。[来源](https://threadreaderapp.com/user/dotey) | 中文 AI 编程圈的流量中心。你写 C 组（指挥 AI 写代码）时，读者正是他的读者群；内容扎实的话，有机会被他转发 |
| **歸藏**（@op7418） | 自称「不会代码的独立开发者」，偏工具和实操，推文常附具体的提示词和用法，长文发在公众号。[来源](https://threadreaderapp.com/user/op7418) | 证明「非 CS 背景」在中文 X 上是加分的身份，不是要藏起来的短板 |
| **yetone**（openai-translator） | 从 Bob 插件起步，做到浏览器扩展和桌面端，开发过程主要在推特上讲，项目在 GitHub 和 HN 上火了。[来源](https://ramsayleung.github.io/zh/post/2023/openai-translator) | 和 miosub 的路径很像：小工具 → 跨平台 → 社区传播。miosub 6 月的流量洪峰就是你的同类故事 |
| **阮一峰《科技爱好者周刊》** | 周刊收录很多靠投稿，投稿方式是在 GitHub 仓库提 issue，每周有几十条投稿，只有一部分入选（以上是第三方转述，投稿规则以官方仓库为准）。[来源](https://juejin.cn/post/7355845238907486271) | 博客开张后可以投 CiteMine 或单篇好文章，是中文圈成本最低的曝光渠道 |
| 中文 X 运营复盘 | 有人自测：同样的内容在 B 站、小红书、公众号和 X 上，X 的互动最好（个人样本）；多人复盘都提到要保持「活人感」、在粉丝里程碑时发复盘帖。还有一个带出处的中文资料库 [awesome-x-growth](https://github.com/guanmo-ai/awesome-x-growth) | 运营技巧等真正开始发了再看，别提前优化 |

## 提炼：适合你的五种写法

1. **踩坑复盘**（Julia Evans 式）：现象 → 错误的猜测 → 根因 → 修法 → 一条可迁移的规则。适合 B1–B4、C5、E4、E7。这是你素材最多的类型。
2. **方法论 + 真实数字**（Hamel 式）：先抛一个反直觉的结论，再用你自己的数据撑住。适合 D 组。写的时候引用 Hamel、Shreya Shankar 的已有工作，表明你的位置是「补充」。
3. **反向清单**（Armin 的「没起作用的做法」）：不做清单、失败实验。适合 A2、C5。这一类最能体现判断力。
4. **身份叙事**（歸藏、yetone 式）：「一个药学生做出了 X」。只写一篇，用来置顶，就是 A1。不要每篇都打身份牌。
5. **TIL / 短笔记**（Simon 式）：一个坑一页，几百字。用来维持更新频率，减轻「两周一篇长文」的压力。

## 对选题清单的修订建议

- 博客分两个栏目：长文（A–E 组），以及 TIL（从长文素材里拆出来的小坑）。
- D1 写的时候直接对话 Hamel 的那篇文章（「他说通过率是产品决策，我遇到的情况是……」）。
- 12 月可以加一篇「2026 年：两个项目、2,900 个提交、我学到的」年终复盘，借年终的时间点做冷启动。2,900 是 miosub 和 CiteMine 的提交合计，miosub 有一部分提交在 2025 年，写之前要按年份重新数一遍。
- 开张后把 CiteMine 投给阮一峰周刊；有反响的 C 组文章可以 @ 宝玉这类中文 AI 编程博主，但不要硬蹭。
