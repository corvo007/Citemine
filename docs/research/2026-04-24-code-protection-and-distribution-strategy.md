# 代码保护与分发策略设计文档

> **2026-10-29 用户决定：放弃检索 / 文本处理 native 迁移。** 现有 TypeScript 实现已成熟，迁移到 Rust 没有明确收益，继续采用现有 TS 实现与 C++ `@citemine/docext`。该迁移退出待评估清单，记录在 `CLAUDE.md`「放弃」表；下文 Rust 模块设计及路线图保留为历史方案。

> **2026-10-27 核对**：OCR 核心已使用 C++ `@citemine/docext`，本文 Rust OCR 统一迁移方案已过时；当时独立待评估的检索 / 文本处理迁移已按 10-29 决定放弃。Docker 已在现有 TypeScript + 原生依赖架构上完成，见 `docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md`。

> **2026-10-26**：获取层的保护与分发方式改由 `docs/plans/2026-10-26-thin-client-server-acquisition.md` 决定（客户端只取件、出版商知识只在服务端），本文中相应结论以该文为准。

> 日期：2026-04-24
> 状态：历史设计；检索 / 文本处理 Rust 迁移已放弃，Rust OCR 方案已过时。当前获取层分发与 Docker 实施分别以以上链接为准。
> 原前置依赖（历史）：前端开发完成、打包方案确定

## 1. 问题定义

CiteMine 从纯开源转向**代码开源 + 核心算法闭源**模式。需要确定：保护什么、用什么技术保护、如何分发。成功标准：竞争对手无法通过逆向获取检索管线的调优参数和学术特化逻辑，同时保持快速迭代能力。

### 背景：为什么不完全开源

- **2026-04-08 转折点**：检索质量调优过程中意识到"知道该做哪些、做到什么程度"才是壁垒——coreEntities + entity-only FTS、RRF/reranker 信号平衡（从跨语言失败案例逆向推导）、ChunkFilter 20+ 种学术噪声模式、跨语言 planner 感知库内语言分布。单独看每一条都不难，合在一起构成检索质量的壁垒。
- **存储成本决定本地优先**：单用户数据 ~8GB（PDF 3.8GB + LanceDB 2.1GB + media 2.1GB + SQLite 225MB）。1000 用户 = 8TB。云托管存储成本不可接受。
- **攻击动机分析**：没有激活/注册逻辑需要 patch，攻击者只能是想理解并复制算法的竞争对手。动机弱、门槛高。

## 2. 调研发现

### 2.1 JS 层混淆

**结论：标准混淆已被 AI 攻破，只有 VM 模式仍有效。**

| 工具 | 保护级别 | 自动反混淆 | 成本 |
|------|---------|-----------|------|
| javascript-obfuscator (免费) | 低 | synchrony 一键破解 | 免费 |
| Obfuscator.io VM 模式 | 中高 | 无自动工具 | $19/月 |
| JScrambler | 中 | AST 分析可破 | $5K-50K+/年 |
| ByteHide Shield | 低中 | 标准技术 | EUR 40-70/月 |

NDSS 2026 / ACM CCS 2025 论文显示 LLM 反混淆已实现 100% 处理能力 + 88.2% 复杂度降低（Google CASCADE）。标准混淆挡不住 AI，只有 VM 模式（自定义字节码 + 位置依赖操作码）目前能抵抗。

**V8 bytecode vs Obfuscator.io VM 的核心区别：**
- V8 bytecode：编译成公开格式（V8 Ignition），View8/Ghidra/JSCDecompiler.com 通杀
- Obfuscator.io VM：编译成**每次构建不同**的私有字节码 + 自定义 VM 解释器，无通用破解工具

### 2.2 V8 字节码 / 原生编译

**V8 bytecode 已被攻破**：View8（Check Point Research）、JSCDecompiler.com、Ghidra 插件（PT SWARM）均可反编译。字符串字面量明文可见。且不支持 ESM（项目是 `"type": "module"`）。

pkg 已废弃，nexe 已死，Node.js SEA 无保护，Bun 不兼容 Patchright。

### 2.3 Electron 防护天花板

