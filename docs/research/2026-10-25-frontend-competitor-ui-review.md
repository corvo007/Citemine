# 前端竞品界面复查与改版（2026-10-25）

> 目的：对照同类产品的界面，改掉前端"通用 Tailwind 原型"的观感，把设计、配色、交互统一到一套可维护的体系上。
> 方法：Chrome 扩展实地截图 7 个产品（Consensus 结果页、Perplexity 答案页、Elicit / Undermind / scite / OpenEvidence 首页、Semantic Scholar 检索页）+ 两篇引用 UX 拆解（aiuxplayground：ChatGPT vs Perplexity 来源设计）。登录墙后的 Elicit / Undermind 应用页未看到，只看公开页面。
> 范围：`frontend/src` 全部页面；不改后端。配套改动已在浏览器实测（见 §5）。

## 1. 竞品观察

| 产品 | 布局 | 配色与字体 | 引用形态 | 可借鉴 / 不借鉴 |
| --- | --- | --- | --- | --- |
| Consensus（结果页） | 左导航 + 中间对话流 + 右侧 References 面板（卡片/列表/表格三种视图、复选框批量保存） | 白底、蓝色主色、灰色 chip；小标签用等宽字体（`KEY TAKEAWAY`、`14.1M`） | 行内 `Molica 2025` 作者年份 chip（带引号图标）；"Pro · 5 steps" 可展开的检索步骤（子查询 + 结果数）；Consensus Meter（Yes/Possibly/Mixed/No）；Key Evidence 表（证据强度条 + 结论） | 借鉴：作者年份 chip、步骤可展开、右侧证据面板的卡片信息层级（标题 → 一句话结论 → 标签 → 年份·引用数·作者 → 期刊）。不借鉴：Meter（我们不做立场二分） |
| Perplexity（答案页） | 左导航 + 答案列 + 右上"来源"折叠卡（favicon + 域名 + 标题 + 摘录） | 米白底（#FCFCF9 一类）、青绿主色、Grotesk 字体；顶部 答案/链接/图片 三个 tab | 句末域名 chip（`cancer +1`），hover 弹窗；"已完成 1 秒"状态行；底部追问输入框 | 借鉴：纸色底、句末 chip、状态行；不借鉴：域名 chip（学术场景作者年份更有信息量） |
| Elicit（首页） | 单列落地页，居中大标题 + 搜索框 | 暖白底 + 深青主色 + 衬线大标题，编辑感强 | — | 借鉴：衬线标题 + 暖白底的"文献阅读"气质 |
| Undermind（首页） | 单列，粗无衬线标题 + 衬线正文 | 白底、蓝色 CTA | — | 借鉴：标题/正文字体对比 |
| scite（首页） | 居中搜索框 + "Reads across 325M+ full-text" 说明 pill | 白底、蓝色 | — | 借鉴：搜索框下方一行说明当前检索范围 |
| OpenEvidence（首页） | 居中问题框 + 三个建议 chip（Treatment / Side Effects / Guidelines） | 白底、橙色 CTA、衬线 logo | 答案内行内引用，参考文献列表在答案下方 | 借鉴：示例问题 chip 用领域语言 |
| Semantic Scholar（检索页） | 经典列表：标题、作者 pill、TLDR、Save/Cite | 白底、蓝色链接 | — | 对照组：纯列表，没有证据层 |

两篇 UX 拆解的结论：研究型产品应同时提供"行内 chip（扫读）→ 弹窗/面板（核对）→ 完整来源列表（审计）"三层；chip 放在句末比脚注列表更不打断阅读；来源质量关键的产品要有"来源错了"这类针对来源的反馈入口。

## 2. 改版前的问题

- 配色是裸 Tailwind `slate/blue/violet` 字面量，散落在 40 多个文件里；没有主题层，无法做深色模式；DR 页用紫色（用户此前明确表示不喜欢紫色、偏好浅色基调）。
- 没有品牌：侧栏无 logo / 名称；论文库页顶部显示裸 `lib-xxxx` id；统计条标签是英文大写缩写。
- 快搜：引用 chip 只显示序号；答案没有标题和元信息；完成后没有复制 / 重跑 / 转 DR 的动作；证据面板无筛选；输入框单行、Enter 在中文输入法合成期间会误提交；没有快捷键。
- DR：空状态顶部挂着一排全 0 的指标；报告没有目录；问题框单行截断。
- 中文界面里大量英文残留（Cancel / Search / Open / Timeline / Report / Chunks …）。
- `tsc -b` 已被两处后端类型变更打断（`dr_checkpoint`、`zoteroServerId`）。

