# YouTube 宣传片设计文档

> 日期：2026-12-05
> 状态：英文版已定稿（`video/src/Promo/`，81.4 秒，11 镜「一句一镜」防晕有声版 + 窗外底边单行硬字幕 + `out/promo.en.srt`），用户审看通过；剩余 YouTube 缩略图/简介、README 衍生短片与中文 B 站版
> 调研类型：方向型（已知目标，寻找可行做法）
> 前置：11-28 会话的五个维度调研（同类宣传片、产品动效做法、平台规格、AI 素材边界、声音），本次复核后沿用；本次新增镜头级拆片与配乐取材两个维度

## 1. 问题定义

为 CiteMine 制作一支发布在 YouTube 上的英文宣传片，目标是让药学与生物医学研究者看完就想下载。用户 12-05 的要求是「质感好、抓人眼球、想让人马上下载」，并要求参考拆解别人的视频，边做边看边改。成功标准：画面全部来自真实界面与真实运行，前 6 秒内出现问题与产品，核心卖点（点引用看原文段落与页码）在 30 秒内完整演示，结尾给出下载入口；时长 60 至 90 秒，静音观看时仅靠画面文字也能看懂。

## 2. 调研结论

### 2.1 决策背景

- **硬约束**：演示画面须基于真实界面与真实结果，后期标注不得虚构功能（`video/CLAUDE.md`）；配色对齐前端浅色令牌；Mixkit 音乐不得进入公开仓库；本机磁盘仅剩约 2 GB 可用，录屏原始帧须随用随删。
- **沿用的用户决定**（11-28）：受众两边都要、中文先做；用户本人不出镜、不配音；只放录屏或截图不吸引人，要做产品动效。
- **本次的取舍**：用户 12-05 点名 YouTube，因此先做英文版；中文 B 站版沿用同一套场景，换文案与真实中文运行即可（见 §5）。这一点由代理按用户的平台指定推断，待用户确认。
- **被推翻的假设**：11-28 设想的「AI 剧情开头」与「在 Remotion 里重画界面」。前者被国内 AI 标识规定与 NIQ、Getty 的受众研究反驳，后者被代码核对发现已悄悄偏离真实界面（悬停卡少画了年份与分区徽章）。本次改为直接录制真实应用。
- **剩余不确定**：配乐的 Content ID 状态（Mixkit 未声明）；YouTube 观众对无旁白版本的接受度没有数据。

### 2.2 证据台账

| 论断 | 来源与类型 | 访问日期 | 实际支持 | 反证 | 适用性 | 来源质量 | 复核时机 |
|---|---|---|---|---|---|---|---|
| 顶级发布片 37 至 64 秒，平均镜头 2.4 至 4.6 秒，以真实界面为主、不出真人 | 8 支官方片 YouTube 分镜图逐秒查看（Linear、Raycast、Arc、Cursor 2.0、Perplexity、Elicit、NotebookLM、Notion 3.0）；Cutsheet、Launchscene 逐镜拆解 | 12-05 | 自看与第三方逐镜数据一致 | OpenAI、Gemini 的讲解片用真人，时长 2 分钟 | 英文 YouTube 版直接适用 | 中 | 下一批发布片 |
| 发布片约 80% 的转场为硬切，至多一种标志性连续运镜 | Cutsheet 53 支片 1,432 个转场统计 | 12-05 | 硬切 79%，溶解 6%，模糊 4% | 无 | 剪辑语法 | 中 | 无 |
| Elicit 已用「悬停引用 → 右栏高亮原文」演示同类卖点，且示例同为药学问题 | Elicit Research Agent 片 0:13 至 0:18 帧 | 12-05 | 自看 | 无 | 差异化须落在页码、正文与摘要的对比、表格、跨源 | 中 | Elicit 出新片时 |
| 科研工具官方短片播放量远低于第三方教程 | YouTube 元数据（Elicit 官方 4.5K，对比第三方教程 11.8 万） | 12-05 | 自看 | 发布时间与投放不同 | 宣传片之外还需教程与测评 | 中 | 发布后看后台数据 |
| Playwright `recordVideo` 码率写死约 1 Mbps，不适合界面文字 | Playwright issue #31424、#17217 | 11-28 | issue 引源码 | 无 | 录屏改用 CDP screencast | 高 | Playwright 新版本 |
| CDP screencast 在上下文级 `deviceScaleFactor` 下仍出 1x 帧，浏览器级 `--force-device-scale-factor=2` 才出 2x 帧 | 本机实测（1272×716 对比 2560×1600） | 12-05 | 直接测量 | 无 | 录制脚本 | 高 | Edge 或 Chromium 升级 |
| 「New Bass 01」126 BPM，主鼓点在 22.91 s，第二次抬升在 53.39 s，83.85 s 进入尾声 | 解码后能量曲线与起音检测（配乐子代理） | 12-05 | 直接测量 | 节拍线为 4/4 假设 | 剪辑节拍网格 | 中 | 换曲时 |
| Mixkit 授权允许 YouTube 使用，但禁止二次分发原文件 | Mixkit License 与 User Terms 原文 | 12-05 | 原文 | 未声明 Content ID 状态 | 音乐不进仓库 | 中 | 条款更新 |
| 片中引用的 Schade 2024 摘要 150 词，不含「1806」与「15%」，两数字在正文第 1 页 | 本机 `works.abstract` 与证据 [3] 段落 | 12-05 | 直接核对 | 无 | 开场与核验镜头的说法 | 高 | 无 |

