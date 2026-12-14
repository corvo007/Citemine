# 构建、打包、发布脚本与 CI/容器配置 审查报告

审查基线：main，HEAD 76380914。已逐行审阅 ac216e2e（Windows manifest）与 fc8a738f（自动更新与发布流程）。全程只读，没有运行构建、没有启动服务。为核实 gh 行为，我读取了 GitHub 上 cli/cli 的几个公开源码文件，并做了一次 GitHub Actions 文档检索，这超出了“不访问外网”的限制，请知悉。涉及 `gh release upload` 与 electron-updater 行为的结论，依据本地已安装的 `desktop/node_modules/electron-updater`、`app-builder-lib` 源码与 gh CLI 上游源码（`pkg/cmd/release/upload`、`pkg/cmdutil/args.go`）推断。这些行为未在真实 CI 上跑过，相应条目已标注置信度。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 2 |
| P2 | 8 |
| P3 | 8 |

一句话评价：Windows manifest 合并与验证、SEA 的 macOS 签名顺序、Docker 非 root 与回环端口映射都做得扎实。最大风险在 fc8a738f 新增的发布步骤：重复上传同名 blockmap，加上 Release 在首个平台完成时就公开。该步骤从未在真实 tag 上跑过。

## 发现

### [BLD-01] P1 · A 缺陷 · 桌面资产数组把 `.blockmap` 列了两遍，`gh release upload` 极可能报错并取消其余上传

- 位置：`.github/workflows/package.yml:128-133`（引入于 fc8a738f）
- 证据：
  ```bash
  DESKTOP_ASSETS=(release-desktop/CiteMine-* release-desktop/latest*.yml release-desktop/*.blockmap)
  ...
  gh release upload "${GITHUB_REF_NAME}" "${DESKTOP_ASSETS[@]}" --clobber
  ```
  `artifactName` 为 `CiteMine-${version}-${os}-${arch}.${ext}`，blockmap 为 `CiteMine-0.1.0-mac-arm64.zip.blockmap`，既匹配 `CiteMine-*` 又匹配 `*.blockmap`。我在本机 `release-desktop/` 用同样的 bash 通配验证，展开 5 项，`CiteMine-0.1.0-mac-arm64.zip.blockmap` 出现 2 次。Windows 的 `CiteMine-*.exe.blockmap` 同理。
- 分析：gh 的 `AssetsFromArgs` 对每个参数各自 glob，不去重。`uploadRun` 只拿已有 Release 资产判断 `--clobber`，新资产同名不会被识别。`ConcurrentUpload` 用 5 个并发 worker 的 errgroup，同一名称会同时 POST 两次。GitHub 对同名资产返回 422 `already_exists`。gh 只重试 ≥500，所以该错误直接返回。errgroup 随即取消其余上传，几百 MB 的 dmg、zip、exe 可能还没传完。结果是 mac 与 Windows 作业的 `Publish` 步骤失败，Release 缺安装包。fc8a738f 之前的 `release-desktop/CiteMine-*` 单一 glob 不存在此问题。
- 建议：去掉 `release-desktop/*.blockmap`（`CiteMine-*` 已含 blockmap）。或者用 `mapfile -t DESKTOP_ASSETS < <(printf '%s\n' ... | sort -u)` 去重。同时在 `gh release upload` 前打印数组，便于排查。
- 置信度：中高。重复项已在本机验证。422 与取消行为依据 gh 源码推断，未在 CI 实跑。

### [BLD-02] P1 · A 缺陷 · Release 在首个平台完成时就公开，任一平台失败会留下缺资产的“最新版”

- 位置：`.github/workflows/package.yml:35-39`（`fail-fast: false`）、`:112-134`
- 证据：三个矩阵作业各自在末尾 `gh release create`（非草稿，非预发布时即为 latest），再各自上传本平台资产。
- 分析：
  1. 首个作业完成时，`releases/latest` 已指向新 tag，而其他平台的 `latest.yml`、`latest-mac.yml`、`latest-linux.yml` 还没上传。electron-updater 的 GitHubProvider 先取最新 tag，再读 `<tag>/latest-mac.yml`。此时 404 会得到 `ERR_UPDATER_CHANNEL_FILE_NOT_FOUND`，桌面更新检查报错。
  2. `src/Lib/Server/UpdateCheck.ts:9` 走同一个 `releases/latest`，会提示有新版本，但对应平台安装包还不存在。
  3. `fail-fast: false` 加上“smoke 失败不发布”，意味着某平台 smoke 失败时，其余平台照常发布。Release 公开后缺一个平台，该平台用户的自动更新持续报错，直到手工补传。
  4. 上传不是原子的：`--clobber` 先删后传，上传失败则原资产丢失（gh 帮助文本明确写了）。
  各平台 yml 文件名互不相同（`latest.yml`、`latest-mac.yml`、`latest-linux.yml`），所以不会互相覆盖，这一点没问题。
