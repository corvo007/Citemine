# 宣传页与用户文档站（Fumadocs）

本目录专属规范在读取本目录文件时自动加载；跨目录规范见仓库根目录 `CLAUDE.md`。

本目录为 Next.js 与 Fumadocs 构建的公开站点：`/[lang]` 为产品宣传页，`/[lang]/docs` 为中英双语用户文档（位于 `content/docs/zh|en`，`lib/i18n.ts` 采用 `parser: 'dir'`）。README 使用的图标与截图统一存放于 `public/`，与站点共享同一份资源。

- **公开内容边界**：本目录全部内容面向公开受众，禁止引用私有仓库 `docs/`，不披露内部实现细节、模型名称、检索参数与内部推导；量化指标仅引用已在 README 中核对的结果数据。
- **任务导向组织**：文档页面围绕用户可完成的具体目标展开，开篇交代前提条件，操作流程以「确认结果」收尾；故障排查页面以具体症状命名标题（写作范式见私有文档 `docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §8）。
- **双语同步维护**：新增或调整页面时，中英文目录与对应 `meta.json` 须同步更新。
- **截图资源同步**：更换截图时须同步更新 README 与 `README.en.md` 中的引用；`public/` 下的 PNG 资源由根目录 `.gitignore` 中的 `!website/public/**/*.png` 放行。
- **路由前缀约束**：不启用 `hideLocale`；在 Fumadocs 16.19 下隐藏默认语言前缀会导致侧边栏激活状态在服务端与客户端水合不一致（React #418）。
- **构建验证**：变更后依次执行 `yarn types:check`、`yarn lint`、`yarn build`。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

Fumadocs 的 API 也以官方文档为准：写页面 https://fumadocs.dev/docs/next/markdown.md ，页面组织 https://fumadocs.dev/docs/next/page-conventions.md ，全部页面 https://fumadocs.dev/llms.txt 。
