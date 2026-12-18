# b6-docs-consistency 交付记录

## 1. 处理的条目

**MCP-09 / PR-10（P2）：`find_similar` 移除后公开文档与技能说明未同步，工具总数过期**

- 根因：12-08 提交 `27271d06`（refactor(retrieval): … drop zero-gain search paths）删除了 MCP `find_similar`，只同步了代码、`docs/architecture.md` 与 `docs/plans/abandoned.md`。工具数「22」出自更早的 `8d499b2a`（skill）与 `c89bcf6c`（网站），之后没有人按代码重新核对。
- 以代码为准重新统计：`src/MCP.ts` 注册 14 个，`src/MCP/DomainTools.ts` 注册 7 个（`registerDatabaseTools` 3 个、`registerTrialAndDrugTools` 4 个），全部无条件注册，共 **21 个**；另有 3 个 prompt（`literature_search`、`evidence_check`、`citation_exploration`），不计入工具数。`src/MCP.ts:7` 的文件头注释本来就写 21。
  - 本地库：`search_library`、`read_paper`、`get_paper_details`、`get_corpus_overview`、`list_papers`
  - 论文库管理：`list_libraries`、`create_library`、`add_to_library`、`remove_paper`
  - 在线发现与入库：`search_online`、`get_references`、`ingest_papers`
  - 浏览器连接器：`browser_download`、`browser_download_status`
  - 临床、监管与数据库：`search_clinical_trials`、`get_trial_details`、`get_drug_label`、`get_drug_safety`、`database_guide`、`search_database`、`get_database_record`
- 做法与改动文件：
  - `README.md`、`README.en.md`：首段、徽章（`MCP-21_Tools`）、特性表、MCP 小节、CLI 小节中的 22 改为 21。
  - `website/components/Home/Copy/Zh.ts`、`En.ts`（首页文案）：22 改为 21。
  - `website/content/docs/{zh,en}/index.mdx`、`changelog.mdx`、`integrations.mdx`：22 改为 21；`integrations.mdx` 工具表删去 `find_similar`，用途改为「追查参考文献与施引文献」/「follow references and citing papers」。五组合计 5+4+3+2+7 = 21，与代码逐项一致。
  - `.claude/skills/citemine/SKILL.md`：标题改为 21；删去 `find_similar`，`get_references` 单列；逐个工具对照代码中的参数，补上原本漏写的 `search_library.sentenceFunctions`（`LIMITATION`/`FUTURE`/`GAP`，来自 `FILTERABLE_DISCOURSE_FUNCTIONS`）与 `get_database_record.dataCursor`。其余参数与默认值（`search_online` 默认 12、最多 50；`list_papers` 每页 50；`search_database` 的 14 个 source 等）核对后无误。

## 2. 回溯结果

- `docs/plans/abandoned.md` 第 32 行与 `docs/plans/2026-12-08-retrieval-path-convergence.md`：DR/MCP `find_similar` 已经放弃，底层 `getS2Recommendations` 只留给论文详情页「相似论文」（`GET /api/papers/:id/similar`）。因此 `docs/api-endpoints.md:143` 中的 `/similar` 端点说明是正确的，没有改动。
- `docs/architecture.md`、`docs/retrieval-pipeline.md` 和根目录 `CLAUDE.md` 提到 `find_similar`，都只是在记录它已被移除，属于正确表述，没有改动。
- 按任务要求，`docs/plans/`、`docs/research/`、`docs/reports/` 中的历史记录（如 `2026-11-25-landing-page-design-brief.md` 中的「22 个」）没有改动。

## 3. 调研证据

这是纯仓库内部问题，证据就是读码与检索：
- 用 `grep -n "server.tool("` 读取 `src/MCP.ts`、`src/MCP/DomainTools.ts` 并统计注册调用（来源质量：高）；工具参数读取自 `src/MCP.ts`、`src/Types/Domain.ts`、`src/Types/Database.ts`、`src/Types/EvidenceRead.ts`。
- 反向检索：在全仓（不含 node_modules 和私有历史文档）检索 `find_similar`、`22 个`、`22 MCP`、`22 tools`、`22_Tools`。改动后只剩上一节列出的三处「已移除」记录。`CLAUDE.public.md`、`extensions/`、`frontend/src/Lib/I18n/` 中没有工具数或工具名。

## 4. 实现决定

- 工具数取 21，不取「21 个工具 + 3 个 prompt」的写法：对外一直用「MCP 工具」这个口径，prompt 单独说明（skill 末尾已写）。
- `get_references` 的用途描述改为「参考文献与施引文献」：这与代码中 `direction: references|citations` 一致，不再暗示有相似文献功能。
- changelog 中「2026 年 11 月 · 首次公开发布准备」的条目也改成了 21。理由：该版本还没有正式发布（仓库只有 `v0.0.0-pkgtest` 和 docext 的 tag），它描述的是首发时的能力，首发时就是 21 个，写 22 会误导用户。
- skill 补写两个漏掉的参数：任务要求按工具逐条对齐参数要点，而这两个参数会影响外部智能体的用法。

## 5. 验证

- `yarn typecheck`：通过。`yarn lint`：通过。
- `yarn typecheck:website`：通过。`yarn --cwd website lint`：通过。
- `yarn build:website`：在 worktree 中失败，原因是 `website/node_modules` 是指向主工作区的软链，Turbopack 拒绝解析工作区根目录以外的文件（`Could not find the Next.js package`），与本次改动无关。改为把 `website/` 复制到临时目录，用 APFS 克隆的 `node_modules`（`cp -cR`）构建，构建成功（`.../b6-docs-consistency/sitebuild/`）。构建产物中检索不到 `find_similar`，中文首页产物包含「21 个标准 MCP 工具」。
- `yarn format:check`（只检查 `src/`）：与基线相同，只有 `src/Providers/CLAUDE.md` 一条。
- 前端 i18n 没有改动，因此没有跑 `yarn test:frontend`。

## 6. 提交

- `649c1fa0` docs: drop removed find_similar and correct MCP tool count to 21

## 7. 未处理与风险

- `src/Types/MCP.ts:43` 的 `mcpFindSimilarSchema` 在全库没有引用，是死代码。PR-10 建议删除，但本任务规定不改 `src/`，留给后续代码批次（参见 21-routes-types 报告 RTE 条目）。
- worktree 中软链的 `website/node_modules` 使 `yarn build:website` 无法直接运行。主会话合并后，可以在主工作区（真实的 `node_modules`）再构建一次确认。
- 工具数今后再变时，需要改的地方有：README 中英文各 5 处（包括徽章）、网站首页文案中英文各 4 处、文档 index/changelog/integrations 各处，以及 SKILL.md 标题。目前没有从代码自动生成这些数字的机制。
- 正式库不需要同步。
