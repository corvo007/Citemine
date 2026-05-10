# @citemine/docext 包提取设计文档

> 日期：2026-05-10
> 状态：设计完成，待实施
> 前置依赖：无（可独立于前端开发进行）

## 1. 问题定义

将 `native/` 目录下的 C++ addon 从主仓库解耦，发布为独立 npm 包 `@citemine/docext`，使主项目和外部用户通过 `yarn add @citemine/docext` 消费预编译二进制，无需本地 C++ 编译环境（VS Build Tools + Vulkan SDK + cmake）。

**成功标准**：
- 消费者 `yarn add @citemine/docext` 后 `import { init, detectLayout } from "@citemine/docext"` 即可使用
- 消费者机器上不需要任何 C++ 编译工具链
- 主项目 `NativeAddonManager.ts` 可以删除
- 开发者在 monorepo 内改 C++ 后 `yarn build:native` 即刻生效

## 2. 调研发现

### 2.1 Prebuild 工具生态

现有 prebuild 工具都不直接适配我们的场景（cmake-js + 大文件 + 多平台）：

| 工具 | cmake-js 兼容 | 机制 | 状态 |
|------|-------------|------|------|
| prebuildify | 否（Issue #49 开 6 年未解决） | 打包进 npm tarball | 低活跃 |
| prebuild-install | 是 | GitHub Releases 下载 | **已废弃** |
| node-pre-gyp | 否 | S3/GitHub 下载 | 活跃但不兼容 |
| @napi-rs/cli | 否（Rust only） | per-platform npm 包 | 非常活跃 |

**结论**：无现成工具。手写 CI workflow + JS loader（esbuild 自己也是这么做的）。约 100 行 YAML + 50 行 JS。

### 2.2 大文件分发策略

评估了四种策略，选定混合方案：

| 资产 | 大小 | 平台相关 | 分发策略 |
|------|------|---------|---------|
| `.node` 文件 | ~50MB | 是 | npm per-platform 包 |
| ORT DLL + DirectML DLL | ~35MB | 是（仅 Windows） | npm per-platform 包 |
| ORT dylib/so | ~20MB | 是 | npm per-platform 包 |
| 模型文件（PPV3 + TATR） | ~181MB | **否** | **留主程序** |

模型留主程序的理由：(1) 平台无关，放进每个 platform 包 = 4 份冗余（724MB）；(2) 模型版本更新节奏与 addon 不同；(3) 只用 MuPDF PDF 提取的用户不需要模型。

### 2.3 同类项目分发模式

行业已收敛到 **per-platform optionalDependencies** 模式：

| 项目 | 模式 | 包大小/平台 | DLL 处理 |
|------|------|-----------|---------|
| sharp v0.33+ | `@img/sharp-*` per-platform | ~20MB | DLL 与 .node 同目录 |
| lancedb | `@lancedb/*` via napi-rs | 143MB | 无额外 DLL |
| esbuild | `@esbuild/*` 28 个包 | ~11MB | 无额外 DLL |
| onnxruntime-node | 单包全平台 | 254MB 总 | DLL 在子目录 |

**sharp 的 DLL 模式最接近我们**：`.node` + companion DLLs 放同一 npm 包同一目录，`dlopen` 自动发现。

### 2.4 当前耦合分析

耦合点干净——`NativeAddonManager.ts` 是唯一入口：

| 消费者 | 耦合内容 |
|--------|---------|
| `LocalExtractor.ts` | 7 个 addon 函数 + `initNativeModels()` |
| `Daemon.ts` | `disposeNativeModels()` |

核心解耦动作：3 个 `resolve*()` 函数从 `process.cwd()` 锚定改为包自身目录锚定。`index.d.ts` 有漂移（`initLayout` 缺 `useGpu?` 参数），在新包中通过封装 init 消除。

## 3. 设计讨论过程

### 3.1 模型文件分发

**选项**：(A) 模型随 addon per-platform 包分发，每包 ~266MB；(B) 模型独立下载（首次运行或 CLI 命令）；(C) 模型留主程序。

用户选择 C："模型文件 181MB 不能进 npm 放在主程序里面分发好了"。

**结论**：模型留主程序 `models/` 目录。addon 包的 `init()` 接受 `modelDir` 参数，由调用者传入模型路径。这也是当前 C++ API 的设计——`initLayout(modelPath, ortDllPath)` 和 `initTatr(paramPath, binPath)` 都是调用者传路径。

