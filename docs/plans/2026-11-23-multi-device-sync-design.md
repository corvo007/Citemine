# 双机接力与跨设备同步架构设计

> 日期：2026-11-23
> 状态：设计完成；**阶段 1（单服务器远程部署）已于 2026-11-27 实施**（按用户 11-27 指示改用前后端可分离 + `CITEMINE_AUTH_TOKEN` Bearer 鉴权、`CITEMINE_ALLOWED_ORIGINS` CORS、SSE 20s 心跳与 `X-Accel-Buffering: no`、浏览器扩展远程 HTTPS + 多连接器、`CITEMINE_URL` 远程 CLI/MCP 与文档说明；11-28 审查后改为 `*` 主机 / 来源不配 token 拒绝启动、删去按 Host 拦远程关机、重新配对替换旧配对，见 `docs/reports/2026-11-28-gemini-11-27-work-review.md`；下文 §4.1 的可信代理头方案已被 token 取代，验收项未跑；12-01 记入手机 / iPad 用 PWA 的待办，见 §4.1.1）；**阶段 2（S3 接力同步）仍搁置**（开源发布后再做，见 `docs/plans/shelved.md`）。11-23 复审修订：阶段 2 定为「快照 + 二进制差分」，按论文打包版不排期（§3.6）；补运行中任务的交接规则；`dr_events` 体积以 DR 事件去重落地后为准
> 商业化（官方托管版）：`docs/plans/2026-11-23-hosted-sync-commercial.md`
> 依赖：`docs/plans/2026-11-23-dr-event-storage-dedup.md`（证据每运行只存一份、done 运行检查点 7 天清理），阶段 2 在它之后实施。**11-23 已实施**（`ec793137`、`cce049b2`），去重后快照实测见 §3.6
> 研究类型：Directional（方向探索型）
> 前置：`docs/plans/2026-11-23-open-source-release.md`（完全开源、不做商业化运营、无官方中心服务器）、`docs/plans/2026-10-27-docker-distribution-and-runtime-settings.md`（单用户托管、Host 白名单与无鉴权边界）、`docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md`（单守护进程 + Electron 薄壳）、`docs/research/2026-04-30-lancedb-storage-compression.md`（Float16 向量无损验证）、`docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §3.3 #8（反面教材：客户端手搓 WebDAV/Git 同步）

---

## 1. 问题定义

科研用户常见的日常工作流是**双机接力**：白天在实验室电脑检索、入库论文、运行 Deep Research，晚上回到家里电脑（或手机/iPad）继续阅读报告、追问和补充检索。CiteMine 已于 2026-11-23 确定**完全开源、不做商业化运营**，因此不存在官方托管的多端中心同步服务器；同时本地库体量庞大（3,424 篇实测约 7.5–7.7 GB 核心业务数据，含 SQLite WAL、LanceDB 向量库与 PDF 原件），无法通过网盘直接同步数据目录。

本设计回答：**在完全开源、单人维护、无官方服务端且两台机器均在线（不支持离线）的前提下，如何为双机接力提供可靠、低维护成本、零数据损坏的跨设备方案？**

**成功标准：**
1. 两台电脑均能访问同一份论文库、检索索引与 DR 报告，切换机器的增量同步耗时在秒级（日常）至数分钟（全新冷启动），不引入数据库损坏或静默丢数据；
2. 用户 API Key（`settings.payload`）绝不以明文暴露到公网或第三方存储；
3. 本机环境配置（Zotero 路径、浏览器扩展配对、本地代理）在双机间严格隔离、互不踩踏；
4. 只有一台电脑的用户也能用同一套 S3 设置得到异地备份（盘坏、误删后可恢复），`data/backups/` 与原库在同一块盘上，不算备份；
5. 既覆盖「有一台常开主机/NAS」的零同步极简场景（顺带打通手机/iPad 访问），也给出「双机下班均彻底关机」的无服务端 S3 接力同步完整蓝图。

---

## 2. 调研发现

### 2.1 决策上下文

**硬约束（Hard constraints）**
- **无官方中心同步服务器**：11-23 决定完全开源（AGPL-3.0）、不做商业化运营，单人维护，所有基础设施必须由用户自备（常开主机/Tailscale，或自带 S3 兼容对象存储）。
- **既有本地存储栈**：SQLite（`better-sqlite3`，WAL 模式 + FTS5）+ LanceDB 0.26.2 + 本地文件，不引入 Postgres / Redis / Elasticsearch（`CLAUDE.md` 架构约束）。
- **桌面端采集模型**：全文获取借用用户校园网权限与浏览器连接器会话；本地 PDF 提取依赖 `@citemine/docext`（C++ native addon）。

**待检验与已推翻假设（Assumptions）**
- ~~「浏览器扩展跨机连 Tailscale 会被 Chrome 142+ LNA / CORS 拦截」~~ → **已证伪**：Chrome 官方 LNA 指南明确豁免带 `host_permissions` 的扩展；真正拦截它的是 CiteMine 自身 `extensions/citemine-connector/background.js:20-21` 的 localhost 正则与 `Bridge.ts:24-44` 的单连接器单例。
- ~~「所有 S3 兼容存储都支持标准 `If-None-Match` / `If-Match` 条件写」~~ → **已证伪**：阿里云 OSS 与腾讯云 COS 不支持标准条件写头，仅支持私有 `x-oss/cos-forbid-overwrite: true`（且**开启 Bucket 版本控制后静默失效**）；Backblaze B2 直接返回 `501 NotImplemented`。
- ~~「Joplin 的 S3 同步锁（`SYNC`/`EXCLUSIVE`）是成熟范本」~~ → **已证伪**：Joplin 作者在 `#10407` 承认 `SYNC` 锁从未防止并发覆盖且制造大量卡死故障，已于 2024-11 PR `#11377` 彻底废除。
- ~~「语篇标签像 FTS5 一样可低成本本地重建」~~ → **已证伪**：FTS5 全库重建仅 3–6 秒、HNSW 约 33 秒，但本地 4 核 ONNX 语篇分类 3,126 篇需要 **~6.25 小时**（每百篇 11–18 分钟），而压缩打包仅约 45 MB（每百篇 ~1.5 MB）。
- ~~「重算 Embedding API 比同步向量省事」~~ → **已证伪**：全库重算（~51M tokens）在 SiliconFlow `Qwen3-Embedding-8B` 上约 `$2.04` + 20–45 分钟且受 API 超时、余弦抖动（`0.99992`）与模型退市影响；同步 byte-shuffled `float16+zstd` 到 R2 为 `$0/月`，每百篇（~39 MB）传 3 秒且向量空间位级一致。
- ~~「`cr-sqlite` 与 `better-sqlite3` 不兼容」~~ → **已纠正但仍淘汰**：可通过 `db.loadExtension` 加载，但上游自 2024-01 (`v0.16.3`) 后实质停滞 2+ 年，且官方明文禁止检查外键（CiteMine 有 11 处级联外键）与非主键 `UNIQUE`（CiteMine 有 4 处唯一索引）。

**已观测事实（Observed evidence — 2026-11-23 对本机 `data/` 实测，3,424 篇 / 178,776 视图 / 603 查询 / 124 DR）**
- `app.db` 实测 `1,642.8 MB`（1.53 GiB，`user_version = 0`）：`dr_events` 388.8 MB（第一大表，含 78.4 MB `dr_checkpoint`、96.8 MB `dr_writing_facts`、88.8 MB `dr_writing_section`）、`evidence_objects` 390.9 MB、`retrieval_views` 304.6 MB、`contexts` 113.8 MB、`queries` 34.0 MB、`works` 仅 11.0 MB；纯派生表占 `386.4 MB`（23.6%：FTS5 200.3 MB、`paper_discourse_spans` 182.9 MB、`journal_quality_cache` 3.2 MB）。排除派生表后 gzip 压缩比 3.2×–4.95×，权威结构化数据压缩后仅 **~280–330 MB**。
- `lancedb/` 实测 `3,885.5 MB`：其中 `_indices/` 占 **805.4 MB**（98 段未合并 HNSW-SQ 碎片，本地重建约 33 s），原始 `178,533 × 4096-d` float32 向量为 `2,925 MB`，转为 byte-shuffled `float16 + zstd` 后仅 **~1.21 GB**（每新增 100 篇均值 **~38.6 MB**，中位数 **~27.1 MB**）。另检出 22 条超 8,000 字符 chunk 分片共享同一 `viewId`。
- `papers/` 实测 `2.30 GB`（1,131 份 PDF，已按 SHA-256 内容寻址，58.8% 论文原本为 `html_api` 无 PDF）；`media/` `155 MB` 当前被 **0 行** DB 引用；`cache/layout-model/` `2.6 GB`、`backups/` `2.8 GB`、`ocr-cache/` `47 MB` 均为本机缓存。
- Schema 现状：5 种非确定性 `works.id` 格式、`media.id`/`dr_events.id` 为 `AUTOINCREMENT`、全硬删 `ON DELETE CASCADE` + 零墓碑 + 下次启动清孤儿、内部 ID（`ctx-*`/`paperId`）嵌入 `queries.answer`/`references`/`dr_events.data` 等无约束 JSON 文本、`Migrations.ts` 为空。

**用户决策（User decisions）**
1. **使用前提（11-23）**：**接力模式**、**不支持离线访问**（原话：「不支持离线访问（毕竟依赖llm，除非自己部署）」）、**双端均有校园网权限**、可接受 **S3** 或 **内网穿透**。
2. **既有红线（11-19）**：不做脆弱的客户端 WebDAV / Git 多副本同步（Agentero `#1048`/`#625` 与思源 WebDAV 教训）。
3. **本轮拍板（11-23）**：确认**分阶段双路线设计**——阶段 1 为单点远程真源（Tailscale Serve + 5 处轻量补丁），阶段 2 为 S3-A 逻辑增量接力同步（递增不可变 Manifest + Create-Only 条件写 + 显式选边、不做多主行合并 + 五层资产分治）。
4. **复审（11-23）**：用户确认 S3 有必要（异地备份、开源用户没有常开设备）；阶段 2 改为快照 + 二进制差分，按论文打包版不排期（§3.6）。

**剩余不确定性（Remaining uncertainty）**
- 真实校园网/家庭网络下 Tailscale UDP 打洞直连率（若被校园网封 UDP 走境外 DERP 会有延迟）；
- 家里电脑是否有直接从 Claude Code / Antigravity 调远程 CiteMine MCP 的刚需；
- `HNSW-SQ` 直接建在原生 `float16` 列上的 JS 端召回率未测（本设计通过下载升回 `float32` 绕过此不确定性）。

---

### 2.2 证据账本

