# Provider 自包含 — 计划

**日期：** 2026-11-21
**状态：** 已完成（11-21，`d5cef73e`…`2fe51379` 共 10 个提交）。结果、验收统计和保留的例外见文末 §6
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

## 6. 结果（11-21）

### 6.1 provider 之间不再互相 import

外部服务客户端拆进新目录 `src/Providers/Clients/`，provider 文件只留适配器。

| 客户端                                                                | 来自                                 | 用它的 provider                                    |
| --------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------- |
| `EuropePmc.ts`                                                        | `Search/PubMed.ts`                   | PubMed、bioRxiv、OA 直链、全文 PMC 补救            |
| `CrossRef.ts`                                                         | `Search/CrossRef.ts`                 | Crossref 搜索与参考文献、OpenCitations、本地元数据 |
| `OpenAlex.ts`                                                         | `Search/OpenAlexClient.ts`           | OpenAlex 搜索、OpenAlex 元数据源                   |
| `SemanticScholar.ts`                                                  | `Search/SemanticScholar.ts`          | S2 搜索与参考文献、S2 网页两个 provider            |
| `SemanticScholarWeb.ts`（另有 `BrowserProfile`、`Waf`、`WebResults`） | `Search/SemanticScholarInternal*.ts` | S2 网页搜索、S2 网页参考文献                       |
| `DrugsFda.ts`                                                         | `Domain/DrugsFda.ts` 的查询          | Drugs@FDA 数据库、FDA 标签申请人查询               |

PMDA 读审评 PDF 用的本地提取，改由注册表作为参数传入（`readPmda(id, extractPdf, signal)`），领域数据库不再 import OCR provider。

DailyMed、RxNorm 没有动：它们没有注册成 provider，本来就是 FDA 标签那一族（`OpenFda`、`LabelApplicants`）自己的客户端。

改后 `src/Providers/` 下跨 provider 的 import 为零。剩下的都在同一个 provider 的实现内部：OCR 本地提取的几个文件、语篇模型的线程与推理、openFDA 调用 RxNorm。

### 6.2 provider 的 schema 就是它的完整描述

- 字段 `.meta({ secret, required })`、对象 `.meta({ title })`，每个字段都有默认值。`src/Lib/ProviderRouting/ProviderFields.ts` 统一读取。
- 删掉了 `requiredCredentials` 表（LLM 的 `apiKey` 标在 `llmProviderConfigSchema` 上）。
- 删掉了 `copyCredentials` 的 13 个按名字分支，以及前端按名字写的默认值 `switch` 和标签列表。
- 前端新建条目改成 `schema.parse({ provider })`；选项按 schema 的 `title` 生成，浏览器连接器的名字经 `titleKey` 走 i18n。
- 原来前端与 schema 的默认值有三处分叉，已经统一到 schema 一侧：Sci-Hub 的 `mirror`、Unpaywall 的 `email`、S2 / CORE / OpenAlex 的 `apiKey`。
- Unpaywall 邮箱留空时保存仍被拒绝。Zod 的 `.default()` 只在字段缺省时跳过校验。
- 新建 OpenAlex 条目现在会显示 API key 输入框。

### 6.3 其余按名字的特判

- PDF 来源：适配器改为返回按偏好排序的候选地址列表，dispatch 里的 unpaywall 分支与直接 import 都去掉了。所有来源走同一段逐个尝试的逻辑。
- S2 配置：5 处各自 `find` 加 `"apiKey" in` 收窄，换成 `searchProviderConfig(name)`。这些调用方用的是 S2 独有的功能，点名 S2 是功能本身，不算特判。

### 6.4 保留的例外

- `browser_extension`：配置在下载来源列表里，但吃的是文章页地址、由 `Services/BrowserConnector` 驱动浏览器、排在普通下载之后，不是注册表里的下载适配器（`DownloadStep`、`BrowserConnector/Imports`）。要去掉这个名字，得把它拆成单独的设置项，会改设置结构和设置页。没有做，需要时另议。
- Embedding / Reranker / LLM 按类型的判断（`Lib/Models/EmbeddingIdentity.ts` 等），属于 CLAUDE.md 允许的例外。

### 6.5 验收：再加一个 PdfSource provider 要碰哪些地方

1. `src/Providers/PdfSource/<名字>.ts`：适配器，返回候选地址列表。
2. `src/Types/ProviderSettings.ts`：它的 schema（默认值、`secret` / `required`、`title`），加进 union。
3. `src/Lib/ProviderRouting/ProviderRegistry.ts`：import 加一行注册。

前端不用改：默认值、名字、凭证保留、缺凭证停用都读 schema。例外是新 provider 带了设置页还没有输入框的新字段：PDF 来源一组目前只渲染 `email`、`token`、`mirror`、超时和 HEAD 校验。这时要在 `SectionsSources.tsx` 加输入框和 i18n 文案。按 schema 自动渲染字段没有做。

改前同样的事要另外改 `requiredCredentials`、`copyCredentials`、前端 `Factories.ts` 的 `switch` 和选项列表，有密钥时还要改 PdfSourceDispatch。

### 6.6 验证（免费本地检查）

- `yarn typecheck`、相关文件 eslint、前端设置相关 26 个测试、`yarn build` 通过。
- 复制一份库，改前改后两份代码各跑一遍：
  - 已存设置照常解析通过；
  - 带 `keepCredentials` 应用预设、凭证清空后应用预设，两种结果完全一致；
  - 新建条目默认值与旧前端一致，只多了 OpenAlex 的 `apiKey`。
- 四处级联对 4 个 DOI 直跑，胜出来源与结果和改前一致。
- 在复制库上开临时守护进程与前端看设置页：
  - 选项名字正确；
  - 删掉 Sci-Hub / Unpaywall 再从下拉框加回，默认值正确；
  - Unpaywall 空邮箱保存返回 422。
- 没有跑在线快搜。

### 6.7 补漏（11-23）

写「加一个 provider」规则页（`src/Providers/CLAUDE.md`）时又查出三处 11-21 没覆盖、按名字手写的清单：

- `Lib/ProviderRouting/DomainProviderMatrix.ts` 的 `domainToSources` 手写了 8 个搜索源：新加的搜索源在快搜里会被领域白名单悄悄排除。改为从 `searchProviderSchema` 读全部名字，权重表只管要按领域关掉的源（`98bda6a9`）。
- `Types/MCP.ts` 的 `searchSourceSchema` 又是一份手写 enum：新源会被 MCP 与 DR 工具的 `sources` 参数拒绝。改为从 union 生成，推出的类型仍是字面量联合（`f02bd3f3`）。
- `Lib/ProviderRouting/ProviderScope.ts` 的 `PROVIDER_SCOPE` 按名字写哪些来源只服务哪家出版社，且只有 PDF 来源在用；表里的 FullText / 下载条目和旧名 `browser` 都是死条目。改为 PDF 来源 schema 上的 `.meta({ publishers })`（目前只有 `wiley_tdm`），经 `ProviderFields.servedPublishers` 读取，启动校验只查声明的出版社是否在前缀表里（`98bda6a9`）。

改前改后对比：四个领域的白名单与顺序一致；`wiley_tdm` 对 wiley / elsevier / 未知出版社的跳过判断一致；`sources` 的 JSON schema enum 一致。

仍未收进适配器的：FullText 出版商 API（`ApiExtractor.ts` 的 `switch`、`PublisherStrategies.ts` 的 `providerType`），规则页里写明为已知例外；参考文献源的 `referenceProviderSchema` 是单独的 enum，加参考文献源时要改。
