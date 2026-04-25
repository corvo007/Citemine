# DOI Publisher Routing 设计文档

> 日期：2026-04-25
> 状态：设计完成，待实施
> 关联：CLAUDE.md 已知问题 #1（PDF source 无出版商路由）+ #7（Elsevier 获取率低）+ `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §5 P3

## 1. 问题定义

`PdfSourceDispatch.ts` 当前对所有 enabled provider 盲试，无视 DOI 的出版商归属。性能基线（10 次 Online 查询）数据：

- `wiley_tdm`：24 次调用，**0 次成功**（所有 24 次都因 DOI prefix 不是 `10.1002/` 而必然失败）
- `elsevier_api`：对非 Elsevier DOI 也会尝试，同样浪费
- `springer_api`：对非 Springer/Nature/BMC DOI 也会尝试

FullText API dispatch (`ApiExtractor.ts`) 有同样问题。

每次无意义尝试约浪费 1s（握手 + 失败响应），阻塞更多并发槽。成功率为 0 且 100% 可预测——DOI prefix 在论文生命周期内稳定不变（即便出版商吞并收购，已发表论文的 prefix 不会变），所以完全可以在 dispatch 前过滤。

**目标**：让 dispatch 循环跳过"明确不属于这个出版商"的 provider，其他一切（循环顺序、enabled 开关、fallback 语义、universal provider）不变。

## 2. 设计讨论过程

### 2.1 起点：Tier-based 两层分发（被用户否决）

首版设计分两层 tier：publisher-matched 层先全试，失败后再 universal 层。意图是保证 publisher-specific provider（质量通常更高）优先。

用户反馈："禁用 provider 要正确处理，要尊重配置，不能写死"。

意图纠正：**顺序归用户配置管，不归代码**。用户如果想把 scihub 放在 wiley_tdm 之前，代码不该强制 override。Tier 版本把"publisher-matched 优先"硬编码在代码里，违反这个原则。

### 2.2 最终设计：Scope 只做过滤

用户总结："如果请求链里面有明确不属于这个出版商的 provider，就应该跳过"。

→ Scope 不是 tier 分组，是 **capability 声明**，仅用于 filter。循环顺序、enabled 开关、fallback 链路都**不变**。

唯一行为变化：循环里加一行 `continue`——如果 provider 声明了 publisher scope 且当前 DOI 的 publisher 不匹配，跳过。

### 2.3 用户洞察：DOI prefix 稳定性

> "出版商的 DOI 应该不会变吧，只会吞并收购"

对。DOI prefix 由 CrossRef 注册时绑定，registrant 身份之后不变。Elsevier 吞并 Academic Press 后：
- Academic Press 老论文保留 `10.1006/` prefix（归属仍然显示为 Elsevier - Academic Press）
- Academic Press 新论文使用 Elsevier 的 `10.1016/` prefix

→ **DOI prefix → publisher 是事实数据，bundle 一份就够，不需要实时查询**。

### 2.4 Prefix 数据源调研

调研了三个数据源：

1. **TomDemeranville GitHub gist**（3418 条 prefix，2013 年数据）：top 20 出版商覆盖完整；但部分小众 publisher name 需要 normalize（"Wiley Blackwell (Blackwell Publishing)" 和 "Wiley Blackwell (John Wiley & Sons)" 都是 Wiley）
2. **CrossRef REST API** `/prefixes/{prefix}`：权威但单次查询，不适合批量
3. **手动维护精简 JSON**：覆盖 top 20-30 publisher ~95% 药学/生医领域论文量

选 (3)——可控、可读、易扩展。如果未来需要覆盖小众出版商，加条目即可；远期可选加 startup 后台补查 CrossRef。

### 2.5 Wiley 的"隐藏 prefix"

调研发现 Wiley 除主 prefix `10.1002` 外还有至少 10+ 个 Blackwell 子品牌 prefix（`10.1111`、`10.1034`、`10.1046`、`10.1113` 等）。`10.1111` 的 DOI 量（2.8M）和主 prefix `10.1002` 同级别。**简单只检查 `10.1002/` 会漏掉一半 Wiley 论文**。

Elsevier 类似（主 `10.1016/` + 约 15 个二级品牌 prefix 如 `10.1053/`、`10.1067/`、`10.1078/` 等）。Springer 同样（`10.1007/` + Nature `10.1038/` + BMC `10.1186/` + Kluwer `10.1023/` 等）。

