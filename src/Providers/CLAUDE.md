# Providers：提供方扩展规范

本目录专属规范在读取 `src/Providers/` 下文件时自动加载；跨目录规范见仓库根目录 `CLAUDE.md`，领域数据库专项规范见 `Domain/CLAUDE.md`。自包含架构设计与验收记录见 `docs/plans/2026-11-21-self-contained-providers.md`（§6）。

## 自包含约束

- **提供方之间禁止互相导入**：外部服务客户端（Europe PMC、Crossref、OpenAlex、Semantic Scholar、Drugs@FDA）统一置于 `Clients/`，提供方文件仅保留适配逻辑；当第二个提供方需要复用同一外部服务时，应先将客户端提取至 `Clients/`，不得直接导入原提供方。同类别的共享契约（`Types.ts`、`CascadeSearch.ts`、`QueryBuilder.ts`、FullText 选择器）不受此限。
- **跨类别能力经由注册表注入**：如 PMDA 解析审评 PDF 时通过 `readPmda(id, extractPdf, signal)` 传入抽取能力，不得直接导入另一类别的提供方。
- **提供方元数据集中声明于模式定义**：所有配置模式位于 `src/Types/ProviderSettings.ts`（前端经 `@/Types` 共用，故不置于本目录）。核心逻辑经 `Lib/ProviderRouting/ProviderFields.ts` 统一读取，不按名称硬编码分支：
  - 每个字段均须声明 `.default()`：默认值仅写于此，前端新建条目调用 `schema.parse({ provider })`；
  - `.meta({ secret: true })`：标识敏感凭证，应用预设时自动保留；
  - `.meta({ required: true })`：为空时停用该提供方并记录告警；
  - `.meta({ title })`：设置页展示名称（需国际化时补充 `titleKey`）；
  - PDF 来源对象 `.meta({ publishers: [...] })`：限定所服务的出版社 DOI 前缀（标识符对齐 `resources/doi-prefixes.json`，启动时校验）；缺省表示服务全部 DOI。
- 核心代码中仅保留 `browser_extension`（见计划 §6.4）以及 LLM / Embedding / Reranker 三个按类型穷举的工厂分支，新增代码不再引入按名称特判；消费方获取特定服务配置须经由 `searchProviderConfig(name)` 或对应客户端，不自行遍历查找。

## 新增提供方：三处必要修改

1. **`<类别>/<名称>.ts`**：实现对应类别的适配器接口（`Search/Types.ts` 的 `SearchAdapter`、`PdfSource/Types.ts` 的 `PdfSourceAdapter`、`OCR/Types.ts` 的 `OcrAdapter`、`Download/Types.ts`），并导出 `adapter`。
2. **`src/Types/ProviderSettings.ts`**：定义其校验模式（含 `provider: z.literal(...)`、`enabled`、字段默认值及元数据），并加入对应类别的 `discriminatedUnion`。
3. **`Lib/ProviderRouting/ProviderRegistry.ts`**：导入并在对应的 `register*Providers()` 中注册，由泛型参数在编译期校验配置类型与名称一致性。

以下环节由联合类型自动推导，无需手动修改：设置合并、密钥保留、缺凭证自动停用、前端新建默认值与下拉选项、快搜领域白名单（`DomainProviderMatrix.ts` 自动读取全部搜索源，仅需按领域屏蔽时才在 `DOMAIN_WEIGHTS` 配置权重），以及 MCP 与 DR 工具 `sources` 参数的可选值（`Types/MCP.ts` 中的 `searchSourceSchema`）。

**按需补充项**：
- 需默认启用：在 `Lib/DefaultSettings.ts` 对应列表中追加条目。
- 引入设置页尚无输入框的新字段：在 `frontend/src/Pages/Settings/SectionsSources.tsx` 中按 `"字段" in provider` 补充控件，并同步维护 `frontend/src/Lib/I18n/` 的中英文键值。
- 搜索源摘要质量优于其他来源（Search 类）：将其排入 `Services/Online/SearchDispatch.ts` 的 `ABSTRACT_SOURCE_ORDER` 并注释依据；未列入时默认居末位，仅在其余来源缺失摘要时采用。
- 支持参考文献或共引路径（Search 类）：额外导出 `referenceAdapter`，补充 `referenceProviderSchema` 枚举、`DEFAULT_REFERENCE_PROVIDERS` 及 `referenceRegistry.set` 注册项。
- 全文出版商 API（如 `elsevier_api`、`springer_api`）：除上述三处外，还须在 `FullText/ApiExtractor.ts` 的穷举 `switch` 与 `FullText/PublisherStrategies.ts` 的域名策略表中补充条目（目前仅两家出版商提供此类接口，若新增第三家则统一重构为标准适配器，重构时须核对 BMC `10.1186` 归属 Springer 的路由变化）。
- 复用外部服务客户端：`Clients/` 中已有客户端则直接调用；尚无客户端且仅单一提供方使用时可先内联，待出现第二个调用方时再行提取。

## 适配器实现规范

- 外部 API 调用一律经 `withRetry` 实施指数退避，并通过 `shouldRetry` 排除 `AbortError`；`signal` 须全程透传至 `http.fetch`。
- 预期失败（未命中、限流耗尽、凭证被拒）须返回空结果或 `Result.fail` 并记录告警原因，禁止以 `catch { return [] }` 静默吞错；参数非法或契约违背直接抛出异常。
- 外部响应须经 Zod 或 `fast-xml-parser` 解析，归一化为 `NormalizedPaper` 时完整保留可用字段（以可选字段承接），禁止手写正则解析结构化数据。
- 并发数与超时默认值须具备实测依据，并在模式默认值旁注释说明。

## 验证清单

1. 执行 `yarn typecheck`、对应文件 ESLint 检查及 `yarn build`，随后重启 `dist/citemine.js`。
2. 设置页核验：通过下拉菜单新增条目，确认默认值与名称无误；填写凭证保存并重载后确认凭证保留；清空必填项后确认该提供方被自动停用。
3. 端到端链路实测：Search 类执行在线快搜并核查追踪日志返回数；PdfSource / FullText 类对预期命中与不命中的 DOI 样本运行级联，核对胜出来源与 `provider_skip` 记录。
4. 若经由 MCP 暴露（如搜索源进入 `search_papers` 的 `sources` 枚举），按根目录 `CLAUDE.md`「验证策略」完成一次 MCP 黑盒测试。
