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
- better-sqlite3 **本身不兼容**（V8 ABI，Bun 用 JavaScriptCore）——**但 `bun:sqlite` + `drizzle-orm/bun-sqlite` 是已实测的可用替代**（2026-04-17 动手测试 9/9 通过，含 FTS5+trigger+transaction+CASCADE）
- lancedb / impit / mupdf 等 NAPI addon **2026-04-17 实测全部 PASS**
- Windows native addon segfault（#23771）当时记录，但与上面实测不冲突（实测在 Win11 x64 通过）
- **结论订正（2026-06-18）**：Bun **技术上可行,不是"排除"**。不迁移是**成本/收益**判断——真单文件 Bun 同样做不到（native .node 一样 dlopen 落盘）+ 瓶颈在网络/LLM 非 JS 速度 + 前端未做零用户。**本节早先写的"排除 / bun:sqlite 无法替代"是有损摘要,与 `2026-04-17-bun-runtime-compatibility.md` 实测矛盾（教训 #20 前提漂移 + 有损摘要),已订正。** patchright 现已删除,迁移门槛比当年更低（少了浏览器层重写）。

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

---

### Session 3 [2026-06-18] — L1 + L2 实施完成

> 延续 Session 2 的确定路径，本次落地 L1（去 tsx 的 esbuild bundle）+ L2（自带 Node runtime 的"解压即用"zip）。L3（SEA 单 exe）仍搁置，需先把 Node 从 v22 升到 25.5+ 才能用 `--build-sea`。环境实测：Node **v22.18.0**，esbuild 0.25.12。

#### 实施分层（用户选定 L2 为本次目标）

- **L1**：esbuild bundle，产出 `dist/{cli,daemon,mcp}.js` + 共享 chunk + `dist/resources/`，可被系统 Node 直接 `node dist/cli.js` 运行。是 L2/L3 的前置。
- **L2**：在 L1 之上 + 拷贝 Node runtime（`node.exe`）+ 裁剪后的 `node_modules` + 启动器 `citemine.cmd`，打成 zip。用户无需装 Node。
- **L3（未做）**：SEA 单 exe，需 Node 25.5+。`DaemonClient` spawn 逻辑已留注释，届时改为"同 exe + 子命令自重入"。

#### 攻克的 5 个具体阻断点

| # | 阻断点 | 现状（实测）| 修复 |
|---|--------|------|------|
| 1 | **daemon spawn 依赖 tsx/.ts** | `DaemonClient.ts` 硬编码 `spawn(execPath, ["--import","tsx/esm","src/Daemon.ts"])` | 加 `__CITEMINE_PACKAGED__` 构建期常量分支：packaged 走 `spawn(execPath, ["daemon.js"])`，dev 仍走 tsx。`minifySyntax` 折叠三元、消除 dead 分支（实测 `tsx/esm` 字符串已从 bundle 完全消失）|
| 2 | **`@/` path alias** | tsconfig `paths: {"@/*": ["./src/*"]}` | esbuild 通过 `tsconfig` 字段原生解析，零额外配置 |
| 3 | **资源路径（CLAUDE.md 原漏列）** | `DoiPrefix`/`ModelCapabilities` 用 `import.meta.url`→`../../resources`（bundle 后路径错）；`TextAssembler`/`LocalExtractor` 用 `process.cwd()`（forked daemon 任意 cwd 下已是 latent bug）| 新增 `Lib/Paths.ts` `resolveResource()`，4 处统一走它；dev/bundle 两模式 + `CITEMINE_RESOURCES_DIR` override |
| 4 | **native addon external** | 4 个：better-sqlite3 / @lancedb/lancedb / impit / @citemine/docext，各有 platform 子包 | esbuild `external`（含 `${name}-*` 通配 platform 子包）|
| 5 | **patchright 拖入 bundle** | CLAUDE.md 称已移除，但 package.json 仍列 + `Lib/Browser.ts` 仍 `await import("patchright")`（5 处是 type-only，编译期擦除）| 标 `patchright`/`playwright` external（可选能力，缺失时降级）。**遗留**：package.json 仍列 patchright/playwright，未来彻底清理 |

#### L2 裁剪 node_modules 的关键坑：peerDependencies

`@lancedb/lancedb` 运行时 `require("apache-arrow")`，而 apache-arrow 是 lancedb 的 **peerDependency**（不在 dependencies）。首版 dep-walker 只跟 `dependencies` + 已装 `optionalDependencies` → 漏了 apache-arrow → 隔离运行 daemon 崩在 `Cannot find module 'apache-arrow'`。修复：walker 同时纳入"已安装的 peerDependencies"（existsSync 守门，不过度拉取）。包数 45 → 67。