## 3. 设计决策

1. **语义化设计令牌**（`frontend/src/index.css`）：`paper / surface / surface-2 / surface-3 / line / line-strong / ink / ink-2 / muted / faint / accent(-hover/-soft/-ink) / ok / warn / danger / struct` 各带 soft 色；用 Tailwind v4 `@theme inline` 注册为 `bg-surface`、`text-ink` 一类工具类。浅色为暖白纸色（#F7F6F3 / #FFFFFF），主色为钴蓝 #2459D9；深色用 `.dark` 类覆盖同一组变量。全项目 grep 后不再有裸 `slate/blue/violet/teal/sky/amber/emerald/red` 类名（demo 数据与测试除外）。
2. **浅色 / 深色 / 跟随系统**（`frontend/src/lib/theme.ts`）：偏好存 `localStorage` `citemine.theme`，首帧前应用，侧栏底部循环切换。
3. **字体**：界面无衬线（Inter / 系统 / 苹方），长文标题衬线（Iowan Old Style / Source Serif / Charter / 宋体回退），数据标签等宽。只用系统字体，离线可用。
4. **引用 chip 显示作者年份**（`lib/paperLabel.ts`）："Molica 2025"，作者未知时回退 `#rank`；hover 高亮右侧证据卡，点击滚动定位，"查看原文"开抽屉。姓的提取：`Lastname, First` 取逗号前、CJK 整名、否则取末词。
5. **快搜页**：输入框自动增高（最多约 6 行），Enter 提交、Shift+Enter 换行、IME 合成期间不提交，⌘K 全局聚焦；模式切换为分段控件并带一句说明 + 当前库规模；运行时步骤条 + 本页计时 + 运行日志；答案带衬线标题、模式/证据数/篇数/用时元信息；完成后"复制答案（带参考文献）/ 重新检索 / 转 Deep Research"；证据面板可按 全部 / 全文 / 表格·图 筛选；表格块预览把 `|` 折成 `·`；空回答时明确说明并提供重试。
6. **DR 页**：指标只在有运行时显示为统计块；问题框同快搜；报告完成后自动切到报告 tab；报告右侧目录（标题 id 由 `lib/outline.ts` 与 Markdown 组件共用同一 slug）；时间线改为带颜色圆点的事件流，紫色全部换掉。
7. **论文库**：库名代替 id，统计标签本地化，行内"作者 et al. (年)"，空状态带上传按钮，窄屏下左栏折叠为顶部搜索 + 上传按钮。
8. **设置**：导航分组（模型 / 检索与入库 / 系统），保存结果改为右下角 4 秒自动消失的提示，表单控件统一高度与焦点样式，浏览器连接器卡片本地化。
9. **侧栏**：品牌行、库切换下拉（超过 6 个库时出现筛选框，DR 每跑一次建一个库导致列表有 50 个），最近查询运行中标记，主内容区在大屏上作为带边框的"面板"。
10. **中文文案**补齐：`common / shell / search / dr / papers` 里的英文残留全部翻译。
11. **工具栏按钮的样式，控件一律无衬线**（11-02 两轮。第一轮用户：「按钮和文字要分开，这样我还以为只有加入库是按钮」「字体不协调」「UI 好丑」；第一轮改成工具栏一律带框后，第二轮用户：「好丑」「图 1 没对齐、图 2 诡异、图 3 乱七八糟」）：
    - 一律带框是错的：选择条在窄栏里变成两行六个框，证据栏两个大框按钮把筛选挤到第二行。现规则按角色分：
      - 纯文字（「已选 N 篇」）不做成控件。
      - 文字旁的轻操作（全选、清除）用 `link`：强调色文字，与卡片上「查看原文」一致，靠颜色区别于文字，不加框。
      - 对选中内容的操作（加入库、导出）带框（`secondary`）。
      - 回答下方、报告标题旁的操作用 `ghost`。
      - 证据栏在回答旁边时（窄栏）只放图标（选择论文、导出参考文献 ▾，悬停显示名称），标题、条数、筛选、操作保持一行；只列证据模式（宽）用带框的文字按钮。
    - 选择条在窄栏（容器查询，< 30rem）排两行：第一行是已选数、全选、清除，「完成」在右上角；第二行是加入库、导出。宽处排一行。
    - `buttonClass` 不带 display：`<button>` 用 inline-flex，「导出参考文献 ▾」的 `<summary>` 用块级 flex。第一轮让 summary 变成了 inline-flex，在 24px 报告标题里它落在标题的文字行上，比旁边的「选择论文」低 2px（实测），这就是「没对齐」。带操作的 h2 改为 flex 行，操作在标题行内垂直居中（实测与标题文字中线相差 0.5px），不再落在基线附近。
    - `Button` / `IconButton` 自带 `font-sans`。根因：报告标题的衬线字体栈里，Iowan Old Style 没有中文字形，中文回落到宋体；报告「References」标题旁的「选择论文」继承了这个字体，与旁边的苹方按钮不一致。
    - 条数用无衬线等宽数字，不用等宽字体。导出位置不变（10-26 用户确认：快搜放证据面板标题栏，见 `docs/plans/2026-10-26-answer-copy-and-export.md` §3.4）。
