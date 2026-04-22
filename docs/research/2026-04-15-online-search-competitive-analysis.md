# 在线快搜竞品分析与架构反思

> 日期：2026-04-15
> 状态：调研完成，结论已确认
> 触发：发现 ai4scholar.net 的全文搜索 API 2 秒返回结果，引发对 CiteMine 在线快搜差异化的根本性反思

## 1. 问题定义

CiteMine 的在线快搜管线（搜索元数据 → 下载全文 → OCR → 切片 → 嵌入 → rerank → 回答）耗时 60-240s。竞品 ai4scholar.net 的全文搜索 API 在 2s 内返回带正文段落的结果。需要搞清楚：(1) 他们怎么做到的？(2) CiteMine 的在线快搜还有没有差异化？(3) 是否在造轮子？

## 2. 调研发现

### 2.1 ai4scholar = Semantic Scholar 纯代理

**验证方法**：同一查询分别调 ai4scholar API 和 S2 直连 API，逐字段对比。

**铁证**：
- corpusId 完全一致：`['73482202', '252521641', '250455556']`
- score 完全一致：`[0.977, 0.968, 0.902]`
- snippetKind 完全一致：`['abstract', 'body', 'abstract']`
- ai4scholar 比 S2 直连慢 1.4s（代理开销）：S2 0.8s vs ai4scholar 2.2s

**API 路径**：`/graph/v1/snippet/search`、`/graph/v1/paper/search`、`/recommendations/v1/papers/` — 与 S2 API 路径完全一致，连路径都没改。

**商业模式**：注册 → 获取 API Key → 按积分收费（¥29/350 积分）。本质是帮用户代管 S2 API 访问。

**设计启示**：ai4scholar 没有自建能力，不构成技术竞争。真正需要对标的是 S2 snippet search 本身。

### 2.2 S2 Snippet Search 的能力与边界

**能力**：
- 200M+ 篇论文的预建索引，2s 内返回 snippet 级结果
- snippet 类型：title / abstract / body（正文段落），500-2300 chars
- 带 section 名称、relevance score（0.6-0.98）、OA 信息

**边界**：
- **只有 16M/200M（8%）有全文**：s2orc_v2 数据集确认，只有 OA 论文有 body text
- **92% 的论文退化为 title/abstract 搜索**
- **小众领域严重退化**：BNCT 查询 10 条中 5 条只匹配到 title（50%），远低于热门话题（CRISPR 20%、metformin 10%）
- **付费论文无全文**：药学核心期刊（JPET、Drug Metabolism 等）大多付费，S2 无 body text
- **中文论文覆盖极差**
- **Grobid 解析质量参差**：部分论文 body 混入 checklist/表格/大量空白

**数据验证**：下载了 s2orc_v2 分片（1.1GB），确认数据格式为 JSONL，每条包含 `corpusid` + `body.text`（~20K chars）+ `body.annotations`（paragraph/section_header/bib_ref/sentence）。解析质量不稳定。

### 2.3 S2 公开数据集

| 数据集 | 记录数 | 分片大小 | 总量（压缩） | 内容 | 许可 |
|--------|--------|---------|-------------|------|------|
| s2orc_v2 | 16M | ~1GB/片 × 214 | ~214GB | Grobid 全文 + 结构标注 | ODC-BY |
| abstracts | 100M | ~777MB/片 × 30 | ~23GB | 纯文本摘要 | ODC-BY |
| tldrs | 58M | ~191MB/片 × 30 | ~6GB | 一句话自动摘要 | ODC-BY |
| papers | 200M | ~1.5GB/片 × 30 | ~45GB | 元数据 | ODC-BY |
| embeddings-specter_v2 | 120M | ~28GB/片 × 30 | ~840GB | 向量 | ODC-BY |

药学/生医子集估算：s2orc_v2 的 30-40%，约 5-6M 篇，70-90GB 压缩。

**设计启示**：预建本地索引从技术上可行（数据免费，ODC-BY 许可），但存储成本对个人用户不小。

### 2.4 CiteMine 在线快搜 vs S2 Snippet：Head-to-Head 对比

