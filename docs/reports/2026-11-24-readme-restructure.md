# README 改版：结构、示例与截图（2026-11-24）

本文记录 11-24 对中英文 README 的全部改动：为什么改、改成什么形状、示例与截图各自出自哪一次运行、怎么复现、中途试过又撤回了什么、顺带发现并修掉的错，以及开源发布前还要处理的一处冲突。

相关文档：参考来源见 `docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §7–§8；删技术细节与「不链私有文档」的规则见 `docs/plans/2026-11-23-open-source-release.md` §7；因截图引出的判读改动见 `docs/plans/2026-11-04-evidence-relevance-explanations.md` 的两节 11-24 修订。

提交：`d06f1c85`（结构 + 新示例 + 新截图）、`1403ba35`（快速上手只讲桌面版）、`8d5f5f2a`（英文版同步）、`7de8f6d0`（删技术细节与私有链接）、`b6892faa`（规则入计划）。

## 1. 起因

用户看了 [`agentero.app`](https://agentero.app) 与 [`docs.agentero.app`](https://docs.agentero.app)，认为宣传页与文档站做得好，要求按同样的思路改造 README；随后要求换成两个学科的新示例与新截图，并在最后要求减少技术细节（「一方面是保护我们的工作，一方面是用户也不怎么关心」）。

从 Agentero 借的是三条写法（§7.1、§8.1）：先用一句观点给竞品定性，再按用户做事的顺序排功能，入门只给一个能完成的目标并写明「怎样算跑通」。没有借它的深色视觉——用户偏好浅色。

## 2. 现在的形状

中英文各 377 行，21 个章节一一对应，6 个可折叠块（全在常见问题）。

| 段落 | 作用 |
| --- | --- |
| 首屏 | 一句主张（替你读文献，每句话都回得到原文）+ 三个顾虑的答案（读正文与表格 / 跨源核对 / 本地与自选模型） |
| 观点屏 | 「通用 AI 读的是摘要。证据在正文和表格里。」把竞品归成一类，再把自己放到对面 |
| 一个问题，从找到证据到读懂领域 | 按一次研究的顺序走五步：提问 → 看出处 / 只列证据 → 跨源核对 → Deep Research → 追问与导出；末尾「你只需要判断你能判断的事」说明哪些参数不交给用户 |
| 效果展示 | 两份真实报告，分属药学与材料学（§3） |
| 接上你已经在用的工具 | Zotero、机构订阅、MCP 与数据源表 |
| 底下做了什么 | 一张「你看到的 / 为什么成立」表，只留结果数字（§6 之后的形态） |
| 快速上手 | 只讲桌面版，三步，全程不开终端 |
| 常见问题 | 竞品对比表挪到这里，另加数据会不会离开电脑、花多少钱、能否替代 Zotero、为什么不做推荐流 |
| 其他运行方式 | CLI / MCP 与 Docker |

两处结构性调整的理由：

- **竞品对比表进常见问题**：它是「还在犹豫的人」才看的内容，摆在前面会让页面以防守开场。
- **快速上手只讲桌面版**（用户 11-24）：桌面版的验收标准本就是「双击图标、引导页填 key 就能用，全程不见终端窗口」（`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md` §成功标准），快速上手里出现 `./citemine serve` 与它矛盾。CLI 与 Docker 移入「其他运行方式」。各平台首次打开被拦的提示（Gatekeeper / SmartScreen / `libfuse2`）来自 `docs/reports/2026-11-22-desktop-first-install-oobe.md` 的三平台实测，不是推测。

## 3. 示例与截图的出处

**用完整运行，不用续写运行。** 两份报告都另跑了一次写作续写（`dr-readme-protac`、`dr-readme-ssb`，用 11-21 之后的写作 prompt），但 DR 页头部显示的是该次运行自己的耗时、花费与 agent 数：续写只有写作阶段，显示 `$0.26 / 21 分钟 / 13 agent`，与正文里要写的整轮数字（`$1.57 / 48 分钟 / 29 agent`）对不上，读者一眼能看出矛盾。用户 11-24 选择「截图与数字都取完整运行」，续写报告保留在 `data/dr-readme-*.md` 与 `~/Documents/citemine-paid-run-backups/` 备查，不进 README。

| 文件 | 内容 | 来源运行 | 页面显示 |
| --- | --- | --- | --- |
| `docs/assets/quick-search.png` | 快搜（药学） | `q-1795498187820-7moa3i` | 混合检索 1m23s，55 段证据 / 36 篇论文 |
| `docs/assets/list-only.png` | 只列证据（材料） | `q-1795498435662-bygjbm` | 本库，63 段证据 |
| `docs/assets/mention.png` | `@` 点名论文 | 新建搜索页注入 `@Niessen` | 候选列表 4 条 |
| `docs/assets/deep-research.png` | DR 报告（药学） | `dr-test-1795196790533` | 47:42 · $1.57 · 29 agent · 已审核 1242 条证据 |
| `docs/assets/deep-research-materials.png` | DR 报告（材料） | `dr-test-1795062345879` | 44:53 · $1.06 · 24 agent · 已审核 1437 条证据 |
| `docs/assets/deep-research-timeline.png` | DR 时间线（药学） | `dr-test-1795196790533` | 时间线 2621 条事件 |

报告正文从 `queries.answer` 取出，存为 `data/dr-full-protac.md`（65 条引用：63 篇论文 + 1 条 ClinicalTrials.gov + 1 条 FDA 说明书）与 `data/dr-full-ssb.md`（95 条引用，全部为论文）。README 里的章节数、引用构成、候选论文数与审核证据数均照此核对，引文逐字摘自这两份文件。

材料学那例特意写明「没有可对照的监管数据库，跨源核对退回到文献之间」，并引用了报告自己交代检索缺口的那段——这比让读者以为覆盖完整更可信，也符合 DR 质量基线里「可用性披露单列一节」的要求。

## 4. 截图怎么拍的（可复现）

先试了内置浏览器，截出来只有 800×600，字发虚；改用桌面壳自带的 Electron 45（`desktop/node_modules/.bin/electron`），脚本在 `/private/tmp/.../scratchpad/shot/main.js`（临时目录，用完即弃，要点记在这里）：

- `BrowserWindow` 用 `useContentSize: true`，1280×800——低于 1000 px 前端会切窄布局（11-08 的经验）。
- 启动参数 `--force-device-scale-factor=1.5625`，`capturePage()` 出 2560×1600。
- 先加载同源首页，`executeJavaScript` 写入 `localStorage` 的 `citemine.lang=zh`、`citemine.theme=light`，再 `loadURL` 目标页——直接开目标页会跟随系统主题。
- 需要交互的截图（`@` 点名、DR 时间线标签页）另传一个 JS 文件，在截图前执行点击或 `insertText`。
- 最后 `sips -Z 2000` 统一到 2000×1250，与既有资产一致。

## 5. 中途试过又撤回 / 踩到的坑

- **续写报告配旧数字**：见 §3，撤回。
- **材料学科的快搜截图**：连跑三次都在证据栏顶部弹出英文报错横幅，改用「只列证据」顶替；修掉根因后重拍了干净的一张（`q-1795499575070-n5ckmx`），但最终 README 的材料位仍用「只列证据」，快搜位留给药学题。
- **`pkill -f "dist/citemine.js serve"` 匹配不到守护进程**（argv 是绝对路径），有一轮「重建并重启」实际还在跑旧进程，白跑一次检索。重启改用 `kill $(lsof -nP -iTCP:3000 -sTCP:LISTEN -t)` 并核对 `ps` 的启动时间。

## 6. 顺带发现并修掉的错

| 问题 | 处理 |
| --- | --- |
| 证据栏弹出英文报错「The model omitted an explanation…」，中文界面漏出模型报错原文 | 追到根因是摘句闸门，见 `2026-11-04-evidence-relevance-explanations.md` 的两节 11-24 修订（`aeb481c3`、`7c3a7d6c`、`1d29075a`、`54fc7a07`） |
| 「数据会离开电脑吗」写成「100% 本地」，与实际不符 | 改为逐条列明：问题与段落发给模型服务、论文段落入库算向量与检索时重排、云端 OCR 仅在用户主动开启时收到 PDF |
| 「要花多少钱」仍引旧示例的 $0.60 / $1.90 | 改为新示例的 $1.57 / $1.06 |
| 首屏统计数字与 Node / TS / React / SQLite 徽章 | 删除，首屏只留平台、MCP、许可证三枚 |
| 「进阶配置贴士」里 GPT-5 Responses 接口、参数自适应两条 | 删除，属实现细节 |

## 7. 发布前要处理：截图与英文版都在 `docs/` 下

`docs/plans/2026-11-23-open-source-release.md` §1 规定 `docs/` 整个不公开，但：

- README 的六张截图与 logo 在 `docs/assets/`；
- 英文版本身是 `docs/README_en.md`，中文版首屏链向它。

照现在的规则，公开仓库的 README 会图片全断、语言切换链接 404。**建议开源时把 `docs/assets/` 与 `docs/README_en.md` 移出 `docs/`**（例如仓库根的 `assets/` 与 `README.en.md`），而不是给 `docs/` 开例外——例外会让「`docs/` 不公开」这条规则失去二值性，以后每加一个文件都要判断一次。移动时要同步改两版 README 的图片路径与互链。

**11-24 已处理**：英文版移到 `README.en.md`，logo 与截图移到 `website/public/`（`logo.svg`、`screenshots/*.png`），上面第 3 节表中的 `docs/assets/` 路径现在对应 `website/public/screenshots/`。见 `docs/plans/2026-11-24-public-docs-website.md`。

## 8. 下一步

- 开源仓库建立时执行 §7 的移动，并复核 README 里不再有指向私有内容的链接。
- 宣传页与用户文档等开源与桌面版发布、实验室同学试用时再做，写法参考 Agentero 调研 §7–§8。
- README 里的数字（表格 F1、语篇精确率、两份报告的成本与引用数）随模型与管线变化会过期，改检索或提取后对照本文第 3 节逐条核对。