12. **手机（经 Tailscale 打开开发服务器）**（11-02，用户在 iPhone 上：「证据栏可以折叠」「进度条更紧凑」「表头重新设计」「第一张图下面无界，很难看」「还有 api 错误，但是加载得了数据」）：
    - **证据栏折叠**：手机上证据栏叠在回答下方，展开时高 45dvh，标题行最右是折叠按钮（双箭头，与导出菜单的 ▾ 区分）。折叠后只剩标题行，回答占满屏幕。手机默认折叠（用户 11-02 确认：展开时回答只露出标题），宽屏默认展开；读者点过折叠或展开后，按本浏览器记住的选择（`citemine.evidenceFolded`，"1" 折叠、"0" 展开）。在回答里点引用会自动展开并停在那一条。桌面不显示折叠按钮。
    - 折叠的坑：Virtuoso 在隐藏（display:none）的容器里挂载，显示后一直空白。所以展开时用 `key` 重新挂载列表；由点引用触发的展开用 `initialTopMostItemIndex` 直接从那条开始，挂载后再滚动来不及。
    - **进度条**：步骤从药丸标签改成文字（颜色和 ✓ / 转圈表示状态，› 分隔）。「运行日志 n」移到同一行右端，可点开收起；手机上只显示图标和条数。桌面也变成一行。
    - **追问框**（用户 11-02：「追问能不能先折叠成一个药丸，点击展开」）：手机上先显示为右下角的「↳ 追问」药丸。药丸悬浮在正文右下角，不占一行（用户 11-02 纠正：「应该是悬浮的、半透明的，不要这样整条遮住」）：它挂在一个零高度的锚点上，背景 80% 不透明并带背景模糊。DR 页底栏在只剩药丸时（`has-[[data-follow-up-pill]]`）去掉边框和上下内边距。回答和报告的滚动区在手机上底部多留 4rem，最后一行能滚到药丸上方。点开后展开成输入框并聚焦，弹出键盘；用 `flushSync` 先渲染再聚焦，因为 iOS 只为点击本身触发的聚焦弹出键盘。有草稿、引用或追问进行中时保持展开；输入框聚焦期间也保持展开，删空文字时不会突然收起。焦点离开且为空时收回药丸。快搜和 DR 共用同一组件；桌面始终显示输入框。
    - **表头**：`Button` / `CitationExportMenu` 加 `compact`，手机（< 640px）上只显示图标，文字留给读屏和悬停提示，带框按钮在手机上去掉框。用在问题栏（导出 Word、新搜索、取消；「展开」只留箭头）和只列证据的证据栏（导出、重新搜索、转 DR）。手机上的工具栏分隔线隐藏。
    - **底部无界 / 灰条**：iOS 26 Safari 不再看 theme-color，按页面边缘处 fixed 元素的 background-color 给顶栏和底栏着色。侧栏菜单、抽屉、对话框的遮罩用 `bg-black/30` 时，栏变灰；因为页面本身不滚动，关掉遮罩后栏仍然是灰的。抽屉打开时，白色抽屉夹在灰条之间，底部像被截断。现在遮罩改用 `.scrim`（用渐变画暗色，background-color 透明），栏保持页面底色（参考 benfrain.com 对 iOS 26 着色的实测）。这一条只能在真机上确认。
    - **API 错误「Origin is not allowed」**：手机从 `100.x:5173` 或 `*.ts.net:5173` 打开时，POST 带页面自己的 Origin，经 Vite 代理到守护进程后，被 `localServerSecurity` 拒绝；GET 不带 Origin，所以数据能加载。现在 Vite 代理在 Origin 与请求所用的 Host 相同（即这个开发服务器自己的页面）时，把 Origin 改成守护进程的本地地址，其他来源原样转发、仍被拒绝。不靠 `CITEMINE_ALLOWED_HOSTS`：那个环境变量守护进程每次重启都可能丢。
    - **WebKit 不重算样式**（排查折叠时发现）：Tailwind 4 开发服务器输出的 CSS 把 @media 嵌在类规则里（`.max-md\:x { @media … }`）。WebKit 在这种类被后加上时不重算样式（最小复现：加类后高度仍是 18px，应为 200px；扁平写法正常）。构建产物已被 Lightning CSS 展平，不受影响；手机走的是开发服务器。现在开发服务器也用 Lightning CSS 展平（`css.transformer: "lightningcss"`，目标 Safari 16.4，与 Tailwind 构建一致），`lightningcss` 1.32.0 显式列入 devDependencies（与 Tailwind 锁定的版本相同，yarn.lock 不变）。

