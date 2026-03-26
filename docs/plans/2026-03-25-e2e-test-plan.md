# 端到端测试计划（2026-03-25）

## 背景

上次端到端测试：**2026-03-16**（commit `494c24c`），距今 9 天。当时用 `scripts/test-e2e.ts` 跑了 8 个查询（3 online / 2 hybrid / 2 local / 1 中文），覆盖 `executeQuery` 的三种模式，全部通过。

这 9 天内合入了大量功能和重构，核心检索管线的几乎每一层都有改动，必须重新验证。

## 变更清单

### 新功能

| # | 功能 | 日期 | 影响范围 |
|---|------|------|---------|
| 1 | Deep Research 多 Agent 框架（Coordinator / Research / Evaluator / Writer） | 03-19 | 全新路径，从未 E2E 测试 |
| 2 | DR 工具粒度细分 + ask_user + batch_execute | 03-25 | Tools.ts 重写 |
| 3 | Content-addressed storage（SHA-256 去重 + OCR 缓存 + 跨库复用） | 03-18 | Ingestion 管线核心 |
| 4 | 双语查询支持（中文→英文多查询扩展） | 03-24 | QueryExecutor 检索路径 |
| 5 | Embedding 多 Provider（vLLM / OpenAI / VoyageAI） | 03-24 | 向量生成层 |
| 6 | Reranker 多 Provider（vLLM / Cohere / Jina） | 03-24 | 精排层 |
| 7 | GLM-OCR Provider | 03-18 | OCR 新后端 |
| 8 | 统一 ApiError + ProgressReporter | 03-24 | 所有 Route / Service |

### 重构（可能引入回归）

| # | 变更 | 日期 |
|---|------|-----|
| 9 | Library 层合并（`Services/Library/` 替代旧 Library.ts + DeepResearchRepository） | 03-20 |
| 10 | AcquisitionPipeline + FullTextStep 替代 ResolveUrlStep | 03-20 |
| 11 | OnlineSearch 瘦身，dispatch + DR 工具迁移到 Library 层 | 03-20 |
| 12 | Online pipeline 简化（移除 late arrivals，LLM filter 真正过滤） | 03-18 |
| 13 | Route 层统一 zValidator | 03-24 |

### Bug fixes（需验证已修复）

| # | 修复 | 日期 |
|---|------|-----|
| 14 | Embedding 空文本过滤 + 表格行过滤 | 03-19 |
| 15 | FullText: DOI resolve, EPMC PDF disabled, IEEE selector | 03-18/19 |
| 16 | Browser persistent context + MDPI fulltext + CF Turnstile | 03-19 |
| 17 | Config validation: fullText merge, .env injection | 03-18 |

## 测试计划

### Phase 1: 基线回归（快速查询管线）

**目标**：确认 9 天重构没有破坏核心检索 + 回答链路。

**方法**：复用现有 `scripts/test-e2e.ts`，补充新增检查项。

| 测试 | 模式 | 重点验证 | SLO |
|------|------|---------|-----|
| Q1: Multimodal LLMs | online | evidence > 0, citations > 0, fulltext ratio | <=60s |
| Q2: AlphaFold protein design | online | evidence > 0, answer > 100 chars | <=60s |
| Q3: LLM 安全对齐（中文） | online | 双语扩展生效：出现英文 evidence | <=60s |
| Q4: GLP-1 agonists | online | evidence > 0 | <=60s |
| Q5: Quantum error correction | hybrid | local + online 都贡献 evidence | <=60s |
| Q6: AI drug design | hybrid | evidence > 0 | <=60s |
| Q7: Deep learning challenges | local | answer from existing corpus | <=30s |
| Q8: Transformer architectures | local | answer from existing corpus | <=30s |

**补充检查项**（针对本轮变更）：

- [ ] `ApiError` 在查询失败时返回结构化 JSON（而非裸 500）
- [ ] Content-addressed storage：同一篇论文跨库不重复 OCR（对比 timings）
- [ ] Embedding / Reranker 走新的 Provider Registry（检查日志确认 provider 名称）
- [ ] 双语扩展：Q3 的中文查询应产生英文扩展查询（检查 SSE status 事件）
- [ ] FullText 提取路径正常：fulltext evidence 占比不低于上次基线

**通过标准**：8/8 查询通过，0 assertion failure，无回归。

### Phase 2: Deep Research 端到端

**目标**：验证 DR 框架首次真实运行。这是本轮最关键的测试。

**前置条件**：Phase 1 通过（确认基础检索管线正常）。

#### 2.1 Agent Loop 冒烟

逐层验证，每层通过后再进入下一层。

**Step 1 — chatWithTools 基础调通**

- [ ] LLM tool call 请求能发出、响应能解析（至少测 1 个 provider：Gemini 或 OpenAI）
- [ ] Tool call 参数 Zod 验证通过
- [ ] 工具执行结果正确返回给 LLM
- [ ] 多轮对话 history 正确累积（第 N 轮能看到前 N-1 轮的工具结果）

**Step 2 — 单工具功能验证**