ASAR = `asar extract` 秒破。Fuses 只挡新手。CVE-2025-55305（2025-09）用 V8 heap snapshot 后门了 Signal/1Password/Slack。Typora 用定制 Electron fork + 加密 ASAR 仍被 typoraCracker 破解。

**Electron 代码保护天花板很低。**

### 2.4 VMProtect 级别保护

VMProtect 不能直接保护 JS，只能保护原生二进制。最强路径是 Rust napi-rs .node + VMProtect virtualization。字节跳动已验证此方案（知乎有文档）。

**但对 CiteMine 而言 VMProtect 不必要**：没有激活/注册逻辑需要保护。Rust release build（strip + LTO）本身已消除所有变量名/函数名/类型信息，泛型单态化 + LTO 内联使逆向极其困难。竞争对手直接读论文自己重写都比逆向 Rust 二进制快。

**VMProtect 定价**：Personal $199 一次性。Demo 版可开发调试但保护后的 DLL 加载时弹 MessageBox。等有许可证验证需求再考虑。

### 2.5 Rust ONNX 生态

| 当前 Node.js 依赖 | Rust 替代 | 成熟度 |
|---|---|---|
| `onnxruntime-node` | **`ort`** crate v2.0.0-rc.12 | 生产就绪。Google Magika、SurrealDB、Supabase 在用 |
| `mupdf` (N-API) | **`mupdf-rs`** (messense/mupdf-rs) | 可用，AGPL-3.0 |
| `sharp` | **`image`** + **`imageproc`** crate | 成熟 |

`ort` 已有 YOLO 推理实例（`yolo-rs` crate, 57ms/帧 M3 Max）。支持 CUDA/DML/CoreML/TensorRT。

### 2.6 商业方案与中国市场

中国厂商（易盾/爱加密/梆梆）全部聚焦移动端，不支持 Electron。Keygen.sh（$49/月）和 Cryptlex（$50/月）是最佳 Electron 授权方案，等有授权需求再引入。

## 3. 设计讨论过程

### 3.1 "TS 骨架 + Rust 模块" 架构

**用户提出**（核心洞察）："TS 当骨架，下面的模块可以变成 Rust 的。"

检索管线模块边界分析确认：需要保护的核心计算逻辑全部是**纯同步函数**——零 I/O、零 async、零并发编排。可以直接替换对应 TS 模块为 Rust napi-rs .node 文件，接口不变。

异步编排层（QueryExecutor、OnlineSearch、IngestionPipeline）留在 TS——这些负责 SSE/abort signal/并发控制，不含核心算法。

### 3.2 OCR 管线全部本地化

OCR 管线调研发现：DocLayout-YOLO + SLANet+/TATR + MuPDF + ImagePreprocess + ParaSplit + TextAssembler + PostProcessor **全部跑在本地**。外部 API provider（PaddleOCR/MinerU/GlmOcr）只是发请求收 Markdown。

**额外收益**：当前 3 个 native addon（`onnxruntime-node`、`mupdf`、`sharp`）合并成 1 个 Rust .node 文件。打包从"3 个不同 C++ 库需要 asarUnpack"变成"1 个自包含二进制"——直接解决打包计划中的 native 模块 external 难题。

**性能提升**：`ImagePreprocess.resizeBilinearOpenCV`（纯 JS Float32Array 双重循环 448×448×3）是每张表格最慢的 CPU 步骤，Rust + SIMD 可快 10-50x。

### 3.3 Provider 不进 Rust

**用户提问**："全文 provider 需要保护吗？"

分析后结论：Provider **变更频率高**（SciHub 镜像轮换、HTML 改版、反爬升级），编译 Rust + 分发 .node 的周期不匹配。

Provider 内确实有 know-how（DOI prefix 路由、镜像列表、HTML 解析模式、反爬细节），但用 JS 层保护（V8 bytecode + 标准混淆双层叠加）即可。

### 3.4 保护方案分层：变更频率决定保护方式

| 层级 | 技术 | 保护内容 | 变更频率 |
|------|------|---------|---------|
| L1 Rust .node | Rust release (strip+LTO) | 检索管线 + OCR 管线 + 文本处理 | 很少改 |
| L2 JS 混淆 | V8 bytecode + javascript-obfuscator 免费版 | Provider 层 | 经常改 |
| L3 AES 加密 | Rust .node 提供 decrypt() | DR prompts + 期刊数据 | 偶尔改 |
| L4 Electron 外壳 | Fuses + ASAR integrity + 代码签名 | 整体防篡改 | 不改 |

