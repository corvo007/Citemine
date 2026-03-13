# CLAUDE.md

项目编码原则和约定。所有 agent 和开发者必须遵守。

## 项目概况

学术多模态证据搜索引擎。TypeScript 重写阶段（Hono + Drizzle + SQLite + LanceDB）。
双模式分发：Bun（开发/CLI）+ Electron（桌面分发），业务代码共享。

- 设计文档：`docs/plans/2026-03-12-initial-design-document.md`
- TS 重写计划：`docs/plans/2026-03-12-typescript-lightweight-rewrite.md`
- **实施总计划：`docs/plans/2026-03-13-implementation-plan.md`**（Phase 文件索引、文件清单、依赖关系）
- 原始设计：`functional-kindling-rabin.md`
- 架构决策：`docs/plans/` 目录下的日期文件

## 当前进展

**阶段：设计完成，准备进入 Phase 1 实施**

已完成：
- 完整设计文档（产品目标、4 层数据模型、SQLite 表结构、检索管线、SSE 协议、部署架构）
- 技术选型确定（Bun + Hono + Drizzle + SQLite + LanceDB + Electron 双模式）
- 技术栈交叉验证通过（4 项并行调研，无阻断性问题）
- 编码原则和约束固化到 CLAUDE.md

下一步：Phase 1 — 项目骨架 + DB + Settings API（含 LanceDB + Bun 兼容性早期验证）

## 编码原则

### 零 Any，严格类型

- `tsconfig.json` 必须 `strict: true`
- 禁止 `any`，禁止 `as any`，禁止 `@ts-ignore`
- 所有数据结构用 `interface` / `type` 定义
- 运行时校验用 Zod，数据库类型用 Drizzle 推导
- ESLint 使用最严格规则集，必须包含 `@typescript-eslint/no-explicit-any: error`

### 错误必须冒泡，不准 Silent Failure

- `try/catch` 必须 log 错误并 `throw` 重新抛出
- 由调用方决定处理方式，不在底层吞掉
- 禁止 `catch { return defaultValue }` 模式
- 禁止空 `catch {}`
- 唯一例外：顶层 HTTP handler 可以 catch 并返回 error response

### 零 Fallback，零 Workaround

- 依赖服务（vLLM、OCR）未运行时直接报错，不做静默回退
- 数据字段不存在就是 bug，不做 `?? defaultValue` 兜底
- 不写"以防万一"的备选路径
- 一个功能只有一条执行路径

### 单一职责，文件不超过 300 行

- 一个文件做一件事
- 单文件超过 300 行必须拆分
- 无状态逻辑用纯函数 + 模块导出
- 只有需要管理状态/生命周期的才用 class

### 单进程优先，最小基础设施

- 应用层：SQLite（元数据 + FTS5）+ LanceDB（向量搜索），单进程，零外部数据库
- 运行时差异隔离在入口文件和 db/client.ts，业务代码不感知 Bun/Electron 差异
- ML 推理通过 API 调用：vLLM (embedding + reranker)、OCR 服务、LLM API
- TS 应用本身不运行任何模型
- 不引入 Redis、Postgres、消息队列等额外基础设施

### 不过度工程

- 不写当前不需要的抽象
- 不为假设的未来需求预留扩展点
- 三行重复代码优于一个过早抽象
- 不加 feature flag、不加 backward-compat shim
- 改动必须 surgical：小功能不做大重构，只改必要的部分
- 复用优先：先找现有组件/逻辑，组合 > 新建
- 不造轮子：成熟三方库能解决的不自己写

### 编辑纪律

- 编辑任何文件前必须先完整读取，不凭记忆改代码
- 单次修改控制在 50 行以内，超过就拆成多步
- 不随意改动或删除请求范围之外的代码
- 编辑后立即清理：删除未使用的 import、变量、死代码
- 不留注释墓碑（`// removed`、`// deprecated`），删就删干净

### 导入与路径

- 必须使用 path alias（`@/`），禁止跨目录的 `../../` 相对路径
- 组件专属的 utils 和当前组件放在一起（co-location）

### 验证策略：Benchmark + 端到端，不写单测

- **不做 TDD，不写单元测试**
- 质量验证以 OHR-Bench 基准测试和端到端实际效果为准
- 先让功能跑通，看实际效果和性能数据，再针对性优化
- Python 版的教训：单测配合 `Any` + `SimpleNamespace` mock，测了一堆假对象，代码照样烂
- 类型安全（strict TS + Zod + Drizzle）替代单测承担正确性保障的大部分职责
- 如果某个纯算法函数确实复杂且容易出错，可以写测试，但不是默认要求

## 架构约束

### 检索管线

```
用户问题 → 多查询扩展 → FTS + ANN 双路召回 → RRF 融合 → Reranker 精排 → Evidence → 流式回答
```

### 外部服务（全部通过 API）

| 服务 | 端口 | 用途 |
|------|------|------|
| vLLM Embedding (Qwen3-VL-Embedding-2B) | 8080 | 向量化 |
| vLLM Reranker (Qwen3-Reranker-0.6B) | 8081 | 精排 |
| OCR 服务 | — | PDF 解析 |
| LLM API (Gemini/OpenAI/Claude) | — | 回答生成、查询扩展 |

### 性能 SLO

- 首条证据：< 5s (p95)
- Local 完成：≤ 30s (p95)
- Online 完成：≤ 60s (p95)
- 证据展示不被回答生成阻塞

### Electron 构建与运行时约束

- SSE 流式：Electron 模式（`@hono/node-server`）有 buffering 问题，必须使用 `streamSSE()` 或 `RESPONSE_ALREADY_SENT` + 手动写 `ServerResponse`。Bun 模式不受影响
- `@hono/node-server >= 1.19.10`（CVE-2026-29087 修复）
- `better-sqlite3` 在 Electron 中需要 `@electron/rebuild`；LanceDB 不需要（预编译 N-API）
- `.node` 原生文件必须 `asarUnpack`，不能打包进 ASAR
- Renderer: `contextIsolation: true` + `sandbox: true`，禁止 `nodeIntegration`
- HTTP 绑定 `127.0.0.1`，禁止 `0.0.0.0`；使用 `app.requestSingleInstanceLock()` 防多实例

## LLM 多 Provider 适配

统一 OpenAI / Anthropic / Gemini 三家 chat completion API。用现有 TS 库或自己写薄适配层，不引入重量级框架。

## 文档纪律

- 架构决策写入 `docs/plans/`，不留在聊天记录里
- 每个决策文档包含 why + how + 当前状态 + 下一步
- 用户的中途修正也要持久化到文件

## 不做的事

- 不做通用 RAG 平台
- 不做多用户 SaaS
- 不做论文写作助手
- 不追求千万级规模
- **不参考 Python 旧实现**：架构、数据模型、管线设计已在 `docs/plans/` 中完整定义，以这些文档为唯一权威来源。Python 代码存在 God Class、Any 泛滥、SimpleNamespace 嵌套等严重问题，参考它只会把坏模式带入新代码