### 3.2 消费者 API 层级

**选项**：(A) 包只导出原始 C++ 函数，主项目保留 NativeAddonManager 做生命周期管理；(B) 包封装生命周期（init/dispose），消费者直接用。

初始建议 A（"包是纯 binding，不做生命周期判断"，引用教训 #1），用户指出 B 更好。反思后认同：init 顺序（TATR→PPV3）、GPU 检测、ORT DLL 定位都是 addon 内部实现细节，是确定性的内部编排而非运行时判断。调用者不该知道也不该关心这些。

**结论**：方案 B。`init({ modelDir, forceCpu? })` / `dispose()` 封装在包内。主项目删除 `NativeAddonManager.ts`。

### 3.3 包命名

用户否定 `@citemine/native`："不能清楚的反映功能"。

候选：`@citemine/docext`（document extraction）/ `@citemine/doc-engine` / `@citemine/pdf-engine` / `@citemine/doc-vision`。

**结论**：`@citemine/docext`。Per-platform 子包 `@citemine/docext-win32-x64` 等。

### 3.4 仓库组织

**选项**：(A) 独立 repo；(B) monorepo workspace。

考虑到单人开发、addon 变动频率低（上次大改 05-07）、跨仓库联调成本高，用户选择 B。

**结论**：monorepo `packages/docext/`，后续稳定后可拆独立 repo。

## 4. 设计方案

### 4.1 目录结构

```
paper-qa-ui/
├── package.json                    ← 增加 "workspaces": ["packages/*"]
├── packages/
│   └── docext/
│       ├── package.json            ← @citemine/docext（主包：JS loader + 类型）
│       ├── tsconfig.json
│       ├── src/
│       │   ├── index.ts            ← 公共 API：init/dispose + re-export addon 函数
│       │   ├── loader.ts           ← 平台检测 + .node 加载逻辑
│       │   └── types.ts            ← 所有 interface 导出（从 index.d.ts 演化）
│       ├── native/                 ← C++ 源码（从根 native/ 移入）
│       │   ├── CMakeLists.txt
│       │   ├── src/
│       │   │   ├── addon.cpp
│       │   │   ├── stb_image.h
│       │   │   ├── stb_image_write.h
│       │   │   └── stb_impl.cpp
│       │   ├── lib/                ← gitignored，setup 脚本填充
│       │   └── build/              ← gitignored，cmake-js 输出
│       └── scripts/
│           └── setup-deps.mjs      ← 从根 scripts/setup-native-deps.mjs 移入
├── models/                         ← 不动，主程序管理
├── src/
│   ├── Providers/OCR/
│   │   ├── LocalExtractor.ts       ← import 改为 @citemine/docext
│   │   └── NativeAddonManager.ts   ← 删除
│   └── Lib/
│       └── Daemon.ts               ← import 改为 @citemine/docext
└── ...
```

### 4.2 Per-Platform 包结构

CI 构建后发布。每个平台包只含二进制，无 JS 代码：

```
@citemine/docext-win32-x64/           @citemine/docext-darwin-arm64/
├── package.json                      ├── package.json
├── docext.node        (~50MB)        ├── docext.node
├── onnxruntime.dll    (~30MB)        └── libonnxruntime.dylib  (~20MB)
└── DirectML.dll       (~5MB)

@citemine/docext-linux-x64/           @citemine/docext-darwin-x64/
├── package.json                      ├── package.json
├── docext.node                       ├── docext.node
└── libonnxruntime.so                 └── libonnxruntime.dylib
```

平台包 `package.json` 示例：

```json
{
  "name": "@citemine/docext-win32-x64",
  "version": "0.1.0",
  "os": ["win32"],
  "cpu": ["x64"],
  "main": "docext.node",
  "files": ["docext.node", "onnxruntime.dll", "DirectML.dll"]
}
```

### 4.3 主包 `@citemine/docext` package.json

```json
{
  "name": "@citemine/docext",
  "version": "0.1.0",
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "exports": {
    ".": {
      "import": "./dist/index.js",
      "types": "./dist/index.d.ts"
    }
  },
  "optionalDependencies": {
    "@citemine/docext-win32-x64": "0.1.0",
    "@citemine/docext-darwin-arm64": "0.1.0",
    "@citemine/docext-darwin-x64": "0.1.0",
    "@citemine/docext-linux-x64": "0.1.0"
  },
  "devDependencies": {
    "cmake-js": "^8.0.0",
    "node-addon-api": "^8.7.0"
  },
  "scripts": {
    "setup": "node scripts/setup-deps.mjs",
    "build:native": "cmake-js build -d native -O native/build",
    "build": "tsc"
  }
}
```

