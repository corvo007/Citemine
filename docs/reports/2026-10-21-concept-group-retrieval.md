# 概念组驱动的本地检索与规划修正

日期：2026-10-21。基线：`f6eb0ed`。依据：[外部实践调研](../research/2026-10-21-query-understanding-best-practices.md)。规划模型仍是现有 `deepseek-chat`、temperature 1，未改默认配置。

## 根因

上一轮只让在线结构化检索使用 `retrievalConcepts`；本地快搜仍用 `coreEntities` 做 AND（前提漂移）。提示又要求 coreEntities 包含同义词，于是 `placenta OR breast milk` 被要求同时出现；entity-only 路线把英文实体与 `nativeCoreEntities` 全部 AND，中文问题的跨语言路线在实测中返回 0 条。概念组还常包含结局（recall、减重、滞留），与 Cochrane"结局在摘要中报告差，不作为必需概念"相反。

## 改动

- `Lib/LexicalConcepts.ts`：概念组清洗、松弛阶梯（按重要性从末组开始去掉）、FTS5 子句编译。在线与本地共用。
- 本地 FTS（`LocalRetrieval`、`QueryExecutor`、`Search/Backend`）：组内 OR、组间 AND（短语匹配），关键词只做排序。逐级放宽采用"级联填充"：严格命中占前排，放宽层只补剩余名额；全部为空时才退到任意词 OR。只按"首个非空"会让单条罕见严格命中独占整条路线，BNCT 库实测即如此，故改为级联。无概念组的 DR/MCP 手写计划把每个 coreEntity 当作单独一组。
- `nativeCoreEntities` 删除，改为与英文组按序对齐的 `nativeRetrievalConcepts`；本地每组同时接受英文和原语言术语。长度不对齐时丢弃并告警，退回仅英文。
- 在线结构化检索（Europe PMC/bioRxiv/arXiv/Google Scholar）零结果时去掉末组重试一次，最多两次顺序请求。
- 提示：概念组只放实体、干预、比较对象、人群；结局默认不入组；比较对象各自成组；组按重要性排序；"不限 X"不写入 excluded；"机制不明"只进 uncertain；coreEntities 不再放同义词。
- `scripts/evaluate-query-planning.ts`：每题标注二值检查，默认每题 3 次采样，输出通过率。新增 3 道留出题，在看到本轮结果前冻结。

## 测量

规划检查（[资产](assets/2026-10-21-query-planning)）。"native 对齐"一项在基线中因字段不存在必然失败，括号内为剔除该项后的通过率。

| 集合 | 基线 | 本轮 | 本轮调整 scope 规则后 |
| --- | ---: | ---: | ---: |
| 开发 9 题 × 3 | 67.8%（75.3%） | 88.5% | 89.7% |
| 留出 3 题 × 3 | 60.0%（75.0%） | 93.3% | 93.3% |

注意：第二列之后，我看过一道留出题的原始输出再改了 scope 规则，因此"调整后"一列的留出结果已受污染。

剩余失败：模型仍把 BNCT 展开为 boron neutron capture therapy，这是正确的标准全称，但违反现有不展开规则；方法比较题仍把 sensitivity/false positive 作为第三组，靠末组放宽兜底；`nativeRetrievalConcepts` 约 1/3 被省略，此时退回仅英文概念。

本地 FTS 路线（真实库，同一规划）：旧 entity-only 查询在 BNCT 库与司美格鲁肽库的中文问题上均为 0 条，新路线分别取得 50 段/31 篇与 50 段/12 篇。

完整快搜（`POST /api/queries`，local + `listOnly`，不生成答案）。新旧代码各起独立 daemon，使用克隆数据，5 题 × 2 次交替运行，20/20 完成，均返回 10 条证据：

| | 墙钟中位数 | 检索中位数 | 重排中位数 |
| --- | ---: | ---: | ---: |
| 新 | 10.2 s | 1.46 s | 5.73 s |
| 旧 | 13.8 s | 3.51 s | 7.45 s |

新代码在 10 对中有 9 对更快，送入重排的候选减少 5–27%。各题 top-10 大体一致。变化最大的是中文 LNP/AAV 题：新结果增加了 *Engineering adeno-associated viral vectors for CRISPR…*、*Lipid nanoparticle-mediated codelivery of Cas9 mRNA…* 等直接对应两种载体的论文，替换了泛综述。每题只跑两次，规划本身也有随机性，不能当作统计显著的质量提升。重排分数在 0.97–1.0 区间饱和，最终排序主要由向量检索和重排决定。

## 未覆盖

- 在线零结果放宽只做了静态检查，未实测 PubMed/arXiv 的线上回放。
- `scripts/test-search-pipeline.ts` 早已失效（导入不存在的 `@/Services/Online/QueryBuilder`，断言旧的 intitle 行为），本轮未修。
- 本机 3000 端口 daemon 仍是旧版本：它连着另一个 Codex MCP 会话，未重启。
