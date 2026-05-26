# MioSub 架构教训案例分析：为什么 CiteMine 的规矩是这样的

> 日期：2026-05-21
> 状态：完整记录
> 性质：案例分析 / 教材文档
> 项目：Gemini-Subtitle-Pro（MioSub），路径 `D:\onedrive\codelab\Gemini-Subtitle-Pro`

## 1. 概述

MioSub 是一个 Electron 桌面应用，功能是 AI 字幕生成+编辑。600 用户，已上线运营。TypeScript，React 19 + Vite + Zustand + Tailwind，Electron 主进程调用外部二进制（whisper.cpp / FFmpeg / yt-dlp / CTC aligner），renderer 进程内嵌 AI 生成管线（Gemini API）。

**规模**：54,500 行 TypeScript/TSX，288 个文件，296 个 interface/type 声明，78 个 IPC handler，开发周期约 6 个月。

本文记录对 MioSub 的全面架构分析，目的是解释 CiteMine CLAUDE.md 中每一条规矩的真实来源。**CiteMine 的规矩不是理论推导——每一条背后都有 MioSub 的具体代价。**

---

## 2. 运行时验证缺失：296 个 interface、0 个 Zod schema

### 2.1 现状

| 指标 | 数量 |
|------|------|
| TypeScript `interface` 声明 | 254 |
| TypeScript `type` 别名 | 42 |
| Zod `z.object()` 调用 | 1（OpenAI SDK 内部转换，非数据验证） |
| `ipcMain.handle` 注册 | 78 |
| IPC handler 中的 `any` 类型 | 148 处（56 处在 `main.ts`） |
| `JSON.parse → as T` 无验证 | 20+ 处 |

整个项目零运行时验证。每一个 IPC 边界、每一个 LLM 响应、每一次 localStorage 读取，全靠 `as T` 类型断言——编译器信了，运行时不管。

### 2.2 `safeParseJson<T>` 的幽灵类型

项目有一个集中的 JSON 解析器 `src/services/utils/jsonParser.ts`，提供 `safeParseJson<T>`、`safeParseJsonArray<T>`、`safeParseJsonObject<T>`。使用 `jsonrepair` 库修复畸形 JSON——设计思路是对的。但泛型 `T` 是幽灵类型：

```typescript
return JSON.parse(repaired) as T;  // ← 所有运行时保障在这一行丢失
```

所有 adapter（Gemini / OpenAI / Claude）的 LLM 响应都经过这个函数，全部无验证地信任返回值的形状。

### 2.3 MIOSUB-3A：`term.toLowerCase()` 崩溃的来龙去脉

**时间线：**

| 时间 | 事件 |
|------|------|
| 2025-11-30 | `merger.ts` 诞生，`item.term.toLowerCase()` 无 null guard |
| 2025-12-15 | `autoConfirm.ts` 复制了同样的 pattern |
| 2026-02-24 | 用户 605e55a7（macOS，第三方代理 localhost:8080）触发崩溃 → Sentry 3 events |
| 2026-02-26 | 修复 commit `d1f77cc`——**只修了 `merger.ts:21`，遗漏 10+ 处同一 pattern** |
| 2026-02-24 | Released in v3.0.19，标记 Released |
| （3 个月平安无事） | 大部分用户用 Google 官方 API，responseSchema 正常生效 |
| 2026-05-21 | 用户 f99ea52d（Windows，yunwu.ai/wlai.vip 代理，余额不足）→ 回归 |

**根因链条：**

1. Gemini 官方 API 在服务端强制执行 `responseSchema`，保证返回 `{term, translation}`
2. 第三方代理剥离或忽略 `responseSchema`，LLM 返回自由格式 JSON
3. `JSON.parse → as GlossaryItem[]` 无运行时验证，`term` 可能为 `undefined`
4. `undefined.toLowerCase()` → TypeError

**单点修复的后果：**

修复只改了 `merger.ts:21`（LLM 新提取结果的循环），以下位置使用完全相同的 pattern 但未修复：

- `merger.ts:33`（existingGlossary 循环）
- `autoConfirm.ts:80-81`（已保存术语表 + 合并后术语）
- `GlossaryConfirmationModal.tsx:92,131,133,145`（确认弹窗 UI）
- `GlossaryManager.tsx:277,281,285,288`（术语表管理 UI）

