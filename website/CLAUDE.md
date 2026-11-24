# 宣传页与用户文档站（Fumadocs）

本目录专属约束，读到本目录文件时自动加载；跨目录规则在仓库根目录 `CLAUDE.md`。

一个 Next.js + Fumadocs 应用：`/[lang]` 是宣传页，`/[lang]/docs` 是用户文档，中英两份（`content/docs/zh|en`，`lib/i18n.ts` 用 `parser: 'dir'`）。README 的 logo 与截图也住在 `public/`，README 与站点共用一份。

- **本目录全部公开**：只放给用户看的内容。不链 `docs/`（私有仓库），不写实现细节、模型名、检索参数与内部推导；数字只写 README 里已核对过的结果数字。
- **按用户要做的事组织**：页面写成一个可完成的目标，开头写前提，操作以「确认结果」收尾；排错按症状写标题（写法见 `docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §8，私有）。
- 中英两份同步改：加页面时两边都加文件、两边的 `meta.json` 都排进去。
- 换截图时同步 README 与 `README.en.md` 的引用，`public/` 下的 png 由根 `.gitignore` 的 `!website/public/**/*.png` 放行。
- 不加 `hideLocale`：Fumadocs 16.19 下隐藏默认语言前缀会让侧边栏当前页的激活态在服务端与客户端不一致（React #418）。
- 验证：`yarn types:check`、`yarn lint`、`yarn build`。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

Fumadocs 的 API 也以官方文档为准：写页面 https://fumadocs.dev/docs/next/markdown.md ，页面组织 https://fumadocs.dev/docs/next/page-conventions.md ，全部页面 https://fumadocs.dev/llms.txt 。
