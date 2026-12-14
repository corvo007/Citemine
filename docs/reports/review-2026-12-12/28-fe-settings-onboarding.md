# 前端设置、引导、API 客户端与平台桥接 审查报告

范围：`frontend/src/Pages/Settings/**`、`Pages/SettingsPage.tsx`、`Pages/OnboardingPage.tsx`、`Features/{Onboarding,Settings,Mcp,LocalModels,Backend,Auth,Telemetry,Feedback}/**`、`Lib/Api/**`、`Lib/{Platform,ModelRoles,SettingsSections,Errors,ValidationMessage,Theme,Time}.ts`。提交 fc8a738f 的前端部分（SectionsAbout.tsx、Platform.ts、Client.ts、SettingsSystem.ts）已逐行审阅，并对照 `desktop/src/updater.ts`、`preload.cts`、`src/Lib/Server/UpdateCheck.ts`。

## 摘要

| 严重度 | 条数 |
| --- | --- |
| P0 | 0 |
| P1 | 2 |
| P2 | 8 |
| P3 | 12 |

没有发现凭证被掩码回写或类型逃逸到数据层的问题。`GET /api/settings` 返回完整密钥，前端不接触掩码值（`/summary` 的 `apiKeyPreview` 前端未使用）。两个 P1 都出在设置页的草稿与自动保存状态管理上：网络页保存后草稿过期，「关于」页遥测开关在失败时会无限重试。新增的更新入口主要问题是被动检查的错误会直接显示给用户，以及 Docker 升级命令缺少提交哈希参数。

## 发现

### [FE3-01] P1 · A 功能 bug · 网络设置保存后草稿不更新，切换分区再回来显示旧代理并可能回写旧值
- 位置：`frontend/src/Pages/SettingsPage.tsx:574-581`，`frontend/src/Features/Settings/Drafts.ts:67`
- 证据：
  ```tsx
  {active === "network" && (
    <NetworkSection
      proxy={drafts.network.proxy}
      onSaved={() => { void load(); showSuccess({ key: "network.savedNotice" }); }}
  ```
  `SECTION_PARTS.network` 为 `null`，`takeSavedSection` 对该分区原样返回 `drafts`。
- 分析：网络分区直接调用 `api.saveNetwork`，不经过 `runAction`/`reloadSaved`，保存后只刷新 store，`drafts.network` 永远停在页面打开时的值。`NetworkProxyPanel` 的本地状态由 `useState(initial…)` 初始化，仅在 `initial` 变化时同步。触发路径：设置 → 网络 → 开启代理并保存 → 切到其他分区 → 回到网络。面板重新挂载，`initial` 是旧的 `drafts.network.proxy`，界面显示代理关闭。用户此时点保存（或只想看一眼后随手保存）会把已生效的代理改回旧值。违反「GET 完整对象 → 编辑 → POST 完整对象」中对已保存状态的回读要求。
- 建议：网络分区的 `proxy` 直接取 `settings.network.proxy`（store 已在 `onSaved` 中刷新），或在 `onSaved` 后 `setDraft("network", () => saved.network)`。
- 置信度：高

### [FE3-02] P1 · A 功能 bug / B 性能 · 遥测开关在状态加载失败时无限重试并刷屏
- 位置：`frontend/src/Features/Telemetry/TelemetrySetting.tsx:14-16`，`frontend/src/Pages/SettingsPage.tsx:117`，`frontend/src/Pages/Settings/SectionsAbout.tsx:587`
- 证据：
  ```tsx
  useEffect(() => {
    if (status == null) load().catch((err: unknown) => onError(readError(err)));
  }, [load, onError, status]);
  ```
  `onError` 即 `SettingsPage` 里每次渲染都重新创建的 `showError = (msg) => setToast(...)`。
