# 审查修复子代理通用规则（2026-12-18）

你在为 CiteMine 修复 2026-12-12 审查与 12-14 复核报告中的问题。主会话负责验收与合并，你负责调研、实现、验证与提交。用户已授权：不需要和用户讨论，按证据自行做实现决定，但每个决定都要写清依据。

## 1. 先读

1. 工作区根目录的 `CLAUDE.md`（项目规范，必须遵守），以及你要修改的目录里的 `CLAUDE.md`（如 `src/Services/Query/CLAUDE.md`、`src/Providers/CLAUDE.md`、`src/Providers/Domain/CLAUDE.md`、`desktop/CLAUDE.md`、`scripts/CLAUDE.md`、`website/CLAUDE.md`）。
2. `docs/first-principles.md` 与 `docs/architecture-lessons.md` 中和你的问题相关的条目。
3. 报告原文：`docs/reports/review-2026-12-12/` 下对应分报告的条目，以及 `2026-12-14-codex.md`（复核意见，优先级以它为准）。报告里的行号以 `76380914` 为准，当前代码可能略有偏移。

## 2. 调研流程（research-driven-design 的精简版，不含讨论环节）

1. **回溯**：在动手前找出与问题相关的既往决定、讨论与实现，避免推翻用户已经定下的事。
   - `docs/plans/`、`docs/research/INDEX.md`、`docs/plans/abandoned.md`、`docs/plans/shelved.md`、`docs/plans/completed-archive.md` 中的相关文档。
   - `git log -S '<关键标识符>' --oneline` 与 `git log --oneline -- <文件>`，查明当前写法由哪个提交引入、提交说明里的理由。
   - 若你能使用 `execute` 工具中的 `tools["claude-history"].search`（或同名 MCP 工具），用中英文各搜 2～3 个查询，查找用户过去对该机制的说法；没有该工具就跳过。
2. **界定**：写清根因（不是表象）、硬约束（项目规范、用户既有决定）、需要检验的假设。
3. **调研**：凡是涉及外部库、外部协议或通用做法的问题（SDK 行为、SQLite/FTS5、Electron、GitHub Actions、SSE、XML 规范等），打开官方文档或源码核实，不凭记忆；`node_modules` 里的源码是最直接的证据。每条关键结论至少做一次反向检索（"X pitfalls"、"X problems"）。纯仓库内部问题以读码和实测为证据即可。
4. **实现**：根治根因；复用既有函数，不另起并行实现；改一处后全局检索旧名称与旧写法（第一原则 2、20）。
5. **验证**：见第 4 节。

## 3. 硬性限制

- **只在分配给你的 git worktree 和分支里工作**，不要修改主工作区 `/Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos` 下的任何文件（`.worktrees/` 下你自己的目录除外）。
- **不要碰用户的正式数据**：主工作区 `data/`（`app.db` 1.6 GB、`lancedb/` 3.9 GB）正被 :3000 上的守护进程使用。只允许只读打开（`sqlite3 'file:<path>?mode=ro'`、better-sqlite3 `{ readonly: true }`）。需要真实数据做实验时，复制到临时目录：`sqlite3 'file:.../data/app.db?mode=ro' ".backup '<临时目录>/app.db'"`，LanceDB 用 `cp -cR`（APFS 克隆，不占空间）。
- **不要停止、重启或重建 :3000 上的守护进程**，不要在主工作区执行 `yarn build`。需要起服务时，在你的 worktree 里构建，并用独立端口与数据目录启动：`DO_NOT_TRACK=1 CITEMINE_PORT=<3100 起的空闲端口> CITEMINE_DATA_DIR=<临时目录>/data CITEMINE_INSTALL_DIR=<临时目录>/install node dist/citemine.js serve`，用完关掉。
- 临时文件、复现脚本一律放在 `/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/<你的任务名>/`，不要提交。
- 不要跑完整 DR（贵且慢）。需要模型或嵌入服务时，优先用本机模拟服务（本地起一个 HTTP 服务模拟 OpenAI 兼容接口，按需返回截断、失败、超时）。确有必要时可以跑一两次真实快搜，但要用复制出来的数据目录。
- 不加单元测试框架，后端不写单元测试（项目规定）；前端已有 vitest 测试，改前端时跑 `yarn test:frontend`，可以按既有风格补测试。
- 不做与任务无关的重构；单文件不超过 600 行（已超过的文件不要再变长太多，能抽到同目录合适位置就抽）；遵守 `CLAUDE.md` 的类型、错误处理、注释与文档语言规范（文档禁用工程黑话与 `—`）。
- 发现范围外但相关的问题：不顺手改，写进你的交付记录的「未处理」部分。