## 4. 实现清单

- 新文件：`components/ui.tsx`（Button / IconButton / Badge / Segmented / EmptyState / Kbd / StatTile / PanelHeading）、`components/Brand.tsx`、`lib/theme.ts`、`lib/paperLabel.ts`、`lib/outline.ts`、`features/search/export.ts`。
- 重写：`index.css`、`Layout.tsx`、`SearchPage.tsx`、`search/components.tsx`、`DrPage.tsx`、`dr/timeline.tsx`、`papers/list.tsx`、`papers/shared.tsx`、`settings/fields.tsx`、`settings/BrowserConnectorCard.tsx`；`PapersPage.tsx` / `SettingsPage.tsx` / `OnboardingPage.tsx` 只换 JSX 与样式，数据流不动。
- 修复：`eventRegistry.ts` 补 `dr_checkpoint: []`（后端回放已过滤的持久化事件）；两处测试夹具补 `zoteroServerId`；`DrPage.test.tsx` 的 tab 正则改为 `/报告|Report/`。
- 所有页面文件 < 600 行；`tsc -b`、`vitest`（44 个）、根 `eslint frontend/src` 全部通过。

## 5. 浏览器实测（Chrome 扩展，1440×900）

- 五个页面浅色 / 深色截图核对；侧栏折叠、库筛选（输入"硼中子"过滤出 3 个库并切换）。
- BNCT Research Map（356 篇）本库快搜两次：步骤条、计时、运行日志、96 → 92 条证据的初排替换、作者年份标签（Tsujino 2023 / Yadav 2026）均正常；回答阶段两次都在约 100 s 后空返回（见 §6）。
- 25 天前的历史快搜（35 条证据）：衬线标题、元信息（本库 · 35 段证据 · 25 篇论文 · 28s，用时来自后端持久化 `duration`）、章节标题、`Xu 2025` chip hover 高亮 / 点击定位到第 25 张卡、抽屉内元数据 chip（Q1 · 第 19 页 · 重排分 · html_api · DOI）。
- DR 历史（165 篇库，516 条事件）：统计块 22:59 / $0.29 / 12 agents / 6.18M tokens，完成徽标，报告自动展开并带 12 项目录，时间线事件流颜色正确；问题框自动增高到 3 行。
- 论文库 165 篇列表与详情面板；设置页分组导航。
- 未能验证：扩展的窗口 resize 对这个 Chrome 窗口不生效（`innerWidth` 始终 1394），窄屏布局用 iframe 嵌入方式核对。

## 5.1 第二轮逐项点击（10-25 下午）

每个页面的每个控件都点了一遍并截图（快搜：模式切换、示例问题、多行输入、运行中取消、证据筛选、卡片动作、引用 chip、抽屉、复制、转 DR；DR 回放：详情展开、目录跳转；论文库：筛选、排序、详情四个 tab、翻页；设置：10 个分区、测试、健康检查；侧栏折叠、英文界面、深色模式）。发现并修掉的：