- 分析：`GET /api/telemetry` 失败（或 `telemetryStatusSchema.parse` 抛 ZodError）时 `status` 保持 `null`，`onError` 调用 `setToast` 触发 `SettingsPage` 重新渲染，新的 `onError` 引用让 effect 重新执行并再次请求，如此循环。每轮请求之间只隔一次网络往返，toast 的 4/8 秒计时器也被反复重置。可达场景：网页前端分离部署时连接到较旧、没有 `/api/telemetry` 的后端（404），或前后端版本不一致导致响应解析失败。`DataDirControl.tsx:34-38` 已用 ref 保存回调来避免同类问题，这里没有照做。另外 `Layout` 的 `usePageTelemetry` 也在加载同一状态，`status` 尚为空时这里还会重复发一次请求。
- 建议：用 ref 保存 `onError`（与 `DataDirControl` 一致），effect 依赖只留 `[load, status]`，并且失败后不自动重试；或把加载交给 `usePageTelemetry`，此处只读 store。
- 置信度：高

### [FE3-03] P2 · A 功能 bug · `crypto.randomUUID()` 在非安全上下文不存在，局域网 HTTP 访问时「添加模型」抛错
- 位置：`frontend/src/Pages/Settings/Factories.ts:28`
- 证据：`return { id: \`model_${crypto.randomUUID().slice(0, 8)}\`, name, model };`
- 分析：`crypto.randomUUID` 只在安全上下文（HTTPS 或 localhost）中可用。单服务器部署经 `http://<局域网 IP>:3000` 或不带 TLS 的反向代理访问时，该函数为 `undefined`，点击「添加」（模型）或在发现对话框里选择模型都会抛 `TypeError`，无法给提供方添加模型。README 推荐 HTTPS，但文档并未禁止明文 HTTP，且 `CITEMINE_ALLOWED_HOSTS` 允许设置任意主机名。这是仓库内唯一使用 `randomUUID` 的前端位置。
- 建议：改用 `crypto.getRandomValues`（非安全上下文也可用）生成 8 位十六进制。
- 置信度：高

### [FE3-04] P2 · A 功能 bug · 被动更新检查的失败结果会直接以红字展示，与「静默」的设计意图相反
- 位置：`frontend/src/Pages/Settings/SectionsAbout.tsx:132-139`、`430-433`；`src/Lib/Server/UpdateCheck.ts` 的 `catch` 分支
- 证据：
  ```tsx
  api.checkDaemonUpdate(false, controller.signal)
    .then((res) => { if (!controller.signal.aborted) setDaemonUpdate(res); })
    .catch(() => { /* passive startup check stays silent; manual click surfaces errors */ });
  ...
  {daemonUpdate.error != null ? <span className="text-danger">…aboutUpdateCheckFailed…
  ```
- 分析：后端把 GitHub 请求失败（超时、限流、离线）包装成 HTTP 200 的 `{ error: "…" }` 返回，不会进入前端的 `.catch`。因此每次打开「关于」页，无法访问 GitHub API 的用户（离线或网络受限地区）都会看到红色的「检查更新失败：…」，而用户并没有点击检查。桌面版也有同样的现象：启动 10 秒后的被动检查失败会把 `state.status` 置为 `error`，「关于」页显示 `desktopUpdate.message`。代码注释声明被动检查应当静默，实现与注释不符。
- 建议：被动检查只在 `hasUpdate` 时展示结果；`error != null` 时仅在用户点击检查（`handleCheckUpdate`）之后才展示。桌面端可只在手动检查后展示 `error` 状态。
- 置信度：高

### [FE3-05] P2 · A 功能 bug · 复制的 Docker 升级命令缺少 `CITEMINE_COMMIT_HASH`，升级后「关于」页提交哈希丢失
- 位置：`frontend/src/Pages/Settings/SectionsAbout.tsx:73`；对照 `README.md:290`、`compose.yaml:6-7`、`Dockerfile:23`
- 证据：`const DOCKER_UPGRADE_CMD = "git pull && docker compose up -d --build";`，README 的安装命令是 `CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD) docker compose up -d --build`。
- 分析：`.git` 不在构建上下文中，镜像里的提交哈希只靠 build arg 传入，compose 又只从环境读取该变量。按「关于」页复制的命令升级后，`ARG CITEMINE_COMMIT_HASH` 为空，`commitHash` 为 `null`，「版本与运行环境」、复制信息和反馈 issue 模板里的提交信息全部变成「不可用」。`git pull` 也没有限定到发布 tag，拉到的可能是 main 上比最新发布更新的提交。命令还需要在仓库目录内执行，提示文案没有说明。
- 建议：命令改为 `git pull && CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD) docker compose up -d --build`，提示中说明要在仓库目录执行。
- 置信度：高