### 2.3 拆片维度

**推荐**：沿用 Cursor、Elicit、Linear 的语法，即真实界面加机位推拉、短句文字卡、每张卡一个强调词；节奏约 3 秒一镜，流式生成类镜头可延长到 6 至 8 秒，但每秒都要有新内容出现。[来源质量：中]

**反向检查**：搜索「unreadable wide shots」「dead holds」后，拆片中最弱的镜头都是整窗缩小导致字看不清（Raycast 6 至 8 秒，Cursor 45 至 51 秒）和超过 4 秒画面无变化（Linear 30 至 35 秒）。对策是所有界面镜头都推近到正文至少约 4% 画高，长镜头内必须有流式内容或运镜。

### 2.4 动效与录制维度

**推荐**：用无头 Edge 驱动真实应用，经 CDP screencast 采 2x 帧，按时间戳重建为 30 fps H.264；鼠标轨迹单独记录，由 Remotion 绘制；录制时测量关键文字的页面坐标，使后期划线精确落在真实文字上。Remotion 中只做运镜、变速与标注。[来源质量：高，直接实测]

**反向检查**：screencast 只在页面重绘时出帧，动画结束帧可能丢失。对策是页面角落放一个每帧切换的 1 像素点保持出帧。录制结果抽帧核对，无丢帧。

### 2.5 声音维度

**推荐**：无旁白，只用大字屏幕文字、授权配乐与 CC0 界面音效（11-28 结论沿用）。配乐选「New Bass 01」（Mixkit 免费授权，91.5 秒自然结束，开头安静，有明确鼓点进入）；音效来自 Kenney（CC0）与 Freesound CC0。[来源质量：中]

**反向检查**：incompetech 的 Deep Haze 已预注册 Content ID，上传必被认领，因此弃用；Pixabay 拒绝脚本访问，无法核对盾牌标记，因此未选。

## 3. 设计讨论

### 3.1 开场钩子：用摘要里缺失的数字

拆片得出三类有效钩子：微距输入问题后直接出结果（Linear、Notion）、一张短句卡加强调词（Perplexity、Elicit）、一个真实数字（Arc、Cursor）。CiteMine 的 README 已核对过一个可以直接上屏的反差：Schade 2024 的摘要里没有「1806 个 PROTAC 中仅 15% 的大鼠口服 F ≥ 25%」，这句话在正文第 1 页。开场因此采用「The number you need is rarely in the abstract.」，并把这篇论文摘要的原句与被划掉的两个数字放在同一屏。这个钩子和后面的核验镜头讲的是同一篇论文的同一句话，观众在第 30 秒会看到答案，属于开放式悬念。

### 3.2 差异化：页码、正文与摘要对比、表格、跨源

Elicit 已演示悬停引用看原文，单靠这一点不够。录屏里的真实来源面板恰好先显示摘要、再显示被引段落，于是核验镜头依次打出「The abstract doesn't have the number.」与「The body text does. Page 1.」，让真实界面本身完成对比，后期只加黄色划线、数字标记和页码徽章上的圆环。之后接表格镜头（同一回答的证据 [1]，Table 5，保留表头），再用 24 个来源的点名镜头讲跨源，最后用深度研究的真实延时收尾。

### 3.3 片中数字的边界

