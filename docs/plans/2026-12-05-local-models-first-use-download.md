# 本地模型首次使用时下载

> 日期：2026-12-05
> 状态：已实施（macOS arm64 本机验证）；Windows、Linux 安装包与离线环境未实测
> 研究类型：验证型（12-04 安装包体积与 Tauri 调研的第一步）
> 前置：`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md` §8.4 第 2 条、`docs/plans/2026-11-23-open-source-release.md` §8.2

## 1. 问题

macOS 安装包 506 MB，其中四个本地模型（版面、表格、字形、语篇）压缩后占 261 MB，是最大的一块。用户 12-04 要求安装包大幅缩小；12-04 的调研比较了换 Tauri 壳与模型改为首次下载，用户 12-05 定先做模型下载（「先做模型下载吧」）。

目标：安装包不带模型；装好后第一次打开时在后台下载；下载期间检索、问答照常可用，只有本地 PDF 提取等模型就绪。

## 2. 调研结论（12-04）

### 2.1 体积

本机拆 `release-desktop/CiteMine-0.1.0-mac-arm64.dmg`（UDZO）实测：

| 部分 | 压缩后 |
| --- | --- |
| 本地模型 | 261 MB |
| Electron | 113 MB |
| 原生模块（docext 与 ONNX Runtime 42 MB、lancedb 38 MB、其他） | 93 MB |
| 后端 SEA | 39 MB |

单独打包的对照（同日、UDZO / ULMO）：后端带模型 440 / 379 MB，后端不带模型 175 / 127 MB，Electron 外壳 126 / 90 MB。

### 2.2 换 Tauri 的调研

四个维度（前端兼容、壳功能映射、打包分发、工程代价）的结论记在 §6，不在本次范围内实施。

### 2.3 证据账本

| 主张 | 来源 + 类型 | 访问 | 实际支持 | 反证 | 适用性 | 质量 | 何时复查 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 模型压缩后占 dmg 的 52% | 本机拆分实测 | 12-04 | 各部分 gzip 大小 | — | macOS arm64 | High | 换模型时 |
| HF 的 resolve 地址支持断点续传 | 本机 curl 与 impit 实测 | 12-05 | `Range` 返回 206 与正确的 `content-range` | — | 直接适用 | High | — |
| hf-mirror.com 对这个仓库只做 308 重定向到 huggingface.co | 本机 curl 实测 | 12-05 | 新仓库与 PaddlePaddle 的热门仓库都是 308 | 镜像对热门文件可能有缓存，未见 | 国内用户 | Medium | 国内网络实测时 |
| impit 的 `timeout` 覆盖整个响应体 | 本机实测：800 ms 超时下 5 MB 文件读取中途失败 | 12-05 | 报 `reqwest::Error { kind: Body, source: TimedOut }` | — | 大文件下载 | High | impit 升级时 |
| 上游许可证：PP-DocLayoutV3 Apache-2.0，TATR 与 BiomedBERT MIT，PubTables-v2 CDLA-Permissive-2.0 | HF API `cardData.license` | 12-05 | 四个仓库的元数据 | — | model card | High | — |

## 3. 设计讨论

### 3.1 决定 1：先做模型下载，壳暂不换

12-04 的调研里，换 Tauri 在 macOS 与 Windows 上能再省约 75–105 MB，但要用 Rust 重写壳（估 800–1,150 行）、三平台各一套测试驱动，Linux 桌面版的最低系统升到 Ubuntu 22.04，还有几处浏览器行为要在壳里补。我建议先做不碰壳的一步：模型首次下载。用户同意（「先做模型下载吧」）。

### 3.2 决定 2：下载源

用户 11-29 已定权重只放 Hugging Face。下载顺序我定为先 huggingface.co，失败再 hf-mirror.com；设了 `HF_ENDPOINT` 就只用它。12-05 我问过用户选哪个下载源，用户没有选，按推荐做。

实测发现 hf-mirror.com 对这个仓库只做 308 重定向回 huggingface.co，最终数据走的仍是 HF 的 CDN（`us.aws.cdn.hf.co`）。所以「失败换镜像」在国内网络下可能没有用，要等国内实测再定是否需要第二个真正独立的源（§5）。每个文件都按清单的 sha256 校验，走任何源都防得住篡改。

### 3.3 决定 3：不发带模型的安装包

用户选「只发不带模型的版本」。离线机器把模型目录拷过去、用 `CITEMINE_MODELS_DIR` 指向它。原先保留的 `build-sea.mjs --with-models` 在 12-05 移除 LFS 时一并删除（§3.7）。