| Claim | Source + type | Accessed | Actual support | Contradiction | Applicability | Quality | Freshness / revisit trigger |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 默认 Host 白名单拦截非 localhost；无应用层鉴权（`GET /api/settings` 裸露 Key，`/shutdown` 无鉴权）；守护进程 10 min 空闲退出；SSE 缺心跳与 `X-Accel-Buffering: no` | 仓库源码 `LocalServerSecurity.ts:12-59`、`Settings.ts:71-82`、`App.ts:188-208`、`Server.ts:99-110`、`SSE.ts:23-82`、`desktop/src/backend.ts:35-40`（一手源码） | 2026-11-23 | 逐行确认全部 4 处缺口，同时确认前端相对路径与 `useRunRecovery` 断流重连已具备 | `CITEMINE_ALLOWED_HOSTS` 已预留；`/settings/summary` 有脱敏但设置页未用 | 直接适用 | High | 改造安全中间件或守护进程生命周期时 |
| 扩展被自身正则锁死 localhost 且服务端为单连接器单例；Chrome 142+ LNA 明确豁免带 `host_permissions` 的扩展 | 仓库源码 `extensions/citemine-connector/background.js:4,20-21,548-549`、`Bridge.ts:24,41-44,151-167` + [Chrome LNA Adoption Guide](https://docs.google.com/document/d/1QQkqehw8umtAgz5z0um7THx-aoU251p705FbIQjDuGs/export?format=txt)（源码+官方） | 2026-11-23 | 源码证实正则与单凭据互踢；Google 官方文档原文确认扩展豁免 LNA | Content script 不豁免；明文 HTTP/1.1 6 条长轮询会打满连接池 | 直接适用 | High | Chrome 变更扩展 LNA 政策时 |
| Zotero 集成强绑定本机文件系统（`302 file://` 读盘 + `linkFromFile` 链盘）与单实例 `Zotero-Server-ID` 游标 | 仓库源码 `Zotero/Client.ts:179-193`、`Import.ts:321-332`、`Export.ts:115-125`、`Sync.ts:134-146`、`ZoteroItemScript.ts:104-106`（一手源码） | 2026-11-23 | 逐行核实本地文件 I/O 与失败回滚删除条目逻辑 | 有 `pathMappings` 适配同机容器挂载，但跨独立 PC 无效 | 直接适用 | High | 改走 Zotero Web API 字节流时 |
| Tailscale Serve 自动尾网 HTTPS、保留原始 `Host` 头并剥离伪造头后注入 `Tailscale-User-Login`；但 Win11 S0 待机存在崩溃 bug、macOS 不支持无登录启动、官方 DERP 无大陆节点 | [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)、[`serve.go:989-1035`](https://raw.githubusercontent.com/tailscale/tailscale/main/ipn/ipnlocal/serve.go)、[Unattended](https://tailscale.com/docs/how-to/run-unattended)、[DERP](https://tailscale.com/docs/reference/derp-servers)、[`tailscale#22584`](https://github.com/tailscale/tailscale/issues/22584)、[`#20636`](https://github.com/tailscale/tailscale/issues/20636)、[`#987`](https://github.com/tailscale/tailscale/issues/987)（官方+源码+Issue） | 2026-11-23 | 源码直接确认头剥离与 `r.Out.Host`；Issue 证实 2026-11 仍活跃的休眠失联问题 | P2P 直连或自建国内 DERP 可绕过境外中继 | 直接适用（界定单点常开边界） | High | `#22584`/`#987` 关闭或换 Linux 宿主时 |
| Cloudflare Tunnel 默认 125s 读超时、Free/Pro 100 MB 上传硬上限、中国大陆跨境高延迟（China Network 需 Enterprise + ICP） | [CF Error 524](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/)、[CF Error 413](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/)、[CF China Network](https://developers.cloudflare.com/china-network/)、[`cloudflared#1300`](https://github.com/cloudflare/cloudflared/issues/1300)（官方+Issue） | 2026-11-23 | 官方文档原文核实全部配额与限制 | SSE 心跳可绕过 125s 超时，但绕不开 100 MB 上传与大陆延迟 | 直接适用（排除 CF Tunnel 为首选） | High | CF 调整 Free/Pro 限制时 |
| 实库 `app.db` 1.53 GiB → 去派生压缩 ~280–330 MB；LanceDB `_indices` 805.4 MB（33s 重建）+ shuffled f16+zstd 1.21 GB（每百篇 ~38.6 MB，100% top-50 召回）；FTS5 重建 ~3–6s；语篇重建 ~6.25h | 本机 `dbstat`、Node/Python 实测、`docs/research/2026-04-30-lancedb-storage-compression.md` §S2.1–S2.2、`docs/plans/2026-11-14-discourse-label-usage.md` §8.9（一手测量） | 2026-11-23 | 全量基于 3,424 篇真实数据库直接测量与跑分 | 语篇重算为 Apple Silicon 4 核实测，低配笔记本更慢；重嵌 Token 估算约 ±10% | 直接适用 | High | 更换嵌入/语篇模型或库扩至 10k+ 时 |
| CiteMine 核心链路不依赖本地 `data/papers/`，仅 3 处受影响（UI 打开 PDF 含 DR 固化 `pdfUrl`、Zotero 附件链接、开发期重提取）；Schema 零墓碑 + 5 种随机 `works.id` + 2 表 `AUTOINCREMENT` + JSON 内嵌 ID | 仓库 `Schema.ts`、`IdGenerator.ts`、`ContentStore.ts`、`Writer.ts:533-536`、`Zotero/Export.ts:115-134`、`Routes/Papers.ts:206-240` 与实库查验（一手源码+实库） | 2026-11-23 | 逐行核实并查证 167 条回答内嵌 `ctx-*`、`dr-slope-replay-kv-v11` 冻结 `pdfUrl`、`media/` 0 引用 | 无 | 直接适用（否定多主行合并、支持按需 PDF） | High | 引入新表、修改 PK 或增加阅读页时 |
| AWS S3 / R2 / MinIO（≥ 2025-09-07）支持 `If-None-Match: *`；阿里云 OSS / 腾讯云 COS 仅支持 `x-oss/cos-forbid-overwrite: true` 且开版本控制失效；B2 返回 `501` | [AWS Conditional Writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)、[R2 S3 API](https://developers.cloudflare.com/r2/api/s3/api/)、[MinIO `#21526`](https://github.com/minio/minio/issues/21526)、[Aliyun PutObject](https://help.aliyun.com/zh/oss/developer-reference/putobject)、[Tencent COS PutObject](https://www.tencentcloud.com/document/product/436/7749)、[OpenDAL OSS/COS](https://raw.githubusercontent.com/apache/opendal/main/core/services/oss/src/core.rs)、[`ClickHouse#127483`](https://github.com/ClickHouse/ClickHouse/issues/127483)（官方+源码+Issue） | 2026-11-23 | 多方一手文档与源码交叉印证条件写支持差异与版本控制陷阱 | 第三方博客常误称 OSS/COS 支持标准 `If-None-Match` 写 | 极高（决定递增 create-only 协议与探针） | High | 各云厂商新增标准条件写支持时 |
| R2 免费 10 GB / 1M Class A / 10M Class B / `$0` 出口（单 key 限 1 w/s）；阿里云 OSS / 腾讯云 COS 标准存储约 ¥0.12/GB/月、下行约 ¥0.50/GB（国内直连） | [Cloudflare R2 Pricing & Limits](https://developers.cloudflare.com/r2/pricing/)、[Aliyun OSS Billing](https://help.aliyun.com/zh/oss/product-overview/storage-fees)、[Backblaze B2 Pricing](https://www.backblaze.com/cloud-storage/pricing)（官方定价） | 2026-11-23 | 原文核实 R2 与 OSS 单价及免费额度（3.9 GB 含 PDF 在 R2 为 `$0/月`，OSS/COS 增量约 ¥1.3–2/月） | COS 具体单价由官方计费索引核实，未展开各地域差异表 | 直接适用 | High (R2/OSS) / Medium (COS 细表) | 实施前核对实时刊例价 |
| Litestream v0.5 单写者且移除 Age 加密；Restic 固定 1 MiB 块写放大 + 30 min 非原子锁；LanceDB 持久磁盘缓存限 Enterprise；`cr-sqlite` 停滞 2+ 年且禁外键/非 PK `UNIQUE` | [Litestream Restore/VFS](https://litestream.io/reference/restore/)、[Restic References](https://restic.readthedocs.io/en/stable/100_references.html)、[LanceDB Tiered Cache](https://docs.lancedb.com/oss/v0-41-0/enterprise/tiered-index-cache.md)、[`cr-sqlite#444`](https://github.com/vlcn-io/cr-sqlite/issues/444)、[cr-sqlite Constraints](https://vlcn.io/docs/cr-sqlite/constraints)（官方+源码） | 2026-11-23 | 官方原文逐条核验 | `cr-sqlite` 可加载于 `better-sqlite3`，但外键限制与停滞直接排除 | 直接适用（彻底排除 S3-B/C） | High | 上游重大发版时 |
| 思源不同步 SQLite 且 S3 持续踩 OSS/COS checksum `400` / 空前缀 `404` 坑；Joplin 已废除同步锁且全桶 `ListObjectsV2` 日耗 5–6 GB；Zotero/Anki 靠中心版本服务实现合并与显式选边 | [`siyuan-note/dejavu`](https://raw.githubusercontent.com/siyuan-note/dejavu/main/cloud/s3.go)、[`siyuan#14053`](https://github.com/siyuan-note/siyuan/issues/14053)、[`#19109`](https://github.com/siyuan-note/siyuan/issues/19109)、[`#10205`](https://github.com/siyuan-note/siyuan/issues/10205)、[`joplin#11377`](https://github.com/laurent22/joplin/pull/11377)、[`#7874`](https://github.com/laurent22/joplin/issues/7874)、[Zotero Sync](https://www.zotero.org/support/sync)、[Anki Sync](https://docs.ankiweb.net/syncing.html)、[Calibre FAQ](https://manual.calibre-ebook.com/faq.html)（源码+官方+Issue） | 2026-11-23 | 一手源码、PR 与官方文档交叉证实全部行为与故障 | 思源部分 S3 兼容 bug 已打补丁，但证实长期维护税存在 | 极高（直接塑造 CiteMine 避坑红线） | High | 选定 Node S3 客户端并实测 R2/OSS/COS 时 |

---

### 2.3 维度 1：单点远程真源（不搬数据）的真实边界

**推荐**：作为最低成本的立即可用路线，采用 **A 机常驻 `citemine serve`（仅绑 `127.0.0.1`）+ Tailscale Serve 尾网 HTTPS** `[Source quality: High]`。

**对抗检查**：
- **休眠与无人值守边界**：实验室台式机休眠会直接冻结 CiteMine 并断网；Windows 11 Modern Standby 下 `tailscaled` 存在活跃崩溃与唤醒断流 bug（[`#22584`](https://github.com/tailscale/tailscale/issues/22584)、[`#20636`](https://github.com/tailscale/tailscale/issues/20636)），macOS GUI 版无无登录启动能力（[`#987`](https://github.com/tailscale/tailscale/issues/987)），叠加 Electron 壳拉起的守护进程默认 10 分钟空闲自杀（`Server.ts:99-110`）。**缓解**：A 机必须禁休眠+市电常驻前台服务/Docker；若物理环境不允许任何主机常开，则必须走阶段 2（S3 接力）。
- **为何排除 Cloudflare Tunnel**：默认 125s 读超时、Free/Pro **100 MB 单请求上传硬上限**（会拦死 CiteMine 单请求最多 50 篇 PDF 批量上传）、中国大陆跨境高延迟，且 Cloudflare Access 会 302 劫持浏览器扩展 JSON 请求。
- **校园网 DERP 风险**：Tailscale 官方 DERP 无中国大陆节点（最近为香港/东京）；若校园网封 UDP 无法 P2P 打洞，回落境外 DERP 会拖慢 PDF 预览与上传，需走校园 VPN 内网反代或自建轻 DERP。

**关键代码发现**：
1. 前端已具备同源零配置基础（`frontend/src/Lib/Api/Base.ts` 返回 `""`），任务与 SSE 解耦且有 `useRunRecovery` 断点续传；仅需在 `SSE.ts` 补每 20s `: ping\n\n` 心跳与 `X-Accel-Buffering: no`（防 Nginx 60s 缓冲与代理超时）。
2. 安全上保持监听 `127.0.0.1`，参考 Open WebUI / Paperless-ngx / Calibre-Web 增加单用户代理可信头校验（Tailscale Serve 剥离伪造头后注入 `Tailscale-User-Login`）或可选 `CITEMINE_AUTH_TOKEN`，封堵 `GET /api/settings` 明文 Key 与 `POST /shutdown`。
3. 浏览器扩展放开 `https://` 远端地址（仅允许 HTTPS 避开 HTTP/1.1 6 连接池被长轮询打满及明文 token），`Bridge.ts` 升级为多连接器允许双端扩展共存不互踢；Zotero 锚定 A 机本地（跨机同步交由 Zotero 自身同步机制）。

**设计含义**：只需约 2–4 天、5 处外科手术改动，即可零数据同步风险地打通跨电脑与手机/iPad 远程访问，前提是用户愿意维持一台机器常开。

---

### 2.4 维度 2：CiteMine 数据分层、Schema 审计与同步账本

**推荐**：严格按五层资产分治——只同步权威结构化数据、压缩 `float16` 原始向量与慢 CPU 语篇标签；PDF 默认按需懒拉取；严禁同步 FTS5、LanceDB `_indices/`、本机缓存与本机配置 `[Source quality: High]`。

| 资产层 | 实测大小（3,424 篇） | 同步体积 | 每新增 100 篇增量 | 同步与重建账本 |
| --- | --- | --- | --- | --- |
| **L1 权威结构化数据**（`works` / `evidence_objects` / `retrieval_views` / `paper_references` / `queries` / `contexts` / `dr_events` / `followups` / `libraries` / `library_works` 等） | `1.25 GB` (raw) | **~280–330 MB** (zstd，去重前) | ~8–12 MB | **必同步**（其中 `dr_events` 388.8 MB 是最大单项；DR 事件去重落地后需重测，见 `2026-11-23-dr-event-storage-dedup.md`） |
| **L2 付费 API 衍生向量**（`178,533 × 4096-d`） | `2.93 GB` (f32) | **~1.21 GB** (shuffled f16+zstd) | **~38.6 MB**（均值） / **~27.1 MB**（中位） | **必同步**（重调 API 需 `~$2.04` + 20–45 min + 抖动；同步 100 篇仅 ~3s，导入本地升回 f32 零精度风险） |
| **L3 慢 CPU 本地衍生**（`paper_discourse_spans` 1.24M 行） | `182.9 MB` | **~45 MB** | ~1.5 MB | **建议同步**（本地 4 核重建需 **6.25 小时**，每百篇 11–18 min） |
| **L4 不可变大附件**（`papers/<sha256>.pdf` 1,131 份） | `2.30 GB` | `2.30 GB`（可选） | ~60–150 MB | **默认按需懒拉取**（检索/DR/追问/MCP 均不依赖本地 PDF） |
| **L5 快重建索引 / 本机缓存 / 本机配置**（FTS5 200 MB、LanceDB `_indices` 805 MB、`cache/layout-model` 2.6 GB、`backups` 2.8 GB、`media/` 155 MB 无引用、`ocr-cache` 47 MB、`browser-connector.json`、`settings.zotero`、`applied_env`） | `>6.6 GB` | **0 MB** | **0 MB** | **严禁同步**（FTS5 3–6s 重建；HNSW 33s 重建顺带消灭 98 段碎片） |

**对抗检查（代码与实库挖出的 4 个硬坑）**：
1. **Schema 不可做多主行合并**：5 种随机 `works.id`、`UNIQUE(doi)` 大小写敏感、零墓碑硬删 + 下次启动清孤儿、`AUTOINCREMENT` 的 `media.id`/`dr_events.id`、以及焊死在 167 条回答和 DR 报告 JSON 里的 `ctx-*`/`paperId`。
2. **DR 报告固化了本地 PDF 链接**：成稿时由 `src/Lib/Acquisition/StoredPdfUrl.ts`（本地有 PDF 才给链接）生成并把 `pdfUrl: "/api/papers/<id>/pdf"` 写进 `dr_events` 和 `queries.references`，在按需 PDF 机器上必须让 `GET /api/papers/:id/pdf` 拦截本地缺失并透传从 S3 拉取缓存，否则会 404。
3. **LanceDB 超长文本分片同 ID**：13 条超 8,000 字符的 `retrieval_views` 在 LanceDB 拆出 22 条重复 `id` 行，向量导出/导入必须按 `(viewId, subChunkIdx)` 打包而非裸 `id`。
4. **向量空间一致性与版本护栏缺失**：`EmbeddingProvenance.ts` 遇到模型指纹不一致直接 HTTP 409（当前代码默认 `Qwen3-VL-Embedding-8B` 与实库 `Qwen3-Embedding-8B` 不同）；`user_version = 0` 且 `Migrations.ts` 为空，同步前必须启用 schema 版本校验。

**设计含义**：不含 PDF 全库仅 **~1.56 GB**（含 PDF 仅 **~3.86 GB**），都在 Cloudflare R2 10 GB 免费额度内（`$0/月`），国内阿里云 OSS / 腾讯云 COS 增量月成本仅 ¥1.3–2，也说明应走单写接力而非多主行合并。

---

### 2.5 维度 3：基于 S3 的无服务端同步架构路线对比

**推荐**：选用 **路线 S3-A（不可变论文/查询 Bundle + 单调递增 `manifests/{seq}.enc` 仅创建条件写 + `node:crypto` AES-256-GCM 端到端加密）**，彻底排除 Litestream、Restic/Kopia、LanceDB-on-S3 与 `cr-sqlite` `[Source quality: High]`。（11-23 复审：S3-A 的协议部分保留，传输先用整份 SQLite 快照 + Lance 文件增量，见 §3.6；这与被排除的 Litestream / Restic 块级快照不同，是推送时生成的一份逻辑一致快照）

| 对比维度 | **S3-A：逻辑增量 Bundle + 递增 Manifest（选定）** | **S3-B：Litestream / Restic 块级快照** | **S3-C：LanceDB 直连 S3 + `cr-sqlite`** |
| --- | --- | --- | --- |
| **资产覆盖** | 完整覆盖 SQLite + f16 向量 + 按需 PDF | Litestream 只管 SQLite；Restic 被 1 MiB 块 + HNSW 重建打爆写放大 | `cr-sqlite` 与 11 处级联外键 / 4 处 UNIQUE 正面冲突 |
| **日常增量（+100 篇）** | **~50 MB**（不含 PDF，3–5 秒） | 数百 MB – 1.5+ GB（`VACUUM`/FTS merge/HNSW 重建归零） | 重启无本地磁盘缓存（Enterprise 专属），每次冷查公网 |
| **防双写覆盖安全性** | **强**：`seq` 即 Kleppmann Fencing Token，原子 `412/409` 拦截 | 弱：Litestream 忘关机触发分叉重拉；Restic 30 min 非原子锁 | 弱：B2 报错、OSS 开版本控制静默丢数据 |
| **客户端 E2EE** | 零依赖 `node:crypto` (`scrypt` + `AES-256-GCM`) | Litestream v0.5 已移除 Age 加密 | LanceDB 直连无零知识加密 |
| **月费用（~3.9 GB 含 PDF）** | R2 **`$0/月`**；OSS/COS **¥1.3–2/月**（国内直连） | 写放大 + prune 烧流量与请求费 | 反复拉索引烧下行流量 |

**对抗检查（S3 跨云兼容陷阱与防线）**：
- **条件写跨云矩阵**：AWS S3 / Cloudflare R2 / MinIO（≥ `RELEASE.2025-09-07`）支持 `If-None-Match: *`；阿里云 OSS 与腾讯云 COS 不支持标准头，需用 `x-oss-forbid-overwrite: true` / `x-cos-forbid-overwrite: true` 且**开启 Bucket 版本控制后静默失效**；Backblaze B2 返回 `501 NotImplemented`；Garage 等部分轻量实现可能静默忽略。
- **两道必建防线**：(1) **递增新 key 而非覆写单 key**——只依赖 create-only 语义，天然避开 R2 单 key `1 write/sec` (`429`) 限流并兼容国内云 `forbid-overwrite`；(2) **绑定 Bucket 时执行 Create-Only 自检探针**——连写两次 `_citemine_probe`，第二次必须返回 `412/409`，若返回 `200` 直接阻断并提示关闭 Bucket 版本控制。

**设计含义**：无服务端下真正安全、低流量且跨海内外云商通用的协议，必须是应用层不可变 Bundle 叠加递增 key 的存储层原子 create-only 提交。

---

### 2.6 维度 4：同类本地重工具的同步架构与真实踩坑复盘

**推荐**：组合复用 Zotero / Anki / 思源验证过的边界与 UX 模式，避开 Joplin 与思源已用事故验证过的 3 个反模式 `[Source quality: High]`。

- **验证有效的模式（直接吸纳）**：
  1. **Zotero 三分层 + `As Needed` 按需 PDF**（[zotero.org/support/sync](https://www.zotero.org/support/sync)）：结构化数据与 PDF 解耦，并明确提醒用户按需下载的机器不构成完整本地 PDF 备份。
  2. **Anki 显式同步边界 + 诚实选边弹窗**（[docs.ankiweb.net/syncing.html](https://docs.ankiweb.net/syncing.html)）：显式入场/离场同步，不做鬼祟后台乱合；遇到不可自动合并的冲突时亮红灯让用户二选一，但传输层按 CiteMine 体量必须走增量而非 Anki 的整库重传。
  3. **单清单指针 `O(1)` 判新**：直接回应 Joplin [`#7874`](https://github.com/laurent22/joplin/issues/7874) （8–10 GB 库靠全桶 `ListObjectsV2` 每天烧 5–6 GB AWS 出网流量）。
  4. **异常删除比例熔断确认**：直接回应思源 [`#10205`](https://github.com/siyuan-note/siyuan/issues/10205) / [`#12883`](https://github.com/siyuan-note/siyuan/issues/12883)（单端异常扫描生成残缺快照导致同步删光数据）。
- **已证伪的做法（不用）**：
  1. **禁止应用层 JSON 锁文件**：Joplin 亲身证实 `SYNC` 锁防不住并发覆盖反致卡死并在 [`#11377`](https://github.com/laurent22/joplin/pull/11377) 废弃；思源 `lock-sync` 同样非原子。
  2. **禁止假设 S3 协议零厂商怪癖**：思源 S3 驱动长期打补丁应付 AWS SDK `aws-chunked` checksum 致 OSS/COS `400`（[`#14053`](https://github.com/siyuan-note/siyuan/issues/14053)）、COS 空前缀 `404`（[`#19109`](https://github.com/siyuan-note/siyuan/issues/19109)）、代理篡改 `Accept-Encoding` 致 `403`（[`#16199`](https://github.com/siyuan-note/siyuan/issues/16199)）——必须收窄到最小 4 接口并关闭默认 checksum。
  3. **禁止网盘直同步或靠人记忆的 `rsync --delete`**：Zotero、思源、Calibre 三家官方一致封杀网盘直同步活跃 SQLite 目录。

**设计含义**：在无中心服务器条件下，可靠同步的关键不是更复杂的自动合并算法，而是更诚实的同步边界、更小的协议面和更硬的存储层熔断。

---

### 2.7 跨维度核对

1. **维度 2 × 维度 3（修正意外分叉策略）**：维度 3 最初假设分叉后可对不可变 `works`/`queries` 做并集合并，但维度 2 审出相同 DOI 在两机独立入库会产生不同随机 `works.id` 与 `ctx-*` 并硬编码进报告 JSON 正文。两者交叉收敛为：**严格线性提交链 + 写前查 `head.pointer` 事前提醒 + 意外分叉按 Anki 式显式选边（保留本地冷备份）**，彻底不做脆弱的多主行合并。
2. **维度 2 × 维度 3（Float16 传输 + Float32 落盘）**：维度 2 证实 exact `float16` 304 题 top-50 召回率 100.0%，但 `HNSW-SQ` 直建 `f16` 未测；交叉定为 S3 传 byte-shuffled `float16+zstd`（省 2.4× 流量与存储），下载导入本地 LanceDB 时升回 `float32` 建索引，兼得省流量与零精度风险。
3. **维度 1 × 维度 3（两阶段正交互补）**：路线 1（2–4 天）和路线 2（2–4 周）彼此不冲突；路线 1 补齐的 SSE 心跳、单用户远端鉴权、多浏览器连接器对 Docker/自托管与移动端远程访问本身就有独立价值，先做无浪费。

---

## 3. 设计讨论

> 保留决策推导链、用户原话与关键转折点。

### 3.1 起点：从移动端延伸出的双机接力诉求与三大前提收敛

讨论由上一话题「能否移植移动端」自然延伸而来：移动端的物理瓶颈（12 GB 库、后台杀进程、无连接器）本质上和「家里电脑 + 实验室电脑」跨设备使用是同一枚硬币的两面。用户在 FRAME 阶段给出了决定全局走向的三个场景前提（**User Insight**）：

> 用户（11-23）：「接力模式 不支持离线访问（毕竟依赖llm，除非自己部署） 校园网的权限都有吧 考虑s3？ 内网穿透的现在也可以」

其中**「不支持离线访问（毕竟依赖 llm，除非自己部署）」**决定了问题的形状。本地笔记软件的同步难，根源是「用户可能离线编辑两周，回来要自动合并两套并发修改」；而 CiteMine 的快搜和 DR 离开 LLM / Embedding / Reranker API 本就无法工作。去掉「离线并发双写」这个前提后，问题从「无中心服务器的多主合并」变成「在线单写接力」，简单得多。

### 3.2 决策 1：路线 1（单点远程）与路线 2（S3 接力）的分阶段编排

调研把两条可行路线的真实账面摊平：
- **路线 1（单点常开 + Tailscale Serve）**：只需 2–4 天补齐 5 处改动，零数据冲突风险，且免费附赠手机/iPad 浏览器远程使用；唯一硬伤是要求一台主机常开不休眠（Win11 待机 bug 与 macOS 无登录限制）。
- **路线 2（S3-A 逻辑增量接力同步）**：彻底解除常开主机依赖，海外 R2 免费、国内 OSS/COS 每月约 ¥1.5；但前置门槛实打实（必须先启用 `Migrations.ts`、拆分 `settings`、写路径脏标、S3 多云探针与 E2EE），约需 2–4 周开发与长期多云兼容维护。

在用户追问「路线 2 具体说说」并通盘审阅其物理布局、接力流程与 5 项工程前置门槛后，双方达成共识：**采用两阶段设计**——阶段 1 以极低代价先把单点远程能力补齐（服务于有常开电脑/NAS/VPS 的自用与移动端场景），阶段 2 将 S3-A 完整设计定型归档，排在正式版启用 `Migrations.ts` 且确实遇到「实验室电脑下班必关、无常开设备」刚需时实施。用户确认：「可以 我觉得没问题 写报告吧」。

### 3.3 决策 2：路线 2 的提交协议与冲突边界（为何不做多主自动合并）

基于维度 2 的 Schema 审计与维度 3/4 的失败复盘，确认路线 2 放弃一切「应用层 JSON 锁文件」和「底层多主行合并」：
- **提交原子性**：采用 `manifests/00000001.enc`、`00000002.enc` 递增不可变文件 + 存储层 Create-Only 条件写（`If-None-Match: *` 或 `x-oss/cos-forbid-overwrite: true`），把 `seq` 做成天然的 Fencing Token；既防止旧机覆盖新机，又避开 R2 单 key 1 write/s 限流并兼容国内 OSS/COS。
- **小可变表与删库处理**：把 `libraries`、`library_works`、`query_groups`、`query_group_members`、共享 `settings` 与全部存活 `{workId: rev}` / `{queryId: rev}` 目录直接作为完整快照（~80 KB）打包进每次 `manifest`，从根源绕开当前全硬删 Schema 缺墓碑的问题，并在拉取删库比例 >20% 时触发熔断弹窗。
- **意外分叉处置**：靠「在线写前查 `head.pointer` 事前提醒」拦截 95% 误操作；真发生双写碰 `412/409` 时，沿用 Anki 诚实选边策略（以远端为准前自动保留本地冷备份，或以本机为准推进为 `seq+1` 且保留旧 manifest 历史可回滚）。

### 3.4 决策 3：五层资产同步粒度与配置隔离

基于实库测量，确认路线 2 的资产分治规则：
- **向量**：以 byte-shuffled `float16+zstd` 随论文包同步（全库 1.21 GB，每百篇 ~39 MB），拉取端升回 `float32` 写入 LanceDB 并本地重建 HNSW 索引（~33 秒，顺带清 98 段碎片），不走重调 API 也不传 805 MB `_indices/`；
- **语篇标签**：随论文包同步（~45 MB 全库 / ~1.5 MB 每百篇），省去 6.25 小时本地 4 核重算；
- **FTS5 与本机缓存**：纯本地维护/重建，绝不上传；
- **PDF 原件（2.3 GB）**：11-23 定为拉取的第三段，默认按需懒拉取、可选后台全量，来源机器可选不上传（§4.2 快照版「拉取分三段」）；原设计同为默认按需懒拉取（`As Needed`），点击打开 PDF 或 Zotero 导出时由后端按 `blobs/pdf/<sha256>.enc` 拉取解密并本地缓存，提供「全量同步 PDF」选项；
- **配置与 E2EE**：`settings` 拆出共享加密段与本机隔离段（Zotero、连接器、本地代理、`applied_env` 绝不覆盖），全部对象经客户端口令派生的 `AES-256-GCM` 加密上传。

### 3.5 被否决的方案

| 方案 | 否决原因 | 谁否决 |
| --- | --- | --- |
| 网盘直同步 `data/`（OneDrive / iCloud / Dropbox / Syncthing） | SQLite WAL 分批同步必致 `SQLITE_CORRUPT`，LanceDB manifest 与 fragment 乱序损坏，OneDrive 占位符卡死 | 调研 + 用户历史经验 |
| 客户端 WebDAV / Git 同步 | 思源/Agentero 已证伪：坚果云限流与 409、IIS 拒绝无扩展名致全量重传、镜像回本地无限套娃 | 用户（11-19）+ 调研 |
| Cloudflare Tunnel 作为远程主力 | Free/Pro 100 MB 单请求上传硬顶拦死批量 PDF 上传、125s 读超时、大陆跨境高延迟、CF Access 302 劫持扩展 JSON | 调研 |
| Litestream v0.5 | 单写入者灾备工具（换机需全量恢复、忘关即分叉重置）、v0.5 移除 Age 加密、仅管 SQLite 不管 LanceDB/PDF、需捆绑外部 Go 进程 | 调研 |
| Restic / Kopia 块级快照 | 固定 1 MiB 块 vs 4 KiB SQLite 页严重写放大、HNSW `replace: true` 重建使去重归零、热库需先 1.5 GB 离线拷贝、30 min 非原子锁 | 调研 |
| LanceDB 直连 `s3://` | 持久磁盘缓存为 Enterprise 专属，开源 Embedded 每次重启冷查公网高延迟且烧下行流量，无客户端 E2EE | 调研 |
| `cr-sqlite` 多主 CRDT | 上游停滞 2+ 年，官方禁检查外键与非主键 `UNIQUE`（冲突 CiteMine 11 处外键与 4 处唯一索引），且不解决向量与 PDF | 调研 |
| 应用层 JSON 锁文件（Joplin / 思源式） | 非原子防不住并发覆盖，反致死锁与卡顿（Joplin `#11377` 已废除） | 调研 |
| 意外分叉时多主自动行合并 | 5 种随机 `works.id` + `AUTOINCREMENT` + 内部 ID 焊死在回答/DR JSON 中，跨机同 DOI 重映射极易破坏引用溯源 | 调研 + 用户确认 |

### 3.6 决策 4（11-23 复审）：S3 要做，先做快照版

复审时先质疑过阶段 2 是否必要：如果有一台机器能常开，阶段 1 就够接力。用户反问「s3 同步还是有必要的吧」，重新核对后确认必要，理由是三格阶段 1 覆盖不了的场景：
1. **异地备份**：`data/` 现在只有本机一份，`data/backups/` 在同一块盘上。只有一台电脑的用户也需要它，和有没有常开机器无关；
2. **开源后的用户条件**（第一原则 #17）：多数研究生没有 NAS / VPS，也不会让实验室电脑一直开着；一个 S3 桶（R2 免费额度）比「一台机器常开」门槛低；
3. **常开主机本身不稳**：Win11 待机时 tailscaled 崩溃、macOS 不登录无法启动（§2.3）。

要定的是先做多大。原 S3-A 按论文 / 查询打包，要在全部写路径上打 `sync_dirty`，漏一处就静默不同步（教训 #56），并且要自己写向量导出导入（f16↔f32、超长分片同 `id`）。因此拆成两步，**桶布局、递增 manifest、Create-Only 探针、E2EE、显式选边、删库熔断、按需 PDF 两步共用**，只有传输粒度不同：
- **快照版（先做）**：SQLite 推送时 `VACUUM INTO` 出一份一致快照，zstd + 加密后整份上传。只去掉几秒就能重建的部分：FTS5（重建 3–6 s）、`journal_quality_cache`。语篇标签 `paper_discourse_spans` **保留**（本地重算约 6.25 h）。LanceDB 按文件增量：传 `data/` 下新增的 fragment 和最新版本清单，不传 `_indices/`，拉取端本地重建索引。不需要脏标记、按论文打包、向量格式转换。DR 事件去重后，SQLite 快照预计一两百 MB 一次（待测）。
- **按论文打包版（不排期）**：即 §4.2.1–4.2.2 原设计。11-23 实测「快照 + 二进制差分」后，SQLite 这一层的增量已经和它差不多小（见下文），它剩下的优势只有 f16 向量省一半 Lance 流量，不值得为此在全部写路径上打脏标记；设计保留作参考。

推送时要持 `lanceWriteLock`，保证 Lance 文件集合和版本清单一致。

**快照版实测（11-23，本机 M5，`app.db` 的 APFS 克隆，3,424 篇，DR 事件去重前；系统 `sqlite3` 3.54 CLI，页缓存是热的，冷盘会慢一些）**

| 步骤 | 结果 |
| --- | --- |
| `VACUUM INTO` 生成快照 | 7.7 s（1.63 GB）；对照 `.backup` 在线备份 2.0 s（不整理碎片，1.64 GB） |
| 快照期间读写（另开连接每 50 ms 一次写事务、一次随机读） | 不阻塞：写 p99 0.7 → 4.9 ms、最慢 23 ms；读 p99 17 → 36 ms、最慢 186 ms |
| 去掉 FTS5（两张表 + 6 个触发器）与 `journal_quality_cache` 再 `VACUUM` | 再加 7.8 s，1.40 GB |
| zstd 压缩去派生后的快照 | `-1` 311 MB / 0.6 s；**`-3` 258 MB / 0.7 s**；`-9` 210 MB / 2.8 s；`-19` 175 MB / 55 s。不去 FTS 直接 `-3` 为 399 MB |
| 去重后体积下界（把 `dr_events` 386 MB 整表清空再压） | `-3` 195 MB；去重只删重复证据，实际落在 195–258 MB 之间 |
| AES-256-GCM（`node:crypto`）258 MB | 加密 108 ms，解密 94 ms |
| 拉取端：解压 + 重建两张 FTS5 | 解压 1.0 s；`rebuild` 两张表共 3.3 s，抽查 `MATCH 'pharmacokinetics'` 命中数与原库相同（2,364） |
| LanceDB `data/`（66 个文件 2.9 GB，`_indices/` 204 个文件 769 MB 不传） | 全量 zstd `-3` 2.49 GB（f32 几乎压不动）；按文件日期对照入库数，11-19/20 入库 448 篇对应新增约 420 MB，**每 100 篇约 70–95 MB（压缩后约 60–80 MB）**，是按论文打包版 f16 包（~39 MB）的两倍 |
| Lance compaction | 每次启动 `optimize`（`Seed.ts:164`），但 10-18 起的旧数据文件都还在，没有出现整表重写；整表重写只在切换 embedding 模型重建时发生（10-23 一次 1.4 GB），那时本来就要全量重传 |

**结论**：一次推送在本机侧约 17 s（快照 + 去派生 + 压缩 + 加密），读写不受影响；可以换成 `.backup` + 去派生，约 10 s。代价在网络：**每次交接都要整份重传 SQLite（195–258 MB）**，再加 Lance 新增文件（每 100 篇 60–80 MB）。按上行 100 Mbps 约 25–35 s，20 Mbps 约 2–2.5 min（校园网和家庭网速度没测）。首次全量约 2.75 GB（按论文打包版 ~1.56 GB）。R2 存储：每留一份 SQLite 快照多 ~250 MB，加上 Lance 2.5 GB 与 PDF 2.3 GB，保留 5 份快照约 6 GB，在 10 GB 免费额度内，所以 GC 保留份数要从默认 10 降到 5 左右。**按 30 Mbps 估算（11-23 用户定的典型带宽，上下行按同速算）**：

| 场景 | 整份快照 | 按论文打包版 |
| --- | --- | --- |
| 没入库新论文，只有查询 / DR 变化 | 195–258 MB，约 50–70 s | 约 10 MB，几秒 |
| 当天入库 100 篇（常见量） | 255–340 MB，约 70–90 s | 约 50 MB，约 13 s |
| 当天入库 270 篇（实库单日最多，11-19） | 约 470 MB，约 2 min | 约 115 MB，约 30 s |
| 新机首次全量 | 2.75 GB，约 12 min | 1.56 GB，约 7 min |

推送和拉取各算一遍：下班前推送、到家后拉取，日常各 1–1.5 分钟，可以在后台进行，按钮上显示进度。比按论文打包版每次多 1 分钟左右，但省掉的是全部写路径上的脏标记和向量格式转换，换来的是不会漏同步。这是整份快照的数字；加上下面的二进制差分后，日常交接降到 20–30 s。

**快照 + 二进制差分（11-23 实测，用户定为 2A 的一部分）**：推送端和拉取端本地各留一份上次同步的去派生快照作基准，推送时用 zstd `--patch-from=<基准>` 只传新快照相对基准的差异，拉取端用同一份基准还原。不改表结构、不打脏标记；还原结果与整份快照逐字节相同，所以不会漏同步。用 `data/backups/` 两份旧库对当前库实测（去 FTS 与期刊缓存后，`--long=31`）：

| 基准 → 当前 | 期间变化 | 差分包（`-3`） | 整份快照（`-3`） |
| --- | --- | --- | --- |
| 11-21 → 11-23（2 天） | 一次存量规范化，行数不变 | **4.9 MB**，3.9 s | 258 MB |
| 11-15 → 11-23（8 天） | +448 篇、+18 查询、+17k 条 DR 事件 | **55 MB**，3.2 s（`-19` 40 MB / 53 s） | 258 MB |

还原 1.3 s，`cmp` 逐字节一致；打差分时峰值内存约 1.8–2.0 GB（`-19` 3.2 GB），本地多占一份基准快照约 1.4 GB。折算 SQLite 每 100 篇约 12 MB，和按论文打包版的 ~10 MB 相当。按 30 Mbps，一天入库 100 篇的交接约 15–30 MB 差分 + 60–80 MB Lance 新文件，**约 20–30 s**；剩下的大头是 Lance 的 f32 向量。

基准规则：远端每份 manifest 记 `sqliteBase`（全量快照 key）和可选的 `sqliteDelta`（相对该基准的差分 key）。推送端比较差分与全量大小，差分超过全量的一半就改传新全量作基准（同时可丢掉旧差分链）；拉取端本地基准与 manifest 的 `sqliteBase` 一致就下差分，否则下全量。每份差分都相对同一个基准而不是上一份差分，所以落后几次的机器也只要下一个文件。

**拉取分三段（11-23 用户定）**：用户提出参照 Anki——卡片和媒体分开同步，媒体没到之前卡片照样能复习，只是图片、音频不可用。对应到 CiteMine 按重要性递减为 SQLite → LanceDB → PDF：SQLite 到了就能看报告、追问、关键词检索，向量没到时这些论文只靠关键词检索，PDF 没到时按需插队下载。核对代码后确认缺向量不会出错也不会触发重新嵌入，但顺序不能反（向量先到会被孤儿清理删掉）。最大收益在新机器首次同步：从「下完 2.75 GB 约 12 min 才能用」变成「238 MB 约 1 min 能用」。细节见 §4.2 快照版。 PDF 随后改为默认按需、可选后台全量，来源机器还可以选择不上传 PDF（用户 11-23）。

**运行中任务的交接规则（两版都适用）**：推送前检查 `TaskRegistry` 里还在运行的 DR / 入库任务，有就不推送，提示用户等它完成或取消后再推。快照会把运行中查询的半截行一起带走，拉取端看到的是一个永远不会结束的「运行中」DR，所以不做「推已完成部分」。DR 一跑 40 分钟，下班关机时还没跑完是最常见的情形。

---

## 4. 架构设计

### 4.1 阶段 1：单点远程真源（不搬数据，Bearer 令牌鉴权 + 可选 Tailscale / 反代 HTTPS）

> **12-10 修订（按现行实现对齐）**：原初稿设计为仅靠 `Tailscale-User-Login` 可信代理头鉴权、静态令牌延后；实施时收敛为**通用的 `CITEMINE_AUTH_TOKEN` Bearer 令牌 + Host / Origin 白名单 + 前端令牌登录门禁**，同时兼容 Tailscale Serve、Caddy / Nginx 反代与云主机自托管（不再绑定单一代理的身份头，也无需依赖代理层剥离头）。Tailscale Serve / 反代仍作为推荐的 HTTPS 传输层。

```mermaid
flowchart LR
    subgraph A机["A 机（常开台式机 / NAS / 云主机 / Docker）"]
        D["citemine serve (0.0.0.0 或 127.0.0.1:3000, idleTimeout=0, CITEMINE_AUTH_TOKEN)"]
        TLS["可选 HTTPS 传输层（Tailscale Serve / Caddy / Nginx）"]
        ZA["本地 Zotero (文件系统直连)"]
        EA["A 机浏览器扩展 (已配对连接器 #1)"]
        TLS --> D
        D <--> ZA
        EA -->|HTTPS / Bearer| TLS
    end
    subgraph B机["B 机（家里电脑 / 手机 / iPad）"]
        WB["浏览器（前端令牌登录门禁 + SSE 20s 心跳）"]
        EB["B 机浏览器扩展 (已配对连接器 #2，多端共存)"]
        MCP["B 机 CLI / MCP (CITEMINE_URL + CITEMINE_AUTH_TOKEN)"]
    end
    WB -->|HTTPS + Bearer| TLS
    EB -->|HTTPS + Connector Token| TLS
    MCP -.->|HTTPS + Bearer| TLS
```

**现行实现的 5 处服务端、前端与扩展能力：**
1. **常驻与 SSE 保活**：远程托管使用前台 `citemine serve`（`CITEMINE_IDLE_TIMEOUT=0`）；`src/Lib/Pipeline/SSE.ts` 每 20 s 发送 `: ping\n\n` 心跳注释帧（附回放后 100 ms `: replayed\n\n` 释放 WebKit 缓冲），响应头统一附带 `X-Accel-Buffering: no` 与 `Cache-Control: no-cache, no-transform`。
2. **单用户远端鉴权与暴露护栏（`src/Lib/Server/LocalServerSecurity.ts`）**：
   - 设置 `CITEMINE_AUTH_TOKEN` 后，所有 `/api/*`（除浏览器连接器专用矩阵）、`/shutdown` 与 `/shutdown/idle` 均要求 `Authorization: Bearer <token>`（`timingSafeEqual` 常量时间比对）；`/health` 保持免鉴权探活并返回 `authRequired: true`，前端据此自动弹出令牌登录门禁（支持同源或前后端分离指定后端地址，与 SiliconFlow 一键配置的 `CITEMINE_API_KEY` 严格隔离）。
   - 启动前由 `checkRemoteExposure()` 强制校验：未配 `CITEMINE_AUTH_TOKEN` 时禁止 `CITEMINE_ALLOWED_HOSTS=*` 或 `CITEMINE_ALLOWED_ORIGINS=*`（直接报错中止启动）；仅配具名远端 Host 且无令牌时打印安全告警。
   - 跨站写入保护：`Sec-Fetch-Site: cross-site` 非只读请求仅在开启令牌鉴权且 `Origin` 命中白名单（或浏览器连接器路径）时放行，其余一律 `403`。
3. **Host 与 CORS Origin 白名单**：`CITEMINE_ALLOWED_HOSTS`（如 `<node>.<tailnet>.ts.net` 或自有域名）与 `CITEMINE_ALLOWED_ORIGINS`（前后端分离部署时使用），未命中分别返回 `403`。
4. **浏览器扩展支持远程 HTTPS 与多连接器共存**：
   - `extensions/citemine-connector/background.js` 允许 `https://<host>(:<port>)?` 与本机 `http://(127.0.0.1|localhost):\d+`；
   - `src/Services/BrowserConnector/Bridge.ts` 与 `src/Routes/BrowserConnector.ts` 支持多连接器独立配对共存（`connectors[]` 按 `connectorId` 与 `chrome-extension://<id>` Origin 绑定独立连接器令牌，B 机配对不踢掉 A 机）；开启 `CITEMINE_AUTH_TOKEN` 后，未配对扩展直连 `/next` 被 `403` 拦截，签发配对码 `/pairing` 与清空配对 `/pairings` 必须带管理员 `Bearer CITEMINE_AUTH_TOKEN`（否则 `401`）。
5. **CLI / MCP 远端指针**：`src/Lib/Server/DaemonClient.ts` 支持 `CITEMINE_URL`（配合 `CITEMINE_AUTH_TOKEN`），设置时跳过本地 `ensureDaemon()` 直接经 Bearer 鉴权访问远端守护进程。

#### 4.1.1 手机 / iPad：PWA（12-01 记入待办，未排期）

**为什么是 PWA，不套原生 WebView 壳**（12-01 讨论，用户：「哦，pwa是吧，可以，加个代办」）：手机上跑不了后端（Node 守护进程、SQLite + LanceDB、docext 原生模块、7.5 GB 库），所以不管哪种形态，手机端都只是连常开主机的前端；阶段 1 已经让手机浏览器能连上。原生壳（Capacitor 等）在此之上独有的只是推送和上架分发，自用都用不上，反而多出这些事：
- iOS 壳的页面来源是 `capacitor://localhost`，`CITEMINE_ALLOWED_ORIGINS` 只收 http/https（`LocalServerSecurity.ts` 的 `parseOriginEntry`），只能配 `*`（要求 token），或让壳直接加载服务器地址（等于浏览器）；
- 打开 PDF 走 `window.open` + blob URL（`frontend/src/Lib/Api/AuthenticatedMedia.tsx`），WKWebView 默认不开新窗口，要写原生处理；
- iOS 免费账号侧载 7 天过期，长期用要开发者账号；纯网页套壳上架有被拒风险。

PWA 比浏览器标签页多的是：主屏幕图标、全屏无地址栏、在任务切换里单独一项。

**要做的**：
1. `frontend/public/` 加 `manifest.webmanifest`（`name` / `short_name` 为 CiteMine、`start_url: "/"`、`display: "standalone"`、`background_color` / `theme_color` 取浅色主题的 `--paper`）和 PNG 图标：192² 与 512² 从 `desktop/build/icon.png`（1024²）缩出，iOS 另要 180² 的 `apple-touch-icon`（不认 SVG）；
2. `frontend/index.html` 加 `<link rel="manifest">`、`apple-touch-icon` 与 `theme-color`；
3. 不写 service worker：没有离线场景（§3.1，用户 11-23：「不支持离线访问」）。Android Chrome 的安装条件实施时按当时文档核对。

静态文件不经 token：`localServerSecurity` 只保护 `/api/*` 与 `/shutdown`，manifest 与图标由 `src/Lib/Server/Frontend.ts` 照常下发，只受 Host 白名单约束（`<node>.ts.net` 本来就要配）。

**实施时实测**：
- iOS 主屏幕 Web App 与 Safari 不共享 localStorage（WebKit 的行为，待实测）：装好后要在 PWA 里重新填一次服务器地址和 token；
- 独立窗口模式下 `openAuthenticatedPdf` 用 blob 新窗口能否打开 PDF；
- 切到后台再回来，SSE 断开后 `useRunRecovery` 能否接上正在跑的 DR。

**前提**：先跑 §5 阶段 1 验收的「手机 / iPad 浏览器可正常查看 DR 与发起快搜」，手机布局先在浏览器里过关；PWA 只加安装能力，不修布局。

**以后**：如果要做「DR 跑完通知」，iOS 16.4+ 的 Web Push 只对主屏幕 Web App 开放，同样走 PWA，不需要原生壳。

#### 4.1.2 文案：数据目录勿放网络文件夹 / 网盘 / 同步盘（12-01 记入待办，未排期）

**来由**（12-01，用户：「更新一下文案 提示用户切勿将数据目录放置在网络文件夹、网盘、同步盘等远端目录 不然会损坏数据」）：想双机共用一份库的用户，最顺手的做法就是把数据目录放进网盘，这正是 §3.5 否决的第一条。

**为什么会坏**：SQLite 跑在 WAL 模式（`src/DB/Client.ts`），SQLite 官方说明 WAL 不能用在网络文件系统上，网络文件系统上的文件锁也不可靠；同步盘按文件分批上传、回写，主库与 `-wal` / `-shm`、LanceDB 的 manifest 与 fragment 会被拆开同步（§3.5）；OneDrive、iCloud 的按需下载还会把不常用的文件换成占位符。

**默认位置本身安全**：发布版用系统应用数据目录（`src/Lib/Paths.ts`，macOS `~/Library/Application Support/citemine`，Windows 在 `%LOCALAPPDATA%` 下，Linux `~/.local/share`），都不在同步范围内。出问题的是：`CITEMINE_DATA_DIR` 指到同步盘或网络盘、手动把目录搬过去或做软链、以后的引导或设置里若加了选目录。

**要改的地方**：
1. `website/content/docs/{zh,en}/models-and-settings.mdx`「本地数据目录」一条：加这条提示；同句的「便于备份与迁移」顺带写明先退出 CiteMine 再复制整个目录（运行中复制 WAL 库可能拿到不一致的副本）；
2. `website/content/docs/{zh,en}/troubleshooting.mdx`：加一条「数据库损坏 / `database disk image is malformed`」，第一项先查数据目录是否在同步盘或网络盘；
3. `desktop/README.md`「可通过 `CITEMINE_DATA_DIR` 覆盖」后加一句；网站上提到 `CITEMINE_DATA_DIR` 的地方同样加（12-01 网站正文里还没有）；
4. 设置 → 关于的数据目录一行（`frontend/src/Pages/Settings/SectionsAbout.tsx`）下加一行说明，文案进 `frontend/src/Lib/I18n/SettingsSystem.ts`，中英键一致；
5. 新手引导重设计（`2026-11-30-onboarding-redesign.md`）若加选数据目录的一步，提示放在选目录处。

**文案草稿**（实施时用 product-copywriting 定稿）：
- 中：请将数据目录保留在本机磁盘上，切勿放在网络文件夹（NAS、SMB / NFS 共享）、网盘或同步盘（iCloud 云盘、OneDrive、Dropbox、坚果云等）中。同步与网络文件系统会打断数据库和向量索引的写入，导致资料库损坏。如需在多台设备上使用，请参阅远程访问。
- 英：Keep the data directory on a local disk. Do not place it in a network folder (NAS, SMB or NFS share) or a cloud-synced folder (iCloud Drive, OneDrive, Dropbox, and similar). Syncing and network file systems interrupt database and vector-index writes and can corrupt your library. To use CiteMine on several devices, see Remote access.

「远程访问」链到 `getting-started.mdx` 的远程访问一节。

**实施时注意**：12-01 `website/` 下这几页有别的会话未提交的改动，等那批提交后再改，免得混进同一个提交。

**不在本条**：启动时由代码检测并警告（第一原则 #12）。网络盘能按文件系统类型认出（macOS `statfs` 的 smbfs / nfs / afpfs / webdav，Windows `GetDriveType` 的 `DRIVE_REMOTE`），走 File Provider 的同步盘都在 `~/Library/CloudStorage` 或 `~/Library/Mobile Documents` 下，但坚果云、百度网盘的同步目录可以是任意文件夹，认不全。用户这次只要文案，要做另行决定。

---

### 4.2 阶段 2：S3 接力同步与异地备份（双机均可彻底关机）

阶段 2 的实施版是 **2A 快照 + 二进制差分**（§3.6）；**按论文打包版**不排期，设计留在 4.2.1–4.2.2 作参考。4.2.1–4.2.4 原是按论文打包版的完整设计；其中 `meta/`、递增 `manifests/`、`blobs/pdf/`、加密格式、Create-Only 探针、安全护栏和 GC 两版共用，快照版只替换 `works/` / `queries/` 两个目录与对应的 manifest 字段：

```text
s3://<bucket>/<prefix>/
├── meta/ · manifests/ · blobs/pdf/   # 与按论文打包版相同
├── sqlite/base-<sha256>.enc            # VACUUM INTO 全量快照（去 FTS5 与 journal_quality_cache，保留语篇），zstd + 加密
├── sqlite/delta-<sha256>.enc           # 相对某个 base 的 zstd --patch-from 差分，加密
└── lance/<相对路径>.enc              # LanceDB data/ 下的 fragment、deletion 文件与版本清单，按文件名增量；不传 _indices/
```

快照版 manifest 字段：`seq` / `parentSeq` / `schemaVersion` / `deviceId` / `embeddingIdentity` / `sharedSettings` 同按论文打包版；`sqliteBase`（全量快照 key + 解压后内容哈希）、`sqliteDelta`（可选，差分 key + 还原后内容哈希）；`lanceFiles`（该版本需要的全部文件路径 + 哈希，拉取端只下本地缺的）。删库熔断按快照里 `works` / `queries` 的行数对比本地计算。`pdfBlobs`（该版本存在的 `contentHash` 列表）。

**拉取分三段，按重要性递减（11-23 用户定，参照 Anki 先卡片、后媒体）**：

1. **SQLite（阻塞，完成即可用）**：下载差分（本地基准哈希与 `sqliteBase` 一致时）或全量到临时文件 → 还原并核对内容哈希 → 在临时文件上写回本机状态、重建 FTS5、写入新的 `sync_state` → 停写、关闭连接后用一次 `rename` 原子替换 `app.db`（同一文件系统，先清掉旧的 `-wal` / `-shm`）→ 保存为新的本地基准。完成后报告、追问、关键词检索都能用；日常是几 MB 到几十 MB，新机器首次是 238 MB（30 Mbps 约 1 min）。
2. **LanceDB（后台，可续传）**：按 `lanceFiles` 下载本地缺的数据文件和删除标记文件，全部到齐后最后写版本清单，再本地重建索引。清单写入前表停在旧版本，状态一致，只是缺新向量；中途断开时已下好的文件保留，下次只补缺的。这一段持 `lanceWriteLock`，期间本机入库排队等待。缺向量的论文 `embedding_status` 已是 `ready`，ANN 查不到它们、FTS 照常命中，检索自动退化为「这几篇只靠关键词」，不会触发重新嵌入；「找相似论文」对它们暂时返回空。界面显示「向量同步中，N 篇新论文暂时只能关键词检索」。
3. **PDF（最低优先级，默认按需）**：默认不在后台下载，用户打开某篇 PDF 或 Zotero 导出要用时才拉这一篇（§4.2.3 护栏 4）；设置里可以打开「后台下载全部 PDF」，这时按 `pdfBlobs` 在后台补齐本地缺的，按需请求插到队首。

**PDF 上传也可以关（11-23 用户定）**：本机设置「上传 PDF 到同步桶」，默认开，属于本机隔离段（每台机器各自决定自己入库的 PDF 传不传）。关掉后，这台机器入库的 PDF 只留在本地，`pdfBlobs` 不列它们；桶里不含 PDF 时约 2.8 GB（SQLite 快照 + Lance 数据），R2 免费额度更宽裕，上传时间也更短。代价要在设置旁写明：
- 另一台机器打开这些论文的 PDF 时拿不到：`works.file_location` 随 SQLite 同步，界面仍会给出 PDF 链接（`storedPdfUrl` 只看这个字段），所以 `GET /api/papers/:id/pdf` 遇到「本地没有、桶里也没有」时要返回明确的提示（「PDF 只在另一台设备上」），并给出出版社落地页或 DOI 链接，不能是裸 404；Zotero 导出照现有逻辑降级为无附件；
- 异地备份不含这些 PDF：盘坏后只能重新从出版社获取；
- 重新提取正文（开发期重提取、`Reextraction.ts`）只能在有 PDF 的那台机器上做。
检索、DR、追问、MCP 都不读 PDF（§2.4），不受影响。

**顺序不能反**：启动维护会删除「论文已不存在的向量」（`EmbeddingWriter` 的孤儿向量清理），如果向量先到、论文行还没到，这些向量会被当成孤儿删掉。PDF 与 Lance 文件都按内容或唯一文件名寻址（`papers/<sha256>.pdf`、Lance 数据文件名唯一），不会出现 Anki 媒体那种同名冲突，不需要合并。

推送顺序与拉取相反：先上传 Lance 文件、PDF 和 SQLite 快照或差分，最后 Create-Only 写 manifest 提交，保证远端任何时刻都是完整的一版。下班前推送要等全部传完再关机，界面显示进度。

**断电、死机、进程被杀（11-23 用户提问）**：原则是每一步只有一个提交点，提交点之前的半成品可以丢、可以重做，提交点之后的状态是完整的。

| 中断时刻 | 远端状态 | 本机状态 | 重启后怎么做 |
| --- | --- | --- | --- |
| 推送：打快照或上传途中 | 仍是上一版完整的 manifest，多出一些没被引用的对象 | 本机库没动；临时快照文件残留 | 删临时文件，重新推送。对象 key 按内容哈希命名（`sqlite/base-<sha256>`、`delta-<sha256>`、PDF 的 HMAC key、Lance 文件名本身唯一），已传上去的 `HeadObject` 存在就跳过，不重传；不同内容不会撞同一个 key，所以重推不会被 Create-Only 拦下。没被引用的对象由保守 GC 7 天后清理。大文件走分片上传时，桶上配「未完成分片上传 N 天后中止」的生命周期规则（R2 / S3 / OSS / COS 都支持），不然残留分片一直计费 |
| 推送：manifest 已写入，`head.pointer` 或本机 `syncedSeq` 还没更新 | 已是新版本 | 不知道自己推送成功了 | 远端 manifest 的 `deviceId` 是自己、内容哈希等于本机当前哈希，就认作自己的推送并补记 `syncedSeq`。`head.pointer` 只是加速用的：拉取方读到旧 seq 后再探测 `manifests/<seq+1>` 是否存在，直到 404 |
| 拉取第 1 段（SQLite）`rename` 之前 | 不变 | 旧 `app.db` 完整，临时文件残留 | 删临时文件，重新拉取。本机状态写回和 FTS 重建都在临时文件上做完再 `rename`，所以不会出现「库换了、本机设置还没写回」的中间态（快照里的 `settings` 表是空的，那个中间态启动会被当成首次安装写入默认设置） |
| 拉取第 1 段 `rename` 之后、本地基准文件保存之前 | 不变 | 新库已就位 | 下次拉取时本地基准哈希对不上 `sqliteBase`，自动改下全量，只是多传一次 |
| 拉取第 2 段（LanceDB） | 不变 | 表停在旧版本，状态一致，只是缺新向量 | 文件先下到 `.tmp` 再 `rename`，核对哈希；重启后只补缺的文件，最后才写版本清单 |
| 拉取第 3 段（PDF） | 不变 | 少几篇 PDF | 同样 `.tmp` 再 `rename`、按 sha256 核对；按需下载下次打开时重试 |

**落盘规则（11-23 定，只管 `app.db` 替换）**：`rename` 只保证别的进程看到旧文件或新文件，不保证断电后的状态；断电后可能出现文件名已换、内容没落盘。所以替换 `app.db` 时：临时文件 fsync → `rename` → 对 `data/` 目录 fsync。macOS 上普通 fsync 不清磁盘写缓存，要用 `F_FULLFSYNC`（Node 的 `fs.fsync` 经 libuv，实施时确认它在 macOS 上是否走 `F_FULLFSYNC`）；Windows 用 `FlushFileBuffers` 配合 `MoveFileEx`。Lance 文件、PDF、本地基准快照不逐个 fsync：重启时核对内容哈希，坏了就重下，全量下载一千多个 PDF 逐个强制刷盘反而明显拖慢。SQLite 自己的写入一直有 fsync，不受影响。

**其他本机规则（11-23 复查补充）**：
- **磁盘空间**：基准快照压缩存放（238 MB，原为 1.26 GB 明文），平时常驻约「在用库 ~1.6 GB + 0.24 GB」。拉取前先查空闲空间：够就走差分，差分时把基准解压到内存作参照（与开放问题 3 一起验证；做不到就临时解压到磁盘，峰值约 4.1 GB）；不够就自动退到低空间模式——不用基准、直接下全量（峰值约「在用库 + 新库」2.9 GB，每次多传约半分钟）；连这也不够就拒绝拉取并提示清理。「在用库 + 新库」同时存在是断电安全的底线，省不掉。推送端同样按此处理。
- **替换前确认没有别的连接**：现状只有守护进程打开 `app.db`（MCP 与 CLI 经 `DaemonClient` 走 HTTP，11-23 用 `lsof` 核对只有一个进程），但 `scripts/` 里的开发脚本（如 `resume-dr`）会直接打开它。macOS 上 `rename` 照样成功，开着旧文件的进程会继续写已被替换的旧 inode，写入静默丢失；Windows 上 `rename` 直接失败。替换前守护进程关闭自己的连接，再以独占锁（`PRAGMA locking_mode=EXCLUSIVE` + `BEGIN EXCLUSIVE`）打开旧库确认无人持有，失败就中止并提示关掉其他进程。
- **版本不一致**：manifest 的 `schemaVersion` 高于本机能识别的版本时拒绝拉取并提示先升级 CiteMine；本机更新时，推送前先跑迁移。不硬导入。
- **换 embedding 模型**：一台机器换模型重建后要全量重传约 2.5 GB 向量，另一台拉取前也必须换成同一模型（manifest `embeddingIdentity` 拦截）。换模型的确认框里提前写明这个同步代价。
- **密钥：默认随机密钥，口令可选（11-24 定，参照思源）**。开启同步时生成一把 256 位随机主密钥，以「恢复密钥」形式展示（base64 或分组字符），让用户保存或打印；新设备贴入恢复密钥即可解开桶。随机密钥不可能被暴力猜中，scrypt 与口令强度都不再是安全前提。想用口令的用户可另设同步口令：口令经 scrypt（随机盐，参数取思源同款 N=32768、r=8、p=1，约 32 MiB）派生出包装密钥，把主密钥加密后存进 `repo.json`；之后口令和恢复密钥都能解开。改口令只重新包装主密钥，不重加密任何对象。设口令时提示「口令越短越容易被离线破解」（攻击者可下载 `repo.json` 离线猜，没有限速可言）。
  - 对照思源（`siyuan/kernel/model/repository.go`、`siyuan-note/encryption` 的 `kdf.go` / `aes.go`，11-24 读源码）：同样默认随机密钥、AES-256-GCM 随机 nonce、scrypt 同参数；不学的两点：口令路径的盐是 `sha256(口令)[:16]`，口令相同的用户密钥相同、可预先算表，我们用随机盐；索引文件只压缩不加密，我们的 manifest 加密，明文只有 `repo.json`（盐与包装后的主密钥）和 `head.pointer`（序号、时间、设备 ID）。
  - 丢失：端到端加密下无人能重置。界面写明「恢复密钥丢了、也没设口令或口令也忘了，桶里的数据就作废，只能从某台机器重新全量推送」。
  - **恢复密钥必须强调（11-24 用户：「一定要强调再强调」；随后改为不强制保存、不定期提醒：「倒也不需要这么强 10秒倒计时就行了 定期提醒也感觉没必要」）**：
    - 开启同步时展示恢复密钥，并提供下载 PDF、打印、复制三种保存方式；
    - 醒目警告「这是唯一能解开你数据的东西，我们也找不回」，后果写直白，不用委婉说法；
    - 「我已保存」按钮 10 秒倒计时后才可点，不要求输入密钥片段；
    - 不做定期核对提醒；新设备贴入成功后提示一次把它存进密码管理器；
    - 验收：倒计时未结束时无法完成开启。
- **API key 默认不同步**：共享设置段里的 API key 改为可选、默认关；两台机器各填一次即可，少一类泄露面。

**真正会损失的情况**是下班前推送没完成就断电：远端停在上一版，B 机在家拉到的是旧库；B 机接着干活并推送后，A 机第二天开机会同时发现「远端前进了」和「本机有没推送的改动」，进入显式选边。数据不会丢（选边前自动备份），但两边的工作不能合并，只能保留一边、另一边手动重做。缓解办法是不要攒到下班才推：**每个 DR、入库任务完成后、守护进程空闲时自动推一次**（Anki 在打开和关闭时自动同步也是这个思路），下班前那次推送就只剩最后一点增量，断电最多丢最后一个任务。自动推送同样受「运行中任务拒绝推送」约束，可在设置里关掉。

**交接前置检查（两版共用）**：`TaskRegistry` 有运行中的 DR / 入库任务时拒绝推送（§3.6）。

**本机状态不进快照**：快照里带着整张 `settings` 表和 `libraries` 的本机列，直接替换会把 A 机的 Zotero 路径、`applied_env`、`active_embedding_table`、本地代理等覆盖到 B 机。生成快照时在副本上 `DELETE FROM settings`（共享字段经 manifest 的 `sharedSettings` 走），并把 `libraries` 的 `zotero_sync_version` / `zotero_server_id` / `zotero_collection_key` / `zotero_synced_at` / `last_accessed_at` 置空。拉取替换后，先把 B 机原来的 `settings` 行和这些列按 `libraries.id` 写回，再按白名单合并 `sharedSettings` 并过 Zod parse。`embedding_provenance` 照常随快照走，由 manifest 的 `embeddingIdentity` 校验两机一致。

**本地改动检测**：每次推送或拉取成功后，记下本机的「同步内容哈希」：对同步范围内的表（去掉 FTS5、`journal_quality_cache`、`settings` 与上面那几列本机列）按 rowid 顺序做逻辑导出并取哈希。拉取前重算一次，和记下的不同，说明 B 机在上次同步后自己写过；这时若远端也前进了就进入显式选边（§4.2.3 护栏 3），远端没前进就提示先推送。推送前也算一次，没变化就不推。不需要在写路径上打脏标记。启动时清孤儿会改库，所以推送前先清孤儿再打快照（§4.3），拉取方启动时的清理就什么都不会做，也就不会误报。

11-23 实测（3,424 篇，DR 事件去重后）：
- 模拟 B 机：从快照还原、重建两张 FTS 与触发器、切 WAL，再对它做同样的去派生快照，和原快照只差文件头 3 个字节（偏移 24–27 修改计数、40–43 schema cookie、92–95 version-valid-for），跳过前 100 字节的哈希相同；
- 对 18 张同步表做 `.dump` 取哈希，B 机库（带 FTS）和原快照一致，全库 3.6 s；生成去派生快照要 15 s，所以检测用逻辑哈希，不用再打一份快照；
- 去重后的去派生快照 1.26 GB，zstd `-3` 238 MB（去重前 258 MB），`dr_*` 表合计 241 MB。重复证据本来就好压，所以压缩后只少了 20 MB。

#### 4.2.1 S3 桶对象布局与加密格式（按论文打包版，不排期）

全部对象在客户端先经 `zstd` 压缩，再用 `node:crypto` 的 `AES-256-GCM`（每对象随机 96-bit IV + AAD 绑定对象完整 Key + 128-bit AuthTag；主密钥默认随机生成；设了同步口令时由口令经 `scrypt` + `repo.json` 随机盐派生出包装密钥来解开主密钥，见 §4.2「其他本机规则」）加密上传。

**全部对象一律加密，包括 LanceDB 文件与 PDF（11-24 复核）**：曾考虑为性能不加密 Lance 与 PDF，否决。加密不占时间：AES-256-GCM 实测约 2.4 GB/s（258 MB 108 ms，Node 单线程，Apple Silicon 与近十年 x86 都有 AES 硬件指令），Lance 2.5 GB + PDF 2.3 GB 合计约 2 s，而同样数据在 30 Mbps 下要约 12 min。不加密的代价：Lance 表除 `vector` 外还有 `caption`（图表标题原文）、`workId`、`objectType`、`pageNum` 等列，且 4096 维向量可被近似反演回原文（Vec2Text 等公开研究），等于正文片段明文；PDF 多为用校园网权限取得的付费论文，明文存进官方桶会让服务方成为版权内容的存储方，也与「不会也不能审查」（商业化文档 §5）矛盾；自备桶误设公开时会整批泄露；加密与不加密两套规则多一种出错方式。

**PDF 对象 key 不用明文哈希**：`blobs/pdf/<sha256>.enc` 的文件名会暴露「这个用户存了哪篇论文」——任何持有同一份 PDF 的人算一下 sha256 就能对上。改为 `blobs/pdf/<HMAC-SHA256(子密钥, 明文 sha256)>.enc`，子密钥由主密钥派生；本地仍可按明文 sha256 去重，manifest（加密）里记明文 sha256 与对象 key 的对应。Lance 数据文件名本身随机；SQLite 快照 key 是该用户独有快照的明文哈希，别人没有同一份文件，对不上，不受影响。key 都按明文内容（或其 HMAC）而不是密文算，因为每次加密用随机 IV、密文每次不同，按密文算 key 会让重推无法跳过已上传的对象：

```text
s3://<bucket>/<prefix>/
├── meta/
│   ├── repo.json               # 明文元信息：formatVersion, minSchemaVersion, embeddingFingerprint, kdfSalt, wrappedMasterKey（口令包装后的主密钥，未设口令时为空）
│   └── head.pointer            # 加速指针：{ seq, updatedAt, deviceId }（非安全真源，丢了可从 manifests/ 恢复）
├── manifests/                  # 唯一真源：单调递增、不可变、Create-Only 条件写
│   ├── 00000001.enc            # ManifestPayload：全库存活目录 + 全部小可变表完整快照
│   ├── 00000002.enc
│   └── ...
├── works/                      # 不可变论文数据包（一次写入，永不覆写）
│   └── <workId>_v<rev>.enc     # works + evidence_objects + retrieval_views + paper_references
│                               # + paper_discourse_spans + byte-shuffled float16 原始向量（键：(viewId, subChunkIdx)）
├── queries/                    # 不可变查询与 DR 数据包
│   └── <queryId>_v<rev>.enc    # queries + query_filters + contexts + media + dr_events + followups
└── blobs/                      # 可选按需大附件（内容寻址）
    └── pdf/<hmac>.enc          # 对应 data/papers/<sha256>.pdf，key 为 HMAC(子密钥, sha256)
```

查询包名为「不可变」，实际上查询会持续变化：追问会追加、done 运行的检查点 7 天后清理，每变一次升 `rev`，整包（含该查询的全部 `dr_events`，每运行几 MB）重传。`rev` 可以在推送时按内容哈希计算，替代在每个写路径上打 `sync_dirty`；两种做法进入增量版前再比较（脏标记要覆盖全部写路径，漏一处即静默不同步，教训 #56）。

#### 4.2.2 Manifest 内容与五层资产同步规则（按论文打包版，不排期）

`manifests/{seq}.enc` 解密后为单一 Zod 校验的 JSON 对象（3,424 篇库压缩后约 ~80 KB）：
- `seq`: 单调递增整数；`parentSeq`: 上一个已同步版本；`schemaVersion`: SQLite `user_version`；`deviceId` / `deviceName` / `createdAt`；
- `embeddingIdentity`: 完整 `embedding_provenance` 身份指纹（强制双机一致，不匹配即拒绝导入并提示）；
- `liveWorks`: `{ [workId]: { rev, contentHash?, hasPdfBlob, updatedAt } }`；
- `liveQueries`: `{ [queryId]: { rev, updatedAt } }`；
- `mutableTables`: `libraries`（剥离 `zotero_*` 四列）、`library_works`、`query_groups`、`query_group_members` 完整行集；
- `sharedSettings`: 经剥离本机项后的 `settings.payload`（模型配置随同步；API Keys 可选同步，默认关）。

**`settings` 共享段与本机隔离段清单：**

| 归属 | 包含字段 / 文件 | 同步行为 |
| --- | --- | --- |
| **共享加密段** | `contactEmail`、`llmProviders`（云端主机与 Key）、`llmRoleAssignments`、`embedding`（强制一致）、`reranker`、`retrieval`、`ocr`（云端 Key 与策略）、`journalQuality`、`onlineSearch`（非本机代理字段）、`deepResearch` | 随 `manifest` 加密同步；API Key 默认不同步、可开；首次同步自动合并到新机 |
| **本机隔离段（严禁覆盖）** | 同步设置「上传 PDF 到同步桶」「后台下载全部 PDF」、`zotero`（`baseUrl`、`bbtToken`、`pathMappings`、`timeoutMs`）、`libraries.zotero_*` 游标、`data/browser-connector.json`、`settings.applied_env` / `active_embedding_table` / `reindex_*`、本地 `proxyUrl` / `localhost` vLLM 地址、`ocr.providers.local_docling.enabled` | 永远保留本地值；拉取远端 `sharedSettings` 时仅按白名单字段 merge 后过 Zod parse |

#### 4.2.3 接力提交与拉取状态机

```mermaid
sequenceDiagram
    participant A as A 机（实验室）
    participant S3 as S3 / R2 / OSS / COS
    participant B as B 机（家里）

    Note over A: 入库 30 篇论文 + 1 次 DR（本地 syncedSeq=42）
    A->>S3: 并发 PutObject 新增 works/*_vN.enc, queries/*_vN.enc (+ 可选 blobs/pdf/*.enc)
    A->>S3: PutObject manifests/00000043.enc [Create-Only: If-None-Match:* 或 forbid-overwrite]
    alt 200 OK（无冲突）
        S3-->>A: 200 OK
        A->>S3: PutObject meta/head.pointer (seq=43)
        Note over A: 更新本地 syncedSeq=43, 清空 sync_dirty
    else 412 / 409（发生分叉）
        S3-->>A: 412 PreconditionFailed / 409 Conflict
        Note over A: 立即中止推送 → 拉取远端 43 算差异摘要 → 弹 Anki 式显式选边
    end

    Note over B: 晚上开机启动（本地 syncedSeq=42）
    B->>S3: GET meta/head.pointer (O(1))
    S3-->>B: seq=43 (> 42)
    B->>S3: GET manifests/00000043.enc
    Note over B: 校验 schemaVersion 与 embeddingIdentity；计算增删改 diff；检查删除比例 ≤20%（否则暂停确认）
    B->>S3: 并发 GET 缺失/升版的 works/*.enc 与 queries/*.enc
    Note over B: 单 SQLite 事务落盘（FTS5 触发器自动更新）+ f16 升 f32 写 LanceDB → syncedSeq=43
```

**关键安全护栏：**
1. **写前提醒（事前拦截）**：启动时及发起入库/DR 前轻查 `head.pointer`，若远端领先立刻在界面顶部亮横幅提示「另一台设备有新提交，建议先拉取」。
2. **异常删库熔断**：拉取远端 `manifest` 计算出将删除本地超过 **20%**（且 ≥ 5 篇）的 `works` 或 `queries` 时，自动暂停并要求用户二次确认，防空库或异常状态传爆两端。
3. **意外分叉处置**：碰 `412/409` 时展示两机增删摘要，提供：(a) **以远端为准**（先自动将本机 `app.db` 备份至 `data/backups/pre-sync-<ts>.db` 再对齐远端）；(b) **以本机为准推进为 `seq+1`**（远端旧 `manifest` 仍作为不可变历史留在桶里随时可回滚）。
4. **PDF 按需懒拉取**（默认行为）：`GET /api/papers/:id/pdf` 与 Zotero 导出检测到本地 `data/papers/<hash>.pdf` 缺失、但已配置 S3 且该 `contentHash` 在 manifest 的 `pdfBlobs` 里时，透明从 `blobs/pdf/<hmac>.enc` 下载解密写入 `data/papers/` 并流式返回（单 `contentHash` 做 in-flight 去重防并发重复下载）；不在 `pdfBlobs` 里（来源机器关了 PDF 上传）时返回「PDF 只在另一台设备上」的提示与落地页 / DOI 链接。

#### 4.2.4 S3 跨云适配与保守 GC 策略

- **最小协议子集**：日常同步仅调用 `HeadObject` / `GetObject` / `PutObject` / `DeleteObject`，**日常零 `ListObjectsV2`**（仅在 `head.pointer` 丢失恢复或手动 GC 时才列举）。
- **屏蔽常见厂商坑**：配置 `@aws-sdk/client-s3` 显式设置 `requestChecksumCalculation: "WHEN_REQUIRED"` 与 `responseChecksumValidation: "WHEN_REQUIRED"`（消除阿里云 OSS / 腾讯云 COS 的 `aws-chunked` `400` 报错，思源 `#14053`）。
- **Create-Only 适配与首次探针**：
  - AWS S3 / Cloudflare R2 / MinIO 等默认使用 `If-None-Match: "*"`；
  - 阿里云 OSS / 腾讯云 COS 预设模式注入 `x-oss-forbid-overwrite: "true"` / `x-cos-forbid-overwrite: "true"`；
  - **绑定 Bucket 必跑 Preflight Probe**：对 `meta/_citemine_probe_<uuid>` 连续执行两次 Create-Only 写入——第 1 次必须 `200`，第 2 次**必须**返回 `412` 或 `409`（若第 2 次返回 `200` 如开了 Bucket 版本控制的 OSS/COS，或返回 `501` 如 Backblaze B2，立刻报错阻断配置并给出具体修复指引，如「请在 OSS 控制台关闭此 Bucket 的版本控制」），探针完成后删除临时对象。
- **保守 GC（v1 手动触发）**：v1 不做后台自动删远端对象；仅提供手动「清理远端孤儿包」操作——读取最近 `K`（默认 10；快照版每份 SQLite 快照约 250 MB，默认降到 5，见 §3.6）个 `manifests/*.enc` 构建活跃引用集合，只删除既不在活跃集合中、且 `LastModified` 早于 **7 天**的 `works/` / `queries/` / `blobs/` 对象。

---

### 4.3 受影响的下游（第一原则 #20 核对清单）

| 位置 | 当前前提 | 需要的改动（按所属阶段） |
| --- | --- | --- |
| `src/Lib/Pipeline/SSE.ts` | 假设本机直连，无代理超时与缓冲 | 【阶段 1】补 20s 心跳注释与 `X-Accel-Buffering: no` |
| `src/Lib/Server/LocalServerSecurity.ts`、`src/App.ts` | 仅防本机 DNS rebinding，无鉴权，`/shutdown` 无鉴权保护 | 【阶段 1，已落地】`CITEMINE_AUTH_TOKEN` Bearer 鉴权（保护 `/api/*` 与 `/shutdown`）、`CITEMINE_ALLOWED_HOSTS` / `CITEMINE_ALLOWED_ORIGINS` 白名单与 `checkRemoteExposure()` 启动门禁 |
| `extensions/citemine-connector/background.js`、`src/Services/BrowserConnector/Bridge.ts` | 只连 localhost、单连接器单例 | 【阶段 1】扩展允许 HTTPS 远端；`Bridge` 支持多连接器共存 |
| `src/Lib/Server/DaemonClient.ts` | 硬编码 `127.0.0.1` + 自动拉起本机守护进程 | 【阶段 1，可选】支持 `CITEMINE_URL` 指向远端 |
| `src/DB/Migrations.ts`、`docs/plans/shelved.md` | `MIGRATIONS = []`、`user_version = 0`（无外部用户暂不做迁移） | 【阶段 2 前置】启用带版本号的迁移与 `manifest.schemaVersion` 门禁 |
| `src/Types/Settings.ts`、`src/Services/Settings.ts` | `settings.payload` 单一整包读写，含 Zotero 与本机代理 | 【阶段 2 前置】显式划分 `SHARED_SETTINGS_KEYS` 与本机保留字段，同步合并时走白名单 |
| `src/DB/Schema.ts` | 无同步状态 | 【阶段 2A】新增本地表 `sync_state`（`syncedSeq`、已上传 Lance 文件集合） |
| `src/DB/Schema.ts` + 各写 `Repository` | 无 `sync_rev` / 脏标记 | 【按论文打包版，不排期】`sync_dirty` 与 `works.sync_rev` / `queries.sync_rev`，或推送时按内容哈希算 rev（§4.2.1） |
| `src/Lib/Pipeline/TaskRegistry.ts` | 不对外暴露「是否有运行中任务」给同步 | 【阶段 2A】推送前检查运行中的 DR / 入库任务，有则拒绝推送 |
| `src/Services/Ingestion/EmbeddingWriter.ts`（`lanceWriteLock`） | 只防并发写损坏索引 | 【阶段 2A】快照推送期间持锁，保证 Lance 文件集合与版本清单一致 |
| `docs/plans/2026-11-23-dr-event-storage-dedup.md` | `dr_events` 同一证据存 3–4 份 | 【阶段 2 前置】先落地去重，再测快照体积 |
| `src/Services/Ingestion/EmbeddingWriter.ts` | 22 条超 8k 字符 chunk 共享 `viewId` | 【按论文打包版，不排期】向量导出/导入按 `(viewId, subChunkIdx)` 序列化与恢复，避免 `mergeInsert("id")` 覆写丢失 |
| `src/Routes/Papers.ts`（`GET /:id/pdf`）、`src/Services/Zotero/Export.ts` | 假设本地无 PDF 即 404 / 降级无附件 | 【阶段 2A】接入 `BlobLazyFetcher`：配置 S3 且本地缺 PDF 时透明拉取解密落盘 |
| `src/Services/Ingestion/WorkMaintenance.ts` | 孤儿论文拖到下次启动才清理 | 【阶段 2A】推送 manifest 前先同步清理孤儿，避免把半删除孤儿推上远端 |

---

## 5. 实施路线

| 阶段 | 范围 | 估算规模 | 验收标准 |
| --- | --- | --- | --- |
| **阶段 1：单点远程真源（已实施并验收，12-10）** | SSE 20s 心跳 + `X-Accel-Buffering: no`；`CITEMINE_AUTH_TOKEN` Bearer 鉴权（含前端令牌登录门禁、`checkRemoteExposure()` 护栏与 `/shutdown` 鉴权）；Host/Origin 白名单；扩展放开 HTTPS + `Bridge` 多连接器共存；`CITEMINE_URL` CLI/MCP 远端指针 | **小（2–4 天）** | **12-10 验收全部通过**（见 `docs/reports/2026-12-10-remote-phase1-and-dr-validation.md`）：通配符无令牌启动拦截、Host/Origin/跨站写 403、无/错令牌 401 与正确 Bearer 200、`/shutdown` 鉴权、SSE 20s `: ping` 与防缓冲头、A/B 双扩展独立配对共存且跨 Origin 令牌拒收、CLI `CITEMINE_URL` 远端直连、移动端 `390×844` 令牌登录与快搜/DR 零横向溢出 |
| **阶段 2 前置** | ~~DR 事件去重落地~~（11-23 已实施）；启用 `Migrations.ts` 与 `user_version`；`settings` 共享段/本机段白名单拆分 | **中（约 1 周，不含去重本身）** | 新旧版 DB 迁移自检通过；模拟合并远端 `sharedSettings` 后本机 Zotero 路径与 `browser-connector.json` 不变 |
| **阶段 2A：快照版接力与异地备份** | 最小 S3 客户端（关 `aws-chunked` checksum + R2/OSS/COS Create-Only 适配 + Preflight 探针）；`zstd` + `AES-256-GCM` E2EE；`VACUUM INTO` 快照推拉 + 相对基准的 zstd 二进制差分（差分超过全量一半时换新基准）+ 拉取端重建 FTS5；LanceDB 按文件增量 + 本地重建索引；递增 manifest 状态机；运行中任务拒绝推送；任务完成与空闲时自动推送；本机状态不进快照、拉取后写回；本地改动检测（逻辑哈希）；三段式拉取（SQLite → LanceDB 后台续传 → PDF 默认按需、可选后台全量）；本机可关 PDF 上传；写前提醒横幅；`412/409` 显式选边 + 冷备份；>20% 删库熔断；手动 GC；凭证获取抽象成接口（为官方版留口）；以自备桶 + 教程的测试版发布，可选匿名上报（默认关，只报数字；规则见 `2026-11-23-hosted-sync-commercial.md` §3）；首次开启同步前自动完整备份；基准快照压缩存放 + 拉取前查空间自动降级；替换前独占锁确认；版本不一致拒绝拉取；恢复密钥；API key 默认不同步；R2 / COS 配置向导（贴 token 自动建桶、探针、分片清理规则） | **中到大（约 1.5–2 周，实测 `VACUUM INTO` 后细估）** | 用真实 **Cloudflare R2 + 阿里云 OSS（或腾讯云 COS）** 两套桶实测：探针拦截开启版本控制的 OSS 桶；空目录从桶恢复后快搜 / DR / 追问 / 向量检索与源库一致（也即备份恢复验收）；记录一次日常交接的推送与拉取耗时，日常交接只传差分；落后几次推送的机器只下一个差分即可还原，还原后内容哈希与推送端一致；有 DR 在跑时推送被拒；B 机拉取后本机 Zotero 路径、`applied_env` 与库的 Zotero 游标不变；B 机拉取后只浏览不写时检测不报改动，入库一篇后检测报改动；新机器拉完 SQLite 即可看报告、追问、关键词检索，向量与 PDF 在后台补齐；向量下载中途断网后重启能续传、不重下已完成文件；向量未到齐时检索不报错、不触发重新嵌入；B 机点开 DR 报告里的 PDF 链接能按需加载；A 机关掉 PDF 上传后，B 机点开 A 机入库的论文 PDF 得到「只在另一台设备上」提示和落地页链接，不是裸 404；制造双写触发 `412/409` 且冷备份可恢复；模拟空库推送触发熔断；空闲空间不足时自动退到全量拉取、再不足时拒绝且不留半成品；有脚本开着 `app.db` 时替换中止并提示；用低版本客户端拉高版本 manifest 被拒；仅用恢复密钥能在新机器上解开桶；在推送上传途中、manifest 写入后、拉取 `rename` 前后、Lance 下载途中分别 `kill -9`，重启后都能恢复到一致状态且不重传已上传的对象；桶内任意对象无明文标题或 API Key |
| **按论文打包版（不排期）** | 只在 Lance 的 f32 流量成为瓶颈时才考虑（§3.6）：`works`/`queries` Bundle 打包导入（f16↔f32 向量 + 语篇）、rev 计算（脏标记或内容哈希）、修超 8k 字符向量导入键；manifest 协议不变 | **大（约 1.5 周）** | 新增 50 篇增量推送/拉取 <10s；与 2A 快照恢复出的库逐表比对一致 |

---

## 6. 开放问题

1. ~~**去重后复测快照体积**~~：11-23 去重已实施，复测 238 MB（§4.2「本地改动检测」下的实测），关闭。
2. **真实网络与国内云实机验收**：阶段 1 启动前需在用户实际实验室与家庭网络跑一次 `tailscale netcheck` 确认 P2P 直连率；阶段 2A 启动前需用真实阿里云 OSS / 腾讯云 COS 账号实机验证 `@aws-sdk/client-s3` 注入 `x-oss/cos-forbid-overwrite: true` 的签名兼容性、409 响应码及开启版本控制时的探针检出率。
3. **Node 内能否做 `--patch-from` 差分**：实测用的是 zstd 命令行；桌面版不依赖外部命令行工具。Node 24 内置 zstd 有长距离匹配与 `windowLog` 参数，能否拿 1.4 GB 文件当参照、内存是否和命令行一样，2A 启动前先验证；不行就用 npm 上的 zstd 绑定，或在 docext 原生模块里加一个差分接口。
4. **托管同步（官方版）与商业化**：已拆到 `docs/plans/2026-11-23-hosted-sync-commercial.md`（提议、为什么现在不做、先自备桶测试版、预签名 URL 与防刷、配额与内容合规、威胁模型）。本文阶段 2A 里为它留的口：凭证来源可替换、配置向导、可选匿名上报、首次开启同步前自动完整备份。

---

## 7. 来源

**竞品与同类产品**
- 思源笔记 / DejaVu：[README](https://raw.githubusercontent.com/siyuan-note/dejavu/main/README.md)、[repo.go](https://raw.githubusercontent.com/siyuan-note/dejavu/main/repo.go)、[store.go](https://raw.githubusercontent.com/siyuan-note/dejavu/main/store.go)、[cloud/s3.go](https://raw.githubusercontent.com/siyuan-note/dejavu/main/cloud/s3.go)、[sync_lock.go](https://raw.githubusercontent.com/siyuan-note/dejavu/main/sync_lock.go)、[sync_merge.go](https://raw.githubusercontent.com/siyuan-note/dejavu/main/sync_merge.go)、[siyuan#6513](https://github.com/siyuan-note/siyuan/issues/6513)、[#14053](https://github.com/siyuan-note/siyuan/issues/14053)、[#16199](https://github.com/siyuan-note/siyuan/issues/16199)、[#19109](https://github.com/siyuan-note/siyuan/issues/19109)、[#10205](https://github.com/siyuan-note/siyuan/issues/10205)、[#12883](https://github.com/siyuan-note/siyuan/issues/12883)、[#18556](https://github.com/siyuan-note/siyuan/issues/18556)
- Joplin：[sync.md](https://raw.githubusercontent.com/laurent22/joplin/dev/readme/dev/spec/sync.md)、[s3.md](https://raw.githubusercontent.com/laurent22/joplin/dev/readme/apps/sync/s3.md)、[LockHandler.ts](https://raw.githubusercontent.com/laurent22/joplin/dev/packages/lib/services/synchronizer/LockHandler.ts)、[ResourceFetcher.ts](https://raw.githubusercontent.com/laurent22/joplin/dev/packages/lib/services/ResourceFetcher.ts)、[joplin#10407](https://github.com/laurent22/joplin/issues/10407)、[PR #11377](https://github.com/laurent22/joplin/pull/11377)、[joplin#7874](https://github.com/laurent22/joplin/issues/7874)
- Zotero：[Sync](https://www.zotero.org/support/sync)、[Sync Preferences](https://www.zotero.org/support/preferences/sync)、[Data Directory in Cloud Storage](https://www.zotero.org/support/kb/data_directory_in_cloud_storage_folder)、[Transferring a Library](https://www.zotero.org/support/kb/transferring_a_library)、[Web API v3 Syncing](https://www.zotero.org/support/dev/web_api/v3/syncing)
- Anki：[Syncing](https://docs.ankiweb.net/syncing.html)、[Media](https://docs.ankiweb.net/media.html)、`rslib/src/sync/media/{mod,syncer,changes,upload,download}.rs`（卡片与媒体两套同步、媒体按批记进度可续传、同名冲突服务器优先；11-23 复查，用于三段式拉取）、[Sync Server](https://docs.ankiweb.net/sync-server.html)、[`ankitects/anki` sync/collection](https://raw.githubusercontent.com/ankitects/anki/main/rslib/src/sync/collection/meta.rs)
- Calibre：[FAQ](https://manual.calibre-ebook.com/faq.html)、[Content Server](https://manual.calibre-ebook.com/server.html)
- 自托管鉴权参考：[Open WebUI `env.py`](https://raw.githubusercontent.com/open-webui/open-webui/main/backend/open_webui/env.py)、[Paperless-ngx `configuration.md`](https://raw.githubusercontent.com/paperless-ngx/paperless-ngx/main/docs/configuration.md)、[Calibre-Web Reverse Proxy](https://raw.githubusercontent.com/wiki/janeczku/calibre-web/Setup-Reverse-Proxy.md)

**技术文档与标准**
- S3 条件写与云商定价：[AWS S3 Conditional Writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)、[Cloudflare R2 S3 API](https://developers.cloudflare.com/r2/api/s3/api/)、[R2 Limits](https://developers.cloudflare.com/r2/platform/limits/)、[R2 Pricing](https://developers.cloudflare.com/r2/pricing/)、[R2 Consistency](https://developers.cloudflare.com/r2/reference/consistency/)、[Aliyun OSS PutObject](https://help.aliyun.com/zh/oss/developer-reference/putobject)、[Aliyun OSS Fees](https://help.aliyun.com/zh/oss/product-overview/storage-fees)、[Tencent COS PutObject](https://www.tencentcloud.com/document/product/436/7749)、[Apache OpenDAL OSS/COS](https://raw.githubusercontent.com/apache/opendal/main/core/services/oss/src/core.rs)、[MinIO `#21526`](https://github.com/minio/minio/issues/21526)、[Backblaze B2 Pricing](https://www.backblaze.com/cloud-storage/pricing)、[`ClickHouse#127483`](https://github.com/ClickHouse/ClickHouse/issues/127483)
- 分布式锁与加密：[Martin Kleppmann: How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)、[Node.js `node:crypto`](https://nodejs.org/api/crypto.html)
- 被排除方案一手资料：[Litestream Docs](https://litestream.io/reference/restore/)、[Restic References](https://restic.readthedocs.io/en/stable/100_references.html)、[Kopia Architecture](https://kopia.io/docs/advanced/architecture/)、[LanceDB Tiered Index Cache](https://docs.lancedb.com/oss/v0-41-0/enterprise/tiered-index-cache.md)、[Lance Object Store](https://raw.githubusercontent.com/lancedb/lance/main/docs/src/guide/object_store.md)、[`vlcn-io/cr-sqlite#444`](https://github.com/vlcn-io/cr-sqlite/issues/444)、[cr-sqlite Constraints](https://vlcn.io/docs/cr-sqlite/constraints)
- 远程访问与网络协议：[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)、[`tailscale/serve.go`](https://raw.githubusercontent.com/tailscale/tailscale/main/ipn/ipnlocal/serve.go)、[Tailscale Unattended](https://tailscale.com/docs/how-to/run-unattended)、[Tailscale DERP](https://tailscale.com/docs/reference/derp-servers)、[`tailscale#22584`](https://github.com/tailscale/tailscale/issues/22584)、[`#20636`](https://github.com/tailscale/tailscale/issues/20636)、[`#987`](https://github.com/tailscale/tailscale/issues/987)、[Nginx `ngx_http_proxy_module`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)、[Cloudflare Error 524](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/)、[Error 413](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/)、[CF China Network](https://developers.cloudflare.com/china-network/)、[Chrome LNA Adoption Guide](https://docs.google.com/document/d/1QQkqehw8umtAgz5z0um7THx-aoU251p705FbIQjDuGs/export?format=txt)

**代码库与实库测量**
- `src/DB/Schema.ts`、`src/DB/Seed.ts`、`src/DB/Migrations.ts`、`src/DB/MigrationRunner.ts`、`src/Lib/IdGenerator.ts`、`src/Lib/Server/LocalServerSecurity.ts`、`src/Lib/Server/DaemonClient.ts`、`src/Lib/Pipeline/SSE.ts`、`src/Server.ts`、`src/App.ts`、`src/Routes/Settings.ts`、`src/Routes/Papers.ts`、`src/Routes/BrowserConnector.ts`、`src/Services/BrowserConnector/Bridge.ts`、`src/Services/Ingestion/{ContentStore,EmbeddingWriter,WorkMaintenance}.ts`、`src/Services/Query/DeepResearch/Writer.ts`、`src/Services/Zotero/*`、`src/Types/Settings.ts`、`extensions/citemine-connector/{manifest.json,background.js}`、`desktop/src/backend.ts`
- 本机实测：`data/app.db`（`dbstat` + FTS5/gzip 压测）、`data/lancedb`（`@lancedb/lancedb@0.26.2` 结构与 f16+zstd 压测）、`data/papers` / `data/media` 文件统计

**历史讨论与用户领域知识**
- 2026-11-19 会话与 `docs/research/2026-11-18-agentero-coolpapers-competitor-scan.md` §3.3 #8（用户对 WebDAV / Git 客户端同步黑洞与思源转向 S3 的判断）
- 2026-11-23 会话（用户明确：「接力模式 不支持离线访问（毕竟依赖llm，除非自己部署） 校园网的权限都有吧 考虑s3？ 内网穿透的现在也可以」，并确认分阶段设计及路线 2 核心取舍）
