# 7 月后提交审查：决定、实施与后续

日期：2026-10-22。审查报告：[2026-10-21-post-july-commit-review.md](../research/2026-10-21-post-july-commit-review.md)。分支：`post-july-review-fixes`（基于 main `24ba128`）。

## 用户决定（2026-10-21）

| 问题 | 决定 |
| --- | --- |
| 1000 词入库门槛 | 先做方案 A（Unicode 分词计数 + 阈值设置项）；方案 C 记录待做，后续可能让摘要入库 |
| DR 每次 search_library 重排 | 方案 A：DR 移除重排 |
| 数据库指南常驻全部 DR 角色 | A + C：原则和方法常驻工具描述，各源细节由 `database_guide` 按需读取 |
| 实验残留 | 全部清理；重排改为无条件拼标题 |
| 向量库 provenance | 保持现状（重建要求是对 7 月向量错配 bug 的必要保护） |

## 已实施

| 提交 | 内容 | 验证 |
| --- | --- | --- |
| `6164266` `1573869` | `Intl.Segmenter` 计词；`retrieval.minArticleWords`（默认 1000，0 关闭），入库、全文、HTML、浏览器连接器统一使用；设置页可调 | 9/9 门槛测试含中文用例、HTML 抽取 4/4；纯中文 8,496 字由 288 词变为 5,616 词 |
| `f935af5` | DR `search_library` 按 RRF 顺序取前 K，不重排；`rerankResults` 拆为 `rerank`（MCP 路由保留）与 `allCandidates`（快搜混合路径） | DR 路径 1.25 s、无重排分数，STEP 1 原始论文排第 1 |
| `5b0ec2c` | 指南拆为原则（2,233 字符，常驻）与细节（8,103 字符，`database_guide` 按需）；去掉开发状态描述 | 除 3 行有意改写外，原文逐行保留 |
| `933a83b` | 删除设置变更断言；embedding 快照只在每次 ANN 读取后校验一次 | 快搜、MCP 搜索端到端通过 |
| `8fb60c5` | 删除 ES 选择器 `Search/Backend.ts` 及其专用导出、转发 | typecheck/lint |
| `70fe921` | `EvidenceViewPolicy` 只保留运行时字段 | 204,340 次评估结果与旧实现完全一致 |
| `51323a6` | 删除从未启用的来源段落投影、来源快照和 `sourceSpan`（净删 680 行） | 50 篇 JATS + 100 个 OCR 缓存、12,027 个对象逐字一致；真实入库 18 个 view |
| `7c4fc7e` | 阅读位置只读取被请求的 view | 900 个 view 与旧查询一致；与 `readPaperChunks` 序号一致；20 行代替 454 行 |
| `42b2d22` | 所有重排模型都拼论文标题 | typecheck/lint |
| `b4d2be8` | 删除已无调用方的浏览器 HTML 抽取器 | typecheck/lint |
| `ef3044b` | 数据库记录的参考文献与前端证据卡显示数据库名称，不再用内部代号；EUCTR、PMDA、Union Register 不再以内容哈希作版本，无版本时省略；jRCT 未更新的记录改用初回公表日；EUCTR 协议记录取 A.3 正式标题，PubChem 取化合物名 | 实时读取 Union Register、EMA、EUCTR（协议页与结果页）、jRCT、CTIS、Drugs@FDA、HPA、PubChem、Reactome、GEO、Open Targets、UniProt 并组装参考文献逐条核对；PMDA 需要本地 docext，ChEMBL 当时上游返回 HTTP 500，未实测；前端卡片服务端渲染核对；typecheck/lint/前端 tsc |
| `f1a4ce8` | 删除 `ProviderRegistry` 中从未被调度的 `browser_extension` 下载器（唯一的 Lib→Services 引用）及其 scope 项；`DownloadStep` 的浏览器连接器兜底不变 | `registerAllProviders()` 与 scope 校验通过；typecheck/lint |