文案只使用本次真实运行可核对的数字：53 段证据、33 篇论文、31 秒、第 1 页、24 个来源。README 中的 0.970 单元格 F1 原本拟放在表格镜头，但该表格来自出版社 HTML 而非本地 PDF 解析，放在这里会误导，因此删去。深度研究镜头不写时长，因为这次英文运行用了约 3 小时 50 分钟（GLM-5.3、两轮研究），与 README 的约 45 分钟不一致。这次运行在修订阶段因第 3 节引用格式不合规整份作废，从检查点续跑后在同一步再次失败，没有产出报告（记为 `docs/plans/2026-10-24-dr-fix-tracker.md` W-29）；延时画面截止到失败前的最后一张，没有出现错误提示。标语沿用官网与 README 已定的「Trace every sentence to its source.」，未采用 11-28 样片中可能说过头的「每个数字都能点回原文」。

### 3.4 被否决的做法

- **AI 剧情开头、AI 空镜**：国内发布须标识 AI 内容，B 站会在画面左下角打标签，正好压在主打可信的演示旁边；NIQ 与 Getty 的研究显示 AI 人物会降低品牌好感（11-28 调研）。
- **在 Remotion 里手写重建界面**：会悄悄偏离真实界面，界面一改就要手工同步。
- **在 Remotion 里渲染前端真实组件**：能做到忠实，但悬停卡用了定时器和 portal，需要改前端约 40 行，并模拟两处接口。直接录制真实应用同样忠实，且不改产品代码，因此本次不采用。
- **Playwright `recordVideo`**：码率不足。

## 4. 设计

### 4.1 结构（82.1 秒，30 fps，126 BPM 节拍网格）

| 时间 | 场景 | 画面 | 文字 |
|---|---|---|---|
| 0.0–5.7 s | Hook | 文字卡与 Schade 2024 摘要原句，两个数字被划掉 | The number you need is rarely in the abstract. |
| 5.7–22.9 s | Ask | 真实录屏：输入问题 → 规划 → 证据流入（第 15.2 s 鼓点进入）→ 回答流式生成 | It searches full text, passage by passage. / 53 passages from 33 papers · 31 s |
| 22.9–38.1 s | Verify | 真实录屏：悬停 [3] → 预览卡 → 证据卡 → 来源面板（摘要在上，段落在下）→ 推近被引句 | Click any citation. / The abstract doesn't have the number. / The body text does. Page 1. |
| 38.1–45.7 s | Tables | 与上一镜同一条录屏继续：关闭段落面板、证据列表回到顶部、打开证据 [1] 的 Table 5 | Tables keep their headers. / 表格保留表头 |
| 45.7–53.5 s | Sources | 6 个来源名称按四分音符逐个点名，随后 24 个来源按四组排开 | Cross-checks 24 sources |
| 53.5–61.1 s | Research | 真实延时：深度研究时间线从调研、检索、写作到审稿 | Deep Research works in the background. |
| 61.1–71.1 s | Report | 真实成稿：Table 3（E3 配体格局）、Figure 1 与参考文献 [65] 的 Drugs@FDA 记录 | A review you can take apart. / Every source kept whole. |
| 71.1–82.1 s | Brand | 标语 → 标志、一句定位、开源许可、平台、GitHub 地址 | Trace every sentence to its source. |

### 4.2 管线

1. `video/capture/Scenarios.mjs` 定义每段录制的操作（搜索、核验、表格、报告）；`Record.mjs` 启动无头 Edge，采 2x screencast 帧、鼠标轨迹与文字坐标。
2. `Encode.mjs` 按时间戳重建为 30 fps H.264，输出 `assets/clips/<name>.mp4` 与同名 JSON（标记点、逐帧鼠标、文字坐标）。
3. `src/Promo/*.tsx` 每个场景一个文件，用 `remapAt` 把成片帧映射到录屏帧（变速、停顿），用 `camAt` 做运镜，用 `Kit/Marks.tsx` 在测得的坐标上画标注。
4. `src/Promo/Promo.tsx` 按节拍网格排场景与音效；配乐从曲目第 4 小节进入，使鼓点落在第一条证据出现的时刻。

### 4.3 与真实界面的差异（均已写入各场景文件头注释）

- 后期添加：数字的蓝色标记、被引句的黄色划线、页码徽章与表格标题的圆环、底部字幕条、右上角「Real run, sped up」标签、窗口标题栏（应用本身是系统窗口，录制为无边框页面）。
- 鼠标由记录的轨迹绘制，无头浏览器本身不画鼠标。
- 录屏经过变速：输入约 1.1 倍，证据流约 5.6 倍，回答约 1.6 倍，延时为每 45 秒一张截图；画面标签已注明加速。