三个月后同一个 crash 从不同路径冒出来。**grep 全局搜索旧 pattern 的成本：30 秒。不做的代价：3 个月后的回归 + 用户影响。**

### 2.4 对 CiteMine 的直接影响

| MioSub 的代价 | CiteMine 的规矩 |
|---|---|
| `JSON.parse → as T` 无验证 | 禁止模式 #4：`JSON.parse(...) as T` 无验证 |
| 296 个 interface 无法事后补 Zod | Zod 是唯一类型来源，从第一天执行 |
| 单点修复遗漏同一 pattern | 第一原则 #2：改一处，grep 全局 |
| 第三方代理破坏 responseSchema | LLM 输出 schema：`jsonrepair → JSON.parse → Zod.parse` |

**核心教训：TypeScript 类型 ≠ 运行时保证。** `GlossaryItem.term: string` 只是编译时约束。数据从 LLM JSON 输出经过 `JSON.parse → as GlossaryItem[]` 进入系统，没有运行时验证。第三方代理打破了 `responseSchema` 这个隐式契约，TypeScript 的类型系统无法拦截。

---

## 3. 可观测性三层体系：Sentry + Analytics + Trace

### 3.1 MioSub 已有的两层

**Analytics 层（37 个事件）**：

项目配置了 Amplitude + Mixpanel 双平台追踪，37 个 unique event，覆盖完整用户生命周期：`app_launched` → `workspace_generation_started`（含 30+ properties：模型、并发、术语表、说话人、第三方代理标志等）→ `workspace_generation_completed`（含 TokenUsageAnalytics：prompt/output/cached tokens + 估算成本）→ `app_closed`。

自动生成脚本 `scripts/extract-analytics.ts` 保证文档和代码同步。

**Sentry 层（36 个调用）**：33 个 `captureException` + 1 个 `setTag` + 1 个 `setUser` + 1 个 `setContext`。覆盖所有 catch 路径。`isExpected: true` 过滤预期错误减少噪声。

**唯一一个接近管线决策层的事件：** `step_fallback`——记录哪一步 fallback、为什么。但这是降级时的事件，正常执行路径无记录。

### 3.2 缺失的第三层：管线决策 trace

MioSub 不知道：

- 术语提取返回了几个 term、命中了几个 glossary 已有项、合并后保留了几个
- Whisper 的 confidence score 分布是什么样，哪些 segment 低于阈值
- 翻译批次的实际 chunk 边界在哪里，smart split 切对了还是切错了
- 第三方代理到底有没有遵守 `responseSchema`

在 MioSub 的复杂度下（2 个 API、fan-out/fan-in 管线），这一层空白还能靠 Sentry 堆栈 + 用户反馈倒推。但对 CiteMine（15+ 外部数据源、多层回环管线），**没有 per-step trace 就是盲人摸象**。

### 3.3 MIOSUB-3A 的可观测性盲区

这个 bug 三个月没人知道的原因：

1. pipeline 的 try-catch 吞了 TypeError，以 "Extraction failed" 日志形式处理，不是 unhandled exception → **Sentry 看不到**
2. 中国用户的系统代理阻断了 Amplitude/Mixpanel → **Analytics 看不到这些用户**
3. 用户自己余额不足，本来就跑不通，多一个 crash 体感无差 → **用户不会报**
4. 没有管线内部 trace → **无法从日志发现 glossary extraction 步骤的行为异常**

### 3.4 对 CiteMine 的直接影响

CiteMine 的失败模式是**静默降级 >> 显式崩溃**。S2 返回 `citationCount: null` → 过滤器排掉好论文 → 搜索结果少了 → 用户看到的是「结果不够全」而不是报错。15 步管线，任何一步静默降级都能导致最终输出「质量差」，而且表征完全一样。

三层缺一不可：
- **Sentry**：代码真的炸了
- **Mixpanel**：用户行为模式
- **自建 Tracer**：管线内部每一步的延迟 + 决策 + 降级原因

---

## 4. Sentry 调查体系：142 个 issue、20,574 行

### 4.1 规模