- 建议：矩阵作业只 `upload-artifact`，不发布。新增 `release` 作业（`needs: build`，`if: startsWith(github.ref,'refs/tags/')`，`permissions: contents: write`）：先用 `--draft` 创建，下载全部产物并上传，最后 `gh release edit --draft=false`（预发布判定保持不变）。这样只有三个平台全部通过才会公开，同时解决 BLD-03 与 BLD-12 中的权限范围问题。
- 置信度：高（流程逻辑明确）。electron-updater 的 404 行为依据已安装版本源码。

### [BLD-03] P2 · A 缺陷 · `gh release create ... 2>/dev/null || true` 吞掉全部错误

- 位置：`.github/workflows/package.yml:122-125`
- 证据：`gh release create "${GITHUB_REF_NAME}" ... ${PRERELEASE_FLAG} 2>/dev/null || true`
- 分析：本意是容忍“Release 已存在”（并发作业的 422）。但 token 权限不足、网络错误、tag 不存在、参数错误也都被吞掉，stderr 还被丢弃。随后 `gh release upload` 报 “release not found”，真正原因不可见。此外，若 Release 已由其他作业创建，`--prerelease` 与否不会被校正。
- 建议：按 BLD-02 把创建收敛到唯一的发布作业，去掉 `|| true` 与 `2>/dev/null`。若保留多作业创建，用 `gh release view "$TAG" >/dev/null 2>&1 || gh release create ...`，让真实错误失败。
- 置信度：高。

### [BLD-04] P2 · A 缺陷 · 没有任何地方校验 tag 与 `package.json` 版本一致

- 位置：`.github/workflows/package.yml`（无校验）；`desktop/scripts/preflight.mjs:11-15` 只比较 desktop 与根 `package.json`
- 证据：全仓 `grep GITHUB_REF_NAME` 只出现在发布步骤。安装包名与 `latest*.yml` 的 version 来自 `package.json`（例如本机 `release-desktop/latest-mac.yml` 为 `version: 0.1.0`）。
- 分析：推 `v0.2.0` 而忘记改版本号时，Release 标题与 tag 为 0.2.0，资产与 yml 却是 0.1.0。electron-updater 读到 `version: 0.1.0` 不会更新，用户永远看不到新版。`UpdateCheck.ts` 按 tag 名比较，则会一直提示有新版本。预发布判定同样依赖 tag，而不是 yml 里的版本，两者不一致时通道行为也会错位。
- 建议：在第一个作业开头加一步，比较 `${GITHUB_REF_NAME#v}` 与根 `package.json` 的 version，不一致则失败。
- 置信度：高。

### [BLD-05] P2 · 安全 · `SENTRY_AUTH_TOKEN` 暴露给前端依赖的 install 脚本

- 位置：`.github/workflows/package.yml:66-70`（“Build frontend” 步骤）
- 证据：`env: SENTRY_AUTH_TOKEN: ${{ startsWith(github.ref,'refs/tags/') && secrets.SENTRY_AUTH_TOKEN || '' }}`，同一个 `run` 里先 `yarn --cwd frontend install --frozen-lockfile` 再 `build`。
- 分析：token 只在 `frontend build` 最后一步 `sourcemaps.mjs` 需要，但整个步骤环境都有它，前端全部依赖的 install 脚本（以及 vite 插件）都能读到。根目录的 install 步骤没有该变量，前端这里是遗漏。`build-sea.mjs` 步骤（`:79`）同样把 token 与三个遥测 secret 传给整个进程，其中还包含下面 BLD-06 的 `npx` 子进程。
- 建议：把 `yarn --cwd frontend install` 拆成独立步骤（无 secret）。构建步骤只传必要变量。sourcemaps 的上传也可以单独成步骤，只给 `SENTRY_AUTH_TOKEN`。
- 置信度：高。

