# 商业化可行性信号 + Demo-First 策略

> 创建日期：2026-05-09
> 状态：待讨论（前端完成 + 前 10 个用户反馈后）
> 来源：50 帖社媒痛点调研（`docs/research/2026-04-14-social-media-pain-point-research.md`）
> 前序：`docs/research/2026-04-10-commercial-model-revision.md`、`docs/plans/2026-04-24-deployment-forms-and-defaults.md`

## 1. 为什么现在记录这个

50 帖社媒调研（2026-05-08）揭示了比预期更强的商业化信号。之前的判断是"不在 0 用户阶段实施商业化"（仍然成立），但调研数据显示方向判断可以提前做，不需要等到有用户才开始想。

## 2. 关键数据点

### 2.1 需求已被 DIY 生态验证

7+ 独立 DIY skill 项目在小红书出现（PubMed API + Claude Code + Zotero 模式）：
- #26 "解决了AI提供假文献的问题"：1,769 赞 / **2,614 收藏**
- #29 "你的Zotero会替你找论文"：298 赞 / **2,330 收藏**
- #10 "自动收集和下载符合你要求的文献skill"：346 赞 / 588 收藏
- #37 "当文科博士给claude安装了知网下文献skill"：1,379 赞

用户造轮子 = 没有满意的成品。收藏 >> 赞 = 用户在等一个能直接用的产品。

### 2.2 中文价格锚点已存在

| 产品 | 价格 | 证据 |
|------|------|------|
| Undermind | $20/月 | #27 用户用国内 Visa 充值 |
| chatPubMed | 3 元/篇 | #6 帖子提及 |
| CNKI 研究助手 | 60 元/篇 | #6 帖子提及（用户觉得贵） |
| 知网包年 | ~数百元/年 | 学生普遍持有 |
| Grammarly | $12/月 | 普遍使用 |

结论：中文学术用户对 $10-20/月 或 3-5 元/次 有付费意愿。抗拒的不是付费，是**配置成本**和**不确定能不能用**。

### 2.3 英文社区需要开源建信任

- #11 "waiting for LLM bubble to burst"（342 赞）
- #7 "Elizabeth Holmes all over again"（10 赞）
- #14 "I spend just as much time checking accuracy as doing it myself"（57 赞）

英文用户（资深科学家、审稿人、PI）对 AI 工具极度怀疑。开源是赢得这群人的唯一方式。

## 3. 初步方向：开源核心 + 托管服务

**模式**：Supabase / GitLab / Sentry 模式。

| 层 | 内容 | 形态 |
|----|------|------|
| 核心引擎 | 检索管线 + DR + embedding + reranker 调用 | 100% 开源 |
| 高级 Provider | SciHub / Unpaywall 多源 / Elsevier XML / Wiley TDM / Patchright | 闭源（法律隔离，已决定） |
| 期刊数据 | 23,442 期刊质量数据 | 闭源（策展数据产品，已决定） |
| 托管服务 | 一键可用、零配置、含 LLM/Embedding/Reranker 算力 | 订阅制 |

**两个获客渠道，互不转化**：
1. 开源自部署 → 英文/技术用户 → 建信任 + 社区
2. 托管服务 → 中文学术用户 → 收入

## 4. Demo-First：中文用户行为洞察

### 4.1 观察

中文学术用户的行为模式与英文开源社区截然相反：

| 维度 | 中文用户 | 英文技术用户 |
|------|---------|-------------|
| 关心什么 | "能不能找到我的论文？" | "用了什么 reranker？代码质量如何？" |
| 期望流程 | demo → 付费 → 出结果 | clone → configure → customize → trust |
| 障碍 | 配置 + 不确定性 | 信任 + 隐私 |
| 付费触发 | 看到结果后 | 看到代码后 |

### 4.2 期望的用户流程

```
Landing page（预录制 demo 视频/GIF + 核心卖点文案）
  ↓
输入一个研究问题（无需登录）
  ↓
30 秒内返回 top-5 论文 + 摘要 + 相关度评分（免费）
  ↓
"查看全文证据段落？" → 注册/登录
  ↓
"运行 Deep Research？" → 付费（按次或包月）
```

### 4.3 Landing Page 的 demo 方案

**首选：Interactive Replay（零成本 + 真实体验）**

把一次真实查询的 API response 存成静态 JSON，前端用真实 UI 组件渲染，所有交互（hover 高亮、点击展开证据段落、滚动浏览结果列表）都是真实组件行为，只是数据是预录的。

```
实现：
1. 运行一次真实查询（药学方向，如 SGLT2 抑制剂肾保护）
2. 把 SSE 事件流 / API response 存为 fixtures/demo-query.json
3. SearchPage 组件加一个 demoMode prop：从 JSON 加载数据而非调 API
4. Landing page 嵌入 <SearchPage demoMode /> + 引导文案
```

优势（vs GIF/视频）：
- **可交互** — 用户能自己点开论文、看证据段落、感受真实 UX，比被动观看更有说服力
- **零运行成本** — 不需要后端运行、不需要防滥用，和 GIF 一样是纯静态
- **完全可控** — 预选最佳效果的查询结果，避免冷启动/边界情况
- **组件复用** — demoMode 的 SearchPage 和真实 SearchPage 是同一套组件，零额外开发
- **"试用感"** — 用户体验的是"产品"而非"宣传片"，心理距离更近

**备选：GIF/短视频**

如果 interactive replay 实现时间超预期，退化为录屏 GIF 放首屏。中文用户在小红书/B站被训练过"效果演示"格式，接受度仍然高。

录制/实现时机：SearchPage 做到基本可用时顺手做，不需要专门花时间。

### 4.4 对前端优先级的影响

**之前的计划**：先做完整的 SearchPage / DrPage / SettingsPage → 再考虑 landing page。

**调整建议**：
1. **Landing page + 预录制 demo**可能比完整管理界面更重要——它是获客入口
2. 托管版快搜 endpoint（rate-limited，只返回摘要级结果）可作为漏斗顶部（第二阶段，demo 验证需求后再做）
3. 完整功能（DR / 全文 / Library 管理）在登录后解锁

**不冲突**：这不影响当前前端开发——SearchPage 的 UI 组件可以复用到 landing page。

## 5. 不现在做

以上是**方向记录**，不是实施计划。实施条件：
1. 前端基本功能完成（SearchPage + DrPage）
2. 至少 10 个真实用户（实验室同学）的反馈
3. 确认 CiteMine 在真实使用中的 LLM 成本可控（当前估算 $2-10/用户/月）

在此之前，架构决策继续支持未来分拆：统一 provider 接口、期刊数据独立包、持续压缩 LLM 调用成本。