## 待做（未实施）

1. **入库门槛方案 C**：把"抓到的不是正文"（结构判断：只剩摘要、前言、参考文献、预览片段）和"短文取舍"（按 PubMed 出版类型 Letter/Comment/Editorial/News/Erratum 等过滤，只留低长度下限）拆开。
2. **摘要入库（方案 B）**：未过门槛的论文目前不建任何索引。若要摘要可检索，为仅摘要论文建摘要证据与向量，并标记 abstract-only；答案提示词已有对应规则。此项与方案 C 一起设计。
3. **MCP `search_library` 仍默认重排**：来自同一个 10 月改动（`dba0523`），这次按决定只改了 DR。需要时用同样的离线回放评估后决定。
4. **其余 Lib → Services 引用**：`src/Lib/LlmHelpers.ts`（`ShortTagRegistry` 类型）、`src/Lib/Daemon.ts`（启动编排，引用 `QueryRepository` 与 `Settings`）、`src/Lib/Pipeline/PaperFunnel.ts`（`computeTitleFingerprint`）。`ProviderRegistry` 那一处已在 `f1a4ce8` 修复。
5. **个人环境硬编码**：`src/Services/BrowserConnector/Html.ts` 写死 `.kyoto-u.idm.oclc.org` 代理域名。
6. **docext 版本错位**（用户决定 10-22：暂缓，做好后发布到 npm）：`f949336`（10-20）把原生接口升到 v2、`packages/docext` 升到 0.2.0，但 0.2.0 从未发布（无 `docext-v*` tag，npm 上只有 0.1.1），根 `package.json` 仍锁 0.1.1。没有本地编译 addon 的新克隆或新 worktree 只能拿到 v1 二进制：`scripts/build.mjs` 失败，开发态本地 PDF 提取也会报 "requires native API v2"。修法：推 `docext-v0.2.0` tag 由 `docext-publish.yml` 发布，再把根依赖升到 0.2.0 并更新 `yarn.lock`。
7. **旧向量库重建前入库被回滚**（审查 1.3，用户决定暂不处理）。
8. **本地 PDF 提取 P0**：另一会话正在修复（main `d626ee6`、`110de16`）。

## 仓库清理（2026-10-22，经用户确认）

从仓库移除（可从提交 `acc760c` 用 `git show acc760c:<path>` 取回）：

- 根目录一次性入库脚本：`bnct-expansion/recovery/round2/round3/top-bridge.mts`、`oa-bridge.mts`
- 10 月一次性探针与回放：`scripts/probe-planned-searches.ts`、`probe-relaxation.ts`、`replay-answer-evidence.ts`、`replay-audited-tables.ts`、`verify-audit-html.ts`、`test-s2-citation-auth.ts`。部分报告的"复现"命令引用它们，按上面的方法取回后可照常运行
- 旧的一次性或已失效脚本：`scripts/debug-recall.ts`（引用已不存在的模块）、`debug-retrieval.ts`、`dump-evidence.ts`、`paper-metadata-stats.ts`、`provider-stats.ts`、`search-source-stats.ts`、`probe-llm.ts`、`backfill-pubmed-metadata.ts`
- 本次审查的验证脚本：`docs/research/assets/2026-10-21-post-july-review/`（T1–T9）

另外删除：已被取代的分支 `worktree-post-july-review`（内容已并入本分支）及其 worktree；已合并进 main 的 `codex/core-frontend`、`codex/elasticsearch-experiment`、`codex/fix-native-ci` 远端分支（本地 `codex/fix-native-ci` 仍被另一个 worktree 使用，保留）；未合并的旧分支 `add-claude-github-actions-1774419645006`（3 月工作流，整合时有意未保留）；空目录 `work/`；不再读写的 `data/source-snapshots/`。

已提交原先未跟踪的调研文档 `docs/research/2026-10-20-openscholar-component-integration.md`。
