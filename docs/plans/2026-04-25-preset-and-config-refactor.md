# Preset 架构与配置源重构

> 日期：2026-04-25
> 状态：设计完成，待实施
> 关联：CLAUDE.md 已知问题 #8（Settings reset 丢失 API key）+ #12（MinerU token 过期导致全局 429）+ `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md`

## 1. 问题定义

当前配置系统由 3 层 JSON 文件 + 1 层 DB 构成：`presets/defaults.json`（通用默认值）、`presets/providers.json`（含 credential 的 provider 模板）、`presets/balanced.json` / `fast.json` / `high_quality.json`（预设）+ DB 运行时。按现有设计，文件"仅初始化时 seed"，之后 DB 是唯一数据源。

**实际运行中暴露的问题：**

1. **#8 Settings reset 丢失 API key**：`resetSettings()` 调 `loadAndMergePreset("balanced")` 直接读 `providers.json` 覆盖 DB。preset 文件中的 `apiKey` 字段如果是空或过期，reset 后用户的 credentials 全丢失
2. **#12 MinerU 全局 429 阻断（实为 #8 的症状）**：2026-04-24 trace 调查定位，daemon 日志 `query planning failed: 401 Invalid token` 的 request ID 格式是 MinerU 的。根因：preset 文件内含污染的 provider 配置（"yunwu.ai" baseUrl 指向 MinerU endpoint），`preset apply balanced` 时 LLM 配置被覆盖，planner 调用打到 MinerU 触发 401，累积触发 MinerU 服务端 120s 冷却。看似"全局阻断"实际是每次查询的 planner 都在失败
3. **配置源模糊**：3 个 JSON 文件之间的关系、哪些归 DB、哪些归文件、preset apply 的覆盖边界、credential 归属层，都没有明确约束。结果是"agent 在什么场景下可以读写什么"依赖具体代码路径，人类和 agent 都容易出错
4. **`DeepResearch/Orchestrator.ts` 运行时读 `presets/deep_research.json`**（line 89-90），违反"DB 是唯一数据源"原则，抛 InternalError 如果文件缺失——架构漏洞
5. **`DATA_DIR` 碎片化**：`src/DB/Client.ts:7` 定义 `DATA_DIR` env，但 4 处硬编码 `"data/..."`（traces、ocr-cache、papers/online、papers/local）不受此控制；设 `CITEMINE_DATA_DIR` 只影响 DB/lancedb/daemon.port/logs

**目标**：建立清晰的配置源分层，让"从哪读、往哪写、谁拥有 credential"一眼看得懂；消除 preset 覆盖 credential 的架构漏洞；#12 自然消失。

## 2. 设计讨论过程

### 2.1 起点：#12 MinerU 阻断的误诊

最初 #12 被记成"MinerU token 过期导致全局 429 阻断"，修法假设方向是"OCR 独立 cooldown / credential 失效检测"。2026-04-24 session 32be8909 的 trace 调查发现：

- FullText 提取代码里完全不调用 MinerU（grep 证实）
- daemon 日志错误消息是 "query planning failed: 401 Invalid token" —— planner 路径，不是 OCR
- 错误 request ID 格式是 MinerU 的

→ 结论：preset apply 覆盖了用户 LLM 配置。preset 文件里的 "yunwu.ai" baseUrl 实际是 MinerU endpoint。每次查询的 planner 都打到 MinerU，累积 401 触发 MinerU 服务端 429。

→ #12 是 #8 的症状，不是独立 bug。

### 2.2 两次方向修正

**第一次**（agent 提议）："preset apply 时保留 credential"。
用户拒绝："preset apply 现在的场景可能是预期的，因为预设就是要完整覆盖"。

**第二次**（agent 再提议）："预设文件里压根就不该有 credential"。
用户拒绝："实际上应该有的，就是一个完整配置"。

两次都走偏。关键洞察是**问题不在"apply 要不要保留 credential"，也不在"preset 要不要有 credential"，而在"这几个 JSON 文件的定位本身就没想清楚"**。

### 2.3 用户决策：从 git 删除，嵌入代码

用户最终决策：

> "最开始不是有个 seed 环节吗，干脆这样，这些文件直接忽略并从 git 删除，真正的空模板直接嵌进代码，然后 preset 就是完整配置，apply 之后立即能用"

核心简化：
- **代码里只有"空模板"**（`DEFAULT_RUNTIME_SETTINGS` 常量）——schema 齐全，credential 全空，保证 seed 后系统有合法初始状态
- **Preset = 用户的完整配置**（含 credentials），存在用户自己的磁盘上
- **Git 不再追踪任何 preset 文件**——不再有"仓库里的 preset 带了过期 credential 污染用户 DB"这种事
- **Apply = 完整覆盖**——和用户心智模型一致，preset 就是"恢复到保存时的状态"

