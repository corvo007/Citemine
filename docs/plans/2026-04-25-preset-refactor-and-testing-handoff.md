# Preset/配置源重构 + 测试 Handoff

> 日期：2026-04-25 → 2026-04-26
> 状态：实施完成 + E2E 验证 + 发现新问题
> 关联：`docs/plans/2026-04-25-preset-and-config-refactor.md`（原始设计文档）

## 1. 完成事项

### 1.1 Preset/配置源重构（Phase 1-3）

按设计文档 §3.5 三批实施，17 项改动全部完成：

**Phase 1 — 基础设施**
- 新建 `src/Lib/DefaultSettings.ts`（`DEFAULT_RUNTIME_SETTINGS` 空模板常量）
- 新建 `resources/model_capabilities.json`（OpenRouter 模型能力 bundle）
- `runtimeSettingsSchema` 加 `deepResearch` 字段
- `deepResearchConfigSchema` 默认值对齐生产配置（18/20/20/25/5）
- `baseUrl` 验证改为 `z.string().url().or(z.literal(""))`（允许空默认 + 保持 API 边界校验）
- Orchestrator 改用 `getSettings().deepResearch`（消除运行时 JSON 读取）
- ModelCapabilities 三层加载（DATA_DIR cache → resources bundle → FALLBACK）
- `import.meta.url` 解析 bundle 路径（适配 daemon 模式）
- ModelCapabilities 改 `z.infer<typeof modelCapabilitiesSchema>`
- Preflight 加 LLM `baseUrl` 检查（防 OpenAI SDK 静默 fallback）

**Phase 2 — 切换配置源**
- 删除 `src/Lib/PresetLoader.ts`
- `Services/Settings.ts` 全面重写：
  - `resetSettings` → `DEFAULT_RUNTIME_SETTINGS`
  - `applyPreset` → 接受完整 `RuntimeSettings`（不再是 `PresetData` 部分字段）
  - Preset CRUD 改为文件系统（`${DATA_DIR}/presets/<name>.json`）
  - 原子写（tmp + rename）
  - `disableMissingCredentials` 边界校验（直接遍历原数组，不拷贝）
  - 新增 `saveLlm`、`saveDeepResearch`
- `Routes/Settings.ts`：新增 `POST /api/settings/llm` 和 `/deepResearch`
- `Types/Settings.ts`：删除 `presetDataSchema`、`defaultsFileSchema`、`providersFileSchema`；`presetActionSchema` 改用 `runtimeSettingsSchema`
- `DB/Seed.ts`：用 `DEFAULT_RUNTIME_SETTINGS` seed；`DROP TABLE IF EXISTS presets`
- `DB/Schema.ts`：删除 `presets` 表
- `CLI.ts`：`WRITABLE_SECTIONS` 加 `llm`/`deepResearch`；`preset apply --file`；`preset save` 完整快照；`getSettingsSection` exhaustiveness 断言
- 删除 `presets/*.json`（7 个文件）
- 删除 `scripts/{manage,load-preset,test-quality-fixes,test-writer-only}.ts`
- `html_scraper` 加 `browserFallback: boolean` 开关（默认 false）

**Phase 3 — DATA_DIR 统一**
- `DB/Client.ts` 导出 `DATA_DIR`
- 8 处硬编码路径统一：Tracer、PipelineConstants、ContentStore、Papers route、Logger、Zotero、ModelCapabilities、Settings
- `.gitignore` 加 `presets/`
- `CLAUDE.md` 配置三层表重写 + Settings API 表更新
- `README.md` 配置说明更新

### 1.2 Review 修复