以 BNCT（硼中子靶向递送治疗）查询为例：

| 维度 | S2 Snippet (2.8s) | CiteMine Online (122-182s) |
|------|-------------------|---------------------------|
| 结果总数 | 10 | 10 |
| **全文命中** | **2/10 (20%)** | **10/10 (100%)** |
| title-only | 5/10 | 0/10 |
| 中文论文 | 0 | 2（Chinese Science Bulletin） |
| 付费期刊论文 | 无 body text | 有全文段落 |
| 实验数据/方法细节 | 极少 | 丰富（纳米粒子结构、PK 数据、ANOVA 统计） |
| 噪声 | 低 | 中（参考文献链接、publisher note 混入） |

**结论**：小众领域 + 付费期刊为主的场景（药学的常态），CiteMine 全文管线质量远超 S2 snippet。S2 在这些场景下基本退化成标题搜索。

### 2.5 Google Scholar

详见 `docs/research/2026-04-15-google-scholar-investigation.md`。

结论：所有自动化方案均不可靠（HTTP 请求被空壳页面 + reCAPTCHA 拦截）。业界"解决方案"本质都是代理池（~$50/月）。边际价值低（与现有 7 个搜索源高度重叠）。已禁用。

### 2.6 开源用户的 API Key 摩擦

用户提出的关键洞察：S2 snippet search 虽好，但开源用户面临 API key 申请摩擦：

- **S2 API key**：要申请，要等，不一定批
- **Wiley TDM token**：需要机构协议
- **Elsevier insttoken**：需要机构访问
- **SciHub**：法律灰色地带

**默认状态下开源用户只有 OA（arXiv + PMC）**，体验严重降级。这意味着：
1. S2 snippet search 不能作为默认路径（key 摩擦）
2. Browser download（Zotero 模式）的优先级应提升——唯一不依赖 API key 的全文获取路径

## 3. 设计讨论过程

### 3.1 "在线快搜是不是在造轮子？"

用户提出核心质疑："S2 都有这个功能了，我的快搜差异化在哪？"

**初始分析**：在"返回相关论文片段"这个维度上，CiteMine 的在线快搜确实在实时重做 S2 已经预先做完的事——对 OA 论文而言。S2 花了数年预处理 200M+ 篇 OA 论文，按需处理管线不可能在速度上竞争。

**用户反驳**："不用 S2 不搜全文的话那不就是烂大街的搜索摘要吗？"——指出如果砍掉全文管线，CiteMine 退化为又一个摘要搜索工具，没有差异化。

**结论**：部分是造轮子（OA 论文全文），部分不是（付费论文 + 本地库 + 跨源）。全文管线的价值不在"在线快搜"场景，而在 DR、本地库建设、付费论文获取。

### 3.2 "S2 API key 摩擦意味着什么？"

用户指出："S2 API key 其实很麻烦，不一定每个人都会申请。Wiley、Elsevier、insttoken 同理。默认状态下只有 OA。"

这个洞察改变了"S2 snippet 作为快搜基础层"的可行性判断——对开源用户来说，S2 snippet search 并非免费午餐，需要 key。

**结论**：S2 snippet = optional fast path（有 key 才启用），不是默认架构。Browser download 的优先级因此提升。

### 3.3 "S2 的数据质量真的好吗？"

用户要求测试小众查询（BNCT），发现 S2 snippet search 在小众领域严重退化（50% title-only）。进一步检查 s2orc_v2 数据集，发现 Grobid 解析质量参差（有论文 body 混入 checklist 表格）。

用户据此反推："所以他们的检索结果也不一定好"——正确。S2 snippet 的"200M 论文全文搜索"有误导性，实际只有 8% 有全文。

**结论**：CiteMine 的全文管线在小众领域 + 付费期刊场景有真实的质量优势，不是造轮子。

### 3.4 "多源搜索的价值"

对比测试确认：CiteMine 通过 S2 + CrossRef + OpenAlex + PubMed + CORE + bioRxiv + S2 Browser 7 源召回 189 篇论文，拿到 10 条全文证据（含中文论文、付费期刊论文）。S2 snippet 在同一查询上只有 2 条 body hit。