### 4.4 公共 API 设计

```typescript
// packages/docext/src/index.ts

export interface InitOptions {
  /** 模型文件目录，包含 pp_doclayoutv3.onnx 和 tatr-structure/ */
  modelDir: string;
  /** 强制 CPU 模式，禁用 DML/Vulkan GPU 加速。默认 false */
  forceCpu?: boolean;
}

// ── 生命周期 ──
export async function init(options: InitOptions): Promise<void>;
export function dispose(): void;
export function getGpuInfo(): GpuInfo;

// ── PDF 操作（MuPDF，同步） ──
export function getPageCount(pdfPath: string): number;
export function extractPage(pdfPath: string, pageNum: number, zoom: number): NativePageData;
export function extractImages(
  pdfPath: string, pageNum: number, outDir: string, prefix: string,
  minDim: number, jpegQuality?: number,
): Array<{ filePath: string; width: number; height: number; bbox: NativeBBox }>;

// ── 布局检测（PPV3 ORT+DML，异步） ──
export function detectLayout(
  rgbBuffer: Buffer, width: number, height: number, threshold: number,
): Promise<NativeDetection[]>;

// ── 表格结构（TATR NCNN+Vulkan，异步） ──
export function detectTableFromPage(
  rgbBuffer: Buffer, pageW: number, pageH: number,
  x1: number, y1: number, x2: number, y2: number,
): Promise<TableStructureResult>;

// ── 图片操作（STB，同步） ──
export function cropAndSavePng(
  rgbBuffer: Buffer, pageW: number, pageH: number,
  x1: number, y1: number, x2: number, y2: number, filePath: string,
): boolean;
export function cropRotateRgb(
  rgbBuffer: Buffer, pageW: number, pageH: number,
  x1: number, y1: number, x2: number, y2: number, rotateCW: number,
): DecodedImage;

// ── 类型导出 ──
export type {
  NativeDetection, NativeBBox, TableStructureResult,
  DecodedImage, GpuInfo, NativePageData,
  NativeTextLine, NativeBlock, NativeBlockLine,
};
```

### 4.5 Loader 实现

```typescript
// packages/docext/src/loader.ts
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

export function loadAddon(): NativeAddon {
  // 1. Dev mode: 本地 cmake-js 构建产物
  const devCandidates = [
    join(__dirname, "..", "native", "build", "Release", "docext.node"),
    join(__dirname, "..", "native", "build", "docext.node"),
  ];
  for (const p of devCandidates) {
    if (existsSync(p)) return nodeRequire(p) as NativeAddon;
  }

  // 2. Production: per-platform npm 包
  const platform = process.platform;
  const arch = process.arch;
  const pkg = `@citemine/docext-${platform}-${arch}`;
  try {
    return nodeRequire(pkg) as NativeAddon;
  } catch (e) {
    throw new Error(
      `@citemine/docext: unsupported platform ${platform}-${arch}. ` +
      `Install the platform package: npm install ${pkg}`,
    );
  }
}

export function resolveOrtDllPath(): string {
  const ext = process.platform === "darwin" ? "dylib"
    : process.platform === "win32" ? "dll" : "so";
  const prefix = process.platform === "win32" ? "" : "lib";
  const filename = `${prefix}onnxruntime.${ext}`;

  // 1. Dev mode: native/lib/ 下
  const devPath = join(__dirname, "..", "native", "lib", "onnxruntime", "lib", filename);
  if (existsSync(devPath)) return devPath;

  // 2. Production: per-platform 包内（与 .node 同目录）
  const platform = process.platform;
  const arch = process.arch;
  const pkg = `@citemine/docext-${platform}-${arch}`;
  try {
    const pkgMain = nodeRequire.resolve(pkg);
    return join(dirname(pkgMain), filename);
  } catch {
    throw new Error(`@citemine/docext: cannot resolve ORT library path for ${platform}-${arch}`);
  }
}
```

### 4.6 Init 实现

