# 宣传视频（Remotion）

本目录专属约束，读到本目录文件时自动加载；跨目录规则在仓库根目录 `CLAUDE.md`。

一个 Remotion 工程：`src/Root.tsx` 注册片段，每个片段一个文件（现有 `CiteDemo`：点开引用 → 原文段落）。logo 与截图直接用 `website/public/`（`remotion.config.ts` 设了 public 目录），不复制一份。

- **演示功能的画面必须是真实界面、真实结果**：回答、证据、论文与段落取自真实运行，片段文件顶部注明出处（哪次运行、哪条证据）；配色与字体照 `frontend/src/index.css` 的浅色 token（`src/Tokens.ts`），前端改了 token 这里同步。
- 后期强调（划线、推镜、飞入的数字）可以加，但不画产品没有的功能、按钮或界面状态；和真实界面不同的地方写在片段文件的注释里。
- 渲染产物在 `out/`（被根 `.gitignore` 忽略），随时可从源码重渲。
- 命令：`yarn studio` 预览，`yarn render` 出片，`yarn types:check` 类型检查。