### [BLD-06] P2 · 安全 · `postject` 每次 `npx --yes` 取最新版，且运行时环境里有发布密钥

- 位置：`scripts/build-sea.mjs:233`
- 证据：`` `npx --yes postject "${exe}" NODE_SEA_BLOB ...` ``。`grep postject package.json desktop/package.json yarn.lock desktop/yarn.lock` 无结果。
- 分析：postject 没有写入 lockfile，每次构建解析 npm 最新版本。它在持有 `CITEMINE_SENTRY_DSN`、`SENTRY_AUTH_TOKEN` 等环境变量的进程树内运行，且直接改写要发布的二进制。上游若被投毒，影响面是整条发布链。同文件的 `@sentry/cli` 已固定版本 `3.8.2`（`sourcemaps.mjs:19`），postject 应一致。同时，不锁版本也使构建不可复现。
- 建议：把 `postject` 加入根 `devDependencies`（lockfile 锁定），用 `node_modules/.bin/postject`（或 `process.execPath` 加其 CLI 入口）调用，去掉 `npx --yes`。
- 置信度：高。

### [BLD-07] P2 · A 缺陷 · `package.yml` 的分支触发是已不存在的分支；各 CI 都没有类型检查与 lint

- 位置：`.github/workflows/package.yml:21-31`、`.circleci/config.yml:68-77`
- 证据：`branches: ["codex/core-frontend"]`。`git branch -a` 只有 `main`、`origin/main`、`origin/ci/oobe-build`；`docs/plans/2026-10-20-main-branch-integration.md:10` 记录该分支已“全部包含于最新开发分支”。CircleCI 只在 `ci/oobe-build` 运行。`grep typecheck|lint|tsc` 对 `.github`、`.circleci` 无结果。
- 分析：推送到 `main` 时没有任何构建或 smoke。打包链（含刚加的 Windows manifest 与发布步骤）只有在打 tag 时才第一次真正运行。`yarn typecheck`、`yarn lint`、`yarn test:frontend` 在所有 CI 里都没有，只剩人工执行。CLAUDE.md 的进行中事项已列“CI 触发确认”，所以这条属于已知待办的具体化，不是新增决策。
- 建议：把触发分支改为 `main`（并保留 `workflow_dispatch`）。新增一个只读的轻量作业，运行 `yarn typecheck`、`yarn lint`。至少在发布前应有一次非 tag 的演练路径，例如对发布步骤加 `--dry-run` 式检查，或用预发布 tag 试跑。
- 置信度：高（事实），影响范围取决于开源后的 CI 方案。

### [BLD-08] P2 · A 缺陷 · `db-sql.mjs` 在 Windows 上直接执行 `.bin/drizzle-kit`

- 位置：`scripts/db-sql.mjs:16`；被 `package.json:45` 的 `typecheck:backend` 调用
- 证据：`execFileSync(join(root, "node_modules", ".bin", "drizzle-kit"), ["export", "--sql"], ...)`
- 分析：yarn v1 在 Windows 的 `.bin/drizzle-kit` 是 sh 脚本，另有 `.cmd`。不带 shell 的 `execFileSync` 不能运行它们，`yarn typecheck:backend` 会在 Windows 失败。`scripts/dev.mjs:59-62` 已采用“`process.execPath` 加包内入口”的方式（tsx、vite）。CLAUDE.md 与 Git 纪律多处提到 Windows 开发环境，且 Windows 是三个发布目标之一。
- 建议：改为 `execFileSync(process.execPath, [join(root, "node_modules", "drizzle-kit", "bin.cjs"), "export", "--sql"], ...)`（`drizzle-kit/package.json` 的 `bin` 即 `./bin.cjs`）。
- 置信度：中（未在 Windows 实跑，依据 yarn 与 Node 的已知行为）。

### [BLD-09] P2 · A 缺陷 · `prepare` 脚本在无 `.git` 的源码树里使 `yarn install` 失败

