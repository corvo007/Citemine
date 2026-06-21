# scansci-pdf 二次调研：架构对比与移植清单

> 日期：2026-06-21
> 状态：调研完成 + EMA 评分已实施
> 前置：[第一次调研（2026-05-05）](2026-05-05-scansci-pdf-borrowing-list.md)

## 1. 调研背景

第一次调研（2026-05-05）在 scansci-pdf v1.2 阶段完成，确认了 5 项可借鉴实施（DOI prefix 扩展、OA 直链模板、Sci-Hub 域名修复、竞速模式、多域名并行）。本次完整 clone 仓库（v1.6.1），对其架构做深度阅读，尤其关注：

- 自上次以来新增的机制（MCP server、CloakBrowser、EMA 评分、batch 分组等）
- 与 CiteMine 当前架构的精确对比
- 可移植清单（排除浏览器自动化 — 我们用浏览器扩展替代）

## 2. scansci-pdf v1.6.1 架构概览

### 2.1 三层下载管线

```
download(identifier)
  ├─ Phase 1: Free Sources（OA + grey） ─── 并行竞速，15s 超时
  │   ├─ 出版商直链（Nature/MDPI/PLOS/Frontiers/BMC/PNAS/Science）
  │   ├─ OA 发现（Unpaywall, OpenAlex, SemanticScholar, DOAJ, EuropePMC, CORE, PMC）
  │   ├─ Crossref page scrape
  │   ├─ SciBban (Sci-Hub 镜像代理)
  │   ├─ LibGen
  │   └─ Sci-Hub（多域名竞速 + Tor 回退）
  │
  └─ Phase 2: Institutional（仅 Phase 1 全失败时） ─── 30s 超时
      ├─ InstSci Bridge（WebVPN）
      ├─ CARSI（联邦认证）
      ├─ EZProxy
      └─ Publisher Browser Strategies（14 个出版商 CloakBrowser 下载）
```

### 2.2 Sci-Hub 域名竞速策略

```
10 个预置域名 → 4h TTL 并行探测（8 worker, SQLite 存储）
  → EMA 评分排序 → 选 top 3
  → 先试最佳 → 失败则 race 剩余 2 个（10s 超时）
  → 全部失败 → 自动 use_tor=True 重试
  → Browser-first: CloakBrowser 可用时优先 4 个域名走浏览器绕 CF
```

### 2.3 EMA 自适应评分

```python
α = 0.1
entry["success_ema"] = α × (1 if ok else 0) + (1-α) × entry["success_ema"]
entry["latency_ema"] = α × latency_ms + (1-α) × entry["latency_ema"]  # 仅成功时更新
# 排序 key: (-success_ema, latency_ema)
```

持久化到 JSON 文件，跨 session 保留。

### 2.4 新增机制（vs 第一次调研）

| 机制 | 第一次调研时 | 现在 |
|------|-------------|------|
| 竞速模式 | 设计中 | ✅ `_run_tiers_parallel()` 全源并行 + Event 通知 |
| Sci-Hub 多域名 | 设计中 | ✅ top 3 竞速 + Tor 回退 |
| 自适应评分 | 设计中 | ✅ `scoring.py` EMA |
| MCP Server | 未知 | ✅ 21 个工具，stdio + HTTP |
| CloakBrowser | 未提到 | ✅ 14 个出版商浏览器下载策略 |
| 内嵌 Tor | 未提到 | ✅ 自动下载+启动 Tor Expert Bundle |
| Batch Phase 2 | 未提到 | ✅ 按出版商分组→一次登录→批量下载 |
| DOI 验证 | 未提到 | ✅ 批量前并发验证 |
| EZProxy | 未提到 | ✅ 完整支持 |
| Suspicious PDF 检测 | 未提到 | ✅ 1 页/极小 → 拒绝 |
| 域名探测 | 未提到 | ✅ 4h TTL + SQLite 持久化 |

## 3. CiteMine vs scansci-pdf 对照

| 维度 | CiteMine | scansci-pdf | 差距 |
|------|----------|-------------|------|
| **Source 数量** | 4（SciHub/Unpaywall/OaDirect/WileyTDM） | 13+ | 缺 EuropePMC, S2 OA, CORE, DOAJ |
| **Sci-Hub 策略** | 6 mirrors 串行，cooldown 60s | top 3 EMA 排序并行竞速 | 我们更慢 |
| **自适应评分** | 无（固定顺序） | EMA 评分动态排序 | **已实施**（本次） |
| **域名探测** | 硬编码 | 4h TTL 定期并行探测 | 待做 |
| **OA 直链出版商** | 5（PLOS/Frontiers/MDPI/BMC/PNAS） | 8（+Nature/Science/Copernicus） | 缺 Nature |
| **PDF 质量检测** | 无 | suspicious PDF（1 页 = 封面） | 待做 |
| **机构下载** | 浏览器扩展（设计中） | CloakBrowser 14 出版商 | 我们用扩展，不移植 |
| **并行模式** | Promise.race | ThreadPoolExecutor + Event | 我们的更简洁 |
| **批量断点续传** | TaskRegistry + SSE | JSONL progress 文件 | 不需要移植 |
| **下载场景** | 搜索后批量（几十篇） | 单篇/小批量 | 我们更重速度 |

## 4. 移植决策

### 4.1 已实施

| 项目 | 状态 | 文件 |
|------|------|------|
| **EMA 自适应评分** | ✅ 2026-06-21 | `src/Lib/SourceScoring.ts` + `PdfSourceDispatch.ts` 集成 |

