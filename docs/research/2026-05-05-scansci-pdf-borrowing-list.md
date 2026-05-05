# scansci-pdf 可借鉴清单

> 日期：2026-05-05
> 来源项目：https://github.com/Rimagination/scansci-pdf
> 性质：Python MCP server，13+ 数据源并行竞速下载 PDF
> 许可证：Apache 2.0（公开部分），Cython 编译核心不开源但有 pure Python fallback

## 1. 综合判断

scansci-pdf 和 CiteMine 的 fulltext acquisition 管线高度重叠。它不做检索/DR/chunking，只做"给 DOI → 拿 PDF"。但在这个单一任务上做得比 CiteMine 当前实现更深：**并行竞速 > 串行 fallback**、**19 域名轮换 > 单域名**。

核心借鉴价值在 acquisition 管线层面。不需要引入它作为依赖（Python 生态、MCP 协议、和 CiteMine 约束不兼容），而是**移植设计思路 + 数据表到 TypeScript 实现**。

---

## 2. 可直接抄的（数据/配置表，零设计成本）

### 2.1 DOI Prefix → Publisher 映射表

**来源文件**：`src/scansci_pdf/sources/publishers.py:35-62`

CiteMine 已有 `src/Lib/DoiPrefix.ts` 但覆盖不全（主要 Elsevier 子域问题）。scansci-pdf 的 25 prefix 映射可直接合并：

```python
DOI_PREFIX_TO_PUBLISHER = {
    "10.1038/": "Nature",      "10.1016/": "Elsevier",
    "10.1002/": "Wiley",       "10.1126/": "Science",
    "10.1073/": "PNAS",        "10.1093/": "Oxford",
    "10.1021/": "ACS",         "10.1007/": "Springer",
    "10.1103/": "APS",         "10.1088/": "IOP",
    "10.1101/": "bioRxiv",     "10.3390/": "MDPI",
    "10.1371/": "PLOS",        "10.3389/": "Frontiers",
    "10.1186/": "BMC",         "10.15252/": "EMBO",
    "10.1039/": "RSC",         "10.1063/": "AIP",
    "10.1111/": "Wiley",       "10.1145/": "ACM",
    "10.1109/": "IEEE",        "10.31219/": "Research Square",
    "10.21203/": "Research Square",
    "10.20944/": "Preprints.org", "10.26434/": "chemRxiv",
    "10.48550/": "arXiv",
}
```

**新增 CiteMine 缺的**：`10.1093/`(Oxford)、`10.1103/`(APS)、`10.1088/`(IOP)、`10.15252/`(EMBO)、`10.1039/`(RSC)、`10.1063/`(AIP)、`10.1145/`(ACM)、`10.1109/`(IEEE)、多个 preprint prefix。

**实施难度**：~5 行配置添加，零架构变动。

### 2.2 Preprint DOI Prefix 识别

**来源文件**：`publishers.py:64-71`

```python
PREPRINT_PREFIXES = {
    "10.1101/": "bioRxiv/medRxiv",
    "10.48550/": "arXiv",
    "10.31219/": "Research Square",
    "10.21203/": "Research Square",
    "10.26434/": "chemRxiv",
    "10.20944/": "Preprints.org",
}
```

**用途**：preprint 全部 OA，不需要 SciHub/paywall path → 跳过灰色源直接走 OA 链路。和已知问题 `§2.2 低置信度 DOI 跳过` 直接配合。

### 2.3 Publisher → 直下载 URL 模板

**来源文件**：`publishers.py:26-33` + 各 publisher 源文件

| Publisher | PDF URL 模板 | 条件 |
|-----------|-------------|------|
| Nature | `https://www.nature.com/articles/{doi_suffix}.pdf` | OA |
| PLOS | `https://journals.plos.org/{journal}/article/file?id={doi}&type=printable` | 全 OA |
| Frontiers | `https://www.frontiersin.org/articles/{doi}/pdf` | 全 OA |
| BMC | `https://link.springer.com/content/pdf/{doi}.pdf` | OA |
| MDPI | 爬 landing page `citation_pdf_url` meta / `https://www.mdpi.com/{id}/pdf` | 全 OA |
| PNAS | `https://www.pnas.org/doi/epdf/{doi}` | 部分 OA |