> 教训符合第一原则 #13：external native 包会带自己的运行时 `require`，裁剪时必须跟 deps + 已装 optional + 已装 peer 三类。**只测仓库内运行会被祖先 node_modules 掩盖此 bug——必须拷到仓库外（`D:/tmp`）运行才暴露。**

#### 验证证据（全部从仓库外隔离目录运行，杜绝祖先 node_modules 回退）

- L1：`node dist/cli.js library list` → daemon 自动以 `daemon.js` 拉起（非 tsx），往返成功
- L2 folder：`D:/tmp/cmpkg/node.exe cli.js library list` → "SQLite + LanceDB initialized" + impit 实网拉取 OpenRouter 678 models 成功 + docext 全 export 可加载 → 4 个 native 全部工作
- L2 zip：解压 `citemine-win32-x64.zip` → `citemine.cmd library list`（daemon 自启）→ `citemine.cmd stop`，"解压即用"闭环通过

#### 产物体积（实测）

| 项 | 体积 |
|---|---|
| JS bundle（cli+daemon+mcp+chunks）| ~8 MB |
| node.exe（Node runtime）| 85 MB |
| resources（含 130MB OCR 模型）| 190 MB |
| node_modules（67 包，lancedb 144MB 主导）| 268 MB |
| **staging 总计** | **551 MB** |
| **citemine-win32-x64.zip** | **313 MB** |
| `--no-models` 核心版 staging | 363 MB |

zip 工具：Windows 自带 `C:\Windows\System32\tar.exe`（bsdtar/libarchive，真 zip + 比 Compress-Archive 快得多），Compress-Archive 兜底。

#### 新增/改动文件

- 新增：`scripts/build.mjs`（esbuild）、`scripts/package.mjs`（L2 staging + zip）、`src/Lib/Paths.ts`、`src/Build.d.ts`
- 改动：`DaemonClient.ts`（spawn 去 tsx）、`DoiPrefix.ts`/`ModelCapabilities.ts`/`TextAssembler.ts`/`LocalExtractor.ts`（resolveResource）、`package.json`（`build`/`build:check` 脚本 + esbuild devDep）、`.gitignore`（`release/`）

#### 遗留 / 下一步

1. **L3 SEA 单 exe**：Node 22 即可（走 `postject` 多步流程；`--build-sea` 只是 25.5+ 的一步式简化，**无需升级**）。需 CJS 单文件入口（去 `Daemon.ts` 顶层 TLA → `main()` 包裹）+ daemon 子命令自重入（execPath=exe 时）+ native require 解析，且 .node/node_modules/resources **仍以 sidecar 文件夹随行**（SEA 不消除文件夹，只合并 node.exe+cli.js+launcher）。**2026-06-18 用户决定：暂不做——L2 的 `citemine.cmd` 体验等价（都得先解压文件夹），SEA 仅得一个可双击 exe 图标，投入产出比低。** 开源前再评估。
2. **npm 发布（Phase 5）**：package.json 仍 `private:true` + name `paper-qa-ui` + 无 `bin`；bin 需 shebang（仅 cli.js）。L2 zip 不依赖这些，发 npm 时再做。
3. **patchright/playwright 彻底从 deps 移除**：当前仅 external 规避，未删除。
4. **models 分层**：`--no-models` 已支持产出 363MB 核心版（对应研究里的 `citemine` vs `citemine-ocr` 分层）。本次默认含模型（完整产品）。
5. 跨平台预编译：当前只产 win32-x64。CI 矩阵（darwin-arm64/x64、linux-x64）随发布做。

---

### Session 4 [2026-06-18] — CI 多平台发布 + 平台边界订正

> 落地 `.github/workflows/package.yml` CI 矩阵 + 多平台分发，过程中发现并订正了平台边界。

#### 平台边界订正：lancedb 才是约束，不是 docext（推翻 Session 3）

Session 3 写"受 docext 预编译边界约束（4 平台）"是**错的**。逐个核对 4 个 native 的 `optionalDependencies`：

| native | darwin-x64 (Intel Mac) 二进制？ |
|---|---|
| `@citemine/docext` 0.1.1 | ✅ 有（`@citemine/docext-darwin-x64@0.1.0`，注意版本号≠主包）|
| `impit` 0.12.0 | ✅ 有 |
| `better-sqlite3` | ✅ 有（prebuild-install 可取）|
| **`@lancedb/lancedb` 0.26.2** | **❌ 没有**——只发 darwin-arm64，无 `@lancedb/lancedb-darwin-x64` |

