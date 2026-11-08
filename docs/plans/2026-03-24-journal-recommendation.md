# Journal Recommendation Feature Plan

**Goal:** 根据用户的摘要/草稿/描述，推荐适合投稿的期刊。支持两种入口：直接输入摘要匹配（无 LLM），或通过聊天交互引导推荐。

**Status:** 2026-11-08 移出本产品（用户决定，可另做独立工具），原因见 `docs/plans/abandoned.md`。原状态：搁置，等 Deep Research 核心功能打磨完后实施。

**数据来源问题（11-08）：** 下面这份本地数据按 `journal_data/数据来源.md` 是经 ai4scholar 的 Supabase 权限漏洞拉取的，含爬取的 LetPub 用户评论与 JCR 授权数据，不是公开来源，不能用于对外产品；另做时用公开来源重建（OpenAlex、Scimago、DOAJ）。

**数据来源:** 本地 `journal_data/jrec_dump/`（23,442 本期刊，2026-01-29 快照），无需外部 API。

---

## 11-08 讨论：另开项目时的做法

用户 11-08：这个工具本质是比对，看手稿和哪本期刊发过的东西最像；要另开项目做，不在 CiteMine 里。

- **比文章样本，不比 aims & scope。** aims & scope 只有几百词、写得宽，区分不了期刊；期刊最近几年实际发的文章才说明它收什么题目、什么研究类型。成熟工具也这么做：JANE（Journal/Author Name Estimator）拿摘要和 PubMed 摘要比，按相似文章所在期刊排序。本文上面「技术方案」按 aims & scope 匹配的设计由此作废，aims & scope 最多作为补充说明。
- **做法：** 每本期刊取近 3–5 年的文章摘要作样本并建 embedding 索引；手稿摘要进来找最像的几十篇文章，按期刊汇总（相似文章越多、越像越靠前）；结果附「你的稿子和它发过的这几篇最像」可点开核对；再按影响因子 / 分区、OA、版面费筛选。相似说明的是"类似的工作发在哪里"，不等于会被录用，档次匹配要靠筛选条件。
- **数据全用公开来源：** 生物医学用 PubMed baseline（每年可整包免费下载，有摘要与期刊）；其他领域用 OpenAlex（摘要与期刊元数据，CC0）；分区用 Scimago SJR CSV，OA 与版面费用 DOAJ。只取自己的领域（药学 / 生医约两三千本期刊），不做全部 2.3 万本：每本 100 篇就是两百多万条摘要，embedding 量太大。本地 `journal_data/` 不是公开来源，不能用（见文首）。
- **第 0 关：** JANE 免费、方法相同，生医方向自用已基本覆盖。自己做多出的是：中科院分区与影响因子筛选（JANE 不显示）、可核对的相似文章、跨出版商（Elsevier / Springer 的选刊工具只推荐自家期刊）。原计划最独特的审稿速度与录用率没有公开数据可替代。下次投稿先实际用一次 JANE，看缺的这些是否影响选刊，再决定是否开项目。

---

## 数据现状

| 字段 | 覆盖率 | 质量 | 用途 |
|------|--------|------|------|
| `journal_name` / `issn` / `eissn` | ~100% / 88% / 93% | 干净 | 主键 + 显示 |
| `impact_factor` / `if_5year` | 21,877 本（93%） | 干净 | 档次筛选 |
| `jcr_quartile` (Q1-Q4) | 85%+ | 干净 | 分区筛选 |
| `cas_quartile` (中科院 1-4 区) | 有 | 干净 | 中文用户筛选 |
| `category` (SCIE/SSCI/AHCI/ESCI + 学科) | ~100% | 干净 | 领域过滤 |
| `aims_and_scope` (EN) | 86.6% | 干净 | 语义匹配核心文本 |
| `aims_and_scope_zh` (中文翻译) | 86.2% | 干净 | 中文语义匹配备选 |
| `openalex.topics` | 93% | 干净 | 语义匹配补充 |
| `is_oa` / `openalex.apc_usd` | 26.5% OA；8,085 本有 APC | 干净 | OA 偏好筛选 |
| `review_speed` | 4,944 本有数字 | **脏**（含 "网友分享经验：X Weeks" 前缀） | 需清洗 |
| `acceptance_rate` | 20,721 本 | **脏**（同上格式） | 需清洗 |
| `impact_factors_by_year` | 22,979 本 | 干净 | IF 趋势展示 |

**缺口：**
- 14% 期刊缺 `aims_and_scope`，可用 `openalex.topics` 拼接兜底
- `review_speed` / `acceptance_rate` 需要正则解析成数字
- 数据截止 2026-01-29，每年 JCR 更新后需重新抓取（通常每年 6 月）

---

## 技术方案

