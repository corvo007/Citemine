# Native addon 审查与改进追踪（2026-10-20）

## 结论与当前状态

应优先补齐 native 输入/输出验证与可恢复异常，再补字符级文字、完整图像和 PDF 链接信息。已有 TS 清洗修复无法恢复 native 边界已经丢失的信息。

本轮并行审查文字/图片、表格/几何、生命周期三个方向，并对本地真实 PDF 做隔离回放。C++ 核心尚未修改；完成了 loader 原始错误保留、native 类型声明、发布 workflow 独立包依赖安装三处小修复。未重处理数据库、重启生产服务或发布 npm 包。

运行时为 `@citemine/docext@0.1.1` + `@citemine/docext-darwin-arm64@0.1.0`。应用从 `node_modules` 载入，与仓库 `packages/docext/` 源码分离。本地缺少 native 构建目录和完整依赖，不能把预编译包的行为视为修改后源码的验证。

## 优先修复项

| 优先级 | 问题与影响 | 证据/位置 | 建议与验收 |
|---|---|---|---|
| P1 | 图像 Buffer 与尺寸没有在 native 入口核验，错误输入可能终止整个进程 | `addon.cpp:156–170,367–378,555–580,658–695`；生命周期 agent 在隔离进程报告空 Buffer/零尺寸崩溃 | 校验参数类型、正整数尺寸、安全字节数、Buffer 长度、有限 bbox、实际裁剪正面积；返回可处理错误。保持正常 PDF 回放结果 |
| P1 | 推理异常可能越过 Promise 错误通道 | `addon.cpp:250–330` 的 ORT 调用无异常转换；`CMakeLists.txt:23` 禁用 node-addon-api C++ 异常包装；agent 报告模型输入名错误导致 SIGABRT | 在 worker 边界捕获 ORT/标准异常并 `SetError`，保留原因与阶段；检查 NCNN input/extract 返回状态。错误应 reject，进程继续服务 |
| P1 | 模型输出缺少 finite、shape、count、正面积检查 | `addon.cpp:308–328,454–490,565–568` | 验证完成后才读 tensor 指针、转换坐标和裁剪；异常进入明确恢复策略。CPU/CoreML 回放记录 backend 和输出诊断 |
| P1 | 整行文字丢失字符位置、字体变化、上下标关系 | `addon.cpp:832–870`；BNCT PDF 第 23 页 `2 × 10⁹` 输出 `2 × 109`，`¹⁰B₄C…` 行首字号影响整行 font | 返回字符/跨度的 quad、origin、size、font、方向，保留原字符；科学数字、引用上标和跨列表格文字须对照渲染页验证 |
| P1 | 矢量图和位图外的矢量标注缺失 | `addon.cpp:940–947` 只处理 IMAGE；`LocalExtractor.ts:633` 起只消费 embedded images；`822335…` 第 6 页完整散点图返回空图片数组 | 按 PPV3 figure 区域合成页面裁剪；嵌入原图可另保留。图、坐标轴、图例、分面标记须完整 |
| P1 | 表格成功条件只检查预测 grid 内文字 | `TableStructure.ts:52–59`；`LocalExtractor.ts:499–515,588–616` 先按完整 table 框排除正文 | builder 接收完整 layout table 框/文字集合；成功时所有非空文字须唯一归属。遗漏最外行列也应触发回退 |
| P1 | 局部公式乱码会被全文均值掩盖 | `LocalExtractor.ts:362–388`；`783e9…` 第 2 页可见公式，native 输出含大量 U+FFFD，前三页 216/15514≈1.39%，低于 2% 门槛 | 在页/区域粒度记录坏字符与字体映射异常，保存可追溯裁剪并走现有 OCR 能力；避免凭文本猜公式 |
| P2 | PDF 原生链接和内部目标全部未传出 | `NativePageData` 无 links；native 无 `fz_load_links`；三份样本分别有 30/42/82 个链接 | 返回 rect、URI 或内部目标页/坐标，并在上层保留 sourceLinks。引用文本保留和可点击跳转分别验证 |
| P2 | 表格负左/上边界裁剪扩大 | `addon.cpp:565–568`：起点夹到 0 后仍沿用原框宽度 | 两端分别与页面求交后再计算大小；实际 crop origin/size 用于全部坐标回填 |
| P2 | 字体 family 取成 PDF subset 前缀，trim 后 bbox 仍含空白 | `addon.cpp:806–811,837–849`；`BXUWVY+TimesNewRomanPSMT` 被返回为 `BXUWVY` | 先解析 subset 前缀再提取字体名；以保留字符计算 bbox。真实样本有 36.14 PDF units 的空白框差异 |

### 生命周期证据限制

生命周期 agent 已返回“合法 crop 正常、异常 crop 崩溃、ORT 异常导致进程退出”的隔离观察，并说明当前 dispose 已有三把 mutex，未证实旧报告所述 dispose UAF。其最终报告阶段被工具安全机制中止，两次返回同一风险提示；主审没有继续该实验，也没有拿到完整命令日志。交付目录保留已收到的原始消息及中止信息。

因此崩溃现象标记为 **agent 已报告的复现**；入口校验与异常处理缺口另经主审源码确认。不能声称主审再次独立复现，也不能将 direct-native 未初始化调用等同于应用正常调用路径。应用 wrapper 会要求 init，通常由 MuPDF 产生正确 RGB；真正的运行期模型异常仍会经过相同 worker。

## 已证实与未证实的表格结论