用户确认："看来我们的多源搜索很有用啊。"

**结论**：多源召回 + 多路径全文获取是 CiteMine 在线搜索的真实差异化，尤其在小众/付费领域。速度是唯一短板，但这是架构差异（预建索引 vs 按需处理），不是方向错误。

### 3.5 S2ORC 数据集的潜力

用户主动提问："S2 和 OpenAlex 是不是有公开数据集？"

调研确认 s2orc_v2（16M 篇 OA 全文，~214GB 压缩，ODC-BY 免费）可用。药学子集约 70-90GB。这为"预建本地索引"提供了可能——用户装完 CiteMine 就有数百万篇药学 OA 论文的全文检索，不需要 API key。

但存储成本不小，且需要定期更新。作为远期方向记录，不在近期实施。

## 4. 结论与行动项

### 架构认知更新

| 认知 | 旧 | 新 |
|------|-----|-----|
| 在线快搜的定位 | 核心功能，独立差异化 | **搜索层（速度）+ 处理层（深度）分离**；速度靠已有索引（S2 snippet / 本地库），深度靠全文管线 |
| S2 snippet search | 未知 | **可选快速路径**（有 key 才启用），不是默认架构 |
| 全文管线的价值 | 在线快搜的核心路径 | **主要服务 DR + 本地库建设**；在线快搜中是"增强层"不是"基础层" |
| Google Scholar | 可用的搜索源 | **不可靠，已禁用**；所有自动化方案本质是代理池 |
| 开源用户体验 | 未充分考虑 | **默认状态只有 OA**；browser download 是关键路径 |
| 多源搜索 | 理论优势 | **经实测验证**：小众领域 100% vs 20% 全文命中率 |

### 行动项

| 项目 | 优先级 | 状态 |
|------|--------|------|
| S2 snippet search 作为 optional fast path | 中 | 待设计集成方案 + 质量对比测试 |
| Browser download（Zotero 模式） | **高** | 优先级因 key 摩擦分析提升 |
| Google Scholar provider | 低 | 已禁用 + 已文档化 |
| S2ORC 预建本地索引 | 远期 | 数据集已下载样本，可行性已验证 |
| Chunk 质量过滤（参考文献/版权声明混入） | 中 | 已知问题，需实施 |
| 渐进式结果展示（先快后深） | 中 | 待前端 |

### 不做的事

- 不花钱买 Google Scholar 代理（~$50/月，边际价值低）
- 不把 S2 snippet 作为默认快搜基础层（key 摩擦）
- 不砍掉全文管线（小众/付费领域有不可替代的价值）
- 不在 0 用户阶段实施 S2ORC 预建索引（存储成本 + 维护成本）

## 5. 信息来源

**竞品/产品：**
- ai4scholar.net — S2 API 代理，API 测试验证（2026-04-15）
- Semantic Scholar Snippet Search API — `GET /graph/v1/snippet/search`，直连测试（2026-04-15）
- Semantic Scholar Datasets API — `GET /datasets/v1/release/2026-03-10/dataset/s2orc_v2`，数据集下载验证

**数据集：**
- S2ORC v2：16M 篇 OA 论文全文，214 文件，ODC-BY 许可
- S2 abstracts：100M 篇摘要，30 × 777MB
- S2 tldrs：58M 篇自动摘要，30 × 191MB
- OpenAlex TEI XML：43M 篇全文，~20TB，$0.01/文件（不可行）

**Google Scholar 调研：**
- scholarly Python 库（1.8K stars）— 靠代理轮换，非技术突破
- GMU 论文 "Free Google Scholar Framework with CAPTCHA Bypass" — Selenium + 手动 CAPTCHA
- ScrapingBee / Scrapfly 技术博客 — 所有方案本质是住宅 IP 代理池

**自有测试：**
- BNCT 查询对比：S2 snippet（2.8s, 2/10 body）vs CiteMine online（122-182s, 10/10 body）
- Metformin PK 查询：S2 snippet 8/10 body（热门话题 OA 覆盖好）
- s2orc_v2 数据质量：Grobid 解析，段落/章节/引用标注，质量参差