两轮共 7 个 reviewer agent 审查，修复 10 项：
- C1: deepResearch 默认值 schema↔常量不一致
- I1: baseUrl `.url().or(z.literal(""))` 边界校验
- I2: Preflight LLM baseUrl 检查
- I3: PresetLoader existsSync 简化
- M2: ModelCapabilities 改 z.infer
- B1: `disableMissingCredentials` LLM providers 浅拷贝 bug
- B2: Seed re-seed 路径补 embeddedWith 列
- B3: CLI DR report 路径走 `cliDataDir()`
- B4: `/reset` 路由描述更新
- S1: `void _ignore` 噪音 + exhaustiveness 断言

### 1.3 测试中发现并修复的额外问题

| 问题 | 修复 | 文件 |
|------|------|------|
| DOI 去重大小写敏感 | `doi.toLowerCase()` 做 map key | `SearchDispatch.ts` |
| 预印本排名被压制 | `paperType === "preprint"` 时 qualityScore floor = 0.3 | `Operations.ts` |
| S2 enrich 不补 journal | 加 `paper.journal ??= s2.journal?.name` | `SearchDispatch.ts` |
| `lookupCachedTier` 信息不全 | 改为 `lookupCachedQuality`（返回 tier+IF+quartile） | `Ingestion.ts` |

## 2. E2E 验证结果

### 2.1 查询性能

| 查询 | 领域 | 耗时 | Evidence | Reranker max |
|------|------|------|----------|-------------|
| SGLT2 inhibitors DN | biomedical | 59.6s | 9 | 0.96 |
| Metformin type 2 diabetes | biomedical | 148.5s | 15 | 0.97 |
| Transformer efficient inference | cs_math | 81.4s | 8 | 0.99 |
| Diffusion models T2I | cs_math | 70.9s | 9 | 0.99 |
| CAR-T resistance solid tumors | biomedical | 87.7s | 17 | 0.99 |
| Apoferritin nanocarrier (top10) | biomedical | 93.6s | 9 | 0.97 |
| Apoferritin nanocarrier (top30) | biomedical | 122.6s | 18 | 0.98 |

### 2.2 topCandidates=30 vs 10 对比（apoferritin 查询）

| 指标 | top10 | top30 | 变化 |
|------|-------|-------|------|
| Evidence | 9 | 18 | +100% |
| 独立论文 | 5 | 15 | +200% |
| 回答长度 | 7932 chars | 12270 chars | +55% |
| 全文获取 | ~2/10 | 18/30 | 60% 成功率 |
| SciHub 命中 | 0/? | 13/20 | ✅ |
| 耗时 | 93.6s | 122.6s | +31% |
| 领域深度 | 7.5/10 | 9.5/10 | 显著提升 |
| 新增覆盖 | — | 载药定量、MDR克服、基因工程、2025最新 | |

**建议**：`topCandidates` 从 10 改为 25-30（当前 DB 里改成了 30，代码默认仍为 10）。

## 3. 发现但未修复的问题

### 3.1 works 表 IF/quartile 全 null（高优先级）

**现象**：`works.impact_factor` 和 `works.sci_quartile` 全部为 null。`works.source_quality`（tier 整数）有值。

**根因**：Ingestion 写 works 时从 `NormalizedPaper.quality?.impactFactor` 取值（通常 null），没查 `journal_quality_cache` 表。而 `source_quality` 是单独调 `lookupCachedTier` 从 cache 查的，所以 tier 有值。

**正确修法**：所有读 IF/quartile 的路径改为运行时 JOIN `journal_quality_cache` 表，不在 works 表存快照。因为 IF 每年更新（JCR 年度发布），写死会变 stale。

**影响范围**：
- `paperQualityScore()` ranking 公式（quartile 和 IF 两项归零）
- 前端期刊标签展示（将来）
- DR 报告引用质量标注

**涉及文件**（待改）：
- `Services/Library/PaperRepository.ts` — 读 works 时 JOIN cache
- `Services/Library/Operations.ts` — `paperQualityScore` 用 JOIN 后的数据
- `Services/Query/EvidenceBuilder.ts` — contexts 写入时补 IF/quartile
- `Services/Query/AnswerPrompt.ts` — 传给 LLM 的元数据

