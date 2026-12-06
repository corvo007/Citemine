# 宣传视频（Remotion）

本目录专属规范在读取本目录文件时自动加载；跨目录规范见仓库根目录 `CLAUDE.md`。

本目录为独立 Remotion 工程：`src/Root.tsx` 负责注册视频片段。`Promo` 为 81.4 秒英文 YouTube 宣传片（11 镜「一句一镜」防晕有声版，设计见 `docs/plans/2026-12-05-youtube-promo-video.md`），每个场景对应 `src/Promo/` 下单一源码文件，统一时间轴与单行字幕在 `src/Promo/Subtitles.ts`，共用部件在 `src/Kit/`；`Pilot` 为 19.8 秒小样组合；`CiteDemo` 为 11-28 的手写样片。图标与截图直接复用 `website/public/`（经由 `remotion.config.ts` 指定 public 目录），不另行复制静态资源。

- **演示画面须基于真实界面与真实结果**：产品镜头一律为真实应用录屏（`capture/`），不在 Remotion 中重画界面；所用运行标识与证据须在场景文件顶部注释注明。配色与字体对齐 `frontend/src/index.css` 的浅色设计令牌（定义于 `src/Tokens.ts`），前端令牌变更时须同步更新。
- **后期标注边界**：允许添加划线、圆环、推镜、变速与字幕条，严禁虚构产品尚不存在的功能、按钮或界面状态；凡与真实界面存在差异之处（含变速倍数），均须在场景文件注释中明确说明，画面上的加速须有标签注明。
- **片中数字只用可核对的值**：取自本次真实运行或 README 已核对的结果；数字与镜头内容不对应时不放（例如表格镜头的来源为出版社 HTML 时不写本地解析指标）。
- **防晕镜头与原速交互规范**（12-06 定稿）：常规 UI 保持 `z = 1.0` 完整窗口静止，全片静态占比 ≥ 85%；仅在精读细字时做单次单向缓推（`z ≤ 1.55`、`OUT` 缓动零过冲、零缩放反转）；交互操作（点击、打字、筛选）一律保持 **1.0× 原速**，等旁白时只用干净静止停顿，禁止慢放凑时长。
- **一句一镜与窗外底边字幕**：每个视觉焦点绑定独立短旁白 MP3（`assets/audio/vo/`），杜绝半句话里塞多镜错拍；窗口整体略上移（`STAGE_FIT = 1.12, STAGE_CENTER_Y = 508`），在窗口底边外留出 `112 px` 暖白安全字幕轨（`SubtitleRail`，零遮挡 UI、零破折号），并由 `npx tsx capture/ExportSrt.ts` 从同一份 `src/Promo/Subtitles.ts` 导出 `out/promo.en.srt`。中文字体子集校验（`yarn fonts` / `SubsetFont.mjs`）在中文版启用 `zh="…"` 时生效，纯英文版自动跳过。
- **录制流程**：守护进程运行于 `127.0.0.1:3000` 时，执行 `node capture/Record.mjs <场景> <临时目录>` 录制（场景定义在 `capture/Scenarios.mjs`），再执行 `node capture/Encode.mjs <临时目录> assets/clips/<名称>` 生成 30 fps 片段与同名 JSON（标记点、逐帧鼠标、文字坐标），`node capture/Sheet.mjs` 生成审片用的缩略图拼版。原始帧每段约 1 GB，编码后立即删除。
- **不入库的文件**：`out/` 渲染输出、`assets/clips/*.mp4` 录屏（可由 `capture/` 重录）与 `assets/audio/music/`（Mixkit 授权禁止再分发，来源与下载地址见 `assets/audio/SOURCES.md`）。
- 常用命令：`yarn studio` 预览、`yarn render` 导出宣传片、`yarn render:pilot` 导出小样、`npx tsx capture/ExportSrt.ts` 导出同步 `.srt`、`yarn types:check` 类型检查。