### [FE3-06] P2 · C 规范违反 · `DesktopUpdateState` 等跨进程数据由手写 interface 声明且未经校验
- 位置：`frontend/src/Lib/Platform.ts:22-40`、`72-99`；对照 `desktop/src/updater.ts:17-26`、`desktop/src/preload.cts`
- 证据：
  ```ts
  export interface DesktopUpdateState { status: "idle" | "checking" | …; currentVersion: string; … }
  getUpdateState?: () => Promise<DesktopUpdateState | null>;
  ```
  桌面端用 `desktopUpdateStateSchema`（Zod）定义同一形状，preload 返回的是 `Promise<unknown>`。
- 分析：目前两边字段和枚举值一致，所以现在没有行为差异。但同一形状在 `desktop/src/updater.ts`（Zod）和 `Platform.ts`（手写 interface）各有一份，违反「Zod 是唯一类型来源」「手写 interface 重复 Zod schema」。IPC 进来的值（`getUpdateState`、`checkForUpdates`、`installUpdate`、`onUpdateStateChanged` 的回调参数）在前端直接当作带类型的对象使用，没有 `parse`；桌面壳与前端版本不一致（壳先于页面更新，或相反）时，状态值会静默错位。`DesktopInstallResult` 同理。
- 建议：把两个 schema 放进后端 `src/Types/`（例如 `DesktopBridge.ts`，桌面壳与前端都可引用），`Platform.ts` 在四个桥接函数的返回处 `safeParse`，失败时 `console.warn` 并返回 `null`。
- 置信度：高

### [FE3-07] P2 · C 规范违反 · `apiFetch<T>` 以 `as T` 返回未解析的响应，大部分端点没有 Zod 校验
- 位置：`frontend/src/Lib/Api/Client.ts:119-120`、`402`；`frontend/src/Features/Onboarding/StepModels.tsx:34,37`；`frontend/src/Pages/Settings/BrowserConnectorCard.tsx:18-25`
- 证据：
  ```ts
  return (await response.json()) as T;
  ...
  const p = payload as ApiErrorPayload;
  ```
  `Client.ts` 中 `apiFetch<unknown>` + `schema.parse` 的有 20 处，`apiFetch<具体类型>` 直接断言的有 39 处，包括 `getSettings`、全部 `save*`、`discoverModels`、`testModel`、`healthcheck`、预设、库、论文接口。`StepModels.isAuthRejection` 对 `err.payload` 做 `as { code?: unknown; error?: unknown }`，`BrowserConnectorCard` 的 `apiFetch<{connected…}>` 用内联类型。
- 分析：违反「外部数据入口 `schema.parse` 验证一次」和禁止的 `JSON.parse(...) as T` 模式（`response.json() as T` 是同一个模式）。最直接的风险是设置页：后端版本较新或较旧时，`SettingsResponse` 缺字段，页面在读取 `settings.network.proxy` 之类时才在渲染里崩溃，而不是在请求处给出清晰的错误。新增的端点（`checkDaemonUpdate`、`getDaemonAbout` 等）已经按规范解析，说明老端点是遗留。我没有在文档里找到把这些端点列为例外的记录。另外 `cancelQuery`、`respondToDr` 的路径里 `queryId` 没有 `encodeURIComponent`，与同文件其他端点不一致。
- 建议：为 `SettingsResponse`、`StoredSettings` 及各 `save*` 响应使用后端已有的 schema（`@/Types/…`）在 `Client.ts` 内 `parse`；`isAuthRejection` 改用 `asRecord` 或一个小 schema；`BrowserConnectorCard` 的响应补 schema；`readServerMessage` 用 `apiErrorPayloadSchema.safeParse`。
- 置信度：高