项目维护了独立的 Sentry 调查仓库 `docs/sentry-investigations/`：

| 指标 | 数量 |
|------|------|
| Issue 调查文档 | 142 个 |
| 总行数 | 20,574 行 |
| 周报 | 13 份 |
| 用户行为报告 | 3 个月（2-4 月各一份） |
| 最大单个调查 | MIOSUB-1H：1,085 行 |

### 4.2 MIOSUB-A 案例：1,072 行、三次修复、两次回归

这是整个调查体系中最具教育意义的案例——Windows 中文路径下 whisper.cpp 崩溃。

**问题**：用户的 whisper 模型文件在中文路径下（如 `F:\某某文件夹\ggml-small.bin`），Node.js `spawn()` 调用 whisper.cpp 时路径编码损坏，导致崩溃（exit code 0xC0000409 STATUS_STACK_BUFFER_OVERRUN）。

**三次修复，每次都以为修好了：**

| 版本 | 修法 | 结果 |
|------|------|------|
| v3.0.3 | `spawn({ shell: true })` | ❌ `cmd.exe` 用 CP936，UTF-8 路径被转码损坏 |
| v3.0.8 | Direct spawn（不经 cmd.exe） | ❌ Node.js → CreateProcess 这层修对了，但 MSVC C runtime 在 `main(argc, argv)` 时把 UTF-16 转成 CP936 |
| v3.0.11 后 | 修改 whisper.cpp C++ 源码：`MultiByteToWideChar(CP_UTF8)` 优先，fallback `CP_ACP` | ✅ 彻底修复 |

**根因追溯（四层编码）：**

```
Node.js spawn()
  → CreateProcess (UTF-16) ✅ 第二次修复解决了这层
    → MSVC C runtime converts to argv[] (CP936/GBK) ⚠️ 第二次修复没意识到这层
      → whisper.cpp codecvt_utf8::from_bytes() assumes UTF-8 ❌ 实际是 CP936
        → std::range_error → STATUS_STACK_BUFFER_OVERRUN 💥
```

**教训**：前两次修复都「看起来对」——`shell: true` 看起来合理，direct spawn 确实绕过了 cmd.exe。但根因在 whisper.cpp 内部的编码假设，不读 C++ 源码根本不会知道。每一层都有自己的编码行为，修对了一层只是把 crash 从这层推到下一层。

**为什么需要 1,072 行调查文档**：从最初的假设（exit code 误判为 0xC0000139）到两次回归的排查，每一步都详细记录了 hypothesis → investigation → conclusion。这个调查过程本身就是根因分析的教科书。

### 4.3 对 CiteMine 的直接影响

**Sentry 告诉你「出了问题」，但从 Sentry 到「理解问题」之间的距离，可以是 1,072 行的调查。** 如果 CiteMine 没有 per-step trace，每个管线问题都要写这种长度的调查日志才能定位——而 CiteMine 的管线步骤数是 MioSub 的 10 倍。

---

## 5. Fork 外部二进制：全链路掌控

### 5.1 决策过程

MIOSUB-A 的修复需要修改 whisper.cpp 源码（`codecvt_utf8 → MultiByteToWideChar`）。提了 PR 给上游，但合不合、什么时候合不在自己手里。用户今天就在用中文路径崩溃，等上游等不起。

**决策：fork 全部外部二进制（whisper.cpp / FFmpeg / yt-dlp / CTC aligner），用自己的 CI 编译再分发。**

从 Node.js spawn 到 C++ 文件读取，整条链路都是自己能改的代码。

### 5.2 与 CiteMine 的同构决策

| | MioSub | CiteMine |
|---|---|---|
| 外部依赖 | whisper.cpp / yt-dlp / CTC aligner | MuPDF / ONNX Runtime / NCNN |
| 踩到的坑 | CP936 编码假设、GPU 路径差异 | 跨平台编译、ORT symlink、NCNN Vulkan |
| 决策 | fork 全部二进制，自己 CI 编译分发 | 提取为 `@citemine/docext` npm 包，GitHub Actions 跨平台预编译 |
| 结果 | 全链路掌控，用户侧崩溃可直接修 | 4 平台 .node 文件，strip+LTO |