### 3.4 决定 4：HF 仓库与许可证

用户提供了写权限的 token（放在 `~/.cache/huggingface/token`，未经过对话），由我建仓库并上传。仓库 `Corvo007/citemine-models` 公开，revision `4afb17b376ad84396c582dc5a349abe46f061089`。上游模型照抄原许可证；自己训练或微调的权重（表格、字形、语篇），用户选 Apache-2.0。

### 3.5 决定 5：下载不做成 TaskRegistry 任务

`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md` §8.4 原设想用 TaskRegistry 长任务。实施时改为守护进程级的后台作业，和模型能力表的每日刷新一样：
- 它不由某个请求发起，没有观察者，也不需要取消。
- TaskRegistry 的任务会挡住空闲退出。下载挡住空闲退出没有必要：关了应用就停，下次启动从 `.part` 续传。
- 等模型的是 PDF 提取，它本身跑在上传或检索的任务里，那个任务会让守护进程保持运行。

### 3.6 决定 6：什么时候开始下载

不在每个守护进程启动时都下：CLI、MCP、冒烟测试也会拉起守护进程，它们不该悄悄下 300 MB。开始下载的时机有三个：
1. 引导页挂载时 POST 一次（11-30 用户的想法：用户填 API Key 的那一两分钟里模型就在下）。
2. 有可能解析 PDF 的运行开始时（在线检索、DR、入库），原有的预热入口改为先开始下载。
3. 本地提取真遇到 PDF 而模型不全时，先开始下载再等。

守护进程启动时只续传已经开始过的下载（模型目录已存在）。

### 3.7 决定 7：仓库移除 Git LFS，开发环境也下载模型

用户 12-05 要求「移除仓库的lfs文件，然后清理lfs依赖」，并问不装 git-lfs 以后拉代码是否有问题。原计划是拆仓库时再做（`2026-11-23-open-source-release.md` §8.2 第 3、4 步），现在提前做了：

- `resources/models/` 从仓库删除。本机的 8 个文件按清单核对 sha256 后，移到开发数据目录 `data/models/` 并记为已校验，不用重新下载。
- 「构建自带模型」这条路径整个删掉：`localModelsLocation()` 只剩 `CITEMINE_MODELS_DIR` 与数据目录两种来源，打包脚本的 `--with-models` / `--no-models` 开关也删了。开发与发布从此走同一条下载路径，新克隆的开发环境首次使用时下载。
- 删除 `.gitattributes` 与四个 LFS git hook（`post-checkout`、`post-commit`、`post-merge`、`pre-push`，只剩 lint-staged 的 `pre-commit`），清掉本仓库 `.git/config` 的 LFS 段；用户的全局 git 配置不动。
- `tokenizer-fixture.jsonl`（7 MB，语篇模型的分词核对样本，只用于验收）不放 HF，移到 `scripts/fixtures/discourse-tokenizer-fixture.jsonl`；`discourse-check-model.ts` 先找模型目录里的，没有再用它，重跑结果为 5,000 行、0 处不一致。
- 读模型的开发脚本（5 个 `glyph-*.ts`、`test-docext-lifecycle.mjs`）改为从 `localModelsLocation()` 或 `data/models` 读。

没有做：历史提交与 GitHub 的 LFS 存储里仍有这些文件。要清掉得改写历史、强制推送，并删除远端 LFS 对象；这些都不可逆，没有做。本机 `.git/lfs` 缓存（938 MB）在远端有副本，经用户同意后删除（§5）。

## 4. 设计

### 4.1 模型放在哪里

`Lib/LocalModels/Manifest.ts` 的 `localModelsLocation()` 是唯一的入口，版面、表格、字形（docext）与语篇模型都从这里取目录：

1. `CITEMINE_MODELS_DIR`（`override`）：只读，不下载
2. `<数据目录>/models`（`downloaded`）：发布版与开发环境都用它，开发时是仓库 `data/models/`

12-05 移除 LFS 之前还有第三种来源：构建自带的 `resources/models`（`bundled`），开发环境与 `--with-models` 的离线包会用到。移除 LFS 时连同这条路径一起删了（§3.7）。

原来 `LocalExtractor.resolveModelDir()` 与 `DiscourseModel.discourseModelDir()` 各读一遍 `CITEMINE_MODELS_DIR`，现在都改走它。

### 4.2 清单

