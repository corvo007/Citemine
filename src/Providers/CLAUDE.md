# Providers：加一个 provider

本目录专属约束，读到 `src/Providers/` 下文件时自动加载；跨目录规则在仓库根目录 `CLAUDE.md`。领域数据库另有 `Domain/CLAUDE.md`。自包含的设计与验收见 `docs/plans/2026-11-21-self-contained-providers.md`（§6）。

## 自包含

- **provider 之间不互相 import**。外部服务的客户端（Europe PMC、Crossref、OpenAlex、S2、Drugs@FDA）放 `Clients/`，provider 文件只留适配器；第二个 provider 要用某服务时，先把客户端从第一个 provider 里搬到 `Clients/`，不 import 那个 provider。同一类别的共享契约（`Types.ts`、`CascadeSearch.ts`、`QueryBuilder.ts`、FullText 的 selector）不算。
- **跨类别的能力由注册表传入**（PMDA 读审评 PDF：`readPmda(id, extractPdf, signal)`），不 import 另一类别的 provider。
- **provider 的全部描述在它的 schema 上**（`src/Types/ProviderSettings.ts`，前端经 `@/Types` 共用，所以不放本目录）。核心代码经 `Lib/ProviderRouting/ProviderFields.ts` 读取，不按名字分支：
  - 每个字段都有 `.default()`：默认值只写这一处，前端新建条目是 `schema.parse({ provider })`
  - 字段 `.meta({ secret: true })`：凭证，应用预设时保留
  - 字段 `.meta({ required: true })`：为空时 provider 停用并 warn
  - 对象 `.meta({ title })`：设置页显示名（要走 i18n 时加 `titleKey`）
  - PDF 来源对象 `.meta({ publishers: [...] })`：只服务这些出版社的 DOI（id 同 `resources/doi-prefixes.json`，启动时校验）；不写 = 任何 DOI
- 核心里留下的名字特判只有 `browser_extension`（`DownloadStep`、`BrowserConnector/Imports`，原因见计划 §6.4）和 LLM / Embedding / Reranker 三个按类型穷举的 factory。新加的代码不再加这类分支；消费方要某个服务独有的功能时，经 `searchProviderConfig(name)` 或客户端取配置，不自己 `find`。

## 加一个 provider：碰 3 处

1. **`<类别>/<名字>.ts`**：实现该类别的适配器接口（`Search/Types.ts` 的 `SearchAdapter`、`PdfSource/Types.ts` 的 `PdfSourceAdapter`、`OCR/Types.ts` 的 `OcrAdapter`、`Download/Types.ts`），导出 `adapter`。
2. **`src/Types/ProviderSettings.ts`**：写它的 schema（`provider: z.literal(...)`、`enabled`、字段默认值与 meta），加进该类别的 `discriminatedUnion`。
3. **`Lib/ProviderRouting/ProviderRegistry.ts`**：import 一行，在对应的 `register*Providers()` 里注册一行。泛型参数会检查适配器的配置类型与名字对得上。

不用改：设置合并、密钥保留、缺凭证停用、前端新建默认值与下拉选项、快搜的领域白名单（`DomainProviderMatrix.ts` 从 union 读全部搜索源，只有要按领域关掉它时才在 `DOMAIN_WEIGHTS` 写权重）、MCP 与 DR 工具 `sources` 参数的可选值（`Types/MCP.ts` 的 `searchSourceSchema` 同样从 union 读）。

**视情况再碰：**
- 默认就要启用：`Lib/DefaultSettings.ts` 的对应列表加一条。
- 带了设置页还没有输入框的新字段：`frontend/src/Pages/Settings/SectionsSources.tsx` 按 `"字段" in provider` 加输入框，加 `frontend/src/Lib/I18n/` 中英文案（键一致）。按 schema 自动渲染字段没有做。
- 搜索源的摘要比别家可信（Search 类）：在 `Services/Online/SearchDispatch.ts` 的 `ABSTRACT_SOURCE_ORDER` 里排进去，并在注释里写依据；不写就排在最后，合并重复论文时只在没有别家摘要时用它的。
- 还能给参考文献 / 共引路径用（Search 类）：再导出 `referenceAdapter`，`referenceProviderSchema` 的 enum 与 `DEFAULT_REFERENCE_PROVIDERS` 加上，注册表 `referenceRegistry.set` 一行。
- FullText 的出版商 API（像 `elsevier_api`、`springer_api`）：除上面 3 处，还要在 `FullText/ApiExtractor.ts` 的 `switch` 加分支、在 `FullText/PublisherStrategies.ts` 给对应域名加 `providerType` 条目。这一类还没有收成适配器，是已知的例外：有全文 API 的出版社基本只有这两家，`switch` 穷举、漏写编译就报错。真要加第三个时再改成适配器（接口 `extract(config, doi, signal)`、接口地址进适配器、schema 上 `.meta({ publishers })` 代替按域名的 `providerType` 条目），并对照验证路由变化：按出版社路由后 BMC（10.1186 归 springer）会先走 Springer API。
- 需要的外部服务已有客户端：用 `Clients/` 里的；没有且只有它用：先写在 provider 文件里，第二个用户出现时再搬。

## 写适配器时

- 外部 API 一律 `withRetry` 指数退避，`shouldRetry` 排除 `AbortError`；`signal` 一路传到 `http.fetch`。
- 预期失败（没找到、限流耗尽、凭证被拒）返回空结果或 `Result.fail` 并 warn 原因，不 `catch { return [] }` 吞掉；参数非法、契约违反直接 throw。
- 外部响应用 Zod 或 `fast-xml-parser` 解析，normalize 成 `NormalizedPaper` 时能拿的字段全收（optional），不手写正则解析结构化数据。
- 并发与超时的默认值要有实测支撑，写在 schema 默认值旁的注释里。

## 验证

1. `yarn typecheck`、相关文件 eslint、`yarn build`，重启 `dist/citemine.js`。
2. 设置页：从下拉框加上它，默认值与名字正确；填凭证、保存、重开，凭证还在；必填项留空时它被停用。
3. 真跑一次走到它的路径（Search：在线快搜，看 trace 里它的返回数；PdfSource / FullText：对几个它该命中和不该命中的 DOI 直跑级联，看胜出来源与 `provider_skip`）。
4. 能经 MCP 触达的（搜索源会进 `search_papers` 的 `sources`）：按根目录 `CLAUDE.md`「验证策略」做一次 MCP 黑盒。
