# 单文件打包方案调研

日期：2026-04-01
状态：调研完成
关联：Cloud-First 战略、Electron 桌面版、CLI 工具

## 背景

CiteMine 需要分发给非技术用户（学术研究者、药企），当前运行依赖 Node.js + tsx + 7 个 native addon。调研目标：能否打包成单个可执行文件，用户零安装即用。

## Native 依赖清单

| 包 | 类型 | 大小 | 用途 | 可替代性 |
|---|---|---|---|---|
| `better-sqlite3` | C++ N-API | ~5MB | 元数据 + FTS5 | `node:sqlite`（Node 内置，仍 experimental） |
| `@lancedb/lancedb` | Rust N-API | ~15MB | 向量检索 HNSW-SQ | **不可替代**（核心能力） |
| `sharp` | C++ (libvips) | ~25MB | OCR 图像预处理 | Wasm 替代可行（只做缩放/裁切） |
| `onnxruntime-node` | C++ | ~150MB | 本地 OCR/Reranker | `onnxruntime-web`（Wasm，性能降 3-5x）；当前已全走 API，可砍 |
| `mupdf` | C++ | ~10MB | PDF 解析 | 官方提供 Wasm build |
| `patchright` | 下载 Chromium | ~300MB | S2 搜索 + 反爬 PDF | 不可嵌入；可做成可选能力 + 系统浏览器 channel |
| `impit` | Rust N-API | ~8MB | TLS 指纹 HTTP 客户端 | **不可替代**（反爬核心） |

**结论**：7 个 native 依赖中，2 个不可替代（lancedb、impit），1 个不可嵌入（patchright），4 个可逐步替换为 Wasm/内置方案。

## 方案对比

### 1. Node.js SEA（Single Executable Application）

**版本要求**：Node.js 25.5+（2026-01 `--build-sea` 一步构建）

**机制**：
- esbuild 打包所有 TS/JS → 单个 `citemine.js`
- SEA config 的 `assets` 字段声明所有 `.node` 文件
- `node --build-sea sea-config.json` → 产出单个可执行文件（内嵌 Node runtime + JS + assets）
- 运行时通过 `sea.getRawAsset()` 提取 `.node` 到 temp，`process.dlopen()` 加载

```json
{
  "main": "dist/citemine.js",
  "output": "citemine.exe",
  "assets": {
    "better_sqlite3.node": "node_modules/better-sqlite3/prebuilds/win32-x64/node.napi.node",
    "lancedb.node": "...",
    "impit.node": "..."
  }
}
```

**优点**：
- 用户零安装，单个 exe
- Node.js 官方支持（Joyee Cheung / Igalia 持续改进）
- 构建速度快（2.85s vs postject 6.06s）
- native addon 通过 assets 官方支持

**缺点**：
- 每个 native addon 需要 loader shim（getRawAsset → temp → dlopen）
- 部分 addon 动态加载平台二进制（sharp、onnx），需要 patch 加载路径
- Linux ARM64 Docker 环境有已知 ELF hash table bug
- patchright（Chromium）不可能嵌入

**成熟度**：实验性但快速成熟中。2026-01 刚加入 `--build-sea`，文档和测试已补齐。

### 2. Deno compile

**版本要求**：Deno 2.3+（2025-06，支持 NAPI native addon）

**机制**：
- `deno compile --allow-ffi --allow-env main.ts` → 单个二进制
- NAPI addon 自动嵌入

**优点**：
- 语法更简洁，TypeScript 原生支持
- 单命令完成

**缺点**：
- NAPI 支持仅验证过 bcrypt，better-sqlite3/sharp/lancedb **无人验证**
- 迁移成本极高（整个运行时切换，Hono/Drizzle/tsx 生态不确定兼容性）
- 不支持 NAN 类型的 native addon（只支持 N-API）

**结论**：**不推荐**。迁移风险远大于收益，且 native addon 兼容性未知。

### 3. Bun compile

**版本要求**：Bun 1.2+

**机制**：
- `bun build --compile main.ts` → 单个二进制
- 内置 SQLite（`bun:sqlite`）

**缺点**：
- **Patchright 不兼容**（已确认，项目早期决策）
- better-sqlite3 ABI 不匹配（NODE_MODULE_VERSION 141 vs Node 标准）
- sharp 加载路径问题
- lancedb Rust N-API 兼容性未知

**结论**：**不可用**。Patchright 不兼容是硬性阻断。

### 4. esbuild bundle + 散装 native（过渡方案）

**机制**：
- esbuild 打包 JS → `dist/citemine.js`
- native `.node` 文件 + Node.js 二进制一起打包（zip/installer）

```
dist/
  node.exe              ← Node.js runtime (~80MB)
  citemine.js           ← bundled JS (~2MB)
  *.node                ← native addons (~60MB, 不含 onnx)
  presets/
```

**优点**：
- 最简单、最稳定
- 调试方便（可直接替换 JS）
- 是 SEA 的前置步骤

**缺点**：
- 不是单文件
- 用户看到一堆散文件

### 5. Docker（云部署）

```dockerfile
FROM node:22-slim AS build
RUN npm install && npx esbuild ...
FROM node:22-slim
COPY --from=build /app/dist /app
CMD ["node", "/app/citemine.js", "serve"]
```

**结论**：云部署的唯一正解。所有 native 依赖在镜像内预编译，用户只需 `docker run`。

## patchright 特殊处理

Chromium 二进制 (~300MB) 不可能嵌入任何单文件方案。按产品形态分别处理：