核心逻辑一样：**当产品质量受制于一个不能控制合并节奏的上游时，fork 不是造轮子——是把关键路径的控制权拿回来。**

---

## 6. 前端复杂度分析：42,000 行的字幕 IDE

### 6.1 子系统规模

MioSub 的前端本质上是一个**字幕 IDE**——不是一个简单的表单应用。三个月写了 42,000 行前端代码：

| 子系统 | 关键文件 | 约行数 | 对标 |
|--------|---------|-------|------|
| Zustand stores | `useAppStore.ts`, `useWorkspaceStore.ts` | 688 | — |
| 编辑器核心 | `SubtitleEditor`, `SubtitleRow`, `BatchHeader` | ~2,300 | Monaco Editor 迷你版 |
| 搜索/替换/高亮 + diff 预览 | `useSearchReplace`, `batchReplace`, `HighlightedText` | ~750 | VS Code Find & Replace |
| 视频播放器 + 自定义协议 + 流式转码 | `VideoPlayerPreview`, `videoPreviewTranscoder`, `useVideoPreview` | ~1,100 | 简易 VLC |
| 生成管线 UI | `pipeline/index`, `ChunkProcessor`, `BaseStep`, `ProgressOverlay` | ~6,670 | CI/CD pipeline dashboard |
| 字幕格式解析/序列化（SRT + ASS + JSON） | `parser`, `generator` | ~2,600 | 字幕格式 codec |
| 说话人系统 | `useSpeakerProfiles`, `SpeakerManagerModal`, `normalizer` | ~700 | 音轨 mixer 标签系统 |
| Workspace 逻辑 hooks | `useWorkspaceLogic/`（10 文件） | ~2,474 | — |

### 6.2 关键技术亮点

**SubtitleRow（751 行）**——单个行组件承载：inline 编辑、时间校验（`HH:MM:SS,mmm` round-trip）、6 级优先级背景色（corrupted → regression → multi-issue → overlap → duration → length → low confidence）、说话人选择器、右键菜单（Portal + 方向检测）、播放高亮同步（`isActive = currentPlayTime >= start && currentPlayTime < end`）。

**ASS 说话人颜色双向转换**——写入 ASS 时把 hex 转 BGR 生成 `Speaker_John_ab` 样式行，读回来时从 `[V4+ Styles]` 反向提取 `Speaker_*` 样式颜色还原成 hex。双语字幕用 `\rSecondary` / `\rDefault` reset tag 切换样式。这不是「支持 ASS 格式」——是理解 ASS 格式的内部结构并双向保真转换。

**搜索的防御性设计**——5000 条字幕以上跳过短 pattern、正则编译 50ms 超时、300ms debounce、match 结果用 Set 做 O(1) lookup。

**管线并发模型**——三把 semaphore（transcription / refinement / alignment）独立控制，glossary 和 speaker analysis 并行启动不阻塞 chunk 处理，中间结果用二分插入保持有序避免 O(N²)。

### 6.3 状态交叉爆炸

这些功能单独看都「不难」，但组合在一起状态爆炸：

- **筛选 × 播放同步**：筛选条件改了 → 可见行集合变了 → 当前高亮行可能不在可见集里 → 要不要自动跳到最近的可见行？→ 跳了之后视频播放位置要不要同步？
- **搜索 × 编辑**：搜索匹配结果是装饰层 → 用户编辑文字时匹配结果要实时更新 → 但不能每个 keystroke 都跑正则 → debounce → debounce 期间高亮和文本不一致
- **替换 × diff**：替换预览是第三套状态（原始 / 预览 / 确认后），用户可以逐条或批量确认，部分确认时列表混合两种状态
- **说话人 × 样式 × 视频**：改了说话人 A 的颜色 → 所有标记为 A 的字幕行样式同步更新 → 视频预览里的 ASS 渲染也要跟着变
- **批量操作 × 管线进度**：正在批量替换时新一批翻译结果从 Gemini 回来了，要不要合并？

### 6.4 与 CiteMine 前端的对比

CiteMine 前端本质上是**文本进、文本出**——Chromium 原生就擅长这个。没有视频播放 → 没有帧级同步 → 没有格式兼容 → 没有流式转码 → 没有 seek 限制 → 没有转码缓存。整条复杂度链路不存在。