### [FE3-08] P2 · C 规范违反 · 两个文件超过 600 行且没有追踪条目，`SectionsAbout.tsx` 刚好顶在 600
- 位置：`frontend/src/Features/Onboarding/StepModels.tsx`（704 行）、`frontend/src/Pages/SettingsPage.tsx`（616 行）、`frontend/src/Pages/Settings/SectionsAbout.tsx`（600 行）
- 证据：`wc -l` 结果；`docs/plans/2026-11-17-large-file-cleanup.md` §6.4「留着不拆」清单只有 SearchPage、DrPage 等，不含这两个文件；`StepModels.tsx` 的来源提交 `d0bcf9a2`（12-07）晚于该清单。
- 分析：违反「单文件不超过 600 行」，且没有计划文档说明保留原因。`StepModels.tsx` 把验证逻辑、SiliconFlow 表单、自定义表单、三个子组件放在一个文件里。`SectionsAbout.tsx` 在 fc8a738f 中从约 400 行涨到 600 行，更新状态块（桌面与 Docker 两套展示、安装、繁忙提示）适合抽成单独组件，下一次修改就会超限。
- 建议：`StepModels.tsx` 拆出 `VerifyModels.ts`（`verifyAllModels`、`isAuthRejection`）与 `CustomModelForm.tsx`；`SettingsPage.tsx` 把各分区的保存函数抽成 `useSettingsSaves` hook；`SectionsAbout.tsx` 抽出 `UpdateStatus.tsx`。
- 置信度：高

### [FE3-09] P2 · C 规范违反 · 空 `catch` 吞掉错误
- 位置：`frontend/src/Pages/Settings/SectionsAbout.tsx:119-121`、`137-139`；`frontend/src/Pages/SettingsPage.tsx:166-168`；`frontend/src/Pages/OnboardingPage.tsx:49-51`
- 证据：
  ```tsx
  .catch(() => { /* ignore shell bridge read error; user can retry via button */ });
  .catch(() => { /* passive startup check stays silent; manual click surfaces errors */ });
  .catch(() => { /* Keep default nav state if the probe fails. */ });
  ```
- 分析：「禁止 `catch { return defaultValue }` 和空 `catch {}`」，降级必须 warn。这里四处只有注释，没有任何日志。出问题时（桥接读取失败、GitHub 不可达、MCP 探测失败）没有线索可查。同仓库其他位置（`LastExitNotice`、`Telemetry`）都用 `console.warn`/`console.debug` 记录。
- 建议：改为 `console.warn("…", err)`，非 abort 错误才记录。
- 置信度：高

### [FE3-10] P2 · D 教训违反 · 引导页「保存并继续」依次发四个保存请求，中途失败留下半成品配置（#74）
- 位置：`frontend/src/Features/Onboarding/StepModels.tsx:164-169`
- 证据：
  ```ts
  await api.saveLlmProviders([...]);
  await api.saveEmbedding(...);
  await api.saveReranker(reranker);
  await api.saveLlmRoles(roleAssignments);
  await onSaved();
  ```
- 分析：任何一步失败都只在表单里显示错误，但前面的步骤已经写入。服务商保存后 `needsOnboarding` 即为假，用户刷新页面或回到应用时不再被送回引导页：此时可能有服务商但没有角色分配或重排模型，运行时才被拒绝（有指向设置的链接，属于文档里的兜底）。重试可以覆盖（服务商按 id 替换，是幂等的），所以不会数据损坏，但中间状态可达。
- 建议：失败时在错误信息里明确说明哪几步已保存；或把角色分配放在最前，使 `needsOnboarding` 最后才变为假。更根本的做法是后端提供一次性的引导保存端点，不过这属于新增接口，只作建议。
- 置信度：中