**临时缓解**（已做）：`Ingestion.ts` 的 `lookupCachedTier` 改为 `lookupCachedQuality`，返回完整 tier+IF+quartile 接口，为后续 JOIN 方案铺路。

### 3.2 Elsevier 子域名 FullText API 缺口

**现象**：DOI `10.1016/j.ekir.2024.02.458`（Kidney International Reports，Elsevier 旗下）未触发 `ft:api:elsevier_api`。

**根因**：`PublisherStrategies.ts` 只注册 `sciencedirect.com` + `cell.com` → Elsevier API。`kireports.org` 等 Elsevier 子品牌域名不在注册表中。

**修法**：域名匹配失败时，按 DOI prefix 查 `doi-prefixes.json` → 匹配 publisher → 选对应 API 策略。`10.1016` → elsevier → `ft:api:elsevier_api`。

**已知 Elsevier 子品牌域名**：`kireports.org`、`thelancet.com`、`jbc.org`、`cell.com`（已注册）、`sciencedirect.com`（已注册）。

### 3.3 OpenAlex 期刊元数据错误

**现象**：DOI `10.22038/nmj.2019.06.000002` 在 OpenAlex search API 中返回 journal = "SHILAP Revista de lepidopterología"（蛾蝶学期刊），实际应为 "Nanomedicine Journal"。

**根因**：OpenAlex 上游 ISSN 映射错误。OpenAlex works API 按 DOI 查返回 404（数据不一致——search 有、works 没有）。S2 API 返回正确 journal = "Nanomedicine Journal"。

**缓解**（已做）：S2 enrich 阶段加 `paper.journal ??= s2.journal?.name`。当 OpenAlex 返回错误 journal、S2 有正确值时，S2 的值会覆盖。

**残留风险**：如果 S2 也没有这篇论文，错误 journal 会保留。无法从 CiteMine 侧彻底修复——是 OpenAlex 上游问题。

### 3.4 MDPI PDF 403

**现象**：MDPI（OA 期刊）的 PDF URL 返回 403。影响 3/10 篇 CS 查询论文。

**根因**：MDPI 反向 UA 白名单——拦浏览器 UA、放 curl UA。impit 默认发浏览器 TLS fingerprint + 浏览器 UA。

**修法**：Acquisition 优化路线图 §2.1 UA 三档策略——MDPI 域名用 `curl/8.4.0` UA。

### 3.5 Step-2-Mini Planner 偶发幻觉

**现象**：CS 查询 "transformer architecture improvements for efficient inference" 第一次 planner 输出：
- domain: `biomedical` ❌（应为 cs_math）
- rewrites: "PROTAC-based degradation of KRAS G12C mutant" ❌（完全无关的药物发现话题）
- 第二次重试正确（cs_math + 正确 rewrites）

**根因**：Step-2-Mini 是 32K 上下文的小模型，偶发不稳定。可能是模型上下文被前一个请求的残留影响（需要验证 daemon 是否复用了 API 连接的 KV cache）。

**影响**：幻觉发生率 ~1/3（3 次 CS 查询中 1 次幻觉）。幻觉时整个查询结果完全错误。

**可选修法**：
- Planner 输出 schema 验证：检查 domain 与查询关键词的一致性
- 重试机制：planner 输出与查询明显不匹配时自动重试一次
- 换更大模型：DeepSeek Chat 做 planner（10s vs 4s，但更稳定）

### 3.6 SciHub 镜像可达性

**实测结果（2026-04-25，中国大陆网络）**：

| 镜像 | 状态 | 说明 |
|------|------|------|
| sci-hub.se | ❌ DNS 失败 | 完全不可达 |
| sci-hub.ru | 302→sci-hub.jp | 跟跳后可用 |
| sci-hub.box | 302→sci-hub.jp | 同上 |
| sci-hub.ee | 403 | 被封 |
| sci-hub.ren | 403 | 被封 |
| sci-hub.vg | 200 HTML | 可用（返回搜索页，代码正确解析 iframe PDF URL） |