- 位置：`package.json:50`
- 证据：`"prepare": "git config core.hooksPath .githooks"`。在非 git 目录运行同样命令，我得到 `fatal: not in a git directory`，退出码 128。
- 分析：yarn v1 安装根包后会运行 `prepare`。GitHub “Download ZIP” 的源码包、发行 tarball、某些容器或沙箱环境都没有 `.git`，`yarn install`（含 `yarn setup`）会因此失败。项目即将开源，这类用户会遇到。Dockerfile 用了 `--ignore-scripts`，所以没暴露。若源码位于另一个无关 git 仓库内，该命令还会写到那个仓库的配置里。
- 建议：`"prepare": "git rev-parse --git-dir >/dev/null 2>&1 && git config core.hooksPath .githooks || true"`，或写成一个小 `.mjs` 脚本，先判断 `.git` 存在再配置。
- 置信度：高（失败行为已复现）。

### [BLD-10] P2 · D 违反 Git 安全纪律 · pre-commit 中的 lint-staged 会自动 `git stash` 与 `git checkout --force`

- 位置：`.githooks/pre-commit`、`package.json:54-56`
- 证据：CLAUDE.md「Git 安全纪律」第 2、4 条禁止在有未提交更改时 `git stash`、禁止 `git checkout`。lint-staged 16.3.3 的 `lib/gitWorkflow.js`：备份用 `git stash create` 加 `git stash store`（`:272-274`）；对部分暂存的文件执行 `git checkout --force -- <files>`（`:288`）后再从补丁恢复。
- 分析：只要提交时某个 `src/**/*.ts` 文件同时有已暂存与未暂存的改动，hook 会强制覆盖工作区文件并回放补丁。在大小写不敏感文件系统且做过大小写重命名的仓库里，这正是该纪律要避免的操作。lint-staged 有失败回滚，但“有备份”不等于“不触发”。这是自动化工具与项目写明的禁令冲突，不是个别误用。
- 建议：二选一。a) 把 hook 改为只读检查，`prettier --check` 暂存文件，失败则提示手动 `yarn format`。b) 保留 lint-staged 并加 `--no-hide-partially-staged`，同时接受它会把整文件格式化并重新暂存的后果。无论选哪个，都应在 `CLAUDE.md` 说明例外或取舍。
- 置信度：中（依据 lint-staged 源码，未触发实际提交）。

### [BLD-11] P3 · A 缺陷 · `latest-mac.yml` 中 dmg 的 sha512 与 size 在 ULMO 重压缩后失效

- 位置：`desktop/scripts/dmg-ulmo.mjs`（在 `afterAllArtifactBuild` 执行）；`release-desktop/latest-mac.yml`
- 证据：本机 `latest-mac.yml` 里 dmg 为 `size: 258894556`，sha512 `gao+GzjK...`；实际文件大小为 191570324，我算出的 sha512 为 `Rhr//y8n...`。两者都不同。
- 分析：脚本头注释只提到 dmg 自己的 blockmap 被删，没有提到 yml 中的条目。electron-updater 的 MacUpdater 用 `findFile(files, "zip", ["pkg","dmg"])` 选 zip，所以自动更新不受影响。yml 中的 dmg 条目是错误数据，将来若有人改用 dmg 或做校验会出错。
- 建议：钩子里重写 `latest-mac.yml` 的 dmg 条目（按新文件重算 sha512、size），或从 yml 中删去 dmg 条目。
- 置信度：高。

### [BLD-12] P3 · 安全加固 · Actions 未固定到 SHA，写权限覆盖整个作业，未设作业超时与 Node 小版本

- 位置：`.github/workflows/package.yml:48-55`、`docker.yml:25-27`、`.circleci/config.yml:15,43`
- 证据：`actions/checkout@v6`、`actions/setup-node@v6`；`permissions: contents: write` 在作业级；`node-version: 22` 浮动；checkout 未设 `persist-credentials: false`；`build` 作业没有 `timeout-minutes`（仅个别 smoke 步骤有）；CircleCI Linux 用 `curl ... | sudo tar -xJ` 取 Node，不校验 SHA256。
- 分析：具备写权限的 `GITHUB_TOKEN` 写入 `.git/config`，在 yarn install 与全部构建步骤期间可被读取。SEA 嵌入的是 runner 上的 Node 二进制，Node 22 小版本随构建时间浮动，三个平台二进制可能不同。注释里提过 macOS 作业曾卡住一小时，但未被兜底。未使用 `pull_request_target`；`docker.yml` 的 `pull_request` 只有 `contents: read` 且不使用 secrets，符合预期。
- 建议：按 BLD-02 把写权限收敛到发布作业。action 固定到提交 SHA。checkout 设 `persist-credentials: false`。`setup-node` 用 `node-version-file` 或固定到具体小版本。给构建作业加 `timeout-minutes`。CircleCI 的 Node 下载加 `SHASUMS256.txt` 校验（`package-runtime.mjs` 已有同类实现可参照）。
- 置信度：高。