| 形态 | 方案 |
|---|---|
| Cloud | Docker 预装 |
| Electron | 复用 Electron 内置 Chromium |
| CLI | 系统浏览器 channel（`msedge`/`chrome`）或首次使用按需下载 |

browser 功能做成**可选能力**，缺失时降级到 API-only provider（OpenAlex/CrossRef/Unpaywall）。

## Native 依赖瘦身路径

```
当前（7 个）
  ↓ 砍 onnxruntime-node（已全走 API，本地推理不再需要）
  ↓ 砍 sharp（mupdf 或 Wasm 替代 OCR 预处理）
4 个：better-sqlite3 / lancedb / impit / mupdf / patchright(可选)
  ↓ mupdf → Wasm build
  ↓ better-sqlite3 → node:sqlite（等 stable）
最终（2-3 个）：lancedb + impit + patchright(可选)
```

瘦身到 2-3 个后，SEA 打包只需处理少量 `.node` 文件，复杂度大幅降低。

## 推荐实施路线

| 阶段 | 方案 | 时间节点 |
|---|---|---|
| 现在 | `npx tsx src/CLI.ts`（开发调试） | 已完成 |
| 前端完成后 | esbuild bundle（`yarn build` → `dist/`） | SEA 前置步骤 |
| 云上线 | Docker image | Cloud-First 路线必须 |
| 桌面发布 | Electron（已规划） | 复用 esbuild 产物 |
| 稳定后 | Node.js SEA 单文件 | native 瘦身后实施 |

---

### Session 2 [2026-05-15]

> 延续上次调研，本次聚焦于：Node/Bun/Deno 三个 runtime 2026 年中的最新状态，确认单文件打包 native addon 是否有突破。

#### 依赖变化

自 04-01 调研以来的关键变化：
- **Patchright 从核心依赖移除**：全文下载改为 API 管线 + Browser Extension，不再需要自动化浏览器
- **sharp + onnxruntime-node 已被 @citemine/docext 取代**：单个 C++ addon（node-addon-api），内含 MuPDF + ORT DML + NCNN，跨平台预编译

当前 native addon 仅 4 个：

| 包 | 类型 | 单平台体积 | 可替代性 |
|---|---|---|---|
| `@lancedb/lancedb` | napi-rs | ~30-50MB | **不可替代** |
| `better-sqlite3` | node-gyp C++ | ~2MB | `node:sqlite`（仍 experimental） |
| `impit` | napi-rs | ~5MB | **不可替代** |
| `@citemine/docext` | node-addon-api C++ | ~15MB | 可选（缺失时降级为 API OCR） |

总体积从 ~900MB（含 Chromium）降至 ~70MB。

#### 三 Runtime 最新评估（2026-05-15）

**Node.js v26.1（2026-05-07）**：
- `--build-sea` 稳定。native addon 仍需 `sea.getRawAsset()` → temp → `process.dlopen()`，无变化
- VFS 提案（PR #61478）仍未合并，且**明确声明不支持 native addon**
- Linux ARM64 有 `.gnu.hash` 段损坏 bug（#61483）
- 没有 lancedb + SEA 的成功案例
- **结论**：可行但需 extract-to-disk。唯一官方方案

**Bun v1.3.14（2026-05）**：
- better-sqlite3 **不兼容**（V8 ABI，Bun 用 JavaScriptCore）。只有 N-API addon 可用
- Windows native addon segfault 未修（#23771）
- bun:sqlite 无法替代 better-sqlite3 + Drizzle ORM 集成
- **结论**：排除

**Deno v2.7（2026-02）**：
- 新增 `--self-extracting` 模式：首次运行 extract 全部文件到磁盘。本质是安装器，不是单文件
- NAPI addon 支持从 2.3 开始，但 better-sqlite3/lancedb 均未验证
- 有内置 `node:sqlite`，但迁移整个 ORM 层成本高
- **结论**：排除（本质不是单文件，且迁移成本远超收益）

**社区工具**：pkg 废弃（2024-01），caxa 不再维护，nexe 无更新（2017），boxednode 仅 MongoDB 内部用。全部死了。

**OS 层面 workaround**：
- Linux `memfd_create` + `dlopen("/proc/self/fd/N")` 理论可行，但没有 Node.js 集成
- Windows MemoryModule 可从内存加载 DLL，但没有 Node.js 集成
- macOS 无等价方案（dyld 强绑文件系统 + 代码签名）
- 跨平台不可能，不值得追

#### 最终结论

**真正的单文件打包 native addon 在 2026 年中不可能。** dlopen 是 OS 内核硬约束，三个 runtime 都绕不过。

**确定的分发路径**：Node.js SEA exe + 同目录 .node 文件（4 个，~70MB）。分发形态是 zip/installer 包含 exe + .node，不是真单文件。

实施顺序：tsc 编译 → esbuild bundle → npm package → SEA 打包（最后一步）。

## 参考资料

- [Node.js SEA 官方文档](https://nodejs.org/api/single-executable-applications.html)
- [Joyee Cheung: Improving SEA Building for Node.js](https://joyeecheung.github.io/blog/2026/01/26/improving-single-executable-application-building-for-node-js/)
- [Node.js 25.5 Release (--build-sea)](https://nodejs.org/en/blog/release/v25.5.0)
- [Deno 2.3: deno compile + NAPI](https://deno.com/blog/v2.3)
- [Node.js SEA native addon PR #59582](https://github.com/nodejs/node/pull/59582)
- [Node.js SEA --build-sea PR #61167](https://github.com/nodejs/node/pull/61167)