### 4.4 12-05 按拆解结果做的三处修改

依据 `docs/research/2026-12-05-auday-promo-teardown.md`（拆解 Auday 四条百万曝光宣传片）：

1. **取消段落间的清空**：原本「Verify → 文字卡『Numbers live in tables.』→ Tables」中间要清屏一次，且两段取自两条独立录屏。改为把 `verify` 录制场景延长，一条录屏里连续完成「读被引段落 → 关闭面板 → 证据列表回到顶部 → 打开表格证据」，两个场景播同一条录屏的前后两段，摄像机从上一镜的机位接着走。拆解测得对照片子全程不清屏，中文那条 88.8 秒零硬切。
2. **双语字幕**：字幕条在英文行下加一行中文小字（英文约占画面高 5.3%，中文约为其一半），固定在底部安全区。中文字体用 Noto Serif SC 按字幕实际用字裁剪（54 字，11.5 KB，`capture/SubsetFont.mjs` 生成，`yarn fonts` 重建，`yarn types:check` 校验与字幕是否同步）。
3. **放慢来源点名**：由 16 个名字每 7 帧一个（八分音符）改为 6 个名字每 14 帧一个（四分音符）。拆解测得对照片子平均镜头 5.6 至 12.8 秒，原先的快切是本片唯一与整体节奏不符的一段。

另外两处因此顺带调整：表格镜头的机位移到表格左侧五列（该表七列宽于面板，应用本身横向滚动），字幕在读表前退场，遵循拆解里「需要读屏时收掉设备外的字」这条。

### 4.5 待讨论：按拆解文章的思路还能做的事

以下来自 `docs/research/2026-12-05-auday-promo-teardown.md`，还没做，等讨论后再定取舍与排期。按「先确认方向，再铺开」的原则，每条都应先做一段 15 至 20 秒小样再决定是否扩到全片。

1. **引线标注**（拆解 §2.8）：设备外一枚小药丸标签，用细线与圆点连到界面里正在讲的那个控件上，控件本身描一圈强调色边框。标签在设备外、指向在设备内，点名了元素又不遮挡。可用在页码徽章、语篇标签、证据卡的分区徽章这类「要点名但不该挡住」的地方，比现在的圆环与划线更精确。
2. **结论与证据并置**（拆解 §2.2，Auday 首发片第 70 秒）：把若干张证据卡从窗口里抬出来浮在背景上，右侧回答用不同颜色的下划线把每句结论连回对应的卡片。我们现在的 `Verify` 是顺序展开（先回答、再点开原文），并置能在同一画面里直接呈现「哪句话出自哪条证据」。这是与 CiteMine 卖点最贴近的一镜，但改动最大，须先验证真实证据卡数量与版面是否撑得住。
3. **品牌几何做段落转场**（拆解 §2.6）：CiteMine 的标志是「C 加一道强调竖条」，可把竖条做成转场元素，替代纯文字卡。注意与「不清屏」原则的张力：全画面品牌转场本身就是一次清屏，Auday 片中只用了一次。
4. **真实数据单独成屏**（拆解 §2.7）：把检索过程里的真实数字（证据条数、重排分数）抽出来单独成屏。硬约束：数据须取自真实运行，不得做成示意图表，否则违反本目录「不虚构」的规范。
5. **先做小样再扩片的流程**（拆解 §4.1）：中文 B 站版改用这个顺序——先只做 `Verify` 一段 15 至 20 秒小样定下色调、字幕与配音，确认后再扩完整片。本次英文版是直接铺完 82 秒再逐段修。
6. **旁白的取舍**（拆解 §3）：11-28 调研已定默认无旁白。若中文版要加，可借用两条做法：画面「显示稿」与送 TTS 的「口播稿」分开存（避免模型把 CiteMine 一类英文名按拼音读错），以及按真实音频的词级时间戳排镜头、觉得长就删词而不是整条倍速。决定前先给实验室同学看有无旁白两版。

## 5. 实施路线

