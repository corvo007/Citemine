# 宣传视频（Remotion）

本目录专属规范在读取本目录文件时自动加载；跨目录规范见仓库根目录 `CLAUDE.md`。

本目录为独立 Remotion 工程：`src/Root.tsx` 负责注册视频片段。`Promo` 为 YouTube 宣传片（设计见 `docs/plans/2026-12-05-youtube-promo-video.md`），每个场景对应 `src/Promo/` 下单一源码文件，共用部件在 `src/Kit/`；`CiteDemo` 为 11-28 的手写样片。图标与截图直接复用 `website/public/`（经由 `remotion.config.ts` 指定 public 目录），不另行复制静态资源。

- **演示画面须基于真实界面与真实结果**：产品镜头一律为真实应用录屏（`capture/`），不在 Remotion 中重画界面；所用运行标识与证据须在场景文件顶部注释注明。配色与字体对齐 `frontend/src/index.css` 的浅色设计令牌（定义于 `src/Tokens.ts`），前端令牌变更时须同步更新。
- **后期标注边界**：允许添加划线、圆环、推镜、变速与字幕条，严禁虚构产品尚不存在的功能、按钮或界面状态；凡与真实界面存在差异之处（含变速倍数），均须在场景文件注释中明确说明，画面上的加速须有标签注明。
- **片中数字只用可核对的值**：取自本次真实运行或 README 已核对的结果；数字与镜头内容不对应时不放（例如表格镜头的来源为出版社 HTML 时不写本地解析指标）。
- **字幕与中文字体**：字幕条为英文行加中文小字两行，固定底部安全区；中文字体是 Noto Serif SC 按 `src/Promo` 里 `zh="…"` 实际用字裁剪的子集。改动任何中文字幕后执行 `yarn fonts` 重建 `assets/fonts/DisplaySC.woff2`，`yarn types:check` 会校验子集与字幕是否同步。
- **段落间不清屏**：同一条录屏能连续完成的操作放进同一个录制场景，相邻镜头播同一条录屏的前后两段并让摄像机接着上一镜的机位走，不在中间插入清屏的文字卡（依据 `docs/research/2026-12-05-auday-promo-teardown.md`）。
- **录制流程**：守护进程运行于 `127.0.0.1:3000` 时，执行 `node capture/Record.mjs <场景> <临时目录>` 录制（场景定义在 `capture/Scenarios.mjs`），再执行 `node capture/Encode.mjs <临时目录> assets/clips/<名称>` 生成 30 fps 片段与同名 JSON（标记点、逐帧鼠标、文字坐标），`node capture/Sheet.mjs` 生成审片用的缩略图拼版。原始帧每段约 1 GB，编码后立即删除。
- **不入库的文件**：`out/` 渲染输出、`assets/clips/*.mp4` 录屏（可由 `capture/` 重录）与 `assets/audio/music/`（Mixkit 授权禁止再分发，来源与下载地址见 `assets/audio/SOURCES.md`）。
- 常用命令：`yarn studio` 预览、`yarn render` 导出宣传片、`yarn render:demo` 导出样片、`yarn types:check` 类型检查。