→ 每个 publisher 条目都要列出所有已知 prefix，不能只列主 prefix。

## 3. 设计方案

### 3.1 数据层

`resources/doi-prefixes.json`（bundled，只读）：

```json
{
  "wiley": ["10.1002", "10.1111", "10.1034", "10.1046", "10.1113", "10.1348", "10.1359", "10.1506", "10.1516", "10.1576", "10.1897"],
  "elsevier": ["10.1016", "10.1006", "10.1053", "10.1054", "10.1067", "10.1078", "10.1157", "10.1197", "10.1240", "10.1383", "10.1529", "10.1580", "10.2353", "10.4065"],
  "springer": ["10.1007", "10.1038", "10.1057", "10.1023", "10.1140", "10.1186", "10.1251", "10.1361", "10.1385", "10.3758", "10.1617", "10.4076"],
  "acs": ["10.1021"],
  "rsc": ["10.1039"],
  "taylor_francis": ["10.1080"],
  "oup": ["10.1093"],
  "sage": ["10.1177"],
  "plos": ["10.1371"],
  "frontiers": ["10.3389"],
  "mdpi": ["10.3390"],
  "ieee": ["10.1109"],
  "acm": ["10.1145"],
  "aaas": ["10.1126"],
  "cambridge": ["10.1017"],
  "wolters_kluwer": ["10.1097"],
  "bmj": ["10.1136"],
  "biorxiv": ["10.1101"]
}
```

规模：~20 publisher、~80 条 prefix，覆盖药学/生医领域 top 出版商 > 95% 论文量。

Publisher ID 规约：小写下划线（`wolters_kluwer` 而非 `"Wolters Kluwer"`）。保持 key 稳定、scope 配置一致、不受大小写 typo 影响。前端若需 human-readable label，独立字段添加（本次不做）。

### 3.2 查询层

`src/Lib/DoiPrefix.ts`：

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";

let index: Map<string, string> | null = null;  // prefix → publisher id

function loadIndex(): Map<string, string> {
  if (index != null) return index;
  const path = join(process.cwd(), "resources", "doi-prefixes.json");
  const raw = JSON.parse(readFileSync(path, "utf-8")) as Record<string, string[]>;
  const m = new Map<string, string>();
  for (const [publisher, prefixes] of Object.entries(raw)) {
    for (const p of prefixes) m.set(p, publisher);
  }
  index = m;
  return m;
}

/** Extract the DOI prefix (e.g. "10.1016/..." → "10.1016") and look up publisher. Returns null if prefix unknown. */
export function getPublisherByDoi(doi: string): string | null {
  const idx = loadIndex();
  const slash = doi.indexOf("/");
  if (slash < 0) return null;
  return idx.get(doi.substring(0, slash)) ?? null;
}

/** For testing / startup validation */
export function listKnownPublishers(): string[] {
  return [...new Set([...loadIndex().values()])];
}
```

Lazy load 一次；in-memory Map 查询 O(1)。

### 3.3 Scope 层

`src/Lib/ProviderScope.ts`：

```ts
export type ProviderScope =
  | { type: "publisher"; publishers: string[] }
  | { type: "universal" };

/**
 * Capability declaration: which DOIs each provider can handle.
 * "publisher" type: only applies to listed publishers.
 * "universal" type: applies to any DOI.
 *
 * This is a CODE-LEVEL declaration, not user configuration.
 * Users control order and enabled via settings; PROVIDER_SCOPE only
 * filters out providers that fundamentally can't handle a given DOI.
 */
export const PROVIDER_SCOPE: Record<string, ProviderScope> = {
  // PDF source providers
  wiley_tdm:    { type: "publisher", publishers: ["wiley"] },
  scihub:       { type: "universal" },
  unpaywall:    { type: "universal" },

  // FullText API providers
  elsevier_api: { type: "publisher", publishers: ["elsevier"] },
  springer_api: { type: "publisher", publishers: ["springer"] },

  // Download providers
  fetch:        { type: "universal" },
  browser:      { type: "universal" },
};