实现要点：
- α = 0.15（比 scansci-pdf 的 0.1 更激进，因为我们单 session 内论文更多，需要更快收敛）
- 内存存储（daemon 重启清零 — 2-3 篇即收敛，不值得持久化）
- 影响 fallback mode（按 score 排序）和 race mode（race 无所谓顺序，但 log 和 trace 更有意义）
- 与 ServiceHealth 互不干扰（ServiceHealth 处理 auth 级硬失败，SourceScoring 处理软性能信号）

### 4.2 待实施清单

按性价比排序：

| # | 项目 | 预估行数 | 效果 | 优先级 |
|---|------|---------|------|--------|
| 1 | **Nature 直链模板** | 1 行 | Nature 是药学高频出版商，免 Sci-Hub 直取 | P0 随手改 |
| 2 | **Suspicious PDF 检测** | ~30 行 | 阻止预览封面页入库，防止垃圾段落进检索 | P1 |
| 3 | **Sci-Hub 并行竞速** | ~50 行 | 当前串行 6 mirrors 太慢，并行 top 3 = 速度 3× | P1 |
| 4 | **EuropePMC OA 源** | ~50 行 | 生医文献几乎全覆盖（PubMed ↔ PMC ↔ EuropePMC） | P1 |
| 5 | **S2 OA 源** | ~50 行 | Semantic Scholar `openAccessPdf.url`，无需 key | P2 |
| 6 | **Sci-Hub 域名探测** | ~60 行 | daemon 启动时 + 4h 探测，自动发现可用 mirrors | P2 |
| 7 | **SciBban 镜像** | ~20 行 | `sci.bban.top` 中间代理，多一条 Sci-Hub 生命线 | P3 |

### 4.3 明确不移植

| scansci-pdf 功能 | 拒绝原因 |
|---|---|
| CloakBrowser / 14 出版商 browser strategies | 我们用浏览器扩展替代（更简单、用户 session） |
| WebVPN / CARSI / EZProxy | 同上 |
| Tor 回退 | 桌面用户要速度不要匿名 |
| LibGen | 第一次调研已拒绝：11 篇实测零唯一命中（Sci-Hub 超集） |
| Batch JSONL 断点续传 | 我们有 TaskRegistry + SSE |
| ThreadPoolExecutor 竞速模式 | Node.js 的 Promise.any 更合适 |
| Cython 编译核心 | TypeScript 项目不适用 |
| MCP server 设计 | 我们已有自己的 MCP |
| DOI 并发验证 | 我们已有 `validateDoi` 前置 |

### 4.4 实施笔记

#### Nature 直链（#1）

在 `src/Providers/PdfSource/OaDirect.ts` 的 `OA_PDF_TEMPLATES` 中加：
```typescript
nature: (doi) => `https://www.nature.com/articles/${doi.replace('10.1038/', '')}.pdf`,
```

注意：Nature 不是全 OA，但大量文章有 SharedIt/OA 版本，这个 URL 对 OA 文章直出 PDF。

#### Suspicious PDF 检测（#2）

在 `DownloadStep.ts` 下载完成后，用 `@citemine/docext` 的 MuPDF 快速读页数：
```typescript
const pageCount = await getPageCount(pdfBuffer);
if (pageCount <= 1 && pdfBuffer.length < 50_000) {
  log.warn({ doi }, 'Suspicious PDF: likely preview page');
  return null; // 触发下一个 provider
}
```

scansci-pdf 的阈值是 `size > 10KB`，但学术 PDF 封面经常 30-40KB，我们用 50KB 更保守。

#### Sci-Hub 并行竞速（#3）

改 `SciHub.ts` 的串行 mirror walk 为：
```typescript
// 按 SourceScoring 排序 mirrors → 取 top 3
const ranked = sortMirrorsByScore(FALLBACK_MIRRORS);
const top3 = ranked.slice(0, 3);
// Promise.any — 首个成功 resolve，其余 abort
const result = await Promise.any(top3.map(m => tryMirror(m, doi, signal)));
```

与 EMA 评分自然配合——高分 mirror 在 top 3 内。

#### EuropePMC + S2 OA（#4, #5）

新增 `src/Providers/PdfSource/EuropePmc.ts` 和 `SemanticScholarOa.ts`，注册到 ProviderRegistry。

EuropePMC API: `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:{doi}&format=json`
→ 从结果中取 `pmcid` → `https://europepmc.org/articles/PMC{id}?pdf=render`

S2 API: `https://api.semanticscholar.org/graph/v1/paper/DOI:{doi}?fields=openAccessPdf`
→ 直接返回 `openAccessPdf.url`

两者都不需要 API key，无速率限制问题（EuropePMC 完全无限制，S2 有 key 后 100/s）。

## 5. 来源索引

**仓库**：`D:\onedrive\codelab\scansci-pdf-study\` (git clone from `https://github.com/Rimagination/scansci-pdf.git`, v1.6.1)

**关键源文件**：
- `src/scansci_pdf/sources/__init__.py` — 下载编排、竞速逻辑
- `src/scansci_pdf/sources/scoring.py` — EMA 自适应评分
- `src/scansci_pdf/sources/scihub.py` — Sci-Hub 域名竞速 + 探测
- `src/scansci_pdf/sources/publishers.py` — DOI prefix 映射 + OA 直链
- `src/scansci_pdf/domain_db.py` — SQLite 域名统计存储
- `src/scansci_pdf/server.py` — MCP server（21 tools）
- `src/scansci_pdf/fetcher.py` — PaperFetcher 多阶段管线
- `src/scansci_pdf/pdf_utils.py` — suspicious PDF 检测

**前置文档**：[`docs/research/2026-05-05-scansci-pdf-borrowing-list.md`](2026-05-05-scansci-pdf-borrowing-list.md)