**初期零成本。** Rust 编译 + V8 bytecode + javascript-obfuscator 全部免费。等有收入后升级：$19/月 Obfuscator.io VM（给 Provider）+ $199 VMProtect（给 .node，如果加了许可证逻辑）。

### 3.5 VMProtect 对 CiteMine 不必要

**用户洞察**："大部分人用 VMP 都是为了保护激活/注册逻辑，实际上我并没有这块逻辑，所以逆向很困难。"

传统软件的逆向动机是"绕过付费"——找到 `if (isLicensed)` patch 一个字节。CiteMine 没有这个逻辑，攻击者要完整逆向 Rust 二进制才能理解算法。Rust release build 已消除所有符号信息，LTO 合并调用边界，泛型单态化生成大量特化代码——逆向成本远超重新实现。

### 3.6 本地优先 + API 变现

**用户确认**："V8 bytecode + Rust + AES 加密，服务端变成卖 API 的。"

- **本地版**：数据存储推给用户（零服务端存储成本），软件本身免费分发
- **服务端**：只卖 API 调用（LLM / Embedding / Reranker / OCR），按量计费
- **获客**：B 站/小红书/知乎内容营销 + 免费 API 额度
- **云端版**（远期）：需要全链路输出去重（PDF + OCR + chunks + vectors + metadata 共享存储，用户层只存 library_membership），工程量巨大，等有用户量再做

### 3.7 Patchright 退役

所有 browser provider 已禁用（2026-04-24）。Patchright 唯一剩余价值（S2 browser search）已被 API key 替代。删除 Patchright 后：
- 运行时不再依赖 Chromium（-260MB+）
- 打包难题大幅简化
- 未来全文获取可通过浏览器插件（Zotero Connector 模式）复用用户已登录 session

## 4. 设计方案

### 4.1 架构总览

```
┌──────────────────────────────────────────────────┐
│  TypeScript 骨架（L2 保护：V8 bytecode + 标准混淆） │
│  Routes / SSE / TaskRegistry / Settings / DB       │
│  QueryExecutor / OnlineSearch / IngestionPipeline  │
│  LLM API / Embedding API / Reranker API calls      │
│  FullText Providers (SciHub/Unpaywall/PMC/...)     │
├──────────────────────────────────────────────────┤
│  @citemine/core.node (L1 保护：Rust strip+LTO)     │
│                                                    │
│  retrieval/                                        │
│  ├── rrf_fuse()           ← RRF.ts (~55 行)       │
│  ├── chunk_filter()       ← ChunkFilter.ts (~157行)│
│  ├── blend_and_sort()     ← blending (~33 行)      │
│  ├── build_planner_prompt()← PlannerPrompt.ts      │
│  ├── validate_query_plan() ← 校验逻辑 (~66 行)     │
│  └── decrypt_resource()   ← AES-256 解密           │
│                                                    │
│  ocr/                                              │
│  ├── onnx_session (ort crate)                      │
│  │   ├── layout_detect()   ← DocLayout-YOLO        │
│  │   ├── table_slanet()    ← SLANet+ (7MB)        │
│  │   └── table_tatr()      ← TATR (113MB)         │
│  ├── image_preprocess()    ← bilinear resize+SIMD  │
│  ├── pdf_render()          ← mupdf-rs              │
│  └── pdf_extract_text()    ← mupdf-rs              │
│                                                    │
│  text/                                             │
│  ├── para_split()          ← ParaSplit 几何计算     │
│  ├── text_assemble()       ← CJK 拼接 + 去连字符   │
│  └── post_process()        ← 水印/去重/行号         │
├──────────────────────────────────────────────────┤
│  L3 加密资源文件（AES-256，Rust decrypt_resource）   │
│  ├── DR prompts (角色指令/评估框架)                  │
│  ├── 期刊数据 (journals.json, 23,442 本)            │
│  └── ChunkFilter 模式库（如果抽成配置）              │
├──────────────────────────────────────────────────┤
│  L4 Electron 外壳                                  │
│  Fuses + ASAR integrity + 代码签名                  │
└──────────────────────────────────────────────────┘
```