```typescript
// packages/docext/src/index.ts（核心部分）
import { join } from "node:path";
import { loadAddon, resolveOrtDllPath } from "./loader";

let addon: NativeAddon | null = null;
let initPromise: Promise<void> | null = null;

export async function init(options: InitOptions): Promise<void> {
  if (initPromise != null) return initPromise;

  const p = (async () => {
    addon = loadAddon();

    const { modelDir, forceCpu = false } = options;
    const gpuInfo = addon.getGpuInfo();
    const useVulkan = !forceCpu && gpuInfo.vulkanGpuCount > 0;

    // TATR 先于 PPV3（TATR 触发 Vulkan instance 创建）
    addon.initTatr(
      join(modelDir, "tatr-structure", "model_merged.ncnn.param"),
      join(modelDir, "tatr-structure", "model_merged.ncnn.bin"),
      useVulkan,
    );

    addon.initLayout(
      join(modelDir, "pp_doclayoutv3.onnx"),
      resolveOrtDllPath(),
      !forceCpu,
    );
  })();

  initPromise = p;
  p.catch(() => {
    addon = null;
    initPromise = null;
  });
  return p;
}

export function dispose(): void {
  if (addon != null) {
    addon.dispose();
    addon = null;
    initPromise = null;
  }
}

// 每个导出函数检查 addon != null，与当前 NativeAddonManager 相同
export function getPageCount(pdfPath: string): number {
  if (addon == null) throw new Error("@citemine/docext not initialized. Call init() first.");
  return addon.getPageCount(pdfPath);
}
// ... 其余函数同理
```

### 4.7 主项目迁移变更

**删除：**
- `src/Providers/OCR/NativeAddonManager.ts`
- `native/`（整个目录移入 `packages/docext/native/`）
- `scripts/setup-native-deps.mjs`（移入 `packages/docext/scripts/`）
- `package.json` 中 `cmake-js`、`node-addon-api` devDependencies

**修改：**

`src/Providers/OCR/LocalExtractor.ts`：
```typescript
// Before
import {
  initNativeModels, detectLayout, detectTableFromPage,
  cropRotateRgb, extractImages, getPageCount, extractPage,
} from "./NativeAddonManager";
// ...
await initNativeModels();

// After
import {
  init, detectLayout, detectTableFromPage,
  cropRotateRgb, extractImages, getPageCount, extractPage,
} from "@citemine/docext";
// ...
await init({ modelDir: resolveModelDir() });
```

`resolveModelDir()` 从 NativeAddonManager 移入 LocalExtractor（7 行，唯一消费者）：
```typescript
function resolveModelDir(): string {
  if (process.env["CITEMINE_MODELS_DIR"] != null) return process.env["CITEMINE_MODELS_DIR"];
  const devPath = join(process.cwd(), "models");
  if (existsSync(devPath)) return devPath;
  const resourcePath = join(process.cwd(), "resources", "models");
  if (existsSync(resourcePath)) return resourcePath;
  return devPath;
}
```

`src/Lib/Daemon.ts`：
```typescript
// Before
import { disposeNativeModels } from "@/Providers/OCR/NativeAddonManager";
await Promise.allSettled([closeBrowser(), disposeNativeModels()]);

// After
import { dispose as disposeDocext } from "@citemine/docext";
await Promise.allSettled([closeBrowser(), disposeDocext()]);
```

`package.json`：
```json
{
  "workspaces": ["packages/*"],
  "dependencies": {
    "@citemine/docext": "workspace:*"
  }
}
```

### 4.8 Workspace 配置

根 `package.json` 增加 `workspaces`。`packages/docext/` 内的 `tsconfig.json` 独立编译（`outDir: dist/`），主项目通过 workspace link 消费。

开发流程：
1. `cd packages/docext && yarn setup` — 下载 C++ 依赖
2. `cd packages/docext && yarn build:native` — cmake-js 编译
3. 主项目 `import from "@citemine/docext"` — yarn workspace 自动 link，loader 找到 dev 构建产物

发布流程（CI）：
1. GitHub Actions matrix 构建 4 平台的 `.node`
2. 各平台 `.node` + companion DLLs 打包为 `@citemine/docext-{platform}-{arch}`
3. 主包 `@citemine/docext`（纯 JS + 类型）单独发布
4. 5 个包原子发布（npm publish + GitHub Release）

### 4.9 .node 文件重命名

当前产物名 `citemine_native.node` → 改为 `docext.node`。
修改 `CMakeLists.txt` 中 `project(citemine_native)` → `project(docext)`。

## 5. 实施路线图

### Stage 1：Monorepo 结构搭建（~30 行配置）

