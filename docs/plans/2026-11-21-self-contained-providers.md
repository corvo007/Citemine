# Provider 自包含 — 计划

**日期：** 2026-11-21
**状态：** 待办，未排期，未动手
**决定（用户 11-21）：** 不做插件化（运行时加载 / 卸载，见 `docs/plans/abandoned.md`）。改为在仓库内让 provider 容易扩展，并且自包含：一个 provider 不依赖另一个 provider；加一个 provider 只碰它自己的文件，核心代码里没有按名字写的特判。
**相关：** `docs/research/2026-04-01-provider-plugin-architecture.md`（04-01 方案，其中第 1、2、4 步与本计划重合，loader 部分不做）；`docs/plans/2026-11-21-provider-cascade-unification.md`（级联统一，与本计划的 PdfSource 特判有重叠，先做那份）。

## 1. Why：现状（11-21 读代码盘点）

### 1.1 provider 之间互相依赖

依赖的都是别的 provider 文件里的外部 API 客户端函数。根因是某个外部服务的客户端写在了第一个用它的 provider 里，后来的 provider 只好去 import 那个 provider。

| 使用方                                                                 | 依赖                                 | 依赖的是什么                                                                               |
| ---------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------ |
| `FullText/FullTextExtractor.ts`                                        | `Search/PubMed`                      | `lookupEuropePmcByDoi`（Europe PMC 客户端）                                                |
| `PdfSource/OaDirect.ts`                                                | `Search/PubMed`                      | `getEuropePmcPdfUrls`、`lookupEuropePmcByDoi`                                              |
| `Search/BioRxiv.ts`                                                    | `Search/PubMed`                      | `searchEuropePmc`、`normalizeEuropePmcEntry`                                               |
| `Search/OpenCitations.ts`                                              | `Search/CrossRef`                    | `getCrossRefWorksByDoi`                                                                    |
| `Metadata/OpenAlexSource.ts`                                           | `Search/OpenAlexClient`              | `openAlexFetch`（客户端已经单独成文件，但放在 Search/ 下）                                 |
| `Search/SemanticScholarInternal.ts`、`SemanticScholarWebReferences.ts` | `Search/SemanticScholar`             | `normalizeS2Paper`、`batchLookupS2`（同属 S2 一家，可以接受，但 normalize 应归 S2 客户端） |
| `Domain/OpenFda.ts`、`Domain/LabelApplicants.ts`                       | `Domain/DailyMed`、`Domain/DrugsFda` | DailyMed / Drugs@FDA 的查询函数                                                            |
| `Domain/Pmda.ts`                                                       | `OCR/LocalExtractorThread`           | 跨类别：领域数据库直接调本地 PDF 提取                                                      |

同一类别内共享的 `Types.ts`、`DatabaseShared.ts`、`CascadeSearch.ts`、`QueryBuilder.ts`、`References/Types.ts`，以及 FullText 的出版社 selector，是共享契约或工具，不算 provider 互相依赖。

### 1.2 加一个 provider 要改的地方

以 11-10 加 S2 网页参考文献源为例，提交 `497af751` 改了 13 个文件。一般要碰：

1. 实现文件
2. `Types/ProviderSettings.ts`：封闭的 Zod discriminated union 加一个成员
3. `Lib/DefaultSettings.ts`：默认配置
4. `Lib/ProviderRouting/ProviderRegistry.ts`：注册
5. 如果有密钥：`Services/Settings.ts` 保存设置时保留密钥的合并函数，每个 provider 一个 if 分支（现有 13 个）
6. `frontend/src/Pages/Settings/Factories.ts`：新建条目时的默认值（按名字 `switch`）
7. 前端选项标签与 `frontend/src/Lib/I18n/` 中英文案

### 1.3 核心代码里按名字写的特判