### 2.4 副产物：deep_research.json 是 bug

调查时发现 `Orchestrator.ts:89-90` 在查询运行时读 `presets/deep_research.json` 并抛错。用户定性：

> "这个是 bug，不应该运行时读取 json 的，只能有数据库"

该文件只有 6 个 DR 运行参数（`maxRounds / maxStepsPerAgent / maxCoordinatorSteps / ...`），合并到 `runtimeSettingsSchema.deepResearch` 即可。

### 2.5 用户洞察：数据路径一致

讨论用户 preset 存放位置时，用户要求："和其他的数据存储路径一致"。

调查结果：当前 `DATA_DIR` 设计是碎片化的——只有部分路径走这个 env，4 处硬编码绕过。**借此机会统一**——所有运行时数据（DB、lancedb、traces、OCR cache、papers、logs、user presets、model_capabilities cache）都走 `DATA_DIR`；bundle 的静态资源（如 `resources/english-words-10k.txt`）走 `resources/`。

`DATA_DIR` 默认值本次不改（保持 cwd 相对 `./data/`），跨平台用户目录（`%APPDATA%` / `~/.citemine/`）的决策推迟到打包阶段。

### 2.6 ModelCapabilities 的特殊角色

`presets/model_capabilities.json` 是 OpenRouter 下载的模型能力 cache（启动时后台 fire-and-forget 刷新）。它既不是用户配置（不含 credential），也不是代码常量（会被覆盖）。

三层加载：
1. **启动同步快路径**：`${DATA_DIR}/model_capabilities.json`（用户 cache，可写）
2. **Bundle fallback**：`resources/model_capabilities.json`（随代码分发，只读，保证首次启动 + 无网场景有合理模型库）
3. **硬编码 FALLBACK**：代码内 8 个常用模型（最后兜底，扩到 15-20 个覆盖项目实际使用的 SiliconFlow/StepFun/DeepSeek 系列）

## 3. 设计方案

### 3.1 配置源分层（新）

```
┌─────────────────────────────────────────────────────────┐
│ 代码：src/Lib/DefaultSettings.ts                         │
│ DEFAULT_RUNTIME_SETTINGS 常量——空模板，schema 齐全，    │
│ credential 全空                                           │
└─────────────────────────────────────────────────────────┘
                         │
                         ▼ (首次启动 seed / settings reset)
┌─────────────────────────────────────────────────────────┐
│ DB：SQLite `settings` 表（唯一运行时数据源）               │
│ 所有组件统一通过 getSettings() 读取                        │
└─────────────────────────────────────────────────────────┘
                         ▲
                         │ (settings set / API POST / preset apply)
                         │
┌─────────────────────────────────────────────────────────┐
│ 用户磁盘：${DATA_DIR}/presets/<name>.json                │
│ 用户自己保存/导出的完整快照（含 credential）              │
│ preset save / apply 读写此处                              │
└─────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────┐
│ Bundle：resources/model_capabilities.json               │
│ 静态只读，随代码分发，ModelCapabilities 的 fallback      │
└─────────────────────────────────────────────────────────┘
```

**强制约束：**
- 运行时代码**禁止**直接读 JSON 文件（`readFileSync` 任何 `.json`）——除 `ModelCapabilities.ts` 的加载逻辑 + 用户主动触发的 `preset apply` 这两个例外
- 所有组件通过 `getSettings()` 读取运行参数
- Git **不追踪**任何用户 preset 文件

### 3.2 数据路径统一

修 `DATA_DIR` 漏洞：

| 资产 | 旧路径 | 新路径 |
|------|--------|--------|
| SQLite DB | `${DATA_DIR}/app.db` | 不变 |
| LanceDB | `${DATA_DIR}/lancedb` | 不变 |
| Daemon port | `${DATA_DIR}/daemon.port` | 不变 |
| Logs | `${DATA_DIR}/logs` | 不变 |
| Trace files | `"data/traces"` 硬编码 | `${DATA_DIR}/traces` |
| OCR cache | `"data/ocr-cache"` 硬编码 | `${DATA_DIR}/ocr-cache` |
| 在线下载 PDF | `"data/papers/online"` 硬编码 | `${DATA_DIR}/papers/online` |
| 上传 PDF | `"data/papers/local"` 硬编码 | `${DATA_DIR}/papers/local` |
| **用户 preset**（新） | N/A | `${DATA_DIR}/presets/` |
| **model_capabilities cache** | `presets/model_capabilities.json` | `${DATA_DIR}/model_capabilities.json` |
| **model_capabilities bundle**（新） | N/A | `resources/model_capabilities.json` |

`DATA_DIR` 默认值保持 `"data"` cwd 相对；打包阶段再决策是否改为用户目录。

