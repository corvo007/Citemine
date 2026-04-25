# Acquisition 管线优化路线图

> 日期：2026-04-25
> 状态：设计完成，**待实施**（不在本次清理批中）
> 关联：`docs/research/2026-04-23-scihub-ddos-guard-and-acquisition-optimization.md`（源调研，有完整背景与 scihub-cli 借鉴细节）

## 1. 范围与定位

源调研文档 §4 列出 7 项待实施优化，本次（2026-04-25）讨论时决定**整体推迟**——独立成本不低，且需要测试集和数据驱动决策，不适合塞进当前 bug 清理批。

本文档把 7 项各自细化到可独立动手的颗粒度，附 ROI / 复杂度 / 风险 / 与其他工作的依赖。后续启动时按本文档拣选实施。

**关键限制**：本路线图**不包括** DOI publisher routing（已独立成 `2026-04-25-doi-publisher-routing.md`）。两者方向相关但 scope 独立。

## 2. 7 项优化清单

### 2.1 域名级 User-Agent 切换

**问题**：当前 `HttpClient.ts` 用统一的浏览器 UA。某些出版商（最典型 MDPI）有反向白名单——拦浏览器 UA、放过 `curl/8.0.0`。

**做法**：
- `HttpClient.ts` 加 `UA_BY_DOMAIN: Record<string, string>` 静态映射
- 默认浏览器 UA，命中映射的域名换对应 UA
- MDPI、其他疑似有 UA 白名单的出版商加入

**实施位置**：`src/Lib/HttpClient.ts`

**ROI**：中——MDPI 等覆盖范围有限的提升，对全局成功率影响 < 5%

**复杂度**：低（~50 行）

**风险**：UA 切换可能影响其他出版商成功率，需要回归测试

**前置依赖**：无

---

### 2.2 低置信度 DOI 跳过

**问题**：某些"伪 DOI"明显不可能在 SciHub/付费出版商找到全文：
- DOI 含 `.pdf`：通常是 metadata 抓取时把 PDF URL 误存为 DOI
- DOI 含 `978-`：ISBN（书籍）
- DOI 含多个下划线：会议摘要 / 数据集 ID

每次都尝试 SciHub + Unpaywall = 浪费 ~2s/篇。

**做法**：在 `AcquisitionPipeline.ts` 入口加 `validateDoi(doi)` gate：
- `invalid`（不匹配 `^10\.\d+\/`）→ 直接返回 null，不进 dispatch
- `low_confidence`（含 `.pdf` / `978-` / 多 `_`）→ 跳过 SciHub（universal mirror 浪费），允许其他 provider 试（OA 链接 / PMC 还可能成功）
- `valid` → 正常分发

**实施位置**：可放在 `src/Lib/DoiPrefix.ts`（和 `getPublisherByDoi` 同 module，DOI 入口分析）；或独立 `src/Lib/DoiQuality.ts`

**ROI**：中——长尾 DOI 比例不高但累计每查询 0.5-1s

**复杂度**：低（~30 行）

**风险**：误判——某些会议论文 DOI 含下划线。需要规则保守，从严到宽迭代

**前置依赖**：与 DOI publisher routing 共享 DOI 入口分析的位置；建议**在 publisher routing 落地后再做**，避免文件结构反复

---

### 2.3 Challenge / Paywall 快速检测

**问题**：响应是 HTML 而非 PDF（被反爬拦截 / paywall 登录页）时，目前依赖 OCR 阶段最终失败，浪费下载 + 写盘 + OCR 整条链路时间。

**做法**：响应处理时按 ~20 个关键词 pattern 识别拦截类型：
- Cloudflare：`"attention required"`, `"cloudflare ray id"`, `"cf-error-details"`
- Akamai：`"access denied"` + `"errors.edgesuite.net"`
- JS Challenge：`"just a moment..."`, `"window._cf_chl_opt"`, `"/cdn-cgi/challenge-platform/"`
- Paywall：`"institutional login"`, `"subscribe"`, `"purchase this article"`, `"buy article"` 等

识别到立即标记 permanent failure，配合 trace 给具体类别（`error.category`，配合 provenance 追踪文档 §A3）。

**实施位置**：`src/Providers/Download/` 响应处理；新建 `src/Lib/ChallengeDetector.ts`

**ROI**：高——避免下载 HTML 写盘 + OCR 失败的整条浪费链路（每篇可能省 5-15s）

**复杂度**：中（~150 行，含测试集）

