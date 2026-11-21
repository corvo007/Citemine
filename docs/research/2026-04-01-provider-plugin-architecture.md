# Provider 插件化架构调研

> 2026-04-01 | 调研完成；11-21 用户决定不做插件化（`docs/plans/abandoned.md`），本文第 1、2、4 步并入 `docs/plans/2026-11-21-self-contained-providers.md`，loader 不做

## 背景

当前 `ProviderRegistry.ts`（394 行）静态 import 全部 21 个 provider，启动时一次性注册。这在单仓库阶段可用，但阻碍三仓库拆分（core / providers-pro / cloud）——添加商业 provider 需要修改 core 的注册表和 Settings 类型。

## 竞品分析

| 项目 | 模式 | 发现机制 | 接口约定 |
|------|------|---------|---------|
| **Medusa.js** | Config-driven resolve | `medusa-config.ts` 列出 `{ resolve: "@medusajs/xxx" }` | `Module("name", { service })` |
| **Vite/Rollup** | Factory function | `vite.config.ts` 显式列出 | `() => { name, hooks... }` |
| **Strapi** | Provider + naming convention | `@strapi/provider-upload-aws-s3` | `init(options) => { methods }` |
| **Payload CMS** | Self-describing export | config 列出 | `{ name, hooks, admin }` |
| **ESLint flat config** | Config-driven import | `eslint.config.ts` | `{ rules, plugins }` |

**共识：** 成熟项目全部从目录扫描转向了 config-driven resolve。原因：glob 在 Windows 不稳定、隐式排序、无法传 per-provider config。

## 推荐方案：Factory + Typed Contract + Config Resolve

组合 Rollup 的 factory 模式和 Medusa 的 resolve 加载机制。

### 1. Core 导出 Provider 接口定义

```ts
// src/Types/Provider.ts
export interface SearchProviderDefinition {
  name: string;
  configSchema: z.ZodType<unknown>;
  create: (config: unknown) => SearchProviderFactory;
}

export interface OcrProviderDefinition {
  name: string;
  configSchema: z.ZodType<unknown>;
  create: (config: unknown) => OcrProviderFactory;
}
// ... 同理其他 4 个类别
```

### 2. 每个 Provider 导出标准定义

```ts
// src/Providers/PdfSource/SciHub.ts (或 providers-pro/src/scihub/index.ts)
import type { PdfSourceProviderDefinition } from "@citemine/core";

export default {
  name: "scihub",
  configSchema: z.object({ mirror: z.string().url() }),
  create: (config) => (doi) => getScihubPdfUrl(doi, config.mirror),
} satisfies PdfSourceProviderDefinition;
```

### 3. Config 列出 provider 的 resolve 路径

```jsonc
// presets/providers.json 扩展
{
  "pdfSources": [
    { "resolve": "@/Providers/PdfSource/SciHub", "enabled": true, "config": { "mirror": "..." } },
    { "resolve": "@citemine/providers-pro/wiley-tdm", "enabled": true, "config": { "token": "..." } }
  ]
}
```

### 4. Startup loader 替换 registerAllProviders()

```ts
async function loadProviders(config: ProviderConfig): Promise<void> {
  for (const entry of config.pdfSources) {
    if (!entry.enabled) continue;
    const mod = await import(entry.resolve);
    const def: PdfSourceProviderDefinition = mod.default;
    def.configSchema.parse(entry.config);
    registerPdfSource(def.name, def.create(entry.config));
  }
  // 同理 search、ocr、download、fulltext
}
```

## 为什么不选其他方案

| 方案 | 否决原因 |
|------|---------|
| **目录扫描（glob）** | Windows 不稳定，隐式排序，无法传 per-provider config。Gatsby/早期 Strapi 都弃用了 |
| **Side-effect 自注册** | 隐式依赖，无法控制加载顺序和传 config，无法 tree-shake |
| **全动态 Zod union** | 丢失编译期 exhaustiveness 检查，违反 CLAUDE.md "Zod 是唯一类型来源" 原则 |

## 迁移路径

1. **定义接口**（`Types/Provider.ts`）— 包装现有 factory type + `name` + `configSchema`
2. **逐类别转换** — 从 PdfSource 开始（只有 3 个，最简单），每个 provider 文件加 `export default` 定义
3. **加 resolve loader** — 新 `loadProviders()` 函数，保留 `registerAllProviders()` 作为 fallback
4. **Schema 迁移** — 每个 provider 的 Zod schema 从 `Settings.ts` 搬到 provider 文件内
5. **仓库拆分** — `providers-pro` 依赖 `@citemine/core` 的接口类型，core config 用 npm 包名引用

## 工作量估算

| 步骤 | 预估 |
|------|------|
| 接口定义 | 0.5 天 |
| PdfSource 转换（3 个 provider，验证模式） | 0.5 天 |
| Search 转换（10 个 provider，最大批） | 1-1.5 天 |
| OCR + Download + FullText 转换 | 1 天 |
| Loader + config schema 迁移 | 1 天 |
| **总计** | **4-5 天** |

## 与三仓库架构的关系

- `citemine/citemine`（公开）：core + 接口定义 + 基础 provider（OpenAlex/CrossRef/PubMed/ArXiv）
- `citemine/providers-pro`（私有）：商业 provider（Elsevier insttoken、反爬策略等），每个导出标准 `ProviderDefinition`
- `citemine/citemine-cloud`（私有）：Auth + 计费，不涉及 provider 层

Core 的 `presets/providers.json` 只包含基础 provider 的 resolve 路径。Pro 安装后，用户在 settings 中添加 `{ resolve: "@citemine/provider-elsevier", config: {...} }`。