- `Services/Settings.ts`：上面的密钥合并，13 处
- **S2 配置被消费方直接翻出来用**，5 处：`Routes/Papers.ts`、`Services/Library/References.ts`、`Services/Online/CandidateSearch.ts`、`Services/Online/SearchDispatch.ts`、`Services/Query/DeepResearch/PaperTools.ts`。各自 `find((p) => p.provider === "semantic_scholar")` 取 API key 再调 S2 函数。
- `Services/Online/PdfSourceDispatch.ts`：unpaywall 分支 3 处（级联统一计划处理）
- `Services/Ingestion/Steps/DownloadStep.ts`、`Services/BrowserConnector/Imports.ts`：`browser_extension` 走单独路径
- `frontend/src/Pages/Settings/Factories.ts`：`browser_extension` 超时特判

LLM / Embedding / Reranker 三个 factory 按类型穷举，是 CLAUDE.md 允许的例外，不在范围内（`Lib/Models/EmbeddingIdentity.ts` 里的 vllm / siliconflow 判断也属这一类）。

## 2. 目标：「自包含」的定义

- **不依赖别的 provider**：外部服务的客户端（Europe PMC、CrossRef、OpenAlex、S2、DailyMed / Drugs@FDA）各自独立成客户端模块。provider 可以用客户端，不 import 另一个 provider。
- **一个 provider 的全部信息在两处**，核心代码不再按它的名字分支：
  - 配置定义放 `src/Types/` 下，因为前端经 `@/Types` 共用后端类型，而前端打包不能引入 `src/Providers/` 里的 Node 代码。配置定义包括：Zod schema、默认值、哪些字段是密钥、设置页标签键。
  - 实现与注册放 `src/Providers/<类别>/` 下。
- **核心按定义统一处理**：
  - 设置 union 由各 provider 的 schema 拼出来
  - 默认配置、密钥保留、前端新建条目的默认值都读定义
  - 消费方要某个服务的配置时，经客户端或注册表拿，不自己 `find` 名字
- **保持静态注册**：不做目录扫描、不做运行时加载。编译期穷举检查要保留，这是 04-01 否决「全动态 Zod union」的原因。

## 3. How（草案）

1. **拆客户端**：按 §1.1 把各外部服务的客户端搬出所在 provider，每个服务一个模块。放 `Providers/Clients/` 还是 `Lib/Acquisition/` 等子目录，动手时按依赖方向定：客户端会发网络请求，属于 Providers 层，不能放进纯函数的 `Lib/`。
2. **Pmda 的本地 PDF 提取**：改为宿主把提取能力作为参数传进来，或者改走 Services 层编排。动手前先读 Pmda 为什么要提取 PDF。
3. **定义 provider 配置定义的形状**：schema + 默认值 + 密钥字段 + 标签键。先在 PdfSource（3–4 个 provider，最小）上试，确认两件事再推广：
   - Zod 4 从定义数组拼出的 discriminated union，推出来的类型是否仍是穷举的字面量联合
   - 前端是否能直接用
4. **逐类别迁移**：PdfSource → Download → FullText → OCR → Search → Domain。每类迁完才删旧的 union 成员、默认值、密钥分支、前端 switch（第一原则 #3）。
5. **S2 配置的 5 处消费方**：改为经 S2 客户端取配置。
6. **验收**：照着 §1.2 的清单，假装再加一个 PdfSource provider，统计要碰的文件。目标是只碰实现文件、配置定义文件和注册表的一行，加上 I18n 文案。再 grep `provider === "` 在 `src/Providers/` 之外的出现次数，除 §1.3 留下的例外外应清零。

## 4. 验证

- `yarn typecheck`、`yarn build`。设置页逐类加删一个 provider，保存后重开，密钥要还在。
- 跑一次在线快搜、一次追问领域工具，确认搜索、获取、领域查询照常工作。
- 纯重构不改行为，不做 DR 回放。

## 5. 注意

- 先做级联统一（`2026-11-21-provider-cascade-unification.md`），PdfSource 的 unpaywall 分支在那边处理掉，避免两份计划同时改同一个文件。
- `Lib/` 正在按领域分子目录（11-21），开工前 `git log` 看最新路径。
- 设置结构变了会让本机库里的设置解析失败。正式发布前不写迁移，按 CLAUDE.md「DB 规范」处理；改前备份。