| 工具 | 验证方法 | 期望结果 |
|------|---------|---------|
| `search_papers` | 搜 "CRISPR delivery" | 论文入库到 DR library，返回 paper count > 0 |
| `retrieve_evidence` | 对已入库论文检索 | 返回 evidence 列表，含 text + score |
| `cite_papers` | 对一篇种子论文查引用 | 返回引用论文列表 |
| `find_similar` | 对一篇种子论文查相似 | 返回推荐论文列表 |
| `get_paper_details` | 传入已知 paper ID | 返回元数据（title, authors, year, abstract） |
| `get_collection_overview` | 无参数 | 返回 DR library 统计（paper count, topic distribution） |
| `add_papers` / `remove_papers` | 从主库复制/从 DR 库删除 | paper 计数正确变化 |
| `ask_user` | 触发用户交互 | SSE 推送 ask_user 事件，等待 POST 回复后继续 |
| `batch_execute` | 并行执行 2 个 search | 两个结果都返回，耗时 < 串行之和 |

**Step 3 — 编排流程验证**

- [ ] Coordinator warm-up：从主库检索种子论文到 DR library
- [ ] Coordinator 分解子任务，生成 research plan
- [ ] Research Agent 独立执行至少 1 个搜索任务
- [ ] Evaluator 返回结构化评估（coverage, gaps, suggestions）
- [ ] Coordinator 根据 Evaluator 反馈发起补充搜索（至少 1 轮迭代）
- [ ] Writer 输出报告，包含 Abstract / Sections / Conclusion / References
- [ ] 报告中 `[ctx-N]` 引用可溯源到 DR library 中的具体 evidence

#### 2.2 DR 端到端查询

| 测试 | 问题 | 重点 |
|------|------|------|
| DR-1 | "What are the recent advances in CRISPR-Cas9 delivery methods for in vivo gene therapy?" | 完整流程跑通：搜索→评估→补充→报告 |
| DR-2 | "mRNA 疫苗递送系统的最新进展有哪些？脂质纳米颗粒和聚合物载体各有什么优劣？" | 中文问题 + 双语扩展在 DR 路径生效 |
| DR-3 | "Compare the safety profiles and mechanisms of action of JAK inhibitors vs biologics for rheumatoid arthritis" | 对比类问题，Evaluator 至少触发 2 轮迭代 |

**每个 DR 查询的通过标准**：
- DR library 创建成功，论文数 >= 10
- Writer 输出报告 >= 2000 字
- 报告含 >= 5 个不同的 `[ctx-N]` 引用
- 全流程无未捕获异常

#### 2.3 SSE 事件流验证

- [ ] `status` 事件：每个 agent 阶段（coordinator / research / evaluator / writer）有进度
- [ ] `evidence` 事件：证据逐条推送到前端
- [ ] 最终报告通过 `answer` 或 `report` 事件输出
- [ ] abort signal 能中断正在进行的 DR（发送后 agent loop 在当前工具完成后停止）

### Phase 3: Embedding / Reranker Provider 切换

**目标**：验证多 Provider 架构在真实查询中正常工作。

| 测试 | 配置变更 | 验证方法 |
|------|---------|---------|
| E-1: vLLM embedding（默认） | 无 | Phase 1 即基线 |
| E-2: OpenAI embedding | Settings API 切换 | 跑 Q1，evidence > 0，向量维度正确 |
| R-1: vLLM reranker（默认） | 无 | Phase 1 即基线 |
| R-2: Cohere reranker | Settings API 切换 | 跑 Q1，rerank 分数合理 |

**通过标准**：切换 provider 后查询不报错，evidence 质量无明显退化。

### Phase 4: 边界和错误场景

| 测试 | 场景 | 期望行为 |
|------|------|---------|
| ERR-1 | Embedding 服务不可达 | ApiError 结构化返回 503，不是裸 500 |
| ERR-2 | LLM API key 无效 | fail-fast：启动时 warn + disable provider |
| ERR-3 | 空库 local 查询 | 返回"无相关证据"提示，不崩溃 |
| ERR-4 | DR 中途 abort | agent loop 停止，已收集的部分结果保留在 DR library |
| ERR-5 | 重复导入同一 PDF | content-addressed 命中缓存，跳过 OCR，入库 < 5s |
| ERR-6 | 中文查询但双语扩展 LLM 不可用 | 降级为原始中文查询，warn 日志 |

## 执行顺序

```
Phase 1 (基线回归)          ~30 min
  |
  v  全部通过
Phase 2.1 (Agent Loop 冒烟)  ~20 min
  |
  v  Step 1-3 通过
Phase 2.2 (DR 端到端)        ~60 min（DR 单次预计 10-20 min）
  |
  v  DR-1 通过
Phase 2.3 (SSE 事件流)       穿插在 2.2 中验证
  |
  v
Phase 3 (Provider 切换)      ~20 min
  |
  v
Phase 4 (边界场景)           ~20 min
```

总预计时间：**2.5-3 小时**（含排障）。

## 测试工具

- **Phase 1**：`npx tsx scripts/test-e2e.ts all`（现有脚本）
- **Phase 2 Step 1-2**：新建 `scripts/test-dr-smoke.ts`（单工具冒烟）
- **Phase 2.2**：`scripts/test-single-query.ts` 改造支持 `deep_research` 模式，或新建 `scripts/test-dr-e2e.ts`
- **Phase 3-4**：手动测试 + 日志检查，或扩展现有脚本

## 产出物

- `data/e2e-report.json` — Phase 1 结构化报告
- `data/e2e-answers.md` — Phase 1 完整回答
- `data/dr-report-{1,2,3}.md` — Phase 2 三个 DR 报告原文
- `data/dr-smoke.json` — Phase 2.1 工具冒烟结果
- 本文档更新：每个 Phase 完成后在下方追加结果

## 执行记录

> 每个 Phase 完成后在此追加实际结果。

（待填）