- 流式与取消后的答案里是裸 `[E7]` 标签：后端只在流结束后把短标签换成 `ctx-` id。`[E<n>]` 的 n 就是证据 rank（`EvidenceBuilder` 用 `index + 1`），前端改为按 rank 解析，流式期间和取消后的部分回答都能渲染 chip。
- ⌘K 从历史查询回到新草稿时旧问题还留在框里：改为聚焦并全选，直接输入即替换。
- 模型写的 H1 和页面的问题标题重复：答案渲染前去掉开头的 H1；问题标题保留换行。
- 证据卡头部徽章被挤成 "Q.."：徽章 `shrink-0`，论文标签和章节让位。
- DR 回放页切到时间线会弹出假的「1 条新更新」：只在活动运行且事件数真正增加时计数。
- 论文详情「参考文献 / 相似」失败只显示 "Internal server error"：改为错误 + 说明（数据来自 Semantic Scholar 等外部源）+ 重试按钮，加载态有转圈。
- 取消运行时已生成的部分回答没有标识：顶部加「已取消，下面是中断前生成的部分回答」。

确认正常的：取消请求到达后端（`POST /cancel` 204，状态 `cancelled`）、转 DR 带入多行问题、目录跳转、库筛选、健康检查结果列表、英文界面无溢出、深色模式各页。未改的：模型自己写的 "References" 段落是一串 chip（模板未要求它写，留给 prompt 侧）；详情面板打开后列表列被压窄（1394 px 下可接受）。

## 5.2 运行后的问题栏（10-25 晚，用户决定）

用户反馈三点：快搜跑完后整个输入框（问题 + 模式 + 库选择 + 搜索按钮）一直占着顶部，不像 DR 那样折叠；DR 折叠后的问题行看不出能点开；点开后又出现可编辑的输入框和「开始」。**决定：一次运行的页面只显示这次运行的问题，不再提供编辑；新问题统一从空白页开始（快搜「新搜索」→ `/search`，DR「新研究」→ `/dr`）。**

- 共用组件 `components/RunHeader.tsx`：折叠时一行显示问题和带边框的「⌄ 展开」标签，整行悬停有底色；展开后显示只读的问题全文（最多约 8 行，超出在框内滚动）、该页的运行详情和操作，右上角「⌃ 收起」。问题文字至少占这一行的 35%，摘要过长（快搜的库名可能是整条 DR 问题）时截断摘要，不挤掉问题。
- 快搜：摘要显示「模式 · 检索范围」，展开后是模式 / 检索范围 / 入库目标 / 用时四格；运行中只有「取消」，结束后是「新搜索」。输入框只在空白页出现，搬到 `pages/search/composer.tsx`（SearchPage 597 → 576 行）。答案上方的衬线问题标题保留（§3 第 5 条）。
- DR：去掉「展开后显示输入框」那一支和 `composerOpen` 状态；运行中的「取消」也移进问题栏。
- 「是否显示运行」两页统一为「路由里有 id，或 store 里已有运行」：回放加载时不再先闪一下空输入框或示例问题；快搜在第一条 status 之前就失败（`done` 而 `statusStep` 仍是 idle）的错误以前被藏起来，现在会显示。
- 回放恢复检索范围：`GET /api/queries/:id` 本来就返回 `libraryId` / `libraryScope`，前端类型漏了这两个字段；现在问题栏和「重新检索」都用这次运行的范围。空白页把范围重置为「全部论文」，入库目标沿用偏好。
- 空白页清空上一次的问题（快搜照 DR 的做法）；⌘K 从运行页回到空白页时，输入框可能在快捷键事件之后才挂载，聚焦会等它挂上。§5.1 里「聚焦并全选」那条由此被取代。
- 顺带修掉当时分支上 `tsc` 的 10 个报错：`Markdown.tsx` 的 `references` 通过中间变量判空、TS 收窄不了；设置页 `Field` 不接受 `autoComplete` / `data-1p-ignore` 等原生属性，运行时也把它们丢了，8 个密钥框实际没有挡住密码管理器自动填充，现在原样转发（浏览器核对 8/8 带上属性）。

## 5.3 设置页：覆盖与分类核对（10-25 晚）

把 `storedSettingsSchema`（含 `deepResearchConfigSchema`）每个字段对照设置页逐项核对，并查每个字段在后端被谁读取。