### 3.3 DEFAULT_RUNTIME_SETTINGS 结构

`src/Lib/DefaultSettings.ts` 新建，包含完整 `RuntimeSettings` 实例：

```ts
export const DEFAULT_RUNTIME_SETTINGS: RuntimeSettings = {
  llmProviders: [],
  llm: { /* 角色映射，对应空 provider 需要用户配置后才能用 */ },
  embedding: { provider: "siliconflow", baseUrl: "", apiKey: "", model: "Qwen3-VL-Embedding-8B", dimensions: 4096, maxInputChars: 8000, timeoutMs: 30000, batchSize: 64, concurrency: 4 },
  reranker: { provider: "siliconflow", baseUrl: "", apiKey: "", model: "Qwen3-Reranker-8B", topN: 100, maxInputChars: 8000, timeoutMs: 30000, instruction: "..." },
  ocr: { providers: [], ocrMode: "fallback" },
  onlineSearch: { maxResults: 50, topCandidates: 25, targetIngested: 10, initialConcurrency: 6, maxConcurrency: 20, stallThresholdMs: 15000, overFetchMultiplier: 2, searchProviders: [...预填但 apiKey 空], pdfSourceProviders: [], downloadProviders: [], fullTextProviders: [], fullText: { /* 合理默认 */ } },
  retrieval: { ftsWeight: 0.5, annWeight: 0.5, rrfK: 60, maxCandidates: 50, minRerankScore: 0.05, skipImages: true },
  journalQuality: { cacheTtlDays: 30, tierThresholds: { tier1MinIf: 10, tier2MinIf: 5, tier3MinIf: 2 }, easyScholar: { enabled: false, secretKey: "" } },
  deepResearch: { maxRounds: 2, maxStepsPerAgent: 18, maxCoordinatorSteps: 20, maxWriterSteps: 20, maxEvaluatorSteps: 25, maxParallelAgents: 5 },
  contactEmail: "",
};
```

原则：schema 必填字段有合理默认；credential（apiKey/token/baseUrl）统一空字符串；Provider 数组默认空（用户通过 CLI / API / preset apply 填充）。

### 3.4 代码改动清单

| 文件 | 动作 | 行数估计 |
|------|------|---------|
| `src/Lib/DefaultSettings.ts` | **新建** DEFAULT_RUNTIME_SETTINGS 常量 | +150 |
| `src/Lib/PresetLoader.ts` | **删除**（替换为 `DEFAULT_RUNTIME_SETTINGS`） | -60 |
| `src/Types/Settings.ts` | `runtimeSettingsSchema` 加 `deepResearch` 子 schema | +10 |
| `src/Services/Settings.ts` | `resetSettings` 用 `DEFAULT_RUNTIME_SETTINGS`；`loadAndMergePreset` 删除；`applyPreset` 改成接受完整 `RuntimeSettings` 对象 | +5/-30 |
| `src/DB/Seed.ts:420-429` | 删除扫 `presets/` 目录的逻辑 | -15 |
| `src/Services/Query/DeepResearch/Orchestrator.ts:89-90` | 改 `getSettings().deepResearch` | +2/-10 |
| `src/Lib/ModelCapabilities.ts` | `LOCAL_PATH` 改用 DATA_DIR；新增 bundle fallback 读取；FALLBACK 扩到 15-20 | +30 |
| `src/DB/Client.ts` + 4 处硬编码 | 统一使用 `DATA_DIR` | +10 |
| `src/Routes/Settings.ts` | 新增 `POST /api/settings/deepResearch` endpoint（与 #9 CLI 暴露改造合并） | +15 |
| CLI `settings preset apply/save/list` | 路径改到 `${DATA_DIR}/presets/`；支持 `--file <绝对路径>` override | +20 |
| Preflight 错误消息 | 加 remediation hint | +5 |
| `presets/*.json` | **删除所有文件**（保留：无——最终清空目录，git 不追踪） | — |
| `scripts/manage.ts:93` | 改到 `${DATA_DIR}/presets/` | +2 |
| `scripts/test-quality-fixes.ts` | **删除**（一次性脚本，依赖 `high_quality.json`） | -80 |
| `scripts/test-writer-only.ts` | **删除**（一次性脚本，依赖 `deep_research.json`） | -120 |
| `resources/model_capabilities.json` | **新建**（从当前 `presets/model_capabilities.json` 复制一份作为 bundle） | — |
| `.gitignore` | 加 `presets/` + `data/model_capabilities.json` | +2 |
| `CLAUDE.md` §LLM 配置三层表 | 更新为新架构 | 重写 |
| `README.md` | 更新所有 `presets/` 引用 | 更新 |

**总计 ~300 行新增 / ~300 行删除**。