/** Return true if provider should be skipped for this DOI */
export function isScopeMismatch(provider: string, publisher: string | null): boolean {
  const scope = PROVIDER_SCOPE[provider];
  if (scope == null || scope.type === "universal") return false;
  if (publisher == null) return true;  // publisher unknown → skip publisher-specific providers
  return !scope.publishers.includes(publisher);
}

/** Startup validation: every publisher referenced in PROVIDER_SCOPE must exist in doi-prefixes.json */
export function validateProviderScope(knownPublishers: Set<string>): void {
  for (const [provider, scope] of Object.entries(PROVIDER_SCOPE)) {
    if (scope.type === "publisher") {
      for (const pub of scope.publishers) {
        if (!knownPublishers.has(pub)) {
          throw new Error(
            `PROVIDER_SCOPE references publisher "${pub}" (via provider "${provider}") that is not in doi-prefixes.json`,
          );
        }
      }
    }
  }
}
```

### 3.4 Dispatch 层（最小改动）

`src/Services/Online/PdfSourceDispatch.ts` 的循环（line 36）新增一个 continue 条件：

```ts
for (const cfg of active) {
  if (signal?.aborted === true) return null;

  // NEW: scope filter
  const publisher = getPublisherByDoi(paper.doi);
  if (isScopeMismatch(cfg.provider, publisher)) {
    traceOpts?.tracer?.event("provider_skip", {
      pid: traceOpts.pid,
      attrs: {
        provider: cfg.provider,
        reason: "publisher_mismatch",
        doi_publisher: publisher,
        doi_prefix: paper.doi.split("/")[0],
      },
    });
    continue;
  }

  // ... 原有 tracer span + tryProvider 逻辑不变
}
```

FullText API dispatch（`Providers/FullText/FullTextExtractor.ts` 或 `ApiExtractor.ts`，具体位置实施时定）加同样的 scope filter。

### 3.5 启动校验

Daemon 启动时调用 `validateProviderScope`：

```ts
// 在 Daemon.ts 或 ProviderRegistry 初始化处
import { listKnownPublishers } from "@/Lib/DoiPrefix";
import { validateProviderScope } from "@/Lib/ProviderScope";

