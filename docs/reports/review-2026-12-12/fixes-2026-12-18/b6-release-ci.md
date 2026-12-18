# b6-release-ci 交付记录

分支 `fix/b6-release-ci`（基于 main `129ecd7d`），工作区 `.worktrees/b6-release-ci`。没有改动 `desktop/src/`、`desktop/nsis/`、`src/Lib/Server/`。

## 1. 处理的条目

| 编号 | 根因 | 做法 | 文件 |
| --- | --- | --- | --- |
| BLD-01 | 同一个通配符数组里，`CiteMine-*` 与 `*.blockmap` 都匹配 `.blockmap`，一次 `gh release upload` 出现同名两次 | 构建作业按文件名把资产拷进同一个目录，同名文件只会有一份 | `.github/workflows/package.yml` |
| BLD-02 | 三个矩阵作业各自 `gh release create`（非草稿），最先结束的作业使 tag 成为 latest，此时其他平台的 `latest*.yml` 尚未上传；`fail-fast: false` 下某平台失败仍会留下缺平台的已公开版本 | 矩阵作业只读权限，只上传工件。新增唯一的 `release` 作业（`needs: build`，仅 tag，唯一有 `contents: write`）：下载全部工件、核对资产齐全与版本、建草稿、上传、最后 `gh release edit --draft=false --prerelease=<tag 含 -> ` 公开 | 同上 |
| BLD-03 | `2>/dev/null \|\| true` 吞掉全部错误 | 随 BLD-02 消除。草稿查找只接受两种结果：存在（复用草稿，已公开则报错）或输出含 `release not found`（新建）；其余错误原样退出 | 同上 |
| BLD-04 | 没有校验 tag 与 `package.json` 版本 | 新增 `scripts/check-release-tag.mjs`：tag 必须等于 `v` 加根 `package.json` 与 `desktop/package.json` 的版本，作为每个 tag 构建的第一步。`release` 作业再核对每个 `latest*.yml` 的 `version:` 等于 tag | `scripts/check-release-tag.mjs`、`package.yml` |
| BLD-05 | 前端 install 与 build 在同一步骤，`SENTRY_AUTH_TOKEN` 对前端全部依赖的 install 脚本可见 | install 拆成无密钥的独立步骤；token 只给 `frontend build` | `package.yml` |
| BLD-06 | `npx --yes postject` 每次取最新版，且在带发布密钥的进程树内运行 | `postject@1.0.0-alpha.6`（唯一已发布版本）进根 `devDependencies` 与 `yarn.lock`（带 `commander@^9.4.0`），脚本用 `process.execPath` 执行其 `dist/cli.js` | `package.json`、`yarn.lock`、`scripts/build-sea.mjs` |
| BLD-07 | 分支触发 `codex/core-frontend` 已于 10-20 并入 main，不存在；各 CI 都没有类型检查与 lint | `package.yml` 的分支改为 `main`。新增 `check.yml`：拉取请求与推送 main 时运行 `yarn typecheck`、`typecheck:desktop`、`lint`、`lint:desktop` | `package.yml`、`.github/workflows/check.yml` |

顺带落实 BLD-12 中与本任务重叠的一项：写权限只在 `release` 作业，构建作业为 `contents: read`。

## 2. 回溯结果

- `git show fc8a738f`：当前发布步骤由该提交引入，提交说明只写了更新文件上传，没有讨论并发创建 Release 与重复通配符。此前（`docs/research/2026-04-01-single-executable-packaging.md` §316）的约定是「每个作业传自己平台的包，无冲突」，该前提在加入 `latest*.yml` 之后不再成立：更新检查需要三个平台的文件同时就绪。
- 同一文档 §316 的决定「分发走 GitHub Release，不用 upload-artifact，因为工件配额会被打满」。本次仍用工件，但只作一天到三天的中转（`retention-days: 3`），最终分发仍是 Release 附件，不违背该决定。工件只在 tag 构建里产生，约 1.5 GB 以内；`compression-level: 0` 避免对已压缩文件重复压缩。
- `docs/plans/2026-11-23-open-source-release.md`：双仓方案，公开仓库包含构建与发布链脚本（§6.1 的公开列表包含 `build-sea.mjs`、`smoke.mjs` 等），`package.yml` 与 `docker.yml` 属于构建与发布链。本次新增的 `check-release-tag.mjs` 是构建脚本，应归入公开列表；`check.yml` 只调用 `yarn typecheck` / `lint`（依赖 `db-sql.mjs`，在公开列表内），不依赖任何私有脚本。文档对公开仓库 CI 的触发条件没有给出决定，所以按保守方案处理，见第 4 节。
- 同文档 §8.1 写明「现在能跑的是 CircleCI」，原因是 11-16 起 GitHub Actions 因账户付款问题任务全部起不来（`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md` 第 352 行）。本次查到 12-08 在 main 上的运行仍是 failure，注释为 “The job was not started because recent account payments have failed or your spending limit needs to be increased”。**这意味着本次所有工作流改动在付款问题解决前无法在真实环境验证。**
- `docs/plans/2026-11-29-telemetry-and-crash-reporting.md` §8.5：四个 secrets（`CITEMINE_SENTRY_DSN`、`CITEMINE_MIXPANEL_TOKEN`、`CITEMINE_RUN_COLLECTOR_URL`、`SENTRY_AUTH_TOKEN`）仍是发版待办。本次保持它们只在 tag 构建传入，没有增减。
- claude-history 检索：4 个中英文查询没有找到用户对 Release 发布方式的明确说法，只命中 12-12 的审查会话本身与其他项目的无关会话，无额外约束。