### [FE3-11] P3 · A 功能 bug · 嵌入模型设置显示的并发与批量默认值与实际生效默认值不符
- 位置：`frontend/src/Pages/Settings/SectionsEmbeddingReranker.tsx:69`、`74`
- 证据：`value={embedding.batchSize ?? 64}`、`value={embedding.concurrency ?? 1}`；后端 `OpenAICompatible.ts:14` 默认并发为 4，`VLLMMessages.ts:18` 为 16，批量默认 64。
- 分析：用户没有配置时界面显示并发 1，实际是 4（OpenAI 兼容）或 16（vLLM）。用户据此判断吞吐或限流时会被误导；一旦手动输入则保存的是用户所见的值。重排模型的并发已用 `optional` 加占位符，处理得正确，两处不一致。
- 建议：嵌入的 `batchSize`、`concurrency` 改成 `optional` 的 `NumberField`，用占位符显示默认值。
- 置信度：高

### [FE3-12] P3 · A 功能 bug · 保存后的回读可能共用更早发起的请求而拿到旧数据
- 位置：`frontend/src/Pages/SettingsPage.tsx:254-258`，`frontend/src/Stores/SettingsStore.ts`（`inflight`）
- 证据：`reloadSaved` 调用 `await load()` 后用 `takeSaved(section, saved)` 覆盖草稿；`load()` 在已有 `inflight` 时直接返回旧的 Promise。
- 分析：如果保存响应返回时恰好有一个更早发出的 `GET /api/settings` 仍在飞行（例如网络分区保存后的 `load()`、`Layout` 的加载），`reloadSaved` 拿到的是保存之前的快照，草稿被回退成保存前的值，包括 API 密钥。窗口很窄，需要两个请求重叠。
- 建议：给 `load` 增加 `force` 选项，保存后的回读跳过共享的 `inflight`。
- 置信度：低（需要实际复现请求重叠）

### [FE3-13] P3 · C 规范违反 · 死代码
- 位置：`frontend/src/Lib/Api/Client.ts:301-307`（`startQuery`）；`frontend/src/Features/Mcp/McpClientsPanel.tsx:14-25,44-51`（`onStatusChange`、`McpClientsPanelStatus`、`emitStatus`）
- 证据：全前端 grep，`startQuery` 只在定义处出现（流式查询走 `Lib/Sse/Stream.ts` 的 `fetchEventSource`）；没有任何调用方给 `McpClientsPanel` 传 `onStatusChange`。
- 分析：违反「编辑后清理未使用的代码」。`startQuery` 还重复了一份认证头拼装逻辑。
- 建议：删除这几处。
- 置信度：高

### [FE3-14] P3 · C 规范违反 · 全局代理输入框：中文硬编码、凭证明文、启用但为空不校验
- 位置：`frontend/src/Features/Settings/NetworkProxyPanel.tsx:178-185`、`93-100`
- 证据：`placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:10808"`，`type="text"`，`currentDraft()` 在 `enabled` 为真且 `url` 为空时直接返回。
- 分析：（1）占位符里的「或」是硬编码中文，英文界面也显示；（2）`SECRET_INPUT_PROPS` 的注释写明「proxy URL with credentials」属于密钥，搜索源的 `proxyUrl` 用了 `type="password"`，全局代理却是明文文本框，且密码管理器可能提示保存；（3）启用开关打开但 URL 为空时可以保存，后端 `setGlobalFetchProxy` 把它当作未启用，界面却显示已启用。
- 建议：占位符走 i18n 键；URL 输入框使用 `SECRET_INPUT_PROPS`（保留明文显示可作取舍）；`enabled && url === ""` 时在保存前提示。
- 置信度：高

### [FE3-15] P3 · C 规范违反 · 国际化：硬编码英文兜底文案
- 位置：`frontend/src/Pages/Settings/SectionsAbout.tsx:423`（`?? "unknown"`）；`frontend/src/Features/Onboarding/StepModels.tsx:80,88`（`?? "unknown error"`）
- 分析：这些文案会出现在中文界面的错误提示里。
- 建议：用 i18n 键（如 `errors.unknown`）。
- 置信度：高