validateProviderScope(new Set(listKnownPublishers()));
```

有 provider 指定 publisher 但 `doi-prefixes.json` 里缺失 → 启动报错。预防未来改动时漏同步。

## 4. 关键行为细节

### 4.1 所有 disabled / config 场景

| 场景 | 行为 | 为什么正确 |
|------|------|-----------|
| `wiley_tdm.enabled = false` | 循环顶部的 `.filter(p => p.enabled)` 已经过滤 | 原有 enabled 语义保持 |
| `scihub` 在 config 第一位，`wiley_tdm` 第二位，Wiley DOI | 先试 scihub（universal，scope 通过）→ 再试 wiley_tdm | 尊重 config 顺序 |
| 所有 provider disabled | `active` 为空数组，循环不执行，返回 null | 优雅退化 |
| 只开 `wiley_tdm`，非 Wiley DOI | scope_mismatch 跳过，循环结束返回 null | 用户选择的后果 |
| DOI prefix 不在表里（publisher=null） | publisher-specific provider 全 skip，universal 正常尝试 | 未知出版商走通用路径 |
| `wiley_tdm` 无 credential 但 enabled | 尝试时 adapter 报错 → Result.fail → 继续下一个 provider | 现有 fallback 语义不变 |

### 4.2 不做的事

- **不分 tier**：没有"publisher-matched 优先"这种硬编码。用户想把 scihub 放前面就是前面。
- **不重新排序**：保留用户 config 顺序。
- **不引入"推荐顺序"代码**：如果 default preset 要推荐顺序，那是数据层的事（`DEFAULT_RUNTIME_SETTINGS` 里的默认顺序），dispatch 代码不碰。
- **不做跨 provider 结果合并**：每次查询返回第一个成功的 URL，和当前行为一致。

### 4.3 Trace 观测

新增 tracer event：`provider_skip`（当 scope 不匹配时）。`provider_hit` / `provider_fail` 在现有 span 结构里已有（span.status + resolved_url / error attr），不需要新增。

Post-hoc 分析能回答：
- 每个 query 平均跳过多少次无效 provider 调用
- 跳过节省的时间（每个 skip = ~1s 节省）
- Unknown publisher 占比（prefix 表需要扩充的信号）

## 5. 实施清单

| 文件 | 动作 | 行数 |
|------|------|------|
| `resources/doi-prefixes.json` | 新建，~20 publisher ~80 prefix | 新文件 |
| `src/Lib/DoiPrefix.ts` | 新建，lazy load + `getPublisherByDoi` + `listKnownPublishers` | +30 |
| `src/Lib/ProviderScope.ts` | 新建，`PROVIDER_SCOPE` + `isScopeMismatch` + `validateProviderScope` | +40 |
| `src/Services/Online/PdfSourceDispatch.ts` | 循环内加 scope filter | +15 |
| `src/Providers/FullText/ApiExtractor.ts` | 在 `extractFromApi` 的 switch 前加 scope filter（或调用方预检） | +15 |
| Daemon 启动 | 调 `validateProviderScope` | +5 |
| Tracer event type | `provider_skip` event schema | 已在 Tracer 泛型框架内支持，无需新增 |

**总计 ~110 行**。单 commit 完成。

## 6. 验收标准

1. 跑一次 Online 查询：trace 里应该出现 `provider_skip` 事件，数量 ~= (enabled publisher-specific providers) × (非匹配 DOI 数)
2. `wiley_tdm` 对非 `10.1002/10.1111/...` DOI 的调用消失
3. `wiley_tdm` 对 Wiley DOI 的行为不变（成功率、耗时）
4. 禁用 `wiley_tdm` 时，Wiley DOI 正常走 universal provider
5. Startup 时 `validateProviderScope` 通过
6. 性能：Online 查询总耗时预期下降 1-3s（来自消除 24 次 wiley_tdm 白跑 + Elsevier/Springer 类似节省）

## 7. 开放问题

1. **Prefix 表维护**：远期是否加后台 CrossRef `/prefixes/{prefix}` 补查，把未知 prefix 持久化到 `${DATA_DIR}/doi-prefixes-cache.json` 合并入内存 map？
   **本次不做**。手动表 + `provider_skip` trace 的 `doi_prefix` 属性能反推缺失数据。如果实际运行中未知 publisher 占比 > 5%，再启动补查机制。

2. **是否扩展到 search 阶段**？
   不。Search provider 是元数据检索（PubMed/S2/CrossRef 等），本身覆盖全领域，和 DOI prefix 无关。

3. **`PROVIDER_SCOPE` 是否要序列化到 settings**？
   不。它是代码层的能力声明，不是用户偏好。用户能配置"用不用某个 provider"（enabled）、"先试谁"（config 顺序），但不应该改"wiley_tdm 能不能处理 Elsevier DOI"——改了也没用。

4. **Publisher name 如何处理吞并收购**？
   保守策略：`PROVIDER_SCOPE` 的 publishers 字段可以列多个（例如未来 Elsevier 吞并 Wiley 且 Wiley TDM 改走 Elsevier 统一 API，就把 wiley_tdm 改成 `publishers: ["wiley", "elsevier"]`）。数据层 `doi-prefixes.json` 的 publisher 归属保持历史真相（Wiley prefix 仍然是 "wiley"）——capability 和事实分开记录。

## 8. 信息来源

**代码库**：
- `src/Services/Online/PdfSourceDispatch.ts`（现有盲试循环）
- `src/Providers/FullText/ApiExtractor.ts`（FullText API 分发）
- `src/Providers/FullText/PublisherStrategies.ts`（现有基于 domain 的 FullText 策略表，作为设计参考但不改）
- `src/Lib/ProviderRegistry.ts`（provider 注册模式）

**外部调研**：
- CrossRef REST API `/prefixes/{prefix}` — 权威实时 registrant 查询
- [TomDemeranville DOI publisher gist](https://gist.github.com/TomDemeranville/8699224) — 2013 年 3418 条 prefix 归属数据（参考）

**性能基线**：
- `docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §2.3（acquisition provider 成功率和耗时）+ §5 P3

**用户决策（verbatim）**：
- "出版商的 DOI 应该不会变吧，只会吞并收购" — prefix 稳定性认知
- "禁用 provider 要正确处理，要尊重配置，不能写死" — 否决 tier-based 设计
- "如果请求链里面有明确不属于这个出版商的 provider，就应该跳过" — 最终最小改动设计