### 4.2 Rust 模块技术栈

| 角色 | Crate |
|------|-------|
| N-API 桥接 | `napi-rs` |
| ONNX 推理 | `ort` v2.0.0-rc.12 (CUDA/DML/CoreML EP) |
| PDF 渲染/文本 | `mupdf-rs` |
| 图像处理 | `image` + `imageproc` |
| 正则匹配 | `regex` |
| AES 加密 | `aes-gcm` |
| 构建 | `cargo` + `napi build` 跨平台产物 |

### 4.3 接口设计（TS ↔ Rust 边界）

```typescript
// TS 侧 import
import { rrfFuse, chunkFilter, blendAndSort, buildPlannerPrompt,
         validateQueryPlan, decryptResource,
         layoutDetect, tableSlanet, tableTatr,
         imagePreprocess, pdfRender, pdfExtractText,
         paraSplit, textAssemble, postProcess } from '@citemine/core.node';

// 输入输出类型不变，只是实现从 TS 变成 Rust
```

TS 编排层（QueryExecutor 等）的 import 路径从 `@/Services/Query/RRF` 变成 `@citemine/core.node`，接口签名不变。

### 4.4 商业模式

```
本地软件（免费）  ← B站/小红书/知乎获客
      │
      │ API 调用
      ▼
CiteMine API（付费） ← LLM / Embedding / Reranker / OCR
      │
      │ 免费额度引流
      ▼
付费用户 ← 按量计费
```

## 5. 实施路线图

### Phase 1：前端开发（当前优先）
- React 19 / Vite / shadcn / Tailwind v4 / Zustand
- 与 Rust 迁移无关，先做

### Phase 2：Rust 核心模块（迁移已放弃 / 过时，保留历史）
1. 建 `packages/core/` Rust workspace（napi-rs 脚手架）
2. 迁移检索纯函数（RRF → ChunkFilter → blending → PlannerPrompt），~400 行
3. 迁移 OCR 管线（ort + mupdf-rs + image），~2000 行
4. 迁移文本处理（ParaSplit + TextAssembler + PostProcessor），~500 行
5. 加 AES 解密函数
6. 跨平台构建验证（Windows x64 / macOS ARM64 / Linux x64）
7. 替换 TS 编排层的 import 路径

### Phase 3：JS 层保护
1. 构建管线加入 V8 bytecode 编译（electron-vite bytecodePlugin）
2. Provider 层加入 javascript-obfuscator 标准混淆
3. DR prompts + 期刊数据 AES 加密

### Phase 4：打包与分发
1. 删除 Patchright 依赖
2. Electron 打包（electron-builder + Fuses + ASAR integrity + 代码签名）
3. .node 文件 asarUnpack（只需 1 个文件）
4. 安装包分发（GitHub Releases / 官网）

### Phase 5（远期）：VMProtect / Obfuscator.io VM
- 等有许可证验证逻辑或明确的逆向威胁后再投入
- VMProtect $199 一次性（给 .node）
- Obfuscator.io VM $19/月（给 Provider JS）

## 6. 开放问题