- **缺控件的两项**：`onlineSearch.s2Recommendations`（`Library/Operations.ts` 用它决定是否从高被引结果扩展候选）和模型条目的 `baseModel`（DR 循环用它查上下文窗口与价格）。前者还不在 `/settings/search` 的请求体 schema 里，Zod 会剥掉，所以 CLI `settings set onlineSearch s2Recommendations true` 显示成功却不生效。两项都已加上（模型行多一列「能力匹配名」，留空按 Model 查）。deprecated 的 `html_scraper.capsolverApiKey` / `browserFallback` 不展示（已忽略的旧字段）。
- **放错位置的四项**（原来都在「本地召回」）：联系邮箱（Crossref / OpenAlex 礼貌池）与期刊分区（在线检索给候选查 IF 分档）→ 在线检索；入库正文词数门槛（在线全文、连接器、PDF 入库、重提取共用）与跳过图片（OCR 不出图、不做图片向量）→ OCR 改名「入库与提取」。Deep Research 的轮数 / 步数 / 并行上限是研究任务预算，单独成「研究」组。
- 保存接口按分节走（API 原则"先画 UI 再定端点"）：`/settings/search` 多收联系邮箱、期刊分区、S2 推荐；`/settings/retrieval` 只收召回权重并合并；`/settings/ocr` 改为 `/settings/ingestion`（OCR + 门槛 + 跳过图片）。存储结构不变（门槛和跳过图片仍存在 `retrieval` 下），CLI 分节随接口改（`ocr` → `ingestion`，`contactEmail` 走 search）。浏览器里三节各保存一次，存储值前后一致。

## 5.4 DR 时间线：显示不完整与按 agent 分组（10-26，用户提出）

用户：时间线显示不完整，建议按 agent 分组。用 10-24 BNCT 完整运行（`dr-test-1792806326416`，2,670 条事件，13 个研究员每批 5 个并行）查原因：

- **工具参数在源头被截断**：`Tools.ts` 发 `dr_agent_tool` 时 `detail: call.arguments.slice(0, 200)`，入库的就是半截 JSON，展开详情只能看到断在字符串中间的参数。改为原样保存（单次运行约 1,000 条，多数在 1 KB 内）。
- **智能体自己的叙述与思考被并行 agent 拼接**：一次运行只有一个事件发射器，`dr_agent_text` / `dr_agent_thinking` 的缓冲按事件类型合并，并行研究员的流式片段被拼成一行、且不带 `agentId`（实测 seq 163 的"思考"是几个研究员的句子交错），前端因此整类不显示。改为按 agent 分缓冲、行内保留 `agentId`；`AgentLoop` 在每次 LLM 调用结束时（工具执行前）只写入本 agent 的缓冲，回放时叙述排在它引出的工具调用之前，与实时流一致；原来六处 flush 因此不再有内容可写，已删除。`scripts/resume-dr.ts` 按 `agentId` 收集研究员叙述、并假定叙述在工具调用之前，以前因缺 `agentId` 读不到入库行，现在可以读到。
- **平铺列表**：约 2,160 行（其中约 1,000 行是每次工具调用派生的重复 `dr_agent_status`），并行研究员交错，标题单行截断。

前端改为阶段 → agent → 步骤三层（`pages/dr/timeline-model.ts` 纯函数分组，`agent-card.tsx`、`timeline.tsx` 渲染）：阶段分隔取自 `dr_progress` 的阶段；每次 agent 运行一张卡（同一 agent 完成后再有工作即新卡，所以两轮评估者、两次修订各自成卡；写作 agent 由 `dr_writing_section.sectionIndex` 对应 `writer-section-n`，节草稿挂在卡内），卡头是角色、id、状态、步数 / 用时 / 成本 / 入库篇数、完整子问题或节标题、按次数排序的工具计数；运行中的卡收起时显示最近一步。展开后按顺序列出叙述（长文折叠）、思考（折叠）、工具调用（查询 / 读取的论文与块范围 / 候选数，完整参数可展开；入库进度并入同一行）、计划与逐项完成（`finding` 或 `keyFindings` 直接列出，完整输出用 `DatabaseRecordView`）。`manage_todo` 调用由 `dr_todo_update` 表达，不重复列出；`dr_agent_status`、`dr_role_handoff`、`dr_review_start` / `dr_revision_start` 与阶段分隔重复，不列出；修订后定稿的各节即报告本身，不列出。其余运行级事件（拆解、计划确认、评估、大纲、审稿意见、修订处理、参考文献冻结、证据审计、中断）是带摘要的里程碑，展开看完整字段。