### [FE3-16] P3 · A 安全 · 来自服务端的链接 `href` 没有限制协议
- 位置：`frontend/src/Pages/Settings/SectionsAbout.tsx:335,344,395,443`；`src/Types/Daemon.ts:102-103` 与 `daemonUpdateCheckSchema.releaseUrl`
- 证据：这些 URL 的 schema 是 `z.string().url()`，`javascript:alert(1)` 也能通过，直接放进 `<a href>`。
- 分析：网页前端可以连接用户配置的远程服务器（`ConnectionForm`），恶意或被入侵的服务器可以返回 `javascript:` 链接，用户点击后在前端源下执行脚本，可读取 localStorage 中该服务器的令牌。桌面端同源且服务器可信，不受影响。利用面很窄。
- 建议：为这几个字段使用只接受 http(s) 的 schema（项目已有 `isHttpUrl` 的同类判断）。
- 置信度：中

### [FE3-17] P3 · A 功能 bug · 安装更新失败但不是「繁忙」时没有任何反馈
- 位置：`frontend/src/Pages/Settings/SectionsAbout.tsx:166-179`
- 证据：`if (!outcome.ok && outcome.busy === true) { setUpdateBusyMessage(...) }`
- 分析：主进程在没有可安装更新（状态已变化）或消息来自不受信任页面时返回 `{ ok: false }`（`updater.ts:168-170`、`main.ts` 的 `isTrustedPageEvent` 分支），前端既不提示也不刷新状态，点击后按钮转一下就恢复，用户不知道发生了什么。
- 建议：`!outcome.ok` 时统一显示 `outcome.message ?? t("settings.aboutUpdateBusy")`，非繁忙情况走 `onError`。
- 置信度：高

### [FE3-18] P3 · B 性能 · 每次设置刷新都重新拉取预设列表并重新扫描 MCP 客户端
- 位置：`frontend/src/Pages/SettingsPage.tsx:155-170`
- 证据：effect 依赖 `[settings]`，内部 `void refreshPresets()` 和 `api.getMcpClients(...)`。
- 分析：`settings` 在每次保存后的 `load()` 都会换引用，每次保存都触发一次预设读取和一次本机 AI 客户端配置检测（读取多个配置文件）。预设列表只需在挂载与预设操作后刷新，MCP 导航可见性在会话内不会变化。
- 建议：改成只在挂载时执行；预设列表由 `refreshPresets` 在预设操作里显式刷新。
- 置信度：中

### [FE3-19] P3 · A 功能 bug · 连接服务器时对 `/health` 与 `/api/settings` 的请求没有超时
- 位置：`frontend/src/Features/Auth/ConnectionGate.tsx:53,63`
- 证据：`await fetch(\`${base}/health\`, { cache: "no-store" })`，没有 `AbortSignal`。
- 分析：地址指向一个不响应的主机（防火墙丢包）时，浏览器要等到自身的连接超时（可达数分钟），表单一直显示「连接中」，提交按钮被禁用。
- 建议：用 `AbortSignal.timeout(10_000)`（需要兼容 Safari 16.4 时按 `App.tsx` 里手写的方式）。
- 置信度：中

### [FE3-20] P3 · A 功能 bug · 崩溃上报在初始化时固定了服务器地址与令牌
- 位置：`frontend/src/Features/Telemetry/Telemetry.ts:45-46`、`60`
- 证据：`tunnel: apiUrl("/api/telemetry/sentry")`，`transportOptions: { headers: authHeaders() }`，`crashReportingOn` 为真后不再重新初始化。
- 分析：用户在会话内更换服务器地址或令牌（`verifyAndSaveConnection`、`resetConnectionConfig` 只重置 store 和路由）后，崩溃报告仍发往旧地址并带旧令牌，直到刷新页面。
- 建议：连接变化时关闭并重新初始化 Sentry，或把令牌与地址延迟到发送时读取。
- 置信度：低（需要确认 Sentry transport 是否在发送时重新读取选项）

