# 公开文档目录：仓库文档、用户文档站与宣传页

> 日期：2026-11-24
> 状态：目录、迁移与站点骨架已完成；11-25–11-27 写了双语宣传页（按 `docs/plans/2026-11-25-landing-page-design-brief.md` 重做）、用户文档、DR 样例报告页与 llms.txt，12-05–12-08 已按官网首页改版重做 Hero 与编号收益卡片、重拍 2x 中英双语截图、替换 12 月 PROTAC / 铜死亡双语样例报告（含 H3 目录与分报告流程图）、更新 README 并新增中英环境变量参考页，尚未部署（11-27 部分文案细节待复核项见 `docs/reports/2026-11-28-gemini-11-27-work-review.md` §4）
> 上游：`docs/plans/2026-11-23-open-source-release.md`（`docs/` 整个不公开，§7 待处理项）；写法参考 `docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §7–§8

## 1. 为什么

开源计划定了 `docs/` 整个留在私有仓库，但 README 的英文版和截图在 `docs/` 下，公开后会图片全断、语言切换 404（`docs/reports/2026-11-24-readme-restructure.md` §7）。用户 11-24 要建一个公开文档目录，计划放三样东西：**仓库用的 md 文档、独立文档站、独立宣传页**（参照 MioSub 的 miosub.app）。

## 2. 决定

| 项 | 决定 | 理由 |
|---|---|---|
| 位置 | 仓库根 `website/` | 必须在 `docs/` 外；不沿用 MioSub「`docs/` 下放站点、私有内容靠 `.gitignore` 挡」的做法，这边 `docs/` 是整个不公开，例外会让规则失去二值性 |
| 形态 | 一个 Next.js + Fumadocs 应用：`/[lang]` 宣传页，`/[lang]/docs` 文档 | 与 MioSub 相同；共用组件、截图、i18n，一套构建与部署。用户问 Fumadocs 能否做到 Agentero 那样：能——`agentero.app` 本身就是 Next.js（页面里是 `_next/static` 与 turbopack chunk），文档站 `docs.agentero.app` 是 MkDocs Material，Fumadocs 的文档布局覆盖它的全部做法（侧栏、搜索、中英切换、上一页 / 下一页） |
| 英文 README | 移到仓库根 `README.en.md` | GitHub 常见放法，中英互链都在根目录 |
| README 截图与 logo | `website/public/screenshots/`、`website/public/logo.svg`，README 直接引用 | 截图只存一份，README 与站点共用；`.gitignore` 放行 `!website/public/**/*.png` |
| 其余 `docs/` 文件 | 不移 | `api-endpoints.md`、`architecture.md`、`retrieval-pipeline.md` 链着私有文档且讲实现细节，与 README 去技术细节（开源计划 §7）方向相反；`docs/assets/` 剩下的 24 张 gemini-rhetoric 图是调研用的 |
| 默认语言 | 中文，URL 一律带前缀（`/zh/docs`、`/en/docs`），`/` 由 middleware 改写到 `/zh` | 试过 `hideLocale: 'default-locale'`（MioSub 的配置）：Fumadocs 16.19 下中文文档页侧栏激活态服务端不渲染、客户端渲染，生产构建报 React #418，英文页正常；去掉后四类页面零报错 |

## 3. 现状（11-24）

- 提交 `32b46380`：`docs/README_en.md` → `README.en.md`，logo 与 6 张截图 → `website/public/`，两版 README 路径与互链已改，grep 已无 `docs/assets`、`README_en` 残留。
- `website/` 骨架：官方脚手架 `create-fumadocs-app`（模板 `+next+fuma-docs-mdx`，内置搜索，ESLint）生成后改为中英 i18n（`@fumadocs/language` 简体中文 UI 包）；去掉了脚手架的 OG 图与 llms.txt 路由（没有内容时没有用处，要时再加）。
- 宣传页只有标题、副标题、下载 / 文档两个按钮与一张快搜截图（文案取自 README 首屏）。
- 文档目录按用户要做的事排，7 页只有标题和描述：文档首页 / 开始使用 / 快搜与核对证据 / Deep Research / 论文库与导入 / 接入已有工具 / 遇到问题。
- 根 `package.json` 加 `setup:website`、`dev:website`、`build:website`、`typecheck:website`；`.dockerignore` 排除 `website`。
- 本目录规则在 `website/CLAUDE.md`（`AGENTS.md` 是它的软链；`next dev` 会往 `AGENTS.md` 补 Next.js 托管块，已预先写进去，工作区保持干净）。
- 验证：`types:check`、`lint`、`build` 通过；生产模式下 `/`、`/en`、`/zh/docs`、`/zh/docs/getting-started`、`/en/docs/troubleshooting`、中英搜索都实测可用，浏览器控制台零错误。

## 4. 下一步

- 写页面内容：先写「开始使用」，按 Agentero 调研 §8.1 第 3、4 条定「第一次搜到带出处的证据」的最短路径，写明前提（需要哪个 API key）；「遇到问题」的素材取自 `docs/reports/2026-11-22-desktop-first-install-oobe.md` 修过的几类问题，先确认应用里有对应的状态入口。
- 宣传页按 Agentero 调研 §7.1 的结构扩写（先立观点、按研究流程讲功能、正面回答迁移成本），浅色为主（§7.2）。
- 部署与域名未定；时机按开源计划 §5：开源与桌面版发布、实验室同学试用时。
- 开源拆仓时 `website/` 随代码进公开仓库。