- 旧运行的叙述无法归属（混合了并行 agent），不猜测归属，只在时间线顶部说明条数（该运行 392 段）。
- 同一运行：2,666 条事件 → 54 个块（29 张 agent 卡），整段回放归约 39 ms、分组 0.8 ms。
- 演示模式改为发与后端相同形状的事件（开始 / 工具 / 无 seq 的实时叙述 / 完成）；原来只发 `dr_agent_status`，分组后会是空的。演示模式只在后端未配置时生效（`App.tsx` 检测到已配置即清除）。
- 验证：发射器在临时库上实测（两个并行 agent 的片段各自成行、带 id，叙述 seq 在工具调用之前）；store 与分组各加测试；浏览器回放上述运行、并在页面里注入实时片段核对运行中卡片。**未做**：重启后端后的真实 DR 运行（见 §7）。

## 6. 顺带发现的非前端问题

- **快搜回答模型空返回（已查明根因，2026-10-25）**：用该查询的 90 条真实证据块 + 真实 system prompt 直接重放 DeepSeek API（`deepseek-flash`，`max_tokens: 16384`，`temperature: 1`，thinking 走提供方默认=开启）：推理从 1.9 s 开始持续输出，第一个正文 token 在 86.9 s 才出现，90.5 s 以 `finish_reason: "length"` 结束，`completion_tokens` 恰好 16,384，其中 `reasoning_tokens` 15,555——**思考占满了 max_tokens 预算**；production 两次运行正文为 0 字就是同一现象的更坏一侧（temperature 1 下推理更长）。对照：同一请求 `thinking: {type: "disabled"}` 12.7 s 完成，1,916 个 token，`finish_reason: "stop"`，正文 5,579 字符。两处代码缺口让它静默：`Providers/LLM/OpenAI.ts` 的 `stream()` 只透传 `delta.content`、不看 `finish_reason`；`QueryExecutor` 回答阶段接受空字符串并标记 `done`，没有 warn 日志。**已修（10-25）**：(a) 思考按角色默认——`resolveAllRoles` 给快搜三角色填 `thinkingDefault: "disabled"`、DR 四角色填 `"enabled"`，设置页模型行新增「思考」开关，三态：开启 / 关闭（对 OpenAI 兼容端点直接发送 `thinking: {type}`，DeepSeek、SiliconFlow 实测接受，不按主机白名单）/ 不配置（不发参数、随模型默认）；没选过的条目按角色默认，界面显示为「开启/关闭（默认）」；(b) 空流报错——三个适配器的 `stream` / `streamHistory` 回传 `finish_reason`，回答阶段正文为空时抛 `ProviderError`（含 finish_reason / max_tokens / output_tokens）并记 warn，`length` 截断也记 warn。对照数据：同一请求 65536 预算下 47 s 完整；`reasoning_effort: low` 63 s；思考关闭 13 s。
- 原始观察：`llmRoleAssignments.answer = deepseek_flash`（DeepSeek 直连 `deepseek-flash`），两次本库检索都在 "Generating answer" 约 100 s 后以空答案结束，日志没有 warn/error；3 天前同库的一条快搜也是空答案。证据阶段正常。需要查 `QueryExecutor` 的回答调用是否把 `reasoning_content` 当成了内容、或 DeepSeek 直连的 flash 模型在该账号下返回空；前端已把这种结束状态改为"本次检索没有生成回答 + 重试"。
- 旧入库论文作者缺失（`作者未知`）、作者字段只有首字母（`ZP 2022`、`W 2026`）——是元数据质量问题，chip 会退回序号。
- DR 每次运行新建一个 `DR: …` 库，库列表已有 50 个，大多同名；前端加了筛选框兜底，根因在产品层（是否复用课题库）。

## 7. 未做 / 下一步

- DR 时间线（§5.4）：重新构建并重启 `dist/citemine.js` 后，下一次真实 DR 运行核对每张卡里有该 agent 的叙述与思考、工具参数完整，刷新回放与实时一致。
- 阅读页（PDF viewer + HTML）2026-10-27 放弃（文献阅读器已经很多）；追问聊天仍未开始（CLAUDE.md 已列）。
- 引用 chip hover 浮卡预览（Consensus / Perplexity 都有）；目录当前节高亮（scroll spy）；"来源有误"反馈入口随课题反馈学习一起做。
- `Layout.tsx` / `search/components.tsx` / `Markdown.tsx` 导出了非组件常量，Vite Fast Refresh 会整页刷新（开发体验问题，不影响产品）。
- 真实窗口宽度 < 1024 的布局只经 iframe 核对，未在真实窗口尺寸下跑过。