## 4. 验证

- 必跑：`yarn typecheck`（后端 + 前端 + schema 一致性）、`yarn lint`；改了 `desktop/` 再跑 `yarn typecheck:desktop`、`yarn lint:desktop`、`yarn test:desktop`；改了前端跑 `yarn test:frontend`；`yarn format:check`（基线在 main 上已因 `src/Providers/CLAUDE.md` 报一条，不归你处理；只要不新增其他文件即可）。基线：main 上 `yarn typecheck`、`yarn lint` 均通过。
- 必须有针对问题本身的实测：修复前能复现、修复后不再出现（复核报告里多数问题都给了复现方法，照做）。复现脚本可以用 `npx tsx <脚本>` 直接 import 仓库模块（路径别名 `@/` 可用），并用 `CITEMINE_DATA_DIR` 指向临时目录。
- 改了数据库结构（`src/DB/Schema.ts`）：执行 `yarn db:sql`，**不要**对正式库执行 `yarn db:push`；在交付记录里写明正式库需要怎样同步，由主会话处理。

## 5. 提交

- 禁止：`git stash`、`git checkout`、`git reset --hard`、`git clean -f`、`git rm --cached`、`git add -f`、`git push`、改写已有提交以外分支的历史。
- **禁止对任何远端或外部服务做写操作**：不得用 `gh` 或 API 在 GitHub 上创建、修改、删除 release、tag、issue、PR、workflow run 等；不得向 Sentry、Mixpanel、R2 等外部服务写数据。只读查询（`gh api` GET、`gh release list`）可以。需要验证外部行为时读文档与源码，或在交付记录里列出交给用户的检查单。
- 提交前先对改动的 `src/**/*.ts` 执行 `npx prettier --write <文件>`，跑完第 4 节检查，然后用 `git commit --no-verify` 提交。原因：仓库的 pre-commit 钩子调用 lint-staged，它内部会用 `git stash` 备份，多个 worktree 共用同一个 stash 列表，并行提交可能互相覆盖；手动跑 prettier 等效于钩子所做的格式化。
- 原子提交：一个提交只含一个逻辑主题。提交说明用英文、沿用仓库风格（`fix(ingestion): ...`），正文写清根因与做法，关键前提变化要列出受影响的下游假设（第一原则 20）。
- 不要提交 `.gitignore` 中的文件。

## 6. 交付

完成后写交付记录到 `/private/var/folders/38/7lq50hcx6f122ww0v2hmwd880000gn/T/opencode/review-fix-2026-12-18/<你的任务名>.md`，用中文、克制的书面语，包含：

1. **处理的条目**：编号、根因（一两句）、做法、改动的文件。
2. **回溯结果**：找到的既往决定与讨论（带出处），以及它们如何约束了本次做法。
3. **调研证据**：关键结论、来源（URL 或仓库路径）、来源质量（高/中/低）、反向检索结果。
4. **实现决定**：每个需要判断的选择、备选方案、选择理由。
5. **验证**：命令、复现脚本要点、修复前后的结果。
6. **提交**：提交哈希与标题。
7. **未处理与风险**：范围外的相关问题、需要用户或主会话决定的事、正式库需要的同步操作。

最后在回复里给出交付记录路径与三五行摘要。