`resources/local-models.json`：HF 仓库、revision（40 位提交哈希，不用 `main`，旧版本的安装包永远取到它自己的那份）、每个文件的路径、字节数、sha256 与分组（`extraction` 四个文件给 PDF 提取，`discourse` 四个给句子标注）。`Types/LocalModels.ts` 的 Zod 模式校验，坏清单直接抛错。

换模型的步骤：往 HF 仓库推新提交（不改写历史）→ 更新清单的 revision 与哈希 → 开发环境的 `data/models/` 下次启动按新清单重新下载。测试未发布的模型时，用 `CITEMINE_MODELS_DIR` 指向它所在的目录。

### 4.3 下载（`Lib/LocalModels/Download.ts`）

- 顺序：先 `extraction`（PDF 提取必需），后 `discourse`（入库后才用）。
- 每个文件先写 `<文件>.<sha256 前 12 位>.part`，下完校验长度与 sha256 再改名；文件名带哈希，换了模型版本不会续上旧的半截文件。中断后用 `Range` 从 `.part` 续传；服务器不认 `Range`（返回 200）就从头写。
- 校验通过的文件记进 `<模型目录>/.checked.json`（路径 → sha256）。启动时只比对长度与这份记录，不重算 300 MB 的哈希；记录里的哈希与清单不同（换了版本）就重新下载。
- 每个源 `withRetry` 三次；30 秒收不到数据就断开重试；impit 的整体超时设为 2 小时，因为它覆盖整个响应体（§2.3）。所有源都失败时记下原因，状态为 `failed`。
- 开始前检查磁盘剩余空间（剩余部分加 200 MB 余量）。
- 遥测：成败各发一次 `local_models_download`（结果、源、耗时、失败原因）。

### 4.4 谁等模型、谁不受影响

- 本地 PDF 提取（`LocalExtractorThread`）：模型不全时先开始下载，再每 500 ms 检查一次，直到就绪；下载失败就抛错，这篇论文按原有路径记为提取失败，其他配置的 OCR 服务照常兜底。
- 预热（`prewarmLocalExtractor`）：模型不全时只开始下载，不预热。
- 句子标注（`DiscourseModel`）：模型不在时返回 null、不缓存；语篇组下完时守护进程重新启动标注队列。
- 检索、问答、在线检索、DR 的检索与写作都不需要这些模型。
- Docker 镜像同样不带模型（12-05 用户问「docker镜像就不能从hf上拉吗」后改）：下载到数据卷 `/data/models`，重建容器不再下载。原来认为「容器多在服务器上，第一次就该能提取」，不成立：服务器本来就要联网调模型 API，数据卷只下一次。这样构建镜像也不再需要 `git lfs pull`，外部用户自己构建不再消耗仓库所有者的 LFS 流量（`2026-11-23-open-source-release.md` §8.2 的问题）。不能访问 Hugging Face 的服务器挂模型目录并设 `CITEMINE_MODELS_DIR`。

### 4.5 接口与界面

- `GET /api/local-models` 读状态，`POST /api/local-models { action: "download" }` 开始或重试（`docs/api-endpoints.md`「本地模型」）。
- 前端 `Features/LocalModels/LocalModelsProgress.tsx`：一行进度（下载中每秒刷新），失败时给原因和「重新下载」；构建自带模型或已就绪时不显示。放在三处：引导页底部（挂载时开始下载）、论文库上传框下方、设置 → 入库与提取（启用本地提取时，就绪也显示）。

### 4.6 打包

- 所有构建（`build.mjs`、`build-sea.mjs`、`package.mjs`、Docker）都不带模型，仓库里也已没有模型文件（§3.7）。`package.yml` 不再区分标签构建与分支构建；`package.yml`、CircleCI 两个桌面作业与 `docker.yml` 都不再拉 LFS。
- `smoke-docker.mjs` 断言模型位于 `/data/models`，并把原生 API 断言从 4 改为 6（12-01 升级后一直没跟上，CI 里这一项本来就会失败）。

## 5. 实施记录与验证（12-05，macOS 27.2.1 arm64）