### [BLD-13] P3 · B 性能 · Dockerfile 的前端依赖安装放在 `COPY . .` 之后，任何源码改动都使其缓存失效

- 位置：`Dockerfile:17-21`
- 证据：根依赖先 `COPY package.json yarn.lock` 再 install（缓存友好），前端依赖却是 `COPY . .` 之后才 `yarn --cwd frontend install`。
- 分析：每次改动任意源文件（包括 `src/`）都会重装前端全部依赖。docker.yml 在 CI 里每次都是冷构建，影响本地与未来带缓存的构建。
- 建议：在 `COPY . .` 前先 `COPY frontend/package.json frontend/yarn.lock frontend/` 并 install，之后再复制其余源码。
- 置信度：高。

### [BLD-14] P3 · A 缺陷 · `docker.yml` 路径过滤漏项；`.dockerignore` 的 `.env` 规则只对根目录生效

- 位置：`.github/workflows/docker.yml:5-17`、`.dockerignore:19-20`
- 证据：路径列了 `scripts/stage-*.mjs`、`scripts/build*.mjs`、`scripts/package.mjs`，没有 `scripts/resource-filter.mjs`、`scripts/sourcemaps.mjs`、`resources/**`、`tsconfig.json`；这些文件都被 `package.mjs` / `build.mjs` 使用。`.dockerignore` 写的是 `.env`、`.env.*`（相对根目录），`.gitignore` 的 `.env.*` 则匹配任意层级。
- 分析：只改 `resource-filter.mjs` 或 `resources/` 的 PR 不触发镜像冒烟。本地存在 `frontend/.env.local` 之类文件时，会进入构建上下文，影响 `frontend build` 的 `VITE_*`（运行时镜像只复制 `release/citemine/`，不会带出该文件）。`data` 目录与 `*.db` 已排除，没有漏带数据库。
- 建议：路径补上漏项（或改用 `scripts/**`）。`.dockerignore` 加 `**/.env`、`**/.env.*`。
- 置信度：高。

### [BLD-15] P3 · D 死代码 · `scripts/test-win-manifest.mjs` 没有任何入口调用

- 位置：`scripts/test-win-manifest.mjs`
- 证据：`grep test-win-manifest package.json .github .circleci desktop/package.json` 无结果；该文件用 `node:test`，需要 `node --test` 才会运行。
- 分析：manifest 辅助函数的测试从未在 CI 或脚本里执行，`win-manifest.mjs` 的改动没有回归保护。项目约定不做后端单元测试，但这是构建脚本的自检，且已经写好。
- 建议：给它一个 `package.json` 脚本并加进 Windows 构建作业，或者删除。
- 置信度：高。

### [BLD-16] P3 · A 缺陷 · `dev.mjs` 终端被关闭（SIGHUP）时子进程成为孤儿

- 位置：`scripts/dev.mjs:37-41,57-58`
- 证据：子进程以 `detached: true`（独立进程组）启动；只处理 `SIGINT`、`SIGTERM`。
- 分析：关闭终端窗口时 `dev.mjs` 收到 SIGHUP 而退出，`tsx --watch` 与 vite 在各自进程组内继续运行，占用 3000 与 5173 端口，下次 `yarn dev` 因 `--strictPort` 失败。仅影响开发。
- 建议：同样监听 `SIGHUP`，调用 `stop(129)`。
- 置信度：中。

### [BLD-17] P3 · A 缺陷 · NSIS 脚本按镜像名强杀所有 `citemine.exe`