1. **mupdf-rs 的 AGPL 许可证**——MuPDF 本身是 AGPL，闭源使用需要商业许可（Artifex 卖）。当前 Node.js `mupdf` 包也是 AGPL。需确认商业许可成本。
2. **Electron vs Tauri**——Tauri 2.0 已稳定，Rust 后端 + WebView。如果核心已经是 Rust，Tauri 是否比 Electron 更自然？但 Tauri 的 WebView 兼容性不如 Chromium。
3. **浏览器插件方案**——Patchright 退役后，全文获取的替代方案。Zotero Connector 模式的详细设计待定。
4. **云端版去重架构**——全链路输出共享（PDF + OCR + chunks + vectors + metadata）的 content-addressable storage 设计。Embedding 模型绑定问题、管线版本号问题。等有用户量再启动。
5. **商业模式与分发形态再评估**（2026-04-24 追加）——需要一次专门的调研来决定最终形态：

   **存储成本分析（当前单用户实测）：**

   | 数据 | 大小 | 可优化空间 |
   |------|------|-----------|
   | PDF 原文 | 3.8 GB | 入库前压缩（PDF 优化工具可减 30-60%） |
   | LanceDB 向量 (float32) | 1.7 GB | IVF_PQ/RaBitQ 可压 16-32x → ~50-100 MB |
   | LanceDB 索引 (HNSW-SQ) | 396 MB | 已是压缩形态 |
   | media（图表） | 2.1 GB | **可丢弃**——换纯文本 embedding 模型，不嵌入图表 |
   | SQLite（元数据+FTS+chunks） | 225 MB | 难压缩（文本为主） |
   | OCR 缓存 | 132 MB | 可设过期策略 |
   | **总计** | **~8.4 GB** | 优化后估计 **~2-3 GB/用户** |

   **待评估的分发形态矩阵：**

   | 形态 | 存储成本 | 获客难度 | 保护难度 | 工程复杂度 |
   |------|---------|---------|---------|-----------|
   | 本地 + 完全开源 | 零（用户承担） | 最易（信任+SEO+社区） | 无保护 | 低 |
   | 本地 + 部分开源（TS 骨架开源 + .node 闭源） | 零 | 易（信任+SEO） | Rust 编译 | 中 |
   | 云端 + 多租户去重 | 高但可分摊 | 中（注册门槛） | 天然（代码在服务端） | **极高** |
   | 混合（本地免费 + 云端 API） | 低（只存 API 日志） | 易 | L1-L3 分层 | 中 |

   **用户洞察**："免费但不开源的应用获客还是比较容易的，没有几个人会真正编译你的 App。" 95%+ 用户直接下载安装包，开源的价值是信任信号而非让人编译。

   **待回答的核心问题**：向量压缩（丢弃 media + PQ/RaBitQ）后单用户降到 ~2-3 GB，这个体积下云端是否变得可行？还是本地仍是更优解？需要算清楚云端存储+带宽成本 vs 用户付费意愿。

## 7. 信息来源

**学术论文：**
- JSimplifier (NDSS 2026) — LLM 反混淆
- JsDeObsBench (ACM CCS 2025) — 反混淆 benchmark
- CASCADE (Google) — LLM 反混淆 100% 处理率
- WASMixer (ESORICS 2024) — WASM 混淆
- XuanJia (2026) — VM 虚拟化混淆综述

**工具/产品：**
- [javascript-obfuscator](https://github.com/javascript-obfuscator/javascript-obfuscator) — 免费 JS 混淆
- [Obfuscator.io](https://obfuscator.io) — JS VM 混淆 ($19/月起)
- [VMProtect](https://vmpsoft.com) — 原生代码虚拟化 ($199起)
- [JScrambler](https://jscrambler.com) — 企业 JS 保护
- [ort crate](https://ort.pyke.io/) — Rust ONNX Runtime 绑定
- [mupdf-rs](https://github.com/messense/mupdf-rs) — Rust MuPDF 绑定
- [napi-rs](https://napi.rs/) — Rust → Node.js N-API 框架
- [yolo-rs](https://crates.io/crates/yolo-rs) — Rust YOLO 推理示例
- [electron-vite](https://electron-vite.org/guide/source-code-protection) — V8 bytecode 保护

**安全研究：**
- [PT SWARM: Bypassing bytenode in Ghidra](https://swarm.ptsecurity.com/how-we-bypassed-bytenode-and-decompiled-node-js-bytecode-in-ghidra/)
- [Check Point: View8 V8 decompiler](https://research.checkpoint.com/2024/exploring-compiled-v8-javascript-usage-in-malware/)
- [Trail of Bits: CVE-2025-55305](https://blog.trailofbits.com/2025/09/03/subverting-code-integrity-checks-to-locally-backdoor-signal-1password-slack-and-more/) — Electron ASAR 绕过
- [字节跳动: Node.js Addon + V8 Bytecode](https://zhuanlan.zhihu.com/p/376638202) — Rust addon 保护方案

**历史讨论：**
- 2026-04-08 session d8ff5f7d — "这套引擎我其实没那么想开源了"
- 2026-04-24 session 32be8909 — "浏览器确实吃力不讨好"
- 2026-04-09 session 6b5ed83d — 商业模式推翻讨论