CiteMine 前端最复杂的部分（DR 实时进度 + evidence 卡片流式出现）大概对标 MioSub 的 `ProgressOverlay` + `ChunkStatus`，但不需要帧级同步。MioSub 的 UI 复杂度是 CiteMine 的天花板参照。

---

## 7. 流式转码：Electron 里造一个流媒体服务器

### 7.1 问题

Chromium 的 `<video>` 只支持极少几种格式（mp4 / webm / m4v）。用户打开一个 MKV，需要转码后才能预览。但等整个视频转完再播放体验太差——需要**边转码边播放**。

### 7.2 自定义协议架构

注册了 `local-video://` 自定义协议（Electron `protocol.registerSchemesAsPrivileged`），本质是在 Electron 里造了一个微型流媒体服务器。

**两套服务模式共用一个协议：**

- `local-video://file/<path>?static=true` → 正常 Range 请求，标准 HTTP 206，Chromium 随便 seek
- `local-video://file/<path>`（无 static）→ `TailingReader`（`tail -f` 式 Readable stream），200ms 轮询新数据，30 秒无新数据超时断开，返回 `Content-Range: bytes N-/*`（总长度未知）

**`TailingReader`（`main.ts:121-189`）**：Node.js Readable stream，`fs.open` 打开文件，64KB chunk 读取，EOF 时 200ms 后重试，30 秒 idle 超时。直接作为 Electron `Response` body 返回。

**FFmpeg 输出配置**：
```
-movflags frag_keyframe+empty_moov+default_base_moof  # 分片 MP4
-frag_duration 1000000                                  # 1 秒 fragment
-g 30 -keyint_min 30                                    # 每秒一个关键帧
-ar 48000                                               # 防止 Chromium 加载整个音轨
```

`empty_moov` 让 Chromium 不用等完整 moov atom 就能开始解码。`frag_keyframe` 保证 1 秒粒度的 seek（转码完成后）。

**热切换**：转码完成瞬间从 growing 模式（TailingReader）切到 static 模式（Range 请求），保存当前播放时间，切完恢复。用户感知连续，底层协议处理完全换了一套。

**Seek 三层防御**：`seekTo` / `handleSeek` / 键盘 ArrowRight 全部 clamp 到 `transcodedDuration - 0.5s`（0.5s margin 因为最后一个 fragment 可能还没写完）。

**转码缓存**：key = `v${CACHE_VERSION}|${filePath}|${mtimeMs}|${size}` 的 MD5。改了 FFmpeg 参数就 bump `CACHE_VERSION`，旧缓存自动失效。启动时 `enforceCacheLimit()` 清理到 3GB 以下。

### 7.3 状态复杂度

流式转码和所有已有功能交叉：

```
用户打开一个 MKV → 格式不支持 → 启动流式转码 →
转码进行中，视频只能顺序播放 → 字幕同步只能单向 →
用户点了搜索结果想跳到第 47 行 → 那行对应的时间点转码还没到 →
怎么办？等转码追上？跳过视频同步只跳字幕？提示用户？
```

### 7.4 对 CiteMine 的影响

CiteMine 完全不需要这个量级的东西。最复杂也就是 PDF.js 渲染 + SSE 文本流。MioSub 在 Electron 的能力边界上拓荒了一圈，CiteMine 是在 Chromium 的舒适区里做事。**能顺着平台能力走就顺着走，不要硬扩展平台不支持的东西。**

---

## 8. Web → Electron 迁移债：管线困在 renderer 里

### 8.1 历史

项目最初是纯 Web 应用，AI 生成管线写在前端（`src/services/generation/pipeline/`，6,670 行）。后来发现纯 Web 无法调用外部二进制（Whisper / FFmpeg），迁移到 Electron。

外部二进制正确地放在了 main process。**但管线编排逻辑没有搬。**

### 8.2 当前架构的 round-trip 问题

端到端（End-to-End）流程中，renderer 和 main 之间来回跳至少 6 次 IPC round-trip：