CiteMine 的 `PublisherStrategies.ts` 已有 Nature/ACS/Wiley/Springer/Elsevier，但缺 PLOS/Frontiers/BMC/MDPI/PNAS 的直下载模板。

**定位**：HTML fulltext 提取失败后的 fallback（PDF → OCR → chunk 路径），不替代主路径。

---

## 3. 设计讨论过程

### 3.1 Race 模式 vs 替换现有 Fallback

**选项**：A) 替换现有串行 fallback 为并行竞速；B) 新增 race 模式与 fallback 并存

**结论：B——新增 race 模式，与 fallback 并存。**

理由：现有 fallback 链是稳定的、用户可配优先级的路径，替换风险大且丢失用户控制力。新增 race 模式类似 OCR 的 online/local 双模式，用户/场景自选。

两种模式的控制逻辑完全分离：

| | Fallback 模式 | Race 模式 |
|---|---|---|
| 执行方式 | 按用户配置的优先级串行，失败才试下一个 | Tier 内并行 `Promise.race`，首个成功即停 |
| 顺序由谁决定 | **用户配置的 provider 优先级列表** | **Publisher-aware Tier 分组**（代码决定） |
| 不可达源处理 | 熔断跳过 | 熔断跳过（同） |
| 用户可控 | 优先级顺序 + 启用/禁用 | 仅启用/禁用（排序无意义，反正全发） |
| 适用场景 | 网络差 / 想省请求 / 想精确控制 | 追求速度 / 默认 |

Publisher-aware Tier 只在 race 模式下生效。Fallback 模式完全按用户配置的优先级链走。

**配置**：`acquisitionMode: "fallback" | "race"`，默认 `race`。

### 3.2 EMA 自适应评分——不做

**选项**：A) 实现 EMA 评分系统（~80 行）；B) 不做

**结论：B——不做。**

理由（用户洞察）：Race 模式下所有源同时启动，EMA 排序的唯一用途是"先启动谁"——但全都同时发了，排序无意义。EMA 能做的另一件事是"禁用低分源"，但 CiteMine 已有熔断机制（HTTP 重试/熔断，2026-05-01 完成）做了同等事情——连续失败 N 次直接断开，比 EMA 的渐变更直接更确定。

Race + 熔断 = EMA 的超集。不需要额外的渐变评分。

### 3.3 Sci-Hub 域名——最小修复 + 列表

**测试结果（2026-05-05）**：
- `sci-hub.se`（当前配置）：DNS 失败，不可达
- `sci-hub.ru`：302→`sci-hub.jp`，跟跳后可用，3.5s
- `sci-hub.ee`/`sci-hub.ren`：403

**结论**：先做最小修复（改域名为 `.ru`），完整多域名轮换和 race 模式一起做（race 模式下 Sci-Hub 多域名 = Tier 4 内并行几个镜像）。

### 3.4 LibGen——不做

**测试结果（2026-05-05，11 篇论文）**：
- LibGen 命中 3/11，Sci-Hub 命中 5/11
- LibGen 命中的 3 篇 Sci-Hub 也有——**LibGen 独占格子 = 0**
- 只有 `libgen.li` 可达（其余 4 镜像超时/SSL 失败）
- 下载速度极慢（700KB 用了 30s，超时被 kill）
- 2023-2024 新论文覆盖几乎为零

LibGen 是 Sci-Hub 的严格子集。一个不稳定镜像 + 低覆盖率 + 30s 延迟，在 60s SLO 约束框内几乎没贡献，反而多一个灰色源多一份法律风险。

### 3.5 WebVPN 直代理——不做

Browser Download Extension 严格覆盖 WebVPN 直代理的所有能力（全出版商 + 全认证方式），且用户体验更好（装一次扩展 vs CLI 配学校名 + 弹浏览器登录 + 等 cookie 提取）。WebVPN 直代理的独占格子只有"用户不愿装扩展"——但这类用户更不愿意做 CLI 配置。

### 3.6 CARSI 配置数据——保留参考

6 个出版商的 CARSI 登录入口 + CSS selector 数据（`publisher_carsi.json`）有参考价值，但不做独立实现。如果 Browser Download Extension 未来需要引导用户完成 CARSI 登录，这份数据可用。