### 3.5 Commit 分批

1. **Commit 1：基础设施**——新增 `DefaultSettings.ts` + schema 加 `deepResearch` + Orchestrator 迁移到 DB + `resources/model_capabilities.json` bundle——不删任何旧文件。先确认新基础设施工作。
2. **Commit 2：切换配置源**——替换 `PresetLoader` 逻辑、`Settings.ts` reset/apply 改造、`DB/Seed.ts` 删除 preset 目录扫描、ModelCapabilities 路径切换、删除 `presets/*.json`（除 `model_capabilities.json`）、删除两个老测试脚本、修 scripts。
3. **Commit 3：路径统一 + 文档**——修 4 处硬编码 `data/` 路径、删除 `presets/model_capabilities.json`（已被 bundle + cache 取代）、`.gitignore` 更新、`CLAUDE.md` / `README.md` 更新。

每批独立可验证（跑完整查询确认无回归）。

## 4. 实施路线图

按 §3.5 三批顺序，每批完成后跑一次完整 Online 查询 + Local 查询 + DR 一次确认无回归。

- Phase 1：Commit 1，~1 小时
- Phase 2：Commit 2，~2 小时（含测试脚本清理和 CLI preset 命令路径调整）
- Phase 3：Commit 3，~1 小时

**总计 ~4 小时**。

## 4.5 已知后续工作

- **`BUNDLE_PATH` 打包路径** — `ModelCapabilities.ts` 已切到 `fileURLToPath(new URL("../../resources/...", import.meta.url))`，dev 模式正确。打包/分发阶段（CLAUDE.md "打包与分发"任务）需要把 `resources/` 放到与编译产物同样的相对深度，或在 Electron 下用 `app.getAppPath()` 拼接。Phase 1 不解决，仅做 dev-friendly 准备。

## 5. 开放问题

1. **`DATA_DIR` 默认值是否改成跨平台用户目录？**
   推迟到打包阶段。当前 `./data/` cwd 相对对开发友好（多 checkout 互不干扰）。打包分发时默认值应改为 `%APPDATA%/citemine/` / `~/.citemine/data/`，env 仍可 override。

2. **Preset `list` 命令在无内置 preset 后的行为？**
   列 `${DATA_DIR}/presets/` 下用户保存的。首次使用（目录不存在）列 `"No saved presets. Use 'preset save <name>' to create one."`。

3. **首次启动用户引导？**
   不做 `citemine init` 引导。已有 preflight（`Services/Preflight.ts`）在每次查询检查 credential 并抛错列清单。Preflight 错误消息增加 remediation hint：`"Run 'citemine settings set providers --file <config>' or 'citemine settings preset apply <name>' first"`。

4. **CLI settings set 暴露充分性（原 #9）**
   本次重构的副作用是 `settings preset apply/save` 不再用 `WRITABLE_SECTIONS` 白名单。但 `settings set` 依然有白名单漏掉 `onlineSearch` / `llm` / `contactEmail` / `deepResearch`。单独作为后续 task 处理，不在本文档 scope（见 `docs/plans/2026-04-25-settings-exposure-redesign.md` 待建）。

## 6. 信息来源

**代码库：**
- `src/DB/Client.ts`（DATA_DIR 定义）
- `src/Lib/PresetLoader.ts`（待删除的文件加载逻辑）
- `src/Services/Settings.ts`（settings reset / applyPreset）
- `src/Services/Query/DeepResearch/Orchestrator.ts`（runtime JSON read bug）
- `src/Lib/ModelCapabilities.ts`（OpenRouter cache 加载）
- `src/Services/Preflight.ts`（credential 校验）
- `src/DB/Seed.ts`（初始化 seed 逻辑）
- `presets/*.json`（待删除的所有 preset 文件，当前状态记录）
- `scripts/manage.ts`、`scripts/test-*.ts`（受影响的脚本）

**历史会话：**
- 2026-04-24 session 32be8909（#12 MinerU 401 根因定位到 preset apply 覆盖 LLM 配置；turn 34-41）

**用户决策（verbatim）：**
- "最开始不是有个 seed 环节吗，干脆这样，这些文件直接忽略并从 git 删除，真正的空模板直接嵌进代码，然后 preset 就是完整配置，apply 之后立即能用"
- "这个是 bug，不应该运行时读取 json 的，只能有数据库"（deep_research.json）
- "和其他的数据存储路径一致"（用户 preset 存放位置）
- "非标准操作那都是开发用的"（#11 CLI reload 定性为 dev 工具，独立文档不纳入此重构）

**关联文档：**
- `docs/plans/2026-04-25-pipeline-provenance-tracking.md`（同日另一份设计，独立）
- `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §3.3（#12 MinerU 问题首次记录）