**当前配置**：mirror 已更新为 `sci-hub.vg`。代码内 `FALLBACK_MIRRORS` 包含全部 6 个镜像做 fallback。

**代码验证**：SciHub provider 的 `redirect: "follow"` + `extractPdfUrl`（iframe/embed/meta 解析）均正常工作。对已收录论文（Nature paper DOI）成功提取 PDF URL `https://sci.bban.top/pdf/...`。

本次查询中 SciHub 7/7 失败不是 provider bug，是搜到的论文类型不在 SciHub 收录范围（OUP 会议摘要、Karger 评论、SSRN 预印本）。

### 3.7 ft:html:browser 浪费 25s/次

**现象**：`ft:html:browser`（Patchright 浏览器 fallback）每次尝试 25s 超时后失败，0% 成功率。

**已修复**：`htmlScraperFullTextProviderSchema` 新增 `browserFallback: boolean`（默认 false）。FullTextExtractor Layer 4 检查此 flag，false 时跳过浏览器 fallback。`ft:html:http`（HTTP 提取，~1s，50% 成功率）不受影响。

### 3.8 DOI 去重大小写（已修复）

`10.1109/TPAMI.2022.3229313` 和 `10.1109/tpami.2022.3229313` 被当成两篇论文，浪费两次下载尝试。已修复：dedup 用 `doi.toLowerCase()` 做 map key。

### 3.9 预印本排名被压制（已修复）

arXiv 预印本 `qualityScore = 0`（无 IF、无 quartile、引用少），被任何有期刊发表的论文挤下去。已修复：`paperType === "preprint"` 且 `raw === 0` 时给 floor = 0.3（等同 Q4 期刊），让 reranker relevance 决定最终排名。

## 4. 配置状态

重构后通过脚本重建配置（非 DEFAULT_RUNTIME_SETTINGS，是用户实际生产配置）：

| 组件 | 配置 |
|------|------|
| Planner | Step-2-Mini @ StepFun（独立 key） |
| Answer/Summarizer | DeepSeek Chat @ DeepSeek |
| DR (全部) | DeepSeek Reasoner @ DeepSeek |
| Embedding | Qwen3-VL-Embedding-8B (4096d) @ SiliconFlow（独立 key） |
| Reranker | Qwen3-Reranker-8B @ SiliconFlow |
| SciHub | sci-hub.vg |
| html_scraper | enabled=true, browserFallback=false |
| topCandidates | 30（DB 里改了，代码默认仍为 10） |

**建议**：跑 `citemine settings preset save production` 保存当前配置，避免下次重建 DB 时重复手工配置。

## 5. 下一步

按优先级：
1. **Commit 本次改动**（preset 重构 + review 修复 + 测试中发现的 bug 修复）
2. **前端开发**（原有计划的下一步）
3. **Browser Download 扩展**（解决付费墙论文获取——IEEE/OUP/Karger 全靠它）
4. **IF/quartile JOIN 方案**（§3.1，独立小重构）
5. **Elsevier 子域名路由**（§3.2，~30 行）
6. **MDPI UA 策略**（§3.4，Acquisition 路线图 §2.1）
7. **topCandidates 默认值调整**（从 10 改 25？需要更多查询数据支撑）

## 6. 信息来源

- 设计文档：`docs/plans/2026-04-25-preset-and-config-refactor.md`
- Trace 文件：`data/traces/q-1777126665764-*.json`（SiliconFlow key 错误首次发现）、`q-1777128973280-*.json`（planner 幻觉）、`q-1777131147302-*.json`（top30 apoferritin）
- 历史会话：`bf6c05ea`（2026-04-23 SiliconFlow 配置 + StepFun key）、`ce296a53`（2026-04-25 SciHub 镜像调研）、`32be8909`（2026-04-24 browser 禁用决策）