### 输入处理策略（关键设计）

**匹配对称性原则**：aims_and_scope 是几百词的短文本，直接用草稿全文 embedding 会稀释信号。正确的输入是**摘要**——两者密度对称，语义匹配效果最好。

| 用户输入 | 路由条件 | 处理方式 | LLM 调用 |
|---------|---------|---------|---------|
| 摘要（150-300词） | 字数 < 500 | 直接 embed → 搜索 | 0 次 |
| 自然语言描述 | 字数 < 500 | 直接 embed | 0 次 |
| 草稿全文 | 字数 ≥ 500 | 一次 LLM 调用提取核心研究方向（~200词）→ embed | 1 次 |
| 聊天引导 | 用户点聊天入口 | 独立 UI，多轮对话 → 整理成研究描述 → 走同一 embed 管线 | N 轮对话 |

**路由信号是字数，不是 LLM 判断意图**：`text.split(/\s+/).length < 500 ? directEmbed : llmExtractThenEmbed`。

**无 tool-calling agent**：最多两次独立 LLM 调用（草稿预处理 + 推荐理由生成），没有循环，没有工具调用。

### 检索管线

```
用户输入
    ↓
[仅草稿] 一次 LLM 调用：提取摘要/核心研究方向（~200词）
    ↓
embedding（复用现有 vLLM Embedding 服务）
    ↓
LanceDB ANN 召回 top-100（journal_embeddings 表）
    ↓
硬过滤：IF / 分区 / OA / SCIE-SSCI-AHCI-ESCI
    ↓
Reranker 精排（复用现有 vLLM Reranker 服务）
    ↓
[可选] 一次 LLM 调用：生成推荐理由（"该期刊专注于X，与你的Y方向高度匹配"）
    ↓
返回 top-10~20 推荐期刊（含 IF、分区、审稿速度、录用率、APC、aims_and_scope 摘要）
```

**聊天模式**：前端多轮对话引导用户描述研究（领域、方法、贡献、偏好），最终整理成一段研究描述后走上面同一管线，不另建 agent。

### 向量化策略

每本期刊的嵌入文本拼接：
```
{journal_name}. {aims_and_scope_en}. Topics: {openalex.topics.join(', ')}
```

缺 `aims_and_scope` 时退化为：
```
{journal_name}. {category}. Topics: {openalex.topics.join(', ')}
```

### 数据存储

新增 LanceDB 表 `journal_embeddings`，与现有 `paper_chunks` 隔离：
```
journal_id    string   (= issn，主键)
journal_name  string
vector        float32[N]
```

期刊元数据仍存 SQLite（新建 `journals` 表），向量搜索只存 ID + 向量，结果通过 ISSN join 回元数据。

---

## 实施步骤（搁置中，供参考）

### Phase 1：数据清洗 + 导入 SQLite

- [ ] 解析 `review_speed`：正则提取周数，`null` 表示无数据
- [ ] 解析 `acceptance_rate`：提取百分比数字
- [ ] 将 24 个 jrec_dump JSON 文件批量导入 SQLite `journals` 表
- [ ] 建索引：`issn`（主键）、`journal_name`（FTS5）、`jcr_quartile`、`cas_quartile`

### Phase 2：向量化 + LanceDB 索引

- [ ] 批量生成 aims_and_scope 嵌入（23,442 条，复用 embed batch 接口）
- [ ] 写入 `journal_embeddings` LanceDB 表
- [ ] 建 HNSW-SQ 索引

### Phase 3：推荐 API

- [ ] `POST /api/journals/recommend`，body = `{ text, filters?: { minIF, quartile, oa, index } }`
- [ ] 复用 `PipelineContext` + SSE 流式返回（边召回边推送）
- [ ] 聊天模式：`POST /api/journals/chat`，多轮对话引导

### Phase 4：前端

- [ ] 独立页面或侧边栏入口
- [ ] 输入框（粘贴摘要 / 自然语言）
- [ ] 结果卡片：期刊名、IF、分区、OA 标记、审稿速度、录用率、aims_and_scope 摘要

---

## 竞品参考

- **LetPub 期刊选择器**：关键词 + 分区筛选，无语义匹配
- **Elsevier Journal Finder**：语义匹配摘要 → 推荐 Elsevier 旗下期刊（有锁定）
- **Springer Journal Suggester**：同上
- **我们的差异化**：全数据库（23,442 本，跨出版商）+ 语义匹配 + 审稿经验数据 + 本地运行

---

## 数据更新策略

- IF 数据每年 6 月随 JCR 更新，届时重新抓取 jrec 并重建向量索引
- aims_and_scope 变化频率极低，索引构建一次长期有效
- WoS Starter API（已申请）到期后可补充 WoS Core Collection 收录状态字段