A01#18（DOI `10.1002/cnma.202500775`，原第 3 页）CPU 输出与先前保存的结构逐项一致：相邻列重叠 56.9996 pixels，占较窄列宽 37.92%；另一对列重叠 37.34%。`Deca` 表头也未落入任何预测行带。当前 TS 会拒绝此结构并保留原文字，结构仍未恢复。

crop→page 仿射换算与实际 crop 尺寸一致；重叠比例在仿射前后不变，当前证据无法把错误归因于坐标缩放。800×800 拉伸、模型导出、CPU/Vulkan 精度及网格后处理需要同一 crop 的参考实现对照，不能直接宣称换 resize 或 NMS 即可修复。

本轮两张真实单页各跑 3 次 CoreML layout，共 6 次均为有限坐标。之前有 CoreML NaN 的记录，但未保存当次原始 tensor；本轮没有再现，原因与频率未确认。

A01#35 的本轮 native 原始方向输出为 12 行×34 列，未经过应用的旋转预处理，不能当作完整生产管线结果。完整表格文字覆盖缺口由控制流确认，本轮两个样本均被其它检查先行拒绝，尚未实证“成功输出 Markdown 同时丢失整行”。

## 其余需要追踪的改进

- **图片稳定标识**：`extractImages` 的 `imgIdx` 只在筛选后且保存成功时递增。真实回放中改变 minDim 后，同一个 `_p0_0.jpg` 路径从 688×126 图片变为 95×91 图片。已有 OCR cache v6 隔离解决了跨缓存版本路径覆盖，但 native 导出目录内的身份仍取决于筛选参数。应按稳定源对象/原始块编号命名，参数进入提取配置签名，并采用原子写入。
- **阅读顺序字段**：PPV3 第 7 列 `read_order` 未传出；正文当前使用 MuPDF block 顺序。本轮没有证实具体错序。应保留模型字段，在多栏真实页验证后决定如何参与排序，避免直接替换现有顺序。
- **初始化与资源生命周期**：`InitLayout`/`InitTatr` 替换全局对象时未使用推理侧 mutex；`dispose` 已加锁，不能重复旧报告的“dispose 无锁”结论。JS wrapper 的一次 init 降低常规触发机会，直接 native 调用和跨 worker 生命周期仍需审查。建议每环境/实例拥有资源，初始化、推理、释放统一状态约束。
- **按需加载与阻塞**：`src/index.ts:38–60` 的 async init 内部同步加载两模型；MuPDF-only 接口也依赖整个 init。可拆分 PDF、layout、table readiness，但需量化初始化耗时和内存后决定。推理已有异步 worker，页面渲染仍同步；取消信号目前只能在应用页边界检查。
- **CPU 配置**：包支持 `forceCpu`，应用 `LocalExtractor.ts:338` 没传该参数；源码中无 `CITEMINE_FORCE_CPU` 消费点，与现有文档不符。将文档承诺接到唯一初始化入口，并规定初始化后切换行为。不要以环境变量已设置推断本轮实际后端。
- **回归与发布**：现有 smoke 只跑加载、页数、提取文字，没有实际 layout/table 推理；其注释写了 getGpuInfo，代码没有执行。应扩展真实 PDF 集成回放，覆盖文字、表格、图片、模型异常和 CPU/GPU 后端，并在四平台构建后验证打包后的库路径。

## 本轮已完成的小修复

1. `packages/docext/src/loader.ts`：保留加载异常的 `cause`，不再把缺动态库等所有错误都报成 unsupported platform；ORT 路径解析也保留原因。
2. `packages/docext/native/index.d.ts:68`：补上已经实现的 `useGpu?: boolean` 参数，与 `src/types.ts` 和 native 签名一致。
3. `.github/workflows/docext-publish.yml:68–72`：发布构建阶段补装独立 `packages/docext` 的开发依赖。根目录不是 workspace，只装根依赖不会提供 cmake-js/node-addon-api；与现有 build workflow 保持一致。

验证：

- 全仓 `tsc --noEmit`、docext 独立包 `tsc --noEmit`、包 JS/声明编译到隔离目录均通过。
- 根 ESLint 配置原本只覆盖 src/bench；临时检查使用相同规则并明确指向独立包 tsconfig，loader 零告警/错误。
- 真实平台二进制分别在“平台包缺失”“二进制存在但 ORT dylib 缺失”“完整安装”三个隔离目录验证：前两项保留具体 cause，正常安装可读取 2 页 sample.pdf。
- 发布 workflow YAML 解析及“包依赖安装早于 native 构建”检查通过。没有触发云端四平台构建，不能声称发布已验证。
- 修改的 loader/workflow 格式检查通过。未增加仓库单元测试。

## 实施顺序与验收边界

1. 恢复可复现的 native 构建，记录源码 commit、binary hash、模型 hash 和运行后端；先完成输入/输出检查、异常转换、裁剪求交、资源一致性。
2. 增加字符/跨度、链接和图像区域接口，贯通包类型与 LocalExtractor；用本轮原页对照科学数值、表格和图像完整性。
3. 表格以完整 layout 框文字为成功基准；在相同 crop 上比较参考模型与 NCNN 的输出，再决定预处理、精度和后处理改法。
4. 发布新的平台包/主包并更新应用依赖，之后按提取语义变化升级 cache 版本或配置签名。仅改仓库源码或 push Git 不会替换应用已安装的 native 包。

完整 agent 报告和原始 JSON/日志交付于当前任务 `outputs/native-addon-review/`；生命周期方向只保存实际收到的消息，不补造未收到的完整报告。现有十 agent 原始审计资料保持原样。