## 3. 调研证据

| 结论 | 来源 | 质量 | 反向检索与说明 |
| --- | --- | --- | --- |
| `releases/latest` 只返回最新的非草稿、非预发布 Release | GitHub REST API 描述（`rest-api-description` 的 `get-latest-release`：“most recent non-prerelease, non-draft release”） | 高 | 实测：公开仓库 `corvo007/Citemine` 现无稳定版，`/releases/latest` 本来就是 404，所以对草稿的实测证据弱，只能证明草稿的下载地址对未登录用户是 404、草稿不出现在 `releases.atom`。结论主要靠文档 |
| electron-updater 先读 `releases/latest`（`getLatestTagName`），再取 `download/<tag>/latest*.yml`；`allowPrerelease=false` 时读 atom 只用于元数据 | `desktop/node_modules/electron-updater/out/providers/GitHubProvider.js` 第 40–175 行（本地已装版本） | 高 | 与 `desktop/src/updater.ts` 的 `allowPrerelease=false` 一致，所以草稿期间更新检查看不到新 tag |
| `gh release upload` 对每个参数分别 glob，不去重；5 个并发，任一失败取消其余 | cli/cli `pkg/cmd/release/shared/upload.go`（`AssetsFromArgs`、`ConcurrentUpload`，errgroup） | 高 | 实测见第 5 节：重复名字使命令以非零退出。实际返回的是 HTTP 404 而不是审查报告推测的 422，所以报告里的状态码是错的，结论（会失败）成立 |
| `--clobber` 先删后传，上传失败则原资产丢失 | `gh release upload` 帮助文本（`upload.go` Long） | 高 | 这是在草稿阶段做，不影响已公开的版本，所以可以接受 |
| `gh release view` 能查到草稿，包括已有 tag 的草稿；`gh release create` 对同一 tag 再次执行会再建一个草稿，不报错 | cli/cli `shared/fetch.go`（`FetchRelease` 并行查已发布与草稿）；实测 | 高 | 实测证实第二次 `create` 产生第二个草稿，所以 `release` 作业必须先 `view` 再决定，不能直接 `create ... \|\| true` |
| `gh release edit --draft=false` 公开草稿；`--prerelease=true/false` 为显式布尔 | cli/cli `release/edit/edit.go`（`NilBoolFlag`） | 高 | 实测前未做公开操作（见风险）。`make_latest` 默认 true，预发布与草稿不会成为 latest（REST 文档） |
| 路径过滤对 tag 推送不生效 | GitHub docs 复用文本 `triggering-a-workflow-paths1.md`：“Path filters are not evaluated for pushes of tags” | 高 | 所以 `tags: ["v*"]` 不受 `paths` 影响，tag 总会构建 |
| `upload-artifact@v7`、`download-artifact@v8`、`checkout@v6`、`setup-node@v6` 均存在 | 对应仓库的 tag 列表（`git/matching-refs`） | 高 | v4 起同名工件不可变，同名上传失败，所以工件名带 `${{ matrix.target }}`，并设 `overwrite: true` 以便「重新运行全部作业」；`merge-multiple: true` 把各平台工件合并到同一目录（`download-artifact` README） |
| `postject` 只有 `1.0.0-alpha.6`，依赖 `commander@^9.4.0` | `npm view postject` | 高 | 不存在更新的版本可锁，所以锁定的是 npm 上的最后一个版本，不会降级 |