`@lancedb/lancedb` 上游**不发 Intel Mac 二进制**（只 darwin-arm64 / linux-x64,arm64-gnu,musl / win32-x64,arm64-msvc）。**核对 npm registry（2026-06-18）：`@lancedb/lancedb-darwin-x64` 历史发过 105 个版本,但 `0.23` 起彻底停发——最后一个稳定版是 `0.22.3`（0.22.4-beta 之后再无）。我们用的 `0.26.2` 没有,最新的 `0.30.0` 也没有——升级救不了；唯一办法是把 lancedb 锁回 ≤0.22.3,落后 8 个 minor 版本（丢一年的功能/修复/API 变更）,不可行。** lancedb 不可替代,所以 **darwin-x64（Intel Mac）根本无法打包**——原生 macos-13 runner 也好、交叉编译也好,都没有 x64 macOS 的 lancedb `.node` 可装。Apple Silicon（darwin-arm64）覆盖所有现代 Mac。**支持集 = 3 平台：win32-x64 / darwin-arm64 / linux-x64。** 这是第一原则 #15「约束框由最严格的不可替代依赖定义」的实例——约束框是 native 二进制可用性的**交集**,被最严格的那个（lancedb）卡死。

> 教训：声明"X 约束了平台集"前,必须逐个核对**所有**不可替代依赖的二进制矩阵,取交集。docext 有 darwin-x64 不代表能打 darwin-x64——还得 lancedb 也有。

交叉编译尝试（用户提议"用最新 macOS runner 交叉编译 darwin-x64"）实施后才暴露此约束：fetch x64 node + `npm install --force @lancedb/lancedb-darwin-x64@<ver>` 报 `ETARGET No matching version`——因为该包**不存在**。遂回退交叉编译机制（package.mjs `--target`/`--node-binary` + workflow x64-fetch/Rosetta 步骤全删）,darwin-x64 从矩阵移除。

#### CI 与分发设计

- **触发分层**：分支推送（packaging paths）→ `--no-models` 快验证（不拉 LFS,省带宽）；tag `v*` → 含 130MB 模型（LFS）+ 发布。`workflow_dispatch` 手动。
- **分发走 GitHub Release,不用 upload-artifact**：artifact storage 配额会被打满（历史 docext artifact 占满,且过期 artifact 要 6-12h 才回收）→ upload 全平台失败。**Release assets 用独立存储,不占 artifact 配额**,也是正经的下载渠道。tag 构建 `gh release create --prerelease || true` + `gh release upload --clobber`（每 job 传自己平台的包,无冲突）。
- **smoke 覆盖三入口**：`scripts/smoke.mjs` 解压产物到仓库外,用**包内 bundled node**（非系统 node）跑 CLI(`library list`) + server(`/health`) + MCP(`initialize→tools/list→tools/call list_libraries`),证明无 Node 环境可运行。

#### 踩的坑（CI 调试）

1. **win32 smoke EPERM**：三项检查全过后,`rmSync` 清理时 daemon 进程没退完,Windows 锁着运行中的 `node.exe`。修：清理前轮询 `/health` 等 daemon 退出 + best-effort 删除,清理失败不影响测试结果。
2. **GHA 空串 `||` 陷阱**：`cond && '' || '--no-models'` 在 tag 上算出 `--no-models`（空串在 `||` 里 falsy）→ tag 构建漏了模型。修：非空值放 `&&` 槽——`!cond && '--no-models' || ''`。
3. **`require('<pkg>/package.json')` 被 exports 挡**：读 native 包版本时 `ERR_PACKAGE_PATH_NOT_EXPORTED`（lancedb 的 `exports` map 不暴露 `./package.json`）。修：`fs.readFileSync` 直读。
4. **lancedb peerDependency apache-arrow**：见 Session 3。
5. **docext-build 误触发（同仓库另一 workflow）**：`docext-build.yml` 的 `push` 触发器只有 `paths` 没有 `branches`/`tags` → **tag 推送绕过 paths 过滤直接触发**。我的 `v*` release tag 把 docext native 编译也带起来了,它还因 `cmake-js`（packages/docext 本地 devDep,无 workspaces 故根 `yarn install` 不装）退出 127。修：①给 `push` 加 `branches: ["**"]`(只匹配分支,排除 tag)；②`yarn --cwd packages/docext install` 装 docext 自己的 deps。**可推广规则：`on: push: paths:` 不写 `branches:` 的 workflow,会被每一次 tag 推送触发；只想响应文件变更就用 `branches:` 划界。**

#### 当前产物

GitHub Release `v0.0.0-pkgtest`（prerelease,测试用,可删）含 3 个含模型自包含包：win32-x64 (zip ~299MB) / darwin-arm64 (tar.gz ~287MB) / linux-x64 (tar.gz ~355MB)。

---