```
Main Process                          Renderer Process
─────────────                         ─────────────────
用户点"开始"
  → yt-dlp 下载视频
  → ffmpeg 提取音频
  → IPC: onGenerateSubtitles ────────→ 收到音频路径
                                        → IPC: readLocalFile ──→ Main 读文件
                                        ← 拿到 buffer ←────────┘
                                        → Web Audio API 解码
                                        → IPC: getAudioInfo ──→ Main 调 ffprobe
                                        ← 拿到 duration ←─────┘
                                        → generateSubtitles() 开始
                                          → IPC: whisper 转录 ──→ Main 调二进制
                                          ← segments ←──────────┘
                                          → Gemini API（直连，不经 Main）
                                          → IPC: progress 推送 ─→ Main 转发给 E2E UI
                                        → 生成完成
                                        → IPC: getVideoInfo ──→ Main 调 ffprobe
                                        ← 拿到分辨率 ←────────┘
                                        → 生成 ASS/SRT 内容
  ← IPC: sendSubtitleResult ←────────── 返回字幕
  → ffmpeg 烧录字幕到视频
  → 完成
```

音频文件从磁盘到 main 到 renderer 穿越了一次 IPC 序列化边界——一个可能几十 MB 的 buffer。

### 8.3 为什么搬不动

管线和 renderer 的耦合点：

- `generateSubtitles()` 直接读写 Zustand store（`updateChunkProgress`、`onIntermediateResult`）
- `BaseStep` 的 semaphore 和 abort signal 引用 renderer 内存对象
- Glossary/Speaker 的并行启动和 chunk 处理共享 renderer 内 Promise
- 搬到 main 意味着所有状态交互变成 IPC 消息——78 个 IPC handler 还要再加一批

### 8.4 暴露 API 的困境

想给外部程序或 agent 调用时，两条路都难受：

- **renderer 开 HTTP 服务**：安全模型倒过来（`contextIsolation: true` 的设计初衷是 renderer 不该有 server 能力），窗口最小化/隐藏时行为不确定
- **main 开 API + IPC 转发**：三层 round-trip，三个边界零验证，外部调用者的畸形参数穿透三层才爆炸

而且 renderer 有 UI 生命周期——窗口关了管线就死了。Agent 调用通常是 headless 场景。**管线和 UI 绑死意味着无 UI = 无管线。**

### 8.5 对 CiteMine 的直接影响

CiteMine 从第一天就是 API-first：

```
外部调用者 → HTTP/MCP → Hono routes → Services → 管线
                                         ↓
                                    SSE 推事件（可选）
```

管线在 Node.js 进程里，没有窗口概念，没有 IPC，Zod 在入口验证一次，后面全程类型安全。MCP 工具就是 HTTP endpoint 换了个壳——加一个 tool 就是加一个 route，零架构改动。前端只是众多消费者之一。

**每一个「当时合理」的决策**：
- Web → Electron 时管线没搬到 main → 管线已跑通，搬过去要全部重写 IPC
- IPC 用 `any` → 只有自己的代码两端调用
- 296 个 interface 没用 Zod → 两个 API，responseSchema 在服务端强制

**叠加后的结果**：管线在 renderer + IPC 无验证 + 外部二进制依赖 + 视频同步状态 + 说话人元数据 + 格式序列化——网里改任何一个节点都要动其他五个。

---

## 9. LLMService 抽象层：2,000 行代码、零消费者

### 9.1 已完成的架构

| 组件 | 行数 | 功能 |
|------|------|------|
| `ILLMAdapter` 接口 | 105 | 统一调用签名 `generateObject<T>(options)` |
| `BaseAdapter` | 229 | retry + timeout + abort 通用逻辑 |
| `GeminiAdapter` | 239 | Gemini SDK 封装 |
| `OpenAIAdapter` | 684 | OpenAI SDK + 中转站兼容（最复杂） |
| `ClaudeAdapter` | 406 | Anthropic SDK 封装 |
| `LLMService` 单例 | 128 | per-step provider 路由 + adapter 缓存 |
| `ModelCapabilities` | 281 | OpenRouter 16,000 行模型数据 + 模糊匹配 + 能力解析 |
| `StepProviders` 类型 | — | per-step 配置（润色用 Gemini、翻译用 Claude、校对用 GPT-4o） |