- 创建 `packages/docext/` 目录结构
- 移动 `native/` → `packages/docext/native/`
- 移动 `scripts/setup-native-deps.mjs` → `packages/docext/scripts/setup-deps.mjs`
- 创建 `packages/docext/package.json` + `tsconfig.json`
- 根 `package.json` 增加 `workspaces`
- 验证：`yarn install` 正常、workspace link 生效

### Stage 2：JS 层实现（~150 行新代码）

- 实现 `packages/docext/src/loader.ts`（平台检测 + .node 加载 + ORT DLL 路径）
- 实现 `packages/docext/src/types.ts`（从 `native/index.d.ts` 演化，修复 `initLayout` 漂移）
- 实现 `packages/docext/src/index.ts`（init/dispose 生命周期 + 函数 re-export + guard）
- 验证：`yarn build` 编译通过、类型正确

### Stage 3：主项目迁移（~20 行改动）

- 删除 `src/Providers/OCR/NativeAddonManager.ts`
- 修改 `LocalExtractor.ts`：改 import 源 + `resolveModelDir()` 移入
- 修改 `Daemon.ts`：改 import 源
- 修改根 `package.json`：删 `cmake-js`/`node-addon-api` devDeps、增 `@citemine/docext` dep
- 更新根 `package.json` scripts：`setup:native` → `yarn workspace @citemine/docext setup`
- 验证：`yarn typecheck` + 实际 PDF 提取测试

### Stage 4：CMake 适配（~5 行改动）

- `CMakeLists.txt` 中 `project(citemine_native)` → `project(docext)`
- 验证：`yarn workspace @citemine/docext build:native` 产出 `docext.node`

### Stage 5：CI + 发布（后续，非本次范围）

- GitHub Actions 多平台构建 matrix
- Per-platform 包生成脚本
- npm publish workflow
- 版本号管理策略

## 6. 开放问题

1. **MuPDF AGPL-3.0 许可证**：发布为 npm 包后需确认 AGPL 对消费者的影响。可能需要 MuPDF 商业许可或替换为其他 PDF 库
2. **CI 多平台构建**：macOS/Linux 平台的 `setup-deps.mjs` 需要验证（当前只在 Windows 测试过 MuPDF 编译）
3. **Electron 集成**：packaged 模式的路径（`resources/native/`）在新方案下需要 Electron builder 配置 `asarUnpack` 指向 `node_modules/@citemine/docext-*`
4. **.node 文件的 Node ABI 兼容性**：是否需要为不同 Node.js 版本构建不同的 prebuild？Node-API (NAPI) 通常跨版本兼容，需确认当前 `NAPI_VERSION=8` 的最低 Node 版本要求
5. **版本发布原子性**：5 个 npm 包（1 主包 + 4 平台包）需要原子发布，否则消费者可能安装到版本不匹配的组合

## 7. 信息来源

**竞品/产品分发模式：**
- sharp v0.33+ per-platform 重构：https://github.com/lovell/sharp/issues/3750
- esbuild per-platform 包：https://github.com/evanw/esbuild
- lancedb napi-rs 分发：https://github.com/lancedb/lancedb
- onnxruntime-node 单包模式（254MB）：https://www.npmjs.com/package/onnxruntime-node
- better-sqlite3 prebuild-install：https://github.com/WiseLibs/better-sqlite3

**工具文档：**
- prebuildify cmake-js Issue #49：https://github.com/prebuild/prebuildify/issues/49
- prebuild-install（已废弃）：https://github.com/prebuild/prebuild
- @napi-rs/cli release 文档：https://napi.rs/docs/deep-dive/release
- node-pre-gyp 文档：https://nodejs.github.io/node-addon-examples/build-tools/node-pre-gyp/

**代码库：**
- `src/Providers/OCR/NativeAddonManager.ts` — 当前耦合入口（237 行）
- `native/index.d.ts` — 当前 C++ API 类型声明（110 行）
- `src/Providers/OCR/LocalExtractor.ts` — 唯一功能消费者（889 行）
- `native/CMakeLists.txt` — cmake-js 构建配置
- `scripts/setup-native-deps.mjs` — 编译依赖下载脚本

**用户领域知识：**
- "VS Build Tools and Vulkan SDK cannot be installed by AI"——预编译分发的核心动机
- "模型文件 181MB 不能进 npm 放在主程序里面分发好了"——模型与 addon 解耦
- Init 顺序是 addon 内部实现细节，不是 app-level 决策——封装生命周期的理由
- `@citemine/native` "不能清楚的反映功能"——命名为 `@citemine/docext`