| 项目 | 结果 |
| --- | --- |
| HF 上传后逐个核对 | 8 个文件的大小与 sha256 和本地一致；4 个小文件从 HF 与 hf-mirror 各下一次核对 |
| 下载中途退出再续传 | 下到 40.6 MB 时退出进程；新进程从 `.part` 续传，33 秒下完 308 MB，全部哈希一致 |
| 文件损坏 | 截断已下好的 `glyph_cnn.onnx`：判为未安装，重下后恢复 |
| 坏的半截文件 | 写入 2 MB 错误内容的 `.part`：续传后哈希不符，删除重下，恢复，不留 `.part` |
| 下载的模型能用 | 同一篇 PDF：下载目录与仓库 `resources/models` 各提取一次，都是 48 个区域（47 段正文、1 个表格）；语篇模型版本 2026-11-14.3 |
| SEA 端到端 | 新数据目录：启动后状态 `missing`、目录不存在；POST 后开始下载；下载中上传 PDF，日志有「Waiting for the local PDF extraction models」，模型到齐后提取完成（`pdf_ocr:done`），88 秒全部下完。入库停在向量化，因为测试数据目录没有配置嵌入服务，与本次改动无关 |
| 冒烟 | `scripts/smoke.mjs`（新的不带模型压缩包）与 `yarn test:desktop` 全部通过 |
| 体积 | dmg 506 → 252 MB，zip 499 → 246 MB，SEA 压缩包 393 → 138 MB |
| 检查 | 后端与前端类型检查、`yarn lint`、前端 81 个文件 331 个测试全部通过 |

未验证：
- Windows 与 Linux 安装包的大小与首次下载。
- 国内网络下 huggingface.co 与 hf-mirror.com 的实际可用性（§3.2：镜像对本仓库只是重定向）。
- 下载过程中守护进程空闲退出：窗口开着时页面心跳会保持守护进程运行；只开 CLI、没有页面也没有任务时，下载会随空闲退出中断，下次续传。

## 6. 换 Tauri 的调研结论（12-04，未实施）

- **页面本身**：在 Playwright WebKit 下各页零报错，拖放上传、SSE、导出、富文本与 PNG 剪贴板、容器查询都通过。前端两处超出 Safari 16.4 的 API 已于 12-05 修复（`e508cdbb`）。
- **风险在壳**：下载（macOS 默认取消）、新窗口与 PDF（默认拒绝）、拖放（默认截获）、设置页离开确认（WKWebView 不触发 `beforeunload`，Dock 退出拦不住）、页面崩溃与加载失败恢复、睡眠唤醒、桌面版识别（`Lib/Platform.ts` 靠 UA 的 `Electron/`）都要用 Rust 补。估 800–1,150 行，约为现有 523 行 TS 的 2 倍。
- **打包分发**：Tauri 外壳 macOS 5–10 MB、Windows 3–7 MB、Linux deb 约 5 MB、AppImage 75–85 MB。Tauri 的更新器不依赖 Apple 签名，ad-hoc 签名的 macOS 也可能自动更新（源码与三个项目的说法，未端到端实测）；代价是不支持差分更新，AppImage 打包会改写资源里的二进制。
- **工程代价**：三平台各要原生 runner，macOS 只能测带插件的测试构建；Linux 桌面版最低升到 Ubuntu 22.04；本机磁盘不够编 Rust。
- **体积收益**：模型下载之后，macOS dmg 约 252 MB 中 Electron 占约 113 MB。换 Tauri 预计降到约 140 MB（UDZO）。

下一步（待用户排期）：在 CI 上做一个 Tauri 壳原型，测出三平台真实大小，并逐项验证上面的壳行为；通过后再决定是否替换，届时修订 10-26 文档 §3.8。

## 7. 来源

- 代码：`src/Lib/LocalModels/`、`src/Routes/LocalModels.ts`、`src/Types/LocalModels.ts`、`resources/local-models.json`、`frontend/src/Features/LocalModels/`
- 模型仓库：https://huggingface.co/Corvo007/citemine-models
- 上游：https://huggingface.co/PaddlePaddle/PP-DocLayoutV3 、https://huggingface.co/alex-dinh/PP-DocLayoutV3-ONNX 、https://huggingface.co/microsoft/table-transformer-structure-recognition-v1.1-all 、https://huggingface.co/datasets/kensho/pubtables-v2 、https://huggingface.co/microsoft/BiomedNLP-BiomedBERT-base-uncased-abstract-fulltext
- Tauri 调研来源见 12-04 会话的四份子任务报告；主要文档：https://v2.tauri.app/ 、https://www.fluxzy.io/resources/blogs/electron-to-tauri-migration-fluxzy-desktop 、https://paseo.sh/blog/i-was-wrong-about-electron
- 用户原话：「我要安装包小100倍」「先做模型下载吧」「只发不带模型的版本」；许可证选 Apache-2.0