**风险**：误判——某些真实文章页含 "subscribe"/"login" 字样。**必须有测试集**：收集 50+ 个真实成功页面 + 50+ 个拦截页面验证规则。从严匹配（multiple keywords + structural cues），不单关键词决断

**前置依赖**：建议在 provenance 追踪埋点（`error.category`）之后做，借现成的失败分类基础设施

---

### 2.4 出版商特定 URL 转换

**问题**：已知出版商有从"abstract URL"推导"PDF URL"的固定规则：

| 出版商 | 转换规则 |
|--------|---------|
| Wiley | `/doi/abs/X` → `/doi/epdf/X`, `/doi/pdf/X`, `/doi/pdfdirect/X` |
| Taylor & Francis | `/doi/abs/X` → `/doi/pdf/X?download=true` |
| SSRN | `/Delivery.cfm?abstractid=X` → `&type=2`, `&download=1` |
| PMC/NCBI | `/pmc/articles/PMCXXX` → Europe PMC render API |
| Europe PMC | `/articles/PMCXXX` → Europe PMC render API |
| MDPI | `/pdf` → `?download=1` |
| Bitstream (DSpace) | 路径追加 `/content` |

当前 dispatch 拿不到这些候选 URL，只能用 search provider 给出的（通常是 abstract 页面）。

**做法**：
- (a) 推荐：`derivePdfUrls(doi, publisher) → string[]` 工具函数，给 dispatch 当作"补充候选"——在主 PDF URL 失败后追加尝试
- (b) 备选：`DownloadStep` 在主 URL fetch 失败后用规则尝试替代

倾向 (a)——更显式，能纳入 dispatch trace；(b) 形态像隐式重试，不易 debug

**实施位置**：新建 `src/Lib/PublisherPdfUrls.ts`；调用方修改 `src/Services/Online/PdfSourceDispatch.ts` 或 `DownloadStep`

**ROI**：高——目前 Wiley/T&F 等 paywalled 出版商成功率低，转换规则可能解锁部分

**复杂度**：中（~200 行，含 21 个出版商规则的逐一验证）

**风险**：规则失效——出版商网站改版会让规则失效。需要有测试机制（每月跑一次 verify 各规则仍有效）

**前置依赖**：DOI publisher routing 已识别 publisher，本优化作为延伸——`PROVIDER_SCOPE` 可加 `urlTransform` 字段或独立 `PUBLISHER_PDF_URL_RULES` 表

---

### 2.5 Download 响应 HTML 嗅探

**问题**：`DownloadStep.ts` 当前依赖 Content-Type 判断；对方服务端可能误标，导致 HTML 被当 PDF 写盘。

**做法**：响应到达后：
- 检查 `Content-Type`：明确 `text/html` → 立即 fail
- 嗅探响应前 1KB：含 `<html` / `<!DOCTYPE html` → fail
- 响应大小 < 1KB → 通常是错误页

不写盘、不进 OCR。

**实施位置**：`src/Providers/Download/FetchDownload.ts`（fetch path）+ `BrowserDownload.ts`（browser path）

**ROI**：中——简单挡住明显的 HTML 响应，节省后续 OCR 失败链路

**复杂度**：低（~30 行）

**风险**：低——Content-Type 检查是标准做法，嗅探规则保守

**前置依赖**：无。和 §2.3 是"轻量版"互补关系——§2.5 拦最明显的 case，§2.3 给具体类别

---

### 2.6 自动调优配置

**问题**：长期运维积累的经验（哪些镜像稳定、哪些出版商需要特殊 UA、哪些 DOI 模式不值得尝试）目前都硬编码在代码里，调整需要改代码 + 部署。

**做法**：抽到 `${DATA_DIR}/auto_tuning.json`：
- UA 覆盖（哪些域名用 curl UA / 浏览器 UA）
- 镜像优先级和黑名单
- 超时覆盖（哪些出版商需要更长 timeout）
- DOI 跳过模式补充

启动时加载，运行时只读。

**实施位置**：新建 `src/Lib/AutoTuning.ts`；hooks 嵌入到 §2.1（UA）/ SciHub provider（镜像）等。

**ROI**：低（短期）/ 中长期：可调性提高，不需要重新部署

**复杂度**：中（~100 行 + 各 hook 点改造）

**风险**：把 hard-coded 决策搬到 JSON，无收益反增维护成本——**仅在已经积累足够运维数据时启动**。