1. **已完成**：英文 YouTube 版第一版（本文档 §4）。
2. **已完成**：报告成品镜头。W-29 修好后 `q-1796406560263-q97oim` 从检查点续跑完成（7 章 16 节、15 表 3 图、106 篇引用含 19 条试验记录与 2 个 FDA 申请号、$5.89），录制场景 `report` 取 Table 3、Figure 1 与参考文献 [65]；最宽的表格在栏内横向滚动，场景改为自动选取第一张完整显示的表。
3. **中文 B 站版**：同一套场景换中文文案，重新录制中文真实运行（应用切中文界面）；B 站版可放宽到 90 至 120 秒，并加入快速搜索的「只列证据」与语篇标签筛选。
4. **衍生版本**：README 用 6 至 10 秒 GIF（核验镜头），官网用 6 秒静音循环，竖版须按 9:16 重新排版而不是裁切（11-28 平台调研）。
5. **发布前**：上传 YouTube 后查看是否有 Content ID 认领；缩略图用核验镜头的微距截图加 2 至 3 个词。
6. **待讨论**：§4.5 的六条（引线标注、结论与证据并置、品牌几何转场、真实数据单独成屏、小样先行流程、旁白取舍），逐条讨论后再定做不做与先后。

## 6. 待定问题

1. 是否需要旁白：没有数据，建议发布前给 3 至 5 位实验室同学看有无旁白两版。
2. 深度研究镜头要不要显示单次花费：本次英文运行花费偏高，README 的样例报告为 $0.75 至 $2.13。

## 7. 来源
- **同类宣传片**：Linear Agent https://www.youtube.com/watch?v=mRql2VJ99gM ；Raycast https://www.youtube.com/watch?v=Mi173xGb0ZA ；Arc for Windows https://www.youtube.com/watch?v=LJQsAOon6og ；Cursor 2.0 https://www.youtube.com/watch?v=An8IM-kPyms ；Perplexity Deep Research https://www.youtube.com/watch?v=Z1_M2XtsUwY ；Elicit Research Agent https://www.youtube.com/watch?v=gHtxaBhA1IA ；NotebookLM https://www.youtube.com/watch?v=KA_pExdDSUo ；Notion 3.0 https://www.youtube.com/watch?v=R1cF4T4lgI4
- **拆片数据**：Cutsheet https://cutsheet.studio/insights/benchmarks 、https://cutsheet.studio/launch-videos/cursor-2-0-composer-launch-video-2025 ；Launchscene https://launchscene.app/answers 、https://launchscene.app/v/linear-agent
- **技术文档**：Remotion https://www.remotion.dev/docs/scaling 、https://www.remotion.dev/docs/troubleshooting/css-animations ；Playwright issue https://github.com/microsoft/playwright/issues/31424 ；YouTube 片尾画面 https://support.google.com/youtube/answer/6388789
- **授权**：Mixkit https://mixkit.co/license/#musicFree ；Kenney https://kenney.nl/assets/ui-audio ；Inter 与 Source Serif 4（OFL，`video/assets/fonts/`）；全部音频来源见 `video/assets/audio/SOURCES.md`
- **11-28 调研**：同类宣传片、产品动效做法、平台规格、AI 素材边界、声音五个维度（会话 `2f95070d`，结论摘要见本文 §2.1 与 §3.4）

---

### Session 2 [2026-12-06] 防眩晕镜头规范、英文旁白与 20 秒小样先行（RDD）

#### 背景与根因诊断
用户审看 61 秒无旁白快切版后反馈「动效太快晃得头晕」，要求按 RDD 流程复读 Linux.do 原文并三路并行调研。经 5 Hz 亮度帧差实测，61 秒快切版 UI 静态占比仅 **20%**，48 秒内含 **17 次缩放反转**、5/7 场景零精确静止、峰值平移达 ~2,700 px/s；对照 Auday 英文首发片（55% 静态）与中文介绍片（81% 静态），确认眩晕根因是高频溜溜球式拉回推近与 126 BPM 强鼓点强压节奏。