### Session 5 [2026-06-18] — L3 SEA 单 exe 实现 + 发布（只发 SEA）

> 落地 Node SEA 单可执行文件。用户决定分发只发 SEA 版（文件夹版 `package.mjs` 保留供本地）。

#### 实现（`scripts/build-sea.mjs`）

SEA 的 main 必须 CJS → esbuild `format:cjs`。流程：CJS bundle → `node --experimental-sea-config`（**Node 22 即可,无需升 25.5**）→ 复制 node 二进制 → postject 注入 blob → 单 `citemine(.exe)` + sidecar resources/node_modules。

- **native require**：SEA 里 file-based `require` 不可用 → banner `require=createRequire(__filename)`；SEA 中 `__filename`===`process.execPath` → 解析 exe 旁的 node_modules。
- **资源路径**：`Lib/Paths.ts` 加 `__CITEMINE_SEA__` 分支 → `dirname(process.execPath)/resources`（SEA 里 import.meta 为空）。
- **daemon 自启**：`DaemonClient` SEA 分支 `spawnArgs=[]` → 重跑 exe + `CITEMINE_ROLE=daemon`（单入口 `Entry.ts` 按 role 分发,Session 4 已铺好）。
- **跨平台**：`useCodeCache/useSnapshot=false`；macOS `codesign --remove-signature`→注入→`--sign -`（CI 实测 darwin-arm64 通过）；Windows postject 报 "signature corrupted" 警告但 exe 正常跑。

#### 踩的坑

1. **顶层 TLA**：SEA 的 CJS 禁止 top-level await。`Daemon.ts`/`Seed.ts`/`CLI.ts` 三处 TLA 全去（`void f().catch()` / 删冗余 `--mcp` 块——Entry 已接管）。
2. **docext 是 ESM-only（致命）**：`@citemine/docext` `type:module` + exports 只有 `import`、loader 用 `import.meta.url`。CJS `require('@citemine/docext')` 崩 `ERR_PACKAGE_PATH_NOT_EXPORTED`。修：新增 `Lib/Docext.ts` 动态 `import()` 懒加载（CJS 里 import() 能加载 ESM）；`LocalExtractor` 7 个 native 函数改 `docext().X`（入口 `extractWithLocalDocling` 先 `await loadDocext()`,下游同步访问）,`Daemon` dispose 走 `disposeDocextIfLoaded()`（顺带优雅降级——docext 缺失不挂 daemon）。
3. **smoke isSea bug**：`isSea` 在解压前算（模块顶层）→ 永远 true。Unix 因 L2/SEA launcher 同名 `citemine` 蒙混,Win 暴露（L2 是 `.cmd` 非 `.exe`）。修：解压后再判 package kind。
4. **empty-import-meta 警告**：CJS 里 import.meta 为空。4 处都在 SEA 不执行的 dead 分支（`__CITEMINE_SEA__` 分支用 process.execPath）→ 无害,`logOverride` 静音。

#### 功能验证（不只是"能打开"）

用户要求实测真实快搜。从 dev 导出 preset（4 LLM + embedding + reranker + 4 搜索源）→ apply 进 SEA 包的全新 data dir → 在线快搜：planner(LLM via impit) → 搜 S2/OpenAlex/PubMed/bioRxiv → 全文下载+提取 → embed → rerank → 检索。返回 **10 条全文(FT)+rerank 证据**（0.626/0.515 等）,ctx 可溯源。**唯一 error：answer-gen LLM 撞 402 余额不足——账户计费问题,非打包缺陷**。证明 SEA 包功能完整。

#### 分发决策：只发 SEA

用户："取消文件夹版的发布,只发布和测试 SEA 版"。CI（`package.yml`）移除 L2（package.mjs）build+smoke+publish,只 build-sea+smoke+publish。SEA archive 去 `-sea` 后缀（唯一形态）→ `citemine-<target>.{zip,tar.gz}`。`package.mjs` 保留供本地文件夹版,不入 CI。Release `v0.0.0-pkgtest`：3 平台 SEA,含模型 287-353MB。

## 参考资料

- [Node.js SEA 官方文档](https://nodejs.org/api/single-executable-applications.html)
- [Joyee Cheung: Improving SEA Building for Node.js](https://joyeecheung.github.io/blog/2026/01/26/improving-single-executable-application-building-for-node-js/)
- [Node.js 25.5 Release (--build-sea)](https://nodejs.org/en/blog/release/v25.5.0)
- [Deno 2.3: deno compile + NAPI](https://deno.com/blog/v2.3)
- [Node.js SEA native addon PR #59582](https://github.com/nodejs/node/pull/59582)
- [Node.js SEA --build-sea PR #61167](https://github.com/nodejs/node/pull/61167)