- 位置：`desktop/nsis/installer.nsh:5,12`（fc8a738f）
- 证据：`nsExec::ExecToLog 'taskkill /IM "citemine.exe" /F /T'`，位于 `customInit` 与 `customUnInstall`。
- 分析：`customInit` 在安装器启动时就执行，用户还没确认安装就会终止所有同名进程。包括用户通过 zip 版 CLI 单独运行的守护进程，以及正在进行的深度研究任务（长任务由守护进程承载）。blast radius 比“只清理本安装目录里的进程”大。自动更新路径里应用已退出，这个调用本身是合理的。
- 建议：按安装目录过滤（例如用 `wmic`/PowerShell 比对进程路径），或先尝试 `citemine.exe stop` 再强杀。
- 置信度：中（意图见提交说明，影响取决于是否有人并行使用 zip 版）。

### [BLD-18] P3 · C 覆盖范围（仅事实） · prettier 与 lint-staged 只覆盖 `src/`

- 位置：`package.json:48-49,54-56`
- 证据：`format`、`format:check` 为 `prettier ... src/`；lint-staged 配置只有 `src/**/*.ts`；`lint` 覆盖 `src/` 与 `frontend/src/`，`lint:desktop` 单独列出。
- 分析：`frontend/src`、`desktop/src`、`scripts/` 没有任何格式检查，也不在 pre-commit 或 CI 中。风格会随提交者分化。无功能影响。
- 建议：如需统一，把 `frontend/src/**`、`desktop/src/**` 加入 `format` 脚本与 lint-staged（先评估一次性格式化的 diff 量）。
- 置信度：高。

## 已检查未发现问题的方面

- **Windows manifest（ac216e2e）**：CI 中缺 `mt.exe` 会抛错，仅本地开发才跳过；跳过时 `winManifestApplied=false` 也只跳过回读，这个区分合理。合并发生在 postject 之前、回读在 postject 之后，能验证 RT_MANIFEST 未被 PE 重写破坏。`mt.exe` 发现顺序为 PATH 优先，其次按 SDK 版本倒序，实现正确。`hasExpectedManifestSettings` 的正则能识别两项声明。
- **预发布判定与通道**：`*-*` 判预发布与 electron-updater 行为一致。`desktop/src/updater.ts:194` 显式 `allowPrerelease = false`；电子构建器对 github provider 不设 channel，生成的是 `latest*.yml`，而不是 `beta*.yml`。因此预发布的 yml 不会被稳定版用户拿到。
- **各平台 yml 不互相覆盖**：`latest.yml`（Windows）、`latest-mac.yml`、`latest-linux.yml` 的文件名互不相同；blockmap 带完整资产名。
- **macOS 签名顺序**：`codesign --remove-signature`、postject、`codesign --sign -`，顺序正确。docext 原生文件在 `stage-docext.mjs` 内签名。
- **Sourcemap 凭证**：只有 tag 构建传入 token；`esbuild sourcemap: "external"` 不写 `sourceMappingURL`；上传后 `rmSync` 删除 map；`sentry-cli` 固定为 `3.8.2`，日志不输出 token。
- **PR 触发的 secrets**：`package.yml` 不由 `pull_request` 触发；`docker.yml` 为 `pull_request`，无 secrets、`contents: read`，也没有使用 `pull_request_target`。
- **Docker**：运行时以 UID 10001 非 root 运行；compose 只映射 `127.0.0.1:3000`；容器内监听 `0.0.0.0` 的风险已在 `docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md` 与 README 记录，不重复报告；健康检查可用；`.dockerignore` 已排除 `data`、`.git`、`.env*`、`*.db`、`work`、`docs`；遥测 ARG 只是公开性质的 DSN 与 token，不含 Sentry 鉴权令牌。
- **资源过滤**：`resource-filter.mjs` 的 `shipsResource` 只排除 `.DS_Store`；`shipsPackageFile` 用扩展名约束 prose 文件，避免误伤 `jsdom/lib/generated/idl/History.js`。我在本机依赖树里查找名为 `readme|history|changelog` 的目录，没有找到，因此该正则不会整目录排除。本地模型已不在 `resources/`，下载清单为 `local-models.json`（含 sha256 与字节数）。
- **SEA 与 Windows CRT**：`build-sea.mjs` 的 PATH banner、三个 bundle 的 require 重绑、blob 前上传 sourcemap 的顺序都正确。
- **打包脚本**：`package-runtime.mjs` 对共享库 Node 做了 SHA256 校验与平台、ABI 检查；`smoke.mjs`、`smoke-docker.mjs`、`smoke-model-download.mjs` 的清理与失败路径完整。
- **Release 通道与预发布**：已核对上面所列，未发现 yml 冲突。