能力矩阵已画好：`JsonModeCapability = 'full_schema' | 'json_only' | 'none'`，`audioInput: boolean`，`reasoning: boolean`。

模型名模糊匹配甚至处理了中转站的 `(特价)gemini-2.5-flash` 这种奇葩 ID（`normalizeModelName` 去掉括号前缀）。

### 9.2 为什么接不上去

管线的每一步都**直接调用 Gemini SDK**，不经过 `llmService.getAdapterForStep()`。grep 结果：零个消费者。

接入的难度不在于写 adapter——已经写好了。难在于管线的每一步都隐式依赖 Gemini 的特性：

| 管线步骤 | 对 Gemini 的隐式依赖 |
|----------|---------------------|
| 润色（Refinement） | `responseSchema` 服务端强制 JSON + 音频原生输入 |
| 翻译（Translation） | `responseSchema` + Gemini 特有的 `safetySettings` |
| 术语提取（Glossary） | `responseSchema`（`term.toLowerCase()` 的根因） |
| 说话人分析（Speaker） | 音频输入 + JSON 输出 |
| 校对（Proofread） | `responseSchema` + 批量处理 prompt 格式 |

接入 LLMService 后，每一步要：先查能力 → 有 `full_schema` 就用 structured output → 只有 `json_mode` 就改 prompt → `none` 就走 `jsonrepair` → 需要音频但 provider 不支持就强制走 Whisper 前置。**5 步 × 3 种能力级别 = 15 条路径**，每条都要测。

而且 MioSub 的 provider 是**异构的**——不同 provider 的能力维度不同（音频输入 / JSON 模式 / reasoning），组合出来的管线形状也不同。CiteMine 的 LLM 调用全是 text → text，所有 provider 同构，换 provider 只需要换 endpoint。

### 9.3 测试矩阵爆炸

- Gemini 官方 + responseSchema ✅
- Gemini 中转站 + 可能丢 responseSchema ⚠️
- OpenAI 官方 + structured output ✅
- OpenAI 中转站（SiliconFlow/OneAPI）+ 可能不支持 structured output ⚠️
- Claude 官方 + 无 JSON mode + 无音频 ⚠️⚠️
- 本地 Ollama + 无 schema + JSON 不稳定 ⚠️⚠️⚠️

每多一种 provider，不是多一条路径——是和已有 5 个步骤交叉出 5 条新路径。2,000 行抽象层和 6,670 行管线之间差了一个「胶水层」，这个胶水层的复杂度可能比抽象层本身还高。

---

## 10. 产品设计锁定架构：「一键生成」vs 步骤可编排

### 10.1 管线拆分的产品矛盾

首页的核心设计是「一键生成字幕」——一个大按钮，输入视频，自动完成。整个 UI 的心智模型是：**用户不需要知道管线有几步。**

拆分步骤意味着暴露步骤给用户。但产品定位是「一键」——用户不应该关心转录、润色、对齐、翻译。一旦 UI 出现「只跑翻译」「只跑校对」，产品从「工具」变成「工作台」，目标用户从「想要字幕的人」变成「懂字幕工作流的人」。

### 10.2 设置页锁定单 provider

设置页按「只有 Gemini + Whisper 两个 provider」设计：一个 API key + 一个可选端点 + Whisper 二选一。干净、简单、用户友好——但这个 UI 结构锁死了只能有一个 LLM provider。

接入 per-step provider 需要设置页重设计（简单/高级双模式 + provider 选择器 + 能力矩阵展示 + preflight check UI），工作量不亚于后端改造。

### 10.3 三件事互相锁死

1. **拆分 pipeline**：步骤解耦 + 数据格式定义 + abort/retry 重写
2. **接入 LLMService**：胶水层 + 15 条降级路径 + per-step 路由
3. **UI 重设计**：ProgressOverlay 动态步骤 + 设置页双模式 + preflight check

三件事要么一起做，要么都不做。估计全程使用 AI 辅助编码，时间不少于 200 小时：

| 工作 | 预估 |
|------|------|
| 管线拆分（后端） | ~40h |
| LLMService 接入 | ~30h |
| 设置页重设计 | ~30h |
| 管线 UI 重设计 | ~25h |
| IPC 层改造 | ~15h |
| 测试矩阵 | ~40h |
| 回归修复 | ~20h |
| **总计** | **~200h** |