## 4. 实现决定

1. **草稿加最后公开，而非 `--latest=false` 先建再切换**：备选是公开创建时 `--latest=false`，最后再 `gh release edit --latest`。草稿的优点是 tag 页、下载地址、`releases.atom` 对外都不可见；缺点是 tag 若在草稿创建时不存在，GitHub 会在公开时才建（`--verify-tag` 已避免，tag 触发时 tag 必然存在）。选草稿，因为它也是原报告与复核的建议。
2. **中转用工件，而不是各平台分别上传到同一个草稿**：备选是各矩阵作业直接 `gh release upload` 到草稿，由最后的作业公开。这样不用工件，但每个矩阵作业都要 `contents: write`，且需要“谁先建草稿”的竞争处理，正是 BLD-02/03 的根源。选工件中转，写权限只留在一个不执行仓库代码的作业里。
3. **资产归集用“按文件名拷贝到同一目录”**：这是对 BLD-01 的根治，不依赖手工去重。Windows 作业里该步骤指定 `shell: bash`（Git Bash），与既有 smoke 步骤一致。
4. **`release` 作业的资产清单检查**：写死三个更新文件、三类桌面安装包（`.exe`、`.dmg`、`.zip`、`.AppImage`）与三个 SEA 压缩包的名字模式，缺一个就失败；再检查每个 `latest*.yml` 的 `version:`（容忍引号与 CRLF，整行匹配，避免 `0.1.01` 误配 `0.1.0`）。代价：以后增加平台或改产物命名时要同步改这里，已在注释说明。
5. **预发布判定**：保持原规则（tag 含 `-`），在公开时用 `--prerelease=true/false` 显式写入，避免依赖草稿创建时的状态。
6. **触发策略（保守方案）**：`package.yml` 分支触发改为 `main` 并保留原有 `paths` 过滤；它每次 main 上的推送会跑三平台完整构建与桌面冒烟，成本较高，所以用 `concurrency` 取消被超越的 main 构建，但从不取消 tag 构建。开源计划没有规定公开仓库的 CI 触发条件，所以没有扩大到拉取请求；`check.yml` 才对拉取请求开放，因为它只读、无密钥、约 20 秒到数分钟。若付款问题长期无法解决、仍以 CircleCI 为主，该决定需重新评估。
7. **`check.yml` 不含 `test:frontend`**：任务只要求类型检查与 lint。`yarn test:frontend` 在干净副本上 12 秒通过，加入的代价很小，留给用户决定。
8. **`postject` 用 `execFileSync(process.execPath, [cli.js, ...])`**：避免 shell 拼接，Windows 上不依赖 `.bin/postject.cmd`（同 BLD-08 的思路，且使用的就是构建所用的 Node）。

## 5. 验证

**静态与本地检查**

- `yarn typecheck`、`yarn lint`、`yarn typecheck:desktop`、`yarn lint:desktop`：在工作区通过。`yarn format:check` 只报基线的 `src/Providers/CLAUDE.md`，没有新增。
- 在 `git archive HEAD` 取出的干净副本里，按 `check.yml` 的同一组命令（`yarn install --frozen-lockfile --ignore-scripts`，前端与桌面同样）安装后依次运行：typecheck、typecheck:desktop、lint、lint:desktop、test:frontend 全部 exit 0。证明 `--ignore-scripts` 的安装足够跑这些检查。
- 工作流语法：本机没有 `actionlint`（`npx --yes actionlint` 无可执行文件，`brew` 未安装），所以只用 node 的 `yaml` 包解析三个工作流文件，确认结构：`package` 有 `build`、`release` 两个作业，`release.needs = build`，构建权限 `contents: read`，发布权限 `contents: write`，`check` 触发为 `workflow_dispatch`、`pull_request`、`push`。**表达式与上下文用法没有被 actionlint 检查过，需要在 Actions 上第一次运行时确认。**
- `prettier --check` 通过全部新增与修改的文件。

**BLD-01 资产展开（本机 `release-desktop/`，真实 macOS 构建产物）**

- 旧写法：数组展开 5 项，`CiteMine-0.1.0-mac-arm64.zip.blockmap` 出现 2 次（与审查一致）。
- 新写法（工作流里的拷贝循环，抽出为脚本在本机执行）：目录里 5 个文件（dmg、zip、zip.blockmap、SEA 压缩包、`latest-mac.yml`），重复名字 0 个。