### [FE3-21] P3 · A 功能 bug · 引导页若干小问题：Zotero 令牌无法清空；数据目录读取错误被吞；IPC 拒绝未处理
- 位置：`frontend/src/Features/Onboarding/StepZotero.tsx:36-40`；`frontend/src/Features/Settings/DataDirControl.tsx:37-47`、`76-80`、`180`
- 证据：
  ```ts
  useEffect(() => { if (zoteroConfig?.bbtToken != null && bbtToken === "") setBbtToken(zoteroConfig.bbtToken); }, …);
  ```
  `DataDirControl` 在引导页不传 `onError`，初始读取失败时 `onErrorRef.current?.(…)` 什么也不做；`void handleBrowse()`、`void restartDesktopApp()` 对 IPC 拒绝没有处理。
- 分析：已保存令牌但桥接不可用时，用户把输入框清空会立即被填回。数据目录控件读取失败时返回 `null`，引导页既不显示也不记录。IPC 失败会成为未处理的 Promise 拒绝。
- 建议：令牌回填只在首次加载时做一次；`DataDirControl` 在无 `onError` 时 `console.warn`；两处 `void` 调用加 `.catch`。
- 置信度：中

### [FE3-22] P3 · C 规范违反 · `package.json` 的 React 版本范围低于 `Activity` 的最低版本
- 位置：`frontend/package.json:32-33`；`frontend/src/Pages/OnboardingPage.tsx:1,198`
- 证据：`"react": "^19.0.0"`，而引导页使用 `import { Activity } from "react"`（React 19.2 才稳定提供），锁文件当前解析为 19.2.5。
- 分析：Docker 构建使用 `--frozen-lockfile` 所以现在没问题，但有人用 `yarn upgrade` 之外的方式或在没有锁文件的环境安装，可能解析到 19.0/19.1，引导页在这些版本会直接报错。
- 建议：把 `react` 与 `react-dom` 的范围改为 `^19.2.0`。
- 置信度：中

## 已检查未发现问题的方面

- 凭证显示与回传：后端 `GET /api/settings` 返回完整配置，前端所有 `password` 输入都带 `SECRET_INPUT_PROPS`（除 FE3-14 提到的两处），没有掩码值回写覆盖真实密钥的路径。`/summary` 的 `apiKeyPreview` 不被前端使用。
- 完整对象覆盖：各分区保存都带完整的该分区对象；`Drafts.ts` 的 `SECTION_PARTS` 对 `retrieval`/`ingestion` 共享 `retrieval` 做了分段读写，保存一个分区不会清空另一个分区的字段；`Payloads.ts` 与后端 `searchBodySchema`/`ingestionBodySchema` 字段一致。编辑期间别的客户端（CLI、另一窗口）对同一分区的改动不会合并，整段会被草稿覆盖，这符合文档里「前端全权负责编辑」的约定，只是风险点。
- `SectionsAbout` 订阅清理：`useEffect` 返回的清理函数同时取消 `AbortController`、解除桥接订阅、清除复制计时器；两条分支（有无桌面更新器）都有清理，没有泄漏。桥接状态读取与订阅之间的竞态没有造成状态倒退（后到的事件覆盖先到的读取）。
- 桌面桥接形状：`DesktopUpdateState` 与 `desktop/src/updater.ts` 的 `desktopUpdateStateSchema` 字段、枚举值一一对应，`DesktopInstallResult` 与主进程返回一致，preload 暴露的四个函数与 `Platform.ts` 的可选声明匹配。
- 国际化：fc8a738f 新增的 12 个 `settings.aboutUpdate*` 键中英文一致，`Resources.test.ts` 会校验键集与插值字段一致。
- 引导流程：`Activity` 保持第 3 步表单状态，返回再进入不丢失；`hideMcpStep` 在第 4、5 步的回退与跳转一致；`enteredFreshRef` 避免第 3 步保存后被提前重定向。
- `useLocalModels` 的计时器与 `AbortController` 清理正确，失败后每 3 秒重试且重试路径不会泄漏。
- `Base.ts` 对被阻止的站点存储有处理；`ConnectionGate` 的验证先检查 `/health` 的 JSON 形状再验证令牌，不会把令牌保存到非 CiteMine 服务。
- 前端目录没有 `../../src` 相对路径、`any`、`@ts-ignore`；`Theme.ts`、`Time.ts`、`ValidationMessage.ts`、`ModelRoles.ts`、`SettingsSections.ts` 未发现问题。
