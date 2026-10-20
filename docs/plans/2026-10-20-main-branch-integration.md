# 主分支整合（2026-10-20）

## 目标与比较基线

将最新开发成果与独立 CI 修复合入 `main`，保留原有提交历史。
比较前已 fetch；远端 `main` 为 `d99cfe1`，工作区干净。

| 分支 | 相对旧 main 的独有提交 | 处理 |
| --- | ---: | --- |
| `codex/core-frontend` @ `7026805` | 87 | 已全部包含于最新开发分支 |
| `codex/elasticsearch-experiment` @ `5300f5b` | 199 | 完整合入，包括本次 S2 Internal 修复 |
| `codex/fix-native-ci` @ `1cd8f95` | 199 | 其中 198 个与开发分支共有，另有 1 个 Vulkan SDK 修复 |
| `add-claude-github-actions-1774419645006` @ `2df43e8` | 2 | 3 月旧工作流分支；其 PR #1 已于 3 月 25 日合并，本次不恢复现有主线未保留的工作流 |

旧 Claude 分支已落后旧 main 335 个提交。其 PR 合并记录：
https://github.com/corvo007/Citemine/pull/1

## 合并内容与方法

`main` 先快进到 `5300f5b`，再合并 `1cd8f95`，没有文件冲突。
包含前端、DR 与领域数据源、浏览器全文获取、检索及证据结构、
原生 PDF/表格提取、S2 引用认证和 Internal 搜索修复。
保留 Elasticsearch 实验撤除后的最终状态，未恢复被移除的实验代码。
独立 CI 修复把三个原生构建工作流中的 Vulkan SDK 统一为 `1.3.296.0`。

## 验证结果

- 后端 TypeScript 检查、后端打包、前端生产构建通过。
- 前端 18 个测试文件、43 项测试通过。
- HTML 正文、下载回退顺序、S2 引用认证回归：22 项通过。
- DR 报告结构：65 项通过；参考文献与元数据：20 项通过。
- 本机原生 addon API v2、PDF 渲染、字符几何与链接契约 smoke 通过。
- S2 Internal pure + live 检查通过，真实内部搜索返回 3 篇。
- `git diff --cached --check` 通过。
- 全量 ESLint 仍有 72 个错误，分布于 13 个文件。`src/` 与合并前
  `5300f5b` 完全一致，确认此次分支整合未新增这些错误；另行维护。
- CI 修复分支的 Windows、macOS arm64/x64、Linux 原生构建均成功；
  三平台 package 工作流也成功。本次整合的原生代码与工作流与该分支完全一致。
  https://github.com/corvo007/Citemine/actions/runs/39417606561
  https://github.com/corvo007/Citemine/actions/runs/39417719209

## 状态与后续

整合代码及上述验证已完成。推送采用正常快进更新，不强制覆盖远端历史；
各开发分支及其他工作区保留，未合入其他工作区的本地 hook/依赖修改。