---

## 4. 最终实施清单

| # | 项目 | 决定 | 复杂度 | 时机 |
|---|------|------|--------|------|
| 1 | DOI prefix 映射表补全（§2.1-2.2） | **做** | 极低（~5 行） | 随手改 |
| 2 | OA Publisher 直下载模板（§2.3） | **做** | 低（~30 行） | 后端批 1 |
| 3 | Sci-Hub 域名修复（`.se` → `.ru`） | **做** | 极低（1 行） | 随手改 |
| 4 | Race 模式（新增，与 fallback 并存）（§3.1） | **做** | 中（~150 行 + abort 改造） | 性能优化阶段 |
| 5 | Sci-Hub 多域名并行（race Tier 4 内） | **做** | 低（~40 行，race 模式的子集） | 和 race 模式一起 |
| 6 | Publisher-aware Tier（race 模式专属） | **做** | 低（配置表） | 和 race 模式一起 |
| 7 | EMA 自适应评分 | **不做** | — | Race + 熔断已覆盖 |
| 8 | LibGen 源 | **不做** | — | Sci-Hub 严格子集，独占格子=0 |
| 9 | WebVPN 直代理 | **不做** | — | Extension 严格覆盖 |

**5 做 3 不做。** 其中 #1 #3 是即时修复（<10 行），#2 是后端批 1，#4-6 是一个整体（race 模式 + tier + Sci-Hub 多域名），排在性能优化阶段。

---

## 5. 有参考价值但 CiteMine 不需要的

| 功能 | 原因 |
|------|------|
| FlareSolverr（Docker headless browser） | 零外部依赖约束。已有 Patchright。而且 Browser Download Extension 比 FlareSolverr 更强——起点就是真实浏览器，天然带登录态 |
| Tor 集成 | 学术场景 ROI 低，代理就够了 |
| curl_cffi TLS fingerprint | 已有 impit（同类方案） |
| Zotero push | 不是 reference manager |
| PDF rename (Author_Year_Title) | 按 workId 存储 |
| BibTeX/RIS 导出 | 不在 scope |
| MCP 协议封装 | HTTP server |
| 学校数据库加密 | 开源项目 |
| Cython 编译保护 | 用 Rust napi-rs（更强） |
| JSON 文件缓存 | 用 SQLite |
| LibGen | Sci-Hub 严格子集（实测 11 篇独占=0）|
| EMA 评分 | Race + 熔断已覆盖 |

---

## 6. 信息来源

**代码库**：`/tmp/scansci-pdf/`（git clone 2026-05-05）
**关键文件**：
- 竞速引擎：`src/scansci_pdf/sources/__init__.py`
- 评分系统：`src/scansci_pdf/sources/scoring.py`
- Sci-Hub 轮换：`src/scansci_pdf/sources/scihub.py` + `domain_db.py`
- Publisher 映射：`src/scansci_pdf/sources/publishers.py`
- WebVPN：`src/scansci_pdf/sources/vpnsci.py` + `data/webvpn.json`
- CARSI：`src/scansci_pdf/sources/carsi.py` + `data/publisher_carsi.json`
- 配置：`src/scansci_pdf/config.py`

**CiteMine 相关设计文档**：
- `docs/plans/2026-04-25-acquisition-optimization-roadmap.md`（已有 7 项优化设计）
- `docs/plans/2026-04-24-browser-download-design.md`（Browser Download 完整设计）
- `docs/research/2026-04-23-scihub-ddos-guard-and-acquisition-optimization.md`（Sci-Hub + scihub-cli 调研）

**历史讨论**：
- 2026-04-24：WebVPN URL 转换 PoC 验证（中国药科大学）
- 2026-04-25：Sci-Hub 6 镜像 + 冷却策略讨论
- 2026-04-28：acquisitionTrace 记录不完整问题确认

**实测数据**：
- 2026-05-05：LibGen 5 镜像可达性（仅 .li 可达）+ 11 篇论文 LibGen vs Sci-Hub 覆盖率对比
- 2026-05-05：Sci-Hub 域名可达性（.se 不可达、.ru 可用 302→jp）
