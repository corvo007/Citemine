# 开源发布：完全开源、仓库拆分与公开历史

> 日期：2026-11-23
> 状态：路线已定（用户 11-23），待发布时实施；触发时机是桌面版发布
> 上游：`docs/plans/2026-10-26-thin-client-server-acquisition.md` §4.8（三条路线）；本文选定其中的「完全开源」
> 来源：11-23 会话（从 Agentero 宣传页与文档站的讨论引出，见 `docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §7–§8）

## 1. 决定

**完全开源：除开发文档外，代码全部公开（AGPL-3.0），含出版商获取层与 prompt。不做瘦客户端 / 服务端获取层迁移，不做商业化运营。**

| 不公开（私有仓库） | 公开（公开仓库） |
|---|---|
| `docs/`（计划、调研、报告、`architecture-lessons.md`、`first-principles.md` 等全部） | `src/`、`frontend/`、`packages/`、`extensions/`、`desktop/`、`scripts/` |
| 私有版 `CLAUDE.md`（第一原则、86 条教训、计划状态、产品定位、待你决定、文档指针）与 `docs/research/CLAUDE.md` | 公开版 `CLAUDE.md` / `AGENTS.md`（§3.2） |
| research-driven-design skill（在 `~/.agents/skills`，本就不在仓库） | `.claude/skills/citemine/SKILL.md`（教用户的 agent 调 MCP 工具，属于产品） |

## 2. 为什么（用户 11-23 的判断与推理）

1. **瘦客户端的成本只有商业化才收得回来。** 用户：瘦客户端「相当于从头写一个，现有的代码还需要根据多用户服务端做适配，还要接入计费、审计等模块」。另有服务器运维、逐家出版商协议核查、限速（thin-client 文档 §6 问题 2）、可能的生成式 AI 备案（§6 问题 1）。商业化「或许能挣到大钱，但是事情很多，不如部分开源贡献一下社区」。
2. **闭源本来也挡不住多少**：SEA 里的 JS 可读，AI 逆向很强（thin-client 文档 §3.6）；保护获取层只有放到服务端才成立，而那正是最贵的路。
3. **获取层公开，丢掉的只是「抄」的那一小时。** 用户：「出版商获取也就几个 CSS 选择器」。实测 `src/Providers/FullText/Selectors/` 15 个文件 261 行，确实一小时可抄；但整个获取层（FullText 2,312 行 + 浏览器扩展 1,245 行，3–11 月 84 次提交）从零写要几个月，难在每家出版社走哪条路、哪里有坑（Wiley `pdfdirect`、Atypon 补充材料、Akamai / Turnstile），这些推导过程在 `docs/`。Zotero translators 也是 AGPL 公开的，有先例。
4. **文档才是最重要的**（用户）：别人拿到规则与选择器，拿不到为什么、试过什么不行、过时后从哪查起（第一原则 #16）。
5. **prompt 公开也可以。** 用户：「他们不知道为什么要这样写 prompt，而且这其实是一份 review 写作规则，和人类写作没有什么区别」。难复制的是哪些规则经配对输出验证有用、怎么判断改好改坏，都在 `docs/`。
6. **以后的路没堵死**：04-10 的「代码全开源、靠便利收费」（`docs/research/2026-04-10-commercial-model-revision.md`）在完全开源下仍成立。

**接受的代价**：获取层任何人可复制（用户此前「防抄」的顾虑放下）；出版商反爬适配公开进行。

## 3. 怎么做

### 3.1 仓库拆分：按归属拆，不双向同步

用户起初设想「单开一个仓库，两边定期同步」，因为部分内容不开源、又可能有 PR 进来。改为按归属拆，两边不需要同步：

- **公开仓库是代码唯一真源**：自己改代码也直接提交到公开仓库，外部 PR 也合进这里。
- **私有仓库只放公开仓库没有的东西**（§1 左列），用 git submodule 引入公开仓库，本地工作区仍是一个整体，agent 能同时读代码与文档。外部 PR 合入后私有仓库只需更新 submodule 指针。
- **代价**：改功能连带改计划文档时要在两个仓库各提交一次，不能原子提交。
- **否决**：一个仓库开发、再双向同步。若真要这样，用 Copybara，不手写同步脚本；但要维护 Java 工具链与配置、两边改同一文件需手动解冲突、私有提交信息要逐条过滤，比按归属拆重。

### 3.2 公开版 CLAUDE.md / AGENTS.md

开源后贡献者多半也用 Claude Code / Codex；没有它，PR 会带进 `as any`、空 `catch`、跨层 import、DELETE 方法，审查成本落在维护者身上。

- **只写「怎么写代码」的规则，不写为什么、不写教训编号与案例**：Zod 唯一类型来源、错误处理、依赖方向、文件命名与 path alias、API 两个动词、DB 规范、`yarn build` / `yarn typecheck` 等验证命令、Git 安全纪律。
- **写一条 prompt 改动规矩**：「prompt 与给模型的材料的改动，需附同一批问题的前后配对输出，由维护者审。」不写原因，防止贡献者把 prompt「改简洁」或把正面说法改成禁令。
- 子目录 `CLAUDE.md`（`packages/docext/`、`desktop/`、`src/Services/Query/`、`scripts/`）保留约束、删掉指向 `docs/` 的引用；`docs/research/CLAUDE.md` 随 `docs/` 留在私有仓库。

### 3.3 提交历史：公开仓库从新的初始提交开始

完整历史只留在私有仓库。11-23 核查现有历史：

| 问题 | 数据 |
|---|---|
| 个人邮箱 | 2,128 个提交中 2,124 个用非 noreply 邮箱，公开即永久暴露 |
| 提交信息引用私有文档 | 124 条提交信息含 `docs/plans|research|reports` 路径或教训编号；`git filter-repo` 删文件也删不掉提交信息里的推导 |
| 密钥 | 按文件名未见 `.env` / 凭证文件，但写死的 key 可能在任一历史版本里；全历史扫描（gitleaks 等）+ 人工核对工作量大，11-23 未跑 |
| 外部价值 | 贡献者需要的是当前代码 |

步骤：
1. 开源当天在私有仓库打标签（如 `pre-open-source`）标记拆分点。
2. 公开仓库只放当时的代码，做成一个初始提交（「Initial public release」，不带内部内容）。
3. 私有仓库此后只放 `docs/` 与私有版 `CLAUDE.md`，代码经 submodule 引入。拆分前的 `git blame` 去私有仓库旧历史查。
4. 公开仓库把 `user.email` 设为 GitHub noreply 地址。
5. 首次发布前对代码快照跑一次密钥扫描（只扫快照）。

**代价**：外部看不到项目成长轨迹，GitHub 贡献图从开源当天开始。否决保留历史（filter-repo + mailmap + 逐条改写提交信息 + 全历史扫描）：工作量大且难保证改干净。

### 3.4 公开前清理（11-23 计数）

- 代码中 66 个文件、86 处引用 `docs/plans|research|reports` 路径（`src`、`frontend/src`、`packages`、`extensions`、`desktop`、`scripts`），公开后是死链接：改写成一句规则或删掉。
- 9 处「教训 #N」注释，同上。
- `package.json`：去掉 `private`、改名、加 `bin`（thin-client 文档 §4.8 原有）。
- README 已写「完全开源与自部署（AGPL-3.0）」，与本决定一致，发布前复核获取相关措辞。

## 4. 受影响的下游（第一原则 #20）

| 位置 | 依赖的旧前提 | 处理（11-23，只追加不删） |
|---|---|---|
| `docs/plans/2026-10-26-thin-client-server-acquisition.md` | 开源未定；B、C 阶段待实施 | 末尾追加「11-23 决定」：选完全开源，B、C、D 不做，本设计整体搁置 |
| `docs/plans/shelved.md` | — | 追加一行：瘦客户端 / 服务端获取层，若转向商业化再启用 |
| 根 `CLAUDE.md`「待你决定」前两条（是否开源、OCR 后处理闭源） | 未定 | 追加注记：11-23 已定，指向本文；OCR 后处理闭源随之不做（只在部分开源 / 闭源路线下有意义） |
| 根 `CLAUDE.md` 项目概况、运营模式的「是否开源未定」 | 未定 | 追加注记指向本文 |
| 根 `CLAUDE.md`「进行中」 | — | 追加「开源发布」一条，指向本文 |
| `docs/research/2026-04-24-code-protection-and-distribution-strategy.md`、`2026-04-10-commercial-model-revision.md` | 代码保护 / 服务分层 | 不改：04-10 的「代码全开源、服务分层」即本路线；04-24 的保护方案在本路线下不实施 |

## 5. 下一步

**12-06 进展**：§3.2 的公开版 `CLAUDE.md` 已写好，暂放仓库根目录 `CLAUDE.public.md`，拆仓库时作为公开仓库的 `CLAUDE.md`（并建 `AGENTS.md` 软链接）。写法按 §3.2：只留约束与模块入口，不写推导、教训编号与案例；开发环境一节按 §8 的表写；提示词改动须附配对输出的规矩在「提示词与给模型的材料」一节。各子目录 `CLAUDE.md` 指向 `docs/` 的引用尚未清理（`src/Services/Query/CLAUDE.md` 还指着根目录的「架构演进教训」，公开版没有这一节），随 §3.4 一并做。

- 桌面版发布时按 §3 实施：拆仓库、写公开版 CLAUDE.md、清理 §3.4、新历史、快照扫描。
- 宣传页与用户文档等开源与桌面版发布、实验室同学试用时再做，写法参考 Agentero 调研 §7–§8。

## 6. 11-24 补充：开发脚本、数据集与结果也不公开

用户 11-24：「开发脚本和数据集、结果也不要开源」。§1 表中把 `scripts/` 整个列为公开，以本节为准。

### 6.1 `scripts/` 按用途拆（11-24 盘点，共 96 个跟踪文件）

| 去向 | 文件 | 理由 |
|---|---|---|
| **公开**（构建与发布链，缺了公开仓库无法构建） | `build.mjs`、`build-sea.mjs`、`build-connector.mjs`、`dev.mjs`、`db-sql.mjs`、`native-copy.mjs`、`package.mjs`、`package-runtime.mjs`、`resource-filter.mjs`、`stage-docext.mjs`、`stage-frontend.mjs`、`smoke.mjs`、`smoke-docker.mjs` | 被 `package.json`（`build`、`dev:all`、`db:sql`、`typecheck:backend`、`package:*`、`test:docker`）、CI 与 Dockerfile 引用 |
| **不公开**（开发、评测、实验、训练） | `discourse-*`、`glyph-*`、`experiment-*`、`judge-*`、`test-*`、`retrieval-regression.ts`、`domain-smoke.ts`、`evaluate-query-planning.ts`、`label-evidence.*`、`train-*`、`train_tatr_pubtables_v2_kaggle.py`、`backfill-*`、`reextract-works.ts`、`resume-dr.ts`、`analyze-provenance.ts`、`name-queries.ts`、`time-local-extraction.ts`、`validate-*`、`t6-search-library-check.ts`、`connector-test-worker.mjs`、`s2-waf-experiment/`、`scripts/CLAUDE.md` | 评测与训练方法、题集与通过线是领域知识的一部分 |

公开仓库的 `package.json` 相应去掉指向私有脚本的条目（`test:retrieval`、`test:domain` 等）；公开版 `scripts/CLAUDE.md` 只写构建脚本的约束。`packages/docext/scripts/`、`desktop/scripts/` 发布时同样逐个按此分。

### 6.2 数据集与结果

- `docs/reports/assets/`（176 个文件：题集、标签、评分结果）随 `docs/` 已不公开。
- `resources/models/discourse/tokenizer-fixture.jsonl` 是分词核对样本，属开发数据，不公开。
- **训练得到的模型权重默认公开**（`resources/models/discourse/discourse.int8.onnx`、`glyph_cnn.onnx`、`tatr-structure/`、`resources/evidence-classifier.json`）：运行时必需，且随安装包分发、任何人都能从安装包里取出，不公开仓库也挡不住。不公开的是得到它们的训练脚本、标注数据与评测结果。若用户要连权重也不放进公开仓库，改为发布时从私有位置下载（构建链要相应改）。

### 6.3 仓库拆分的影响

私有仓库在 §3.1 的基础上再放：`scripts/` 中不公开的部分（私有仓库自己的 `scripts/`，运行时经 submodule 引用公开仓库的代码）与开发数据。这些评测脚本会 import `src/` 的代码，路径要改为指向 submodule。

**11-24 用户确认**：训练得到的模型权重公开（§6.2 默认方案），构建链不改。

## 7. 11-24 补充：README 不写实现细节、不链私有文档

用户 11-24：「readme 减少技术细节，一方面是保护我们的工作，一方面是用户也不怎么关心」。

**已做**（`7de8f6d0`）：中英文 README 的「底下做了什么」从 6 个可折叠技术块压成一张「你看到的 / 为什么成立」表，去掉流水线分级、模型名、训练语料规模与检索参数，保留结果数字（表格 F1 中位数 0.970、语篇三类精确率 0.88–0.91 等）。两版各减约 80 行。

**顺带解决的前提冲突**：README 原来链了 8 篇 `docs/plans|reports|research`，而 §1 决定 `docs/` 不公开，开源后这些链接全是死链。现已全部删除。**以后往 README 加链接前先问它是否在公开仓库里**；`CLAUDE.md`（公开精简版，§3.2）、`packages/docext`、`extensions/citemine-connector` 可以链。

**边界**：完全开源下代码本身公开，实现细节挡不住源码阅读；README 省略它们，保护的是 `docs/` 里的推导与实测，以及读者的注意力。致谢里的上游项目（MuPDF、PaddleOCR、Table Transformer 等）保留，属于上游署名。

**待处理（11-24 发现）**：README 的截图在 `docs/assets/`，英文版是 `docs/README_en.md`，按 §1「`docs/` 整个不公开」会让公开仓库的 README 图片全断、语言切换 404。建议开源时把这两者移出 `docs/`（仓库根的 `assets/` 与 `README.en.md`），不给 `docs/` 开例外。详见 `docs/reports/2026-11-24-readme-restructure.md` §7。

**11-24 已处理**（`32b46380`）：英文版移到仓库根 `README.en.md`，logo 与截图移到公开目录 `website/public/`，README 直接引用。`website/` 同时是宣传页与用户文档站，见 `docs/plans/2026-11-24-public-docs-website.md`。§1 表的「公开」一列相应加上 `website/`、`README.en.md`。

## 8. 11-29 补充：全新 clone 的构建门槛

用户 11-29：「要自构建其实挺费劲的，一堆原生依赖」。核查结果：按设计，只有改 docext 原生代码的人才要编 C++；但现在有两处让全新 clone 也变难——docext 预编译包落后于仓库要求的原生 API（§8.1），模型权重在 Git LFS、下载流量算仓库所有者的额度（§8.2）。

| 谁 | 需要什么 |
|---|---|
| 用户 | 安装包，不构建 |
| 改 TS / 前端 / prompt / provider 的贡献者 | Node + yarn；原生依赖全走 npm 预编译包（better-sqlite3、LanceDB、onnxruntime-node、`@citemine/docext-{darwin-arm64,darwin-x64,linux-x64,win32-x64}`） |
| 改 `packages/docext/native` 的贡献者 | 另需 cmake、C++ 编译器与 `packages/docext/scripts/setup-deps.mjs`（下载 ORT / NCNN、从源码编 MuPDF） |

公开版 CLAUDE.md（§3.2）与 README 的开发段按这张表写。linux-arm64、win32-arm64 没有预编译包，只能源码编，有人要再补。

### 8.1 docext 预编译包与仓库不对齐

- 根 `package.json` 依赖 `@citemine/docext@0.4.2`，其平台包原生 API 是 4（11-29 在本机已装的 `docext-darwin-arm64@0.4.2` 上调 `getApiVersion()` 得到）；`scripts/stage-docext.mjs` 要求 API 5，先找 `packages/docext/native/build/` 的本地编译产物，没有才用 npm 平台包。
- 所以全新 clone 不编原生库时，`yarn build` 会报 `Incompatible docext runtime … (API v5)`，等于逼每个贡献者编 C++（按代码推断，未在全新 clone 上实跑）。CircleCI 的 `desktop-linux-x64` 作业已经在绕：curl 取 `docext-linux-x64@0.5.0` 放进本地编译路径。
- npm 上平台包有 0.5.0，主包只到 0.4.2；`docext-win32-x64@0.5.0` 又缺延迟加载 hook（`docs/reports/2026-11-22-desktop-first-install-oobe.md`），所以要对齐到 0.5.1。

做法：
1. 发 docext 0.5.1（主包 + 四个平台包）时，根依赖同一提交升到 0.5.1，删掉 CircleCI 的绕行步骤。
2. CI（现在能跑的是 CircleCI）加一个作业：全新 checkout、不跑 `setup-deps.mjs`、不编原生库，跑 `yarn setup && yarn build`（§8.2 落地后先取模型）。它守的是「原生 API 升了，npm 包和根依赖没跟上」，由代码报错，不靠记得。

### 8.2 模型权重：从 Git LFS 挪到 Hugging Face

**现状**：`resources/models/` 下 4 个权重走 LFS，共约 304 MB（`pp_doclayoutv3.onnx` 130 MB、`discourse/discourse.int8.onnx` 111 MB、`tatr-structure/model_merged.ncnn.bin` 58 MB、`glyph_cnn.onnx` 5 MB）；tokenizer、`manifest.json`、`.param`、`glyph_classes.json` 等小文件普通跟踪。

**问题**：GitHub Free / Pro 每月含 10 GiB LFS 存储与 10 GiB 下载流量，谁下载都算仓库所有者的；没绑付款方式或预算为 $0 时，超额后当月 LFS 停用，所有人拉不到模型、CI 失败（GitHub 账单文档，11-29 查）。一次完整拉取约 0.3 GB，10 GiB 约 33 次/月。已有的消耗：CircleCI 两个桌面作业每次 `git lfs pull`；`docker.yml` 在每个改到 `src/**` 等路径的 PR 上 `lfs: true`，开源后外部 PR 每推一次就是 0.3 GB。贡献者还得先装 git-lfs。实际用量要到 GitHub 账单页看（11-29 的 gh 令牌缺 `user` 权限，查不到）。

**候选**（第一原则 #18）：

| 场景 | Git LFS（现状） | GitHub Release 附件 | Hugging Face Hub |
|---|---|---|---|
| 下载流量不占所有者额度 | ✗ | ✓ 文档写明 release 不限总大小与流量（单文件 < 2 GiB） | ✓ 公开仓库免费（best-effort）；按 IP 限速，4 个文件够不着 |
| 国内直连 | 同 GitHub | 同 GitHub，不新增可达性要求 | ✗ 要代理，或设 `HF_ENDPOINT` 走社区镜像 hf-mirror.com |
| 模型与代码版本对齐 | 自动（跟提交） | 仓库内清单记 tag + sha256 | 仓库内清单记 revision + sha256 |
| 贡献者免装 git-lfs | ✗ | ✓ | ✓ |
| CDN 稳定 | — | 11-08 两次 docext 发布作业死于 release CDN 504，靠 curl 重试 10 分钟扛过（`setup-deps.mjs`） | 未实测 |
| 模型可被发现 / 复用（model card） | ✗ | ✗ | ✓ |
| 不随代码仓库可见性失效 | ✗ | ✗ 仓库转私有即 404（ONNX Runtime 的 GitHub 仓库与 release 链接 11-29 实测都是 404） | ✓ |

原建议是 GitHub Release、HF 暂不做：Release 不新增可达性要求（贡献者本来就要访问 GitHub），HF 独占的两格在 0 用户阶段用不上，且国内直连输。

**11-29 用户定：只用 Hugging Face**（「只做hf吧」），不发 Release 附件。
- 得到：权重有 model card，能被单独发现与复用；取模型不依赖代码仓库的可见性。
- 接受的代价：国内贡献者取模型要代理，或设 `HF_ENDPOINT=https://hf-mirror.com` 走社区镜像（路径格式相同）。CI 在境外、用户拿安装包，都不受影响。

**做法**（拆仓库时做：公开仓库从新的初始提交开始（§3.3），一开始就不带 LFS；私有仓库的旧历史不动）：
1. 在 HF 建公开模型仓库（如 `Corvo007/citemine-models`），上传 4 个权重；model card 写清每个权重的来源与许可证（上游署名同 README 致谢）。换模型就推新提交，旧 revision 一直可取；这个仓库不做 super-squash、不强推，否则旧提交无法构建。
2. `resources/models/` 加清单（路径、字节数、sha256、HF revision）；新增 `scripts/fetch-models.mjs`：按 `${HF_ENDPOINT:-https://huggingface.co}/<仓库>/resolve/<revision>/<路径>` 直接 HTTP 下载（不引 `huggingface_hub`），缺失或 sha256 不符才下，curl 重试同 `setup-deps.mjs`，下完校验 sha256（走镜像时也靠它防篡改）；列入 §6.1 的公开脚本。权重进 `.gitignore`，`.gitattributes` 删 LFS 规则。
3. `yarn setup` 末尾调用它；`Dockerfile` 的 LFS 指针检查改为校验 sha256；CircleCI、`docker.yml`、`package.yml` 的 `git lfs pull` / `lfs: true` 换成它，按清单哈希缓存。
4. 这推翻 11-24「构建链不改」（§6.3）：那次定的是权重公开与否，没考虑 LFS 流量。

**拆仓库之前**：先到账单页看 Git LFS 用量，接近额度就给 CircleCI 加 LFS 缓存，或绑付款方式并设小额预算（超额按量计费，按 2024 年公布价一次完整拉取约 3 美分），避免当月被停。

**状态（11-29）**：§8.1 随 docext 0.5.1 发布做；§8.2 11-29 定用 HF，拆仓库时实施。

**12-05 进展**：模型仓库已建，并且安装包改为首次使用时下载模型，见 `docs/plans/2026-12-05-local-models-first-use-download.md`。
- 已做第 1 步：`Corvo007/citemine-models`（公开，revision `4afb17b3…`）放了 8 个运行时文件（4 个权重加 tokenizer、`manifest.json`、`glyph_classes.json`），model card 与 `LICENSE.md` 写明来源与许可证。用户 12-05 定：自己训练或微调的权重（表格、字形、语篇）用 Apache-2.0。上传后逐个核对了 HF 返回的 sha256。
- 第 2 步改了做法：清单是 `resources/local-models.json`，下载由应用自己在运行时做（`src/Lib/LocalModels/`），不另写构建期的 `fetch-models.mjs`。开发环境同样下载到仓库 `data/models/`，`yarn setup` 不用取模型。
- 打包与 CI 已不再拉 LFS：`package.yml`、CircleCI 两个桌面作业与 `docker.yml` 都去掉了 `lfs` / `git lfs pull`，因为安装包与 Docker 镜像都不再带模型。
- **12-05 第 3、4 步也已做，不等拆仓库**（用户：「移除仓库的lfs文件，然后清理lfs依赖」）：`resources/models/` 从仓库删除，`.gitattributes` 与四个 LFS git hook 一并删除，本仓库 `.git/config` 的 LFS 段已清。克隆与拉取不再需要 git-lfs。`tokenizer-fixture.jsonl`（验收用，不进安装包）移到 `scripts/fixtures/discourse-tokenizer-fixture.jsonl`。历史提交与 GitHub 上的 LFS 存储里仍有这些文件，只有改写历史并删除远端 LFS 对象才能清掉，没有做。

## 9. 12-05 补充：致谢与上游署名

> **2026-12-11 用户决定不做，已移出待办**（不另做许可证合规改造、第三方清单补齐与致谢页落地）。

用户 12-05 要求把产品参考过的论文与来源整理成发布时的致谢。整理结果见 `docs/research/2026-12-05-credits-and-references.md`：272 篇论文、36 个开源项目、36 个数据服务可公开列出，每条附一句影响了哪个决定。尚未改 README 与文档站，待讨论。

发布前必须处理（来自该文档 §4）：
- `src/Services/Query/DeepResearch/ReviewPrompts.ts:85` 的审稿纪律注明改编自 CC BY-NC 4.0 的项目，与 AGPL 不兼容，要改写并删去「adapted from」。
- pytr、awswaf、scihub-cli（均为 MIT）移植过代码，署名写在代码注释与第三方许可证清单，不进公开致谢页。
- ClinicalTrials.gov、EU CTR、Human Protein Atlas、GEO 的条款要求在显示其数据的地方注明来源，需核对报告与证据卡片。
- README 补齐未列出的数据机构与 arXiv 规定的致谢句。