---

## 11. 「完整体」的本质

MioSub 不是代码质量差——恰恰相反。142 个 Sentry 调查文档、37 个 analytics event、自定义流媒体协议、fork 上游 C++ 修编码 bug、搜索/替换带正则+diff 预览+性能防御、ASS 格式双向保真转换、管线三把 semaphore 并发控制——这些单拿出来都高于行业平均水平。

**技术债和代码质量是两个独立维度。**

技术债不是因为代码写得差——是因为决策在信息不完整时做出的，后来环境变了但决策没法跟着变：

| 决策 | 当时为什么合理 | 现在的代价 |
|------|-------------|-----------|
| Web → Electron 时管线没搬 | 管线已跑通，搬过去要重写 IPC，不确定 Electron 是最终形态 | 6 次 IPC round-trip，暴露 API 极其困难 |
| IPC 用 `any` | 只有自己的代码两端调用，类型一致性靠编译器 | 外部调用者（agent）无法安全接入 |
| 296 interface 不用 Zod | 两个 API，responseSchema 服务端强制 | 第三方代理打破契约时无防御 |
| 管线硬编码 Gemini | 当时只有 Gemini 支持音频+JSON | LLMService 2000 行写好了接不上去 |
| 首页「一键」设计 | 用户体验最优 | 锁死了单 provider + 不可拆分步骤 |

每个单独合理的决策，积累两三个月后，组合成一个谁也动不了的整体。**复杂度守恒——42,000 行代码把「字幕生成+编辑」这个问题域填满了。** 新功能需要的「空间」被现有架构占了，要加就要先腾位置，腾位置就是重构，重构的爆炸半径太大。

**这就是为什么 CiteMine 的 CLAUDE.md 那么长、那么严格。** 规矩防的不是「写出烂代码」——是防**「合理决策在时间维度上的复利效应」**。既然知道终局是什么样，不如从第一天就按终局的标准来。

---

## 12. MioSub 经验 → CiteMine 规矩的映射表

| MioSub 的具体经历 | CiteMine CLAUDE.md 的规矩 | 原则编号 |
|---|---|---|
| `term.toLowerCase()` 单点修复 + 3 月回归 | 改一处，grep 全局 | #2 |
| `JSON.parse → as T` 零验证 | Zod 是唯一类型来源 | 编码原则 |
| MIOSUB-A 三次修复治表面 | 修根因，不治表面 | #1 |
| Web→Electron 管线没搬完 | 重构要么完整迁移，要么不开始 | #3 |
| fork whisper.cpp 修编码 bug | 全链路掌控关键路径 | #5 |
| 2000 行 LLMService 接不上去 | 面向用户心智建模，不面向实现 | #6 |
| 管线 6670 行铁板一块 | 管线流式连接，不设批处理边界 | #7 |
| 设置页锁死单 provider | 先问「该不该做」，再问「怎么做」 | #0 |
| LLM 中转站不遵守 schema | 代码管不变量，prompt 管质量 | #12 |
| 第三方代理打破 responseSchema | 调用者约定不是不变量 | #59 |
| Sentry 缺管线决策层 trace | 三层可观测性缺一不可 | 遥测计划 |
| 设置无 Zod + IPC 无验证 | 外部数据入口 `schema.parse()` | 编码原则 |

---

## 13. 信息来源

**项目代码**：`D:\onedrive\codelab\Gemini-Subtitle-Pro`
**Sentry 调查仓库**：`docs/sentry-investigations/`（142 个 issue，20,574 行）
**Analytics 事件文档**：`docs/analytics-events.md`（自动生成）
**MIOSUB-A 完整调查**：`docs/sentry-investigations/issues/MIOSUB-A.md`（1,072 行）
**MIOSUB-3A 调查**：`docs/sentry-investigations/issues/MIOSUB-3A.md`
**用户行为报告**：`docs/sentry-investigations/reports/user-behavior-report-2026-{02,03,04}/`
**UI 截图**：首页（一键生成大卡片）+ 设置页（单 Gemini key + Whisper 二选一）
