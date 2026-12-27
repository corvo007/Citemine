# Providers：提供方扩展规范

本目录专属规范在读取 `src/Providers/` 下文件时自动加载；跨目录规范见仓库根目录 `CLAUDE.md`，领域数据库专项规范见 `Domain/CLAUDE.md`。

## 自包含与运行时插件约束

- **提供方之间禁止互相导入**：外部服务客户端（Europe PMC、Crossref、OpenAlex、Semantic Scholar、Drugs@FDA）统一置于 `Clients/`，提供方文件仅保留适配逻辑；当第二个提供方需要复用同一外部服务时，应先将客户端提取至 `Clients/`，不得直接导入原提供方。同类别的共享契约（`Types.ts`、FullText 选择器）不受此限。
- **跨类别能力经由注册表注入**：如 PMDA 解析审评 PDF 时通过 `readPmda(id, extractPdf, signal)` 传入抽取能力，不得直接导入另一类别的提供方。
- **提供方元数据集中声明于模式定义**：内置配置模式位于 `src/Types/ProviderSettings.ts`，运行时插件通过 `@citemine/plugin-sdk` 注册模式。核心逻辑经 `Lib/ProviderRouting/ProviderFields.ts` 统一读取，不按名称硬编码分支：
  - 每个字段均须声明 `.default()`：默认值仅写于此，前端根据 `ProviderCatalog` 动态渲染表单（`ProviderSchemaFields.tsx`）并填充新建条目；
  - `.meta({ secret: true })`：标识敏感凭证，应用预设时自动保留，并在日志与遥测中自动脱敏；
  - `.meta({ required: true })`：为空时停用该提供方并记录告警；
  - `.meta({ title, titleKey })`：设置页展示名称（需国际化时补充 `titleKey`，字段标签可用 `.meta({ label, labelKey })`）；
  - 搜索源对象 `.meta({ abstractRank })`：跨源去重时的摘要优先序（数值越小可信度越高，未声明默认排末位）；
  - PDF 来源对象 `.meta({ publishers: [...] })`：限定所服务的出版社 DOI 前缀（标识符对齐 `resources/doi-prefixes.json`，加载时校验）；缺省表示服务全部 DOI。
- 核心代码中仅保留 `browser_extension` 以及 LLM / Embedding / Reranker 三个按类型穷举的工厂分支，新增代码不再引入按名称特判。

## 新增提供方：内置与运行时插件两条路径

### 路径 A：运行时零重启插件（`<installDir>/plugins/<id>/` 或 `.zip` 导入）

无需修改核心仓库或重新发版，支持 7 类数据与抽取提供方（`Search`、`References`、`PdfSource`、`Download`、`FullText`、`在线 Ocr`、`Domain` 领域数据库）：

1. 编写 `manifest.json`（`apiVersion: "1.0"`，`id` 与目录名一致且全小写）与单文件 CJS 产物 `main.cjs`。
2. 导出 `activate(ctx)`，通过 `require("@citemine/plugin-sdk")` 与 `ctx.registerSearch` / `registerReference` / `registerPdfSource` / `registerDownload` / `registerFullText` / `registerOcr` / `registerDomainDatabase` 注册；网络请求统一经 `ctx.http` 或 `ctx.createHttpSession` 发起以继承全局代理、自定义 CA 与插件生命周期 `AbortSignal`。
3. 在设置页「插件」分区导入 `.zip` 或点击「手动刷新」即可免重启生效。

### 路径 B：内置提供方（三处必要修改）

1. **`<类别>/<名称>.ts`**：实现对应类别的适配器接口（`Search/Types.ts` 的 `SearchAdapter`、`PdfSource/Types.ts` 的 `PdfSourceAdapter`、`FullText/Types.ts` 的 `FullTextAdapter`、`OCR/Types.ts` 的 `OcrAdapter`、`Download/Types.ts`），并导出适配器。
2. **`src/Types/ProviderSettings.ts`**：定义其校验模式（含 `provider: z.literal(...)`、`enabled`、字段默认值及元数据），并加入对应类别的 `BUILTIN_*_SCHEMAS`。
3. **`Lib/ProviderRouting/ProviderRegistry.ts`**：导入并在对应的 `register*Providers()` 中注册，由泛型参数在编译期校验配置类型与名称一致性。

以下环节由动态注册表与 `ProviderCatalog` 自动推导，无需手动修改：设置合并、密钥保留、未加载插件墓碑行保护、缺凭证自动停用、前端动态表单与下拉选项、快搜领域白名单（`DomainProviderMatrix.ts`）、全文出版商域名/DOI 策略匹配（`FullTextAdapter.rules`），以及 MCP 与 DR 工具的可选源。

## 适配器实现规范

- 外部 API 调用一律经 `withRetry` 实施指数退避，并通过 `shouldRetry` 排除 `AbortError`；`signal` 须全程透传至网络层。
- 预期失败（未命中、限流耗尽、凭证被拒）须返回空结果或 `Result.fail` 并记录告警原因，禁止以 `catch { return [] }` 静默吞错；参数非法或契约违背直接抛出异常。
- 外部响应须经 Zod 或 `fast-xml-parser` 解析，归一化为 `NormalizedPaper` 时完整保留可用字段（以可选字段承接），禁止手写正则解析结构化数据。
- 并发数与超时默认值须具备实测依据，并在模式默认值旁注释说明。

## 验证清单

1. 执行 `yarn typecheck`、`yarn lint`、`yarn test:frontend` 及 `yarn build`。
2. 设置页核验：通过下拉菜单新增条目，确认默认值与名称无误；填写凭证保存并重载后确认凭证保留；清空必填项后确认该提供方被自动停用。
3. 端到端链路实测：Search 类执行在线快搜并核查追踪日志返回数；PdfSource / FullText 类对预期命中与不命中的 DOI 样本运行级联，核对胜出来源与 `provider_skip` 记录。
