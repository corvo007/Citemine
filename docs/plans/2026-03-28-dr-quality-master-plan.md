# DR 报告质量优化：Master Plan

> 2026-03-28（2026-03-29 更新：融入 PaperQA2/Patience 论文的技术借鉴）。基于四份调研文档的综合实施计划。
>
> - 质量优化方案：`docs/plans/2026-03-26-dr-quality-optimization.md`（P0-P4 定义）
> - 报告生成调研：`docs/research/2026-03-26-dr-report-generation-research.md`（7 项技术）
> - Todo/Planning 调研：`docs/research/2026-03-27-agent-todo-planning-systems.md`（8 产品 + 6 论文 + 架构决策）
> - 学术 Agent/Benchmark 调研：`docs/research/2026-03-29-academic-agent-benchmark-survey.md`（PaperQA2/Patience/Aviary + LitQA2/LAB-Bench）

## 当前瓶颈

| 问题 | 根因 | 量化差距 |
|------|------|---------|
| Writer 一次性生成 | 注意力衰减，LongEval: 直接生成 60 分 vs 逐段 82 分 | +37% 提升空间 |
| 报告深度不够 | ~3000 英文词 vs 竞品 5000+ 中文词 | 2-3x 差距 |
| 研究轮次不足 | Evaluator 过早判定 sufficient | medium confidence 未追加研究 |
| 交接靠自由文本 | Orchestrator 解析 LLM JSON，脆弱 | 解析失败 → fallback 降级 |
| 事件不持久 | SSE fire-and-forget，前端无状态时丢失 | 刷新即丢 |

## 五阶段实施

```
Stage 1 (Prompt) ──→ E2E baseline
    ↓
Stage 2 (事件持久化) ──→ 基础设施就绪
    ↓
Stage 3 (Todo 工具 + 全角色改造) ──→ E2E 验证交接
    ↓
Stage 4 (Writer 逐段串行) ──→ E2E 验证报告质量
    ↓
Stage 5 (增强 + 收尾) ──→ 打磨
```

| Stage | 文档 | 核心改动 | 涉及文件 | 预估改动量 |
|-------|------|---------|---------|-----------|
| 1 | [Stage 1: Prompt 优化](./2026-03-28-dr-quality-stage-1-prompts.md) | Writer/Evaluator/Coordinator prompt + 语义引用锚 | `Prompts.ts`, `Tools.ts` | ~85 行 |
| 2 | [Stage 2: 事件持久化](./2026-03-28-dr-quality-stage-2-events.md) | `dr_events` 表 + `emitDrEvent` 封装 + 拉取 API | Schema, 新 Repository, Routes | ~100 行 |
| 3 | [Stage 3: Todo 工具](./2026-03-28-dr-quality-stage-3-todo.md) | `manage_todo` 工具 + TodoState + 全角色改造 + 卡住检测 + 预算感知 + **Evaluator Extended CoVe** + **Researcher 引用遍历自动触发** | 新 TodoState, Tools, AgentLoop, Orchestrator, 各角色, Prompts | ~450 行 |
| 4 | [Stage 4: Writer 重构](./2026-03-28-dr-quality-stage-4-writer.md) | 大纲 + **事实提取+跨源去重** + 证据预分配 + 逐段串行 + Abstract 最后写 | `Writer.ts`, `Types/Query.ts` | ~220 行 |
| 5 | [Stage 5: 增强收尾](./2026-03-28-dr-quality-stage-5-enhancements.md) | 模型分角色 + 证据审计 + 卡住检测增强 | preset JSON, Writer, AgentLoop, Tools | ~70 行 |

**总预估改动量**：~925 行新增/修改

## 依赖关系

- Stage 2 → Stage 3（todo 事件需要持久化基础设施）
- Stage 3 → Stage 4（Writer 大纲 = todo items，逐段 check）
- Stage 1 和 2 可独立但建议顺序（先有 prompt baseline 对比）
- Stage 5 独立于 4，但建议 4 完成后再做

## 验证标准（最终目标）

- 英文报告 ≥4000 词 / 中文报告 ≥5000 字
- 每个 section ≥3 个不同论文引用
- 至少包含 1 个对比表格
- References 数量 ≥ 正文引用论文数的 80%
- Discussion 包含 ≥2 个跨论文矛盾/争议分析
- 前端刷新后可恢复 DR 进度（事件拉取）
- todo 事件流完整可回溯

## 关键设计决策（已确认）

1. **Todo 存独立 state channel（内存）**，每步注入系统消息，不存消息历史
2. **`manage_todo` 简化为 3 个 action**：plan / check / skip
3. **交接：内存传递 + 事件持久化**，不落盘文件
4. **SSE 事件全量持久化到 `dr_events` 表**，前端无状态
5. **Writer 串行不并行**（LongWriter ICLR 2025 + LangChain 验证）
6. **Abstract 最后写**（LiRA 验证）
7. **Coordinator 也全部改造为 todo-based**
8. **Writer 审校 pass 先缓**，看 Stage 4 效果再决定
9. **迭代简化原则**：每个 Stage 完成后 E2E 验证，再进下一阶段
10. **Evaluator Extended CoVe**（2026-03-29 新增，借鉴 Patience）：Evaluator 对已覆盖的子问题提取关键 claim → **用 `search_library` 在库内交叉验证** → 有独立佐证的标记 verified，无佐证的作为 unverifiedClaims 传给 Orchestrator → 下一轮 Research Agent 去找新论文验证
11. **Writer 事实提取+跨源去重**（2026-03-29 新增，借鉴 Patience + PaperQA2 RCS）：写作前从 evidence 提取结构化事实 → 跨来源去重 → section prompt 注入精炼事实而非冗长原文，token 降 60-80%
12. **Researcher 引用遍历从"最后手段"变为"标准操作"**（2026-03-29 新增，借鉴 PaperQA2 Citation Traversal）：发现高质量核心论文时自动调 `get_references`，纯 prompt 改动