#### 确认的设计决策
1. **防眩晕镜头硬规范（30 fps）**：常规画面保持 `z = 1.0` 完整窗口静止；仅在读细字时做**单次单向缓推**（`z ≤ 1.65`，`|Δz| ≤ 0.55`，时长 `≥ 1.0 s`，`OUT` 缓动零过冲）；每个结论落点强制 `Δx = Δy = Δz = 0` 精确静止 `≥ 1.5 s`；全片 UI 静态占比 `≥ 55%`；跨区域改用干净硬切/轻淡入，禁止每镜结束拉回全窗与镜头/内滚双动叠加。
2. **引入英文 AI 旁白并锁定声线**：经多轮盲听对比，锁死 **MiniMax `speech-2.8-hd`**、声线 **`English_Trustworth_Man`**、`speed: 1.14`、`pitch: 0`，采用带问答转折与对比重音的口语稿，以原生句/词级时间戳反排画面（视觉提前量 0.25–0.35 s）。
3. **底乐与去冗余字幕**：弃用 126 BPM 强鼓点 `new-bass-01.mp3`，改用本机 CC0 1.0 平稳底乐 `one-cool-minute.mp3`（波动仅 1.5 dB）并按人声自动 Ducking；读屏核验段落彻底收起外部字幕，避免违反 Mayer 冗余原则（完整英文字幕通过 YouTube `.srt` CC 提供）。
4. **11 镜「一句一镜」完整成片（`Promo`）**：经 19.8 s 小样验证后，采用「一句一镜」独立短旁白架构重制 81.4 秒完整英文宣传片（`video/out/promo.mp4` 12.1 MB + `video/out/promo.en.srt` 18 条，用户审看认可）：Table 3 / Figure 1 / Drugs@FDA `[65]` 各自独立成镜并配独立音频（8 帧交叉淡切，零狂滚），`Mention` / `Gaps` / `Notes` 全程严格 1.0× 原速交互（零慢放），采用方案 B 窗外底边 `112 px` 暖白单行硬字幕（零破折号、零遮挡 UI）与独立 24 来源 4 列矩阵页，全片 >85% 精确静止、仅 2 次单向缓推、零缩放反转。

#### 定稿 11 镜结构（81.4 s，30 fps，定义于 `video/src/Promo/Subtitles.ts`）

| 镜号 | 场景文件 | 时长 | 画面与运镜 | 独立旁白与底边字幕（无破折号） |
|---|---|---|---|---|
| 01–03 | `Act1.tsx` | 19.6 s | Hook 摘要划掉缺失数字 → 全文检索 → 点 `[3]` 看空白摘要 → 单次缓推 `1.0 → 1.52` 至 Page 1 原句高亮静读 | *Need an exact dose or figure? It's rarely in the abstract. Ask about oral PROTAC bioavailability. CiteMine searches full text, not just abstracts. Click citation three. Schade's abstract? Nothing. Right below it, on page one: 15% of 1,806 PROTACs.* |
| 04 | `Mention.tsx` | 8.8 s | 全窗静止 `z = 1.0`，1.0× 原速输入 `Compare @Schade` 并锁定 `@Schade 2024`（左窗外标注 `Pin any paper with @`） | *Want to compare against another paper? Type @ to pin Schade 2024 into a follow-up, without losing context.* |
| 05 | `Gaps.tsx` | 8.0 s | 全窗静止 `z = 1.0`，1.0× 原速点击 `Research gap 15` 筛出 15 条空白卡片（右窗外标注 `15 research gaps · 1 click`） | *Need what's still unsolved? Filter every passage by discourse role: 15 research gaps, one click.* |
| 06 | `Report.tsx` | 7.0 s | Deep Research 总览 → 8 帧淡切至 **Table 3**（E3 配体格局对比表）稳停 | *For a full field review, launch Deep Research. It synthesizes full text into structured comparison tables,* |
| 07 | `Report.tsx` | 4.4 s | 8 帧淡切至 **Figure 1** 机制图（稳停 4.4 s） | *mechanism diagrams with every caption cited,* |
| 08 | `Report.tsx` | 6.0 s | 8 帧淡切至 **`[65] Drugs@FDA · NDA219835`** → 单次缓推 `1.0 → 1.46` 静读 | *and live Drugs@FDA records, traced straight to the application number.* |
| 09 | `Notes.tsx` | 6.6 s | 全窗静止 `z = 1.0`，1.0× 原速点击 `Research notes` → 静止标注 `Auditable research notes` → 标注消失后平稳滚看 SQ2/SQ3 | *Nothing is a black box. Open the research notes to inspect every sub-question and source.* |
| 10 | `Sources.tsx` | 7.0 s | 独立 **24 Built-in Sources** 4 列矩阵（Literature 7 / Trial registries 4 / Drug regulation 6 / Molecules & omics 7） | *24 built-in sources, from PubMed and ClinicalTrials.gov to FDA, EMA, and ChEMBL.* |
| 11 | `Brand.tsx` | 14.0 s | 右侧静止真实窗口 + 左侧 Lockup、4 生态卡片依次落定 + Download Desktop CTA | *Sync Zotero, fetch campus full text, bring your own keys, or connect via MCP. CiteMine: trace every sentence to its source. Free and open source.* |