**前置依赖**：实施前应该有至少 3 个月的 trace 数据 + 已经手动调过 2-3 次硬编码值。否则等于过早抽象

**判断标准**：CLAUDE.md 第一原则 #14"看到连锁修补就追溯第一个决策"——如果发现自己反复改某 3-5 处硬编码值，就是该上配置层的信号

---

### 2.7 SciHub 全镜像冷却

**问题**：3 个 SciHub 镜像（mk / vg / ru）全部失败时，后续每篇论文重复触发完整三镜像扫描。

**做法**：模块级状态——全镜像失败 → 冷却 600s，期间 SciHub provider 直接 fail-fast 返回 null：

```ts
// SciHub.ts module-level state
let lastAllFailedAt: number | null = null;
const COOLDOWN_MS = 600_000;

// in dispatch:
if (lastAllFailedAt != null && Date.now() - lastAllFailedAt < COOLDOWN_MS) {
  return null;
}
// ... try mirrors, on all-fail:
lastAllFailedAt = Date.now();
```

**实施位置**：`src/Providers/PdfSource/SciHub.ts`

**ROI**：中——SciHub 整体不可达时（DDoS-Guard 升级 / 网络问题），每查询省 ~3s × 镜像数

**复杂度**：低（~20 行）

**风险**：跨查询状态——daemon 重启后丢失（无所谓，状态本来就是 ephemeral 的）；冷却可能错过 SciHub 短暂恢复（但短期恢复也不可靠，600s 是合理保守值）

**前置依赖**：无

---

## 3. ROI / 优先级矩阵

| 优化 | ROI | 复杂度 | 风险 | 推荐顺序 |
|------|-----|--------|------|---------|
| §2.5 HTML 嗅探 | 中 | 低 | 低 | **第 1 批** |
| §2.7 SciHub 冷却 | 中 | 低 | 低 | **第 1 批** |
| §2.1 域名 UA | 中 | 低 | 中 | **第 1 批** |
| §2.2 低置信 DOI | 中 | 低 | 中 | **第 2 批**（DOI routing 之后） |
| §2.4 URL 转换 | 高 | 中 | 中 | **第 2 批**（依赖 publisher routing） |
| §2.3 Challenge 检测 | 高 | 中 | 中 | **第 3 批**（依赖测试集 + provenance 埋点） |
| §2.6 自动调优 | 低（短）/ 中（长） | 中 | 中 | **第 4 批 / 搁置**（等运维数据） |

## 4. 执行依赖图

```
DOI publisher routing (独立文档)
        │
        ▼
   §2.2 低置信 DOI 跳过 ──┐
   §2.4 URL 转换 ─────────┤
                          │
                          ▼
                     §2.3 Challenge 检测
                          ▲
                          │
              Provenance 追踪埋点（独立文档）
              + 测试集准备
                          
独立可做（无前置）：
   §2.1 域名 UA
   §2.5 HTML 嗅探
   §2.7 SciHub 冷却

观察等待：
   §2.6 自动调优（需要 3 个月以上运维数据）
```

## 5. 总改动估算

| 项 | 行数 |
|---|-----|
| §2.1 域名 UA | ~50 |
| §2.2 低置信 DOI | ~30 |
| §2.3 Challenge 检测 | ~150（含测试集） |
| §2.4 URL 转换 | ~200（含 21 出版商规则） |
| §2.5 HTML 嗅探 | ~30 |
| §2.6 自动调优 | ~100 |
| §2.7 SciHub 冷却 | ~20 |

**总计 ~580 行**，分 4 批落地，估计 2-3 个工作日（不含 §2.6 搁置项）。

## 6. 信息来源

- `docs/research/2026-04-23-scihub-ddos-guard-and-acquisition-optimization.md`（源调研，§2.4 scihub-cli 借鉴细节）
- [Oxidane-bot/scihub-cli](https://github.com/Oxidane-bot/scihub-cli)（参考实现）
- 性能基线：`docs/plans/2026-04-24-trace-implementation-and-performance-handoff.md` §2.3
- 关联设计：`docs/plans/2026-04-25-doi-publisher-routing.md`（DOI publisher routing，§2.2 / §2.4 的前置）
- 关联设计：`docs/plans/2026-04-25-pipeline-provenance-tracking.md`（provenance 追踪，§2.3 的前置）

## 7. 用户决策（verbatim）

- "这几个全部提到单独的文档，在 claude.md 写一条独立的待办好了，现在先不做"——本文档诞生原因