**资产检查步骤（把工作流里的脚本取出，用 bash 实跑）**

| 输入 | 结果 |
| --- | --- |
| 只有 macOS 的目录，tag `v0.1.0` | exit 1，报告 6 个缺失模式（`latest.yml`、`latest-linux.yml`、`.exe`、`.AppImage`、Windows 与 Linux 的 SEA 包） |
| 合成的完整目录（含 CRLF 的 `latest-linux.yml`），tag `v0.1.0` | exit 0 |
| 同一完整目录，tag `v0.1.1` | exit 1，三个更新文件各报一次版本不符 |
| 更新文件为 `0.1.01`，tag `v0.1.0` | 报版本不符（不会前缀误配） |

**BLD-04 版本校验脚本**：`v0.1.0` 通过；`v9.9.9`、`0.1.0`（无 `v`）、`v0.1.0-rc.1` 均 exit 1；无参数 exit 2；临时把 `desktop/package.json` 改为 0.1.1 时 exit 1（已还原）。预发布 tag 因此要求 `package.json` 的版本本身带后缀（如 `0.2.0-rc.1`），与 electron-updater 读取 yml 版本的行为一致。

**BLD-06 postject 注入**：在干净副本里 `yarn add -D -E postject@1.0.0-alpha.6 --ignore-scripts` 得到的 `package.json` 与 `yarn.lock` 差异（共 13 行）拷回工作区，未在工作区或主工作区执行 `yarn add`。用与 `build-sea.mjs` 完全相同的参数构造（`--sentinel-fuse`、macOS 的 `--macho-segment-name NODE_SEA`），对 `package-runtime.mjs` 缓存的独立 Node 24.22.0 做注入、`codesign --sign -`，生成的可执行文件运行输出 `sea-ok`。注意 Homebrew 的 Node 是共享库版本，复制后无法运行，这与既有注释一致。

**对真实仓库做的探测（需要告知）**：为了确认 `gh` 行为，在 `corvo007/Citemine` 上创建过 3 个临时草稿 Release 和 1 个临时 tag，名字都以 `ci-probe-b6` 开头，不匹配 `v*`，不会触发任何工作流。观察到：

- 重复名字的 `gh release upload ... --clobber` 退出码 1，返回的是 `HTTP 404`（不是推测的 422）。
- 草稿可被 `gh release view` 查到；对已存在的 tag 用 `--draft --verify-tag` 创建成功；`--clobber` 重跑成功；对同一 tag 再次 `create` 会生成第二个草稿。
- 清理：第二个草稿起初被漏删，随后按 id 删除。最终检查：仓库里 Release 只剩原有的 `v0.0.0-pkgtest`，草稿 0 个，`ci-probe` 开头的 tag 0 个。

**没有验证的部分**：没有在真实 tag 上运行；没有执行 `gh release edit --draft=false`（会让临时版本变为公开，故意没有做）；没有验证 `download-artifact` 合并后的实际目录结构；GitHub Actions 当前因付款问题无法启动任务。

## 6. 提交

- `c23de839` build(sea): pin postject as a devDependency instead of npx --yes at build time
- `7ad31dda` ci(release): publish one draft release after every platform passed, check the tag, fix triggers
- `3f60c994` ci(check): run typecheck and lint on pull requests and pushes to main
- `1694bb4b` docs(plans): record the single-publication release flow and pinned postject

## 7. 未处理与风险

**需要用户或主会话处理**

1. **主会话合并后需要在主工作区确认 `node_modules` 含 `postject`**：本分支没有对任何共享 `node_modules` 做安装。合并后在主工作区执行 `yarn install --frozen-lockfile`（只会新增 `postject` 与 `commander@9`），否则本机运行 `yarn build:sea` 会找不到 `node_modules/postject/dist/cli.js`。CI 与 Docker 不受影响（它们各自 `yarn install`；Docker 用 `build.mjs`，不需要 postject）。
2. **GitHub Actions 付款问题**：不解决则本次所有工作流改动无法运行。解决后建议先用一个预发布 tag 试跑，见第 8 节。
3. **BLD-10**（lint-staged 的 `git stash` 与 Git 安全纪律冲突）按要求未处理，属于待用户决定事项。

**范围内但没有做的部分**

- BLD-05 只做了一半：`build-sea.mjs` 那一步仍然把 `SENTRY_AUTH_TOKEN` 和三个遥测密钥给整个进程，里面包括 `sourcemaps.mjs` 用 `npx --yes @sentry/cli@3.8.2` 拉的子进程（版本固定，但不在 lockfile，也不校验完整性）。根治需要把 `@sentry/cli` 也放进 devDependencies，并把上传 sourcemap 拆成只带 token 的独立步骤；这会改 `sourcemaps.mjs` 的调用结构，建议另开条目。
- `.circleci/config.yml` 没有改动：它只在 `ci/oobe-build` 上跑，且仍含 Windows 作业的必要性（见计划文档第 352 行）；加类型检查属于 `check.yml` 的职责。
- BLD-12 的其余部分（action 固定到 SHA、`persist-credentials: false`、固定 Node 小版本、构建作业超时）没有做；`build` 作业仍未设作业级 `timeout-minutes`。
- `docker.yml` 的路径过滤漏项（BLD-14）与 `.dockerignore`、BLD-08（`db-sql.mjs` 在 Windows 的执行方式，同时 `check.yml` 在 ubuntu 上不受影响）、BLD-09（`prepare` 脚本在无 `.git` 目录失败）、BLD-11（`latest-mac.yml` 里 dmg 的 sha512 与大小在 ULMO 重压缩后失效）均不在本任务范围。

**风险**

- 工作流改动没有经过 actionlint 与真实运行。最需要警惕的是：`download-artifact@v8` 的 `merge-multiple` 行为、`upload-artifact@v7` 的 `overwrite`、Windows 作业上 `compgen` 不存在（`compgen` 只用于 `release` 作业，它跑在 ubuntu 上，不受影响）。
- 草稿阶段有 `--clobber` 的“先删后传”，在草稿里没有用户可见的影响，但如果 `release` 作业在上传中途失败，需要重新运行该作业（工件保留 3 天）。
- 草稿创建后若 `release` 作业在公开前失败，仓库里会留下一个草稿；再次推同名 tag（或重跑）会复用它，不会产生第二个。
- `check.yml` 的 `paths-ignore` 在设为必须通过的检查时，只改文档的拉取请求不会产生该检查结果。目前没有分支保护要求，所以暂无影响。

## 8. 需要在真实 tag 上确认的检查单

先解决付款问题。建议先用预发布 tag（例如 `package.json` 与 `desktop/package.json` 临时改为 `0.1.1-rc.1` 再推 `v0.1.1-rc.1`），它会走完整流程，且预发布不会成为 latest，不影响现有用户。

1. 每个构建作业的第一步 “Check the tag names this version” 通过；故意推一个版本不符的 tag，确认三个构建在第一步就失败，没有任何 Release 产生。
2. 三个构建作业的 “Collect release assets” 输出的文件列表里没有重复名，`CiteMine-*` 文件、`latest*.yml` 与各自平台的 `citemine-<target>.*` 都在。
3. 三个工件都出现在运行页面，名字为 `release-win32-x64`、`release-darwin-arm64`、`release-linux-x64`。
4. `release` 作业：`Check the assets` 通过，`ls -l` 里能看到来自三个平台的全部文件在同一目录（确认 `merge-multiple` 没有产生子目录）。
5. 在草稿阶段（上传完成、公开之前）：`gh release list` 显示 Draft；未登录访问 `https://github.com/corvo007/Citemine/releases/latest` 与对应 tag 页不显示该版本；`curl -I` 草稿里文件的下载地址得到 404。
6. 公开之后：预发布 tag 显示 Pre-release，非预发布 tag 显示 Latest；三个 `latest*.yml` 都能下载；`GET /api/daemon/update-check?force=true` 返回新版本。
7. 让某个平台故意失败（例如在 smoke 前加一个 `exit 1` 的临时分支运行）：`release` 作业被跳过，没有 Release 或草稿产生。
8. 重新运行失败的 `release` 作业：复用已有草稿而不是再建一个；已公开的 tag 重跑时报 “already published” 而不是覆盖。
9. 用上一版的 Windows 或 Linux 桌面包验证自动升级（桌面计划里仍缺的真实跨版本验收），并确认升级过程没有看到 `ERR_UPDATER_CHANNEL_FILE_NOT_FOUND`。
10. `main` 上推送后：`package` 只构建、不发布；`check` 工作流在拉取请求与 main 推送上运行并通过；连续两次快速推送时前一次 `package` 被取消。
11. 用 `gh release view <tag> --json assets` 确认 `.blockmap` 只出现一次，无重复上传报错。
