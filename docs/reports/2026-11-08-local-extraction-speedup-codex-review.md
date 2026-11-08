> 由 Codex（codex-cli 0.166.0，只读沙箱）于 2026-11-08 独立审阅并输出，Claude 未改动正文；它写报告文件被沙箱拒绝，这里是从会话日志里原样取出的最终回复。读法与结论见 `2026-11-08-local-extraction-speedup-candidates.md` §5。

# @citemine/docext 原生提取性能审阅

日期：2026-11-08。只读审阅，未修改源码、构建或重启服务。以下加速建议均未实施。

最值得优先验证的是 **TATR 的执行后端与 CPU 并行**：当前安装包没有可用 Vulkan runtime，NCNN 二进制也没有启用有效 OpenMP。版面检测方面，发现了未消费的 mask 输出分支，可以先验证裁图收益。跨页流水线也有明确机会。

| 候选 | 收益依据 |
|---|---|
| 恢复 NCNN CPU 并行 | 若 TATR 达到 2–3 倍，节省约 30.7–40.9 ms/页；推测，需实测 |
| 打通 Vulkan/MoltenVK | 若调用降至 100/150 ms，节省约 39.6/28.7 ms/页；条件计算 |
| 裁掉 layout mask 分支 | 47 个独有节点，含 4 个 MatMul；具体毫秒数待 profile |
| TATR 与下一页 layout 重叠 | 现有 trace 下，提前一页、无争用时可隐藏约 32.4 ms/页 |
| CoreML 编译缓存 | 热态 0 ms/页；后续进程启动预计省约 7 s |
| 删除输入不变的重试 | 全部重试共占 11.1 ms/页，只有确定无效的部分可以直接节省 |

这些收益不能相加：CPU 并行和 Vulkan 属于替代路径；TATR 加快后，流水线及重试优化的收益也会缩小。

## 审阅依据与计数修正

读取的 HEAD：`99100401c5cfd58aeedeafd83063cec2d08887e3`。

当前实际加载的是 `node_modules/@citemine/docext-darwin-arm64/docext.node`，包版本 0.4.1；本地没有 `native/build` 产物。该二进制 SHA-256：

```text
2b273b98e66ea9c11354eab39bb3d41ec14a0045e62a2bb3eb815dd7c3796f68
```

重新读取既有 `data/traces/ocr-bench-2026-11-08T02-37-27-780Z.trace.json` 第二轮：

- 156 页，layout 共 28,121.8 ms。
- TATR 34 次，共 9,570.7 ms，平均 281.5 ms/次。
- **有 TATR 调用的页为 27 页，即 17.3%。** 34/156＝21.8% 是调用数/页数，包含重试。
- 6 个单表页各调用两次，第二次合计 1,734.1 ms，折算 **11.1 ms/页**。

## 1. 版面检测

### 1.1 优先验证：裁掉未使用的 mask 输出分支

**位置：** `packages/docext/native/src/layout.cpp:197–206`；模型中的 `fetch_name_2`、`MatMul.117–120`。

**现状：** Run 只取框和计数两个输出，模型仍保留第三个 `[N,200,200]` mask 输出。用 protobufjs 按 ONNX protobuf 定义只读解析、反向追踪依赖，得到：

- 原图 2,818 个节点。
- 框和计数需要 2,771 个祖先节点。
- **47 个节点仅服务 mask 输出**，包括 4 MatMul、3 Add、2 Relu、1 GatherND、1 Sigmoid、1 Greater、2 Cast，其余为形状操作和 Identity。
- 前两层 mask MLP 矩阵为 `[1,300,256]×[256,256]`，第三层投影到 32 通道。

这里只计算独有尾支，共享特征路径仍需保留。

**建议改法：** 离线制作只保留两个业务输出的实验模型，按依赖裁掉 mask 独有节点和无用权重。仅在 Run 中少取输出，不能据此认定分支计算已经跳过。ORT 1.31 内部 `only_execute_path_to_fetches` 默认 false，本地公开 C/C++ 头未查到可直接使用的对应开关，优先离线裁图。[ORT RunOptions 实现](https://github.com/microsoft/onnxruntime/blob/v1.31.0/include/onnxruntime/core/framework/run_options.h#L30)

**预期收益：** **推测，需实测。** 应取该分支及其独立分区的 profile 耗时；现有计时只能给出 0–180.3 ms/页的阶段上限，不能给可信点估计。节点比例不能换算成耗时比例。另外可能减少编译、临时张量和输出转换成本。

**验证方法：** 原模型与裁图模型同轮交替跑 43 页、156 页；记录优化后节点数、CoreML 覆盖数、分区数、原生 Run 时间。比较类别、分数、坐标、阅读顺序，并跑 300 篇正文/表格质量回归。

**风险：** 裁图会改变优化与分区，可能改变浮点误差。Windows DML、Intel Mac NeuralNetwork、Linux CPU 都需要回归；保留现有“模型批维符号化、只对 ML Program 会话冻结”的保护。

### 1.2 预处理有额外存储，但 `/255` 已与复制融合

**位置：** `native/src/pdf_page.cpp:171–180`；`layout.cpp:164–182,297–307`。

**现状：** 数据经过：

1. MuPDF pixmap → JS RGB Buffer。
2. RGB Buffer → worker 的整页 vector。
3. NCNN resize → 800×800×3 float Mat。
4. 分配另一份 7.68 MB `imageData`，除以 255 后写入。

第四步已经把归一化和复制合在一个循环。`CreateTensor` 包装该内存，调用处没有再做一次整张量拷贝。

**建议改法：** 先测“Mat 原地归一化＋ORT tensor 引用 Mat 内存”，省掉 `imageData` 的分配和独立存储；检查 `cstep==800*800`、dtype、elempack、生命周期。再考虑让 worker 持有 RGB Buffer 强引用，省整页 vector 拷贝。

**预期收益：** **推测，需实测，约 0–2 ms/页量级。** 依据是约 5.8–6 MB 整页 RGB 拷贝及额外 float 存储。原地归一化仍要读写，整个循环不会消失；它无法解释 180 ms 的主体。

**验证方法：** 原生侧分别量 RGB 复制、resize、normalize、Run、输出转换，热态交替多轮比较。先保持同样除法，再单独比较 SIMD 乘倒数版本。

**风险：** Mat 通道 padding、异步 Buffer 可变性、错误清理和 dispose 生命周期；乘倒数可能产生末位数值差异。

### 1.3 17 个分区：先定位剩余 CPU 岛，几个开关不能直接合并分区

**位置：** `layout.cpp:85–109,156–206`；`native/lib/onnxruntime/include/coreml_provider_factory.h:51–83`；CoreML 性能报告 `:23–46`。

**现状：** 已启用 ORT_ENABLE_ALL、intra-op＝4、MLProgram、ALL，以及三个批维覆盖。TS 每页只调用一次 detectLayout，worker 内只有一次 Run。

历史结果是 1,097/1,215 节点、17 分区。144 分区时期的拒绝原因，不能直接当作当前剩余 118 个 CPU 节点的组成。

**建议改法：** 对当前图获取 provider verbose 和节点 profile，按 CPU 岛耗时、边界张量大小排序，先检查 mask 尾支。诊断构建可以启用已有 `ProfileComputePlan=1`，查看 CoreML 内部的设备分配。

选项判断：

| 选项 | 当前判断 |
|---|---|
| `MLComputeUnits=ALL` | 已启用 |
| `RequireStaticInputShapes=1` | 限制接收静态输入节点，不会自动冻结未知维度；可能零收益或退回更多 CPU |
| `EnableOnSubgraphs=1` | 用于 If/Loop/Scan 内部图；当前模型解析未发现控制流 Graph 属性，预期无收益 |
| intra-op 线程数 | 只调 ORT CPU 部分；应测试 1/2/4/8，尤其是与 TATR 重叠时 |
| CPU+Neural Engine | 历史实测 343 对 ALL 191 ms，已有反证 |

上述静态/子图选项的语义可由官方文档核对。[CoreML 配置选项](https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html#available-options-new-api)

**预期收益：** 直接打开静态限制或子图开关，**预期 0 ms/页**，静态限制有负收益风险。针对具体 CPU 岛改图的毫秒收益待 profile；目前不能承诺将 17 减到某个数。

**验证方法：** 每次只改一个节点模式或配置，记录拒绝原因、覆盖数、分区数、边界张量、墙钟和输出。

**风险：** 索引/形状运算挪动可能触发既有 fp16 索引问题；更多线程可能争用 CPU。不能按 DML 的 39 ms 外推 CoreML 目标。

### 1.4 ModelCacheDirectory 可以省编译，收益属于冷启动

**位置：** `layout.cpp:97–116`；`LocalExtractor.ts:368–389`；CoreML 性能报告 `:81–83`。

**现状：** 未设置模型缓存。常驻线程和 initPromise 已复用会话；预热能覆盖部分在线获取路径，上传、连接器、Zotero 本地文件首篇仍会等待。

ORT 1.31 源码检查 `compiled_model.mlmodelc`，命中时跳过 `compileModelAtURL`，因此缓存确实覆盖编译阶段。[ORT 编译缓存实现](https://github.com/microsoft/onnxruntime/blob/v1.31.0/onnxruntime/core/providers/coreml/model/model.mm#L381)

**建议改法：** 给 ML Program 会话传应用管理的可写目录。目录版本包含模型内容 hash、ORT 版本、维度覆盖、影响编译的 EP 配置及平台信息。不能只依赖模型固定路径，ORT 不负责检测同路径内容变化或清理旧缓存。

**预期收益：** **热态 0 ms/页；后续进程冷启动预计省约 7,000 ms，推测，需实测。** 7 s 来自既有报告对编译部分的估计，12 s 中还有加载和常量折叠。启动处理 N 页时摊销为 `7000/N ms/页`：156 页约 44.9，11 页约 636。首次建缓存没有这份收益，预热完全覆盖时用户可见收益也可能为零。

**验证方法：** 独立进程交替测试无缓存、首次建缓存、命中缓存；分别量会话创建、首推理和热态。确认模型/runtime 变更后失效。

**风险：** 缓存过期、权限、空间、并发创建、系统升级兼容性；缓存失败必须有明确日志和正常初始化路径。

## 2. TATR

### 2.1 高优先：当前 macOS 包的 `num_threads=4` 没有生效

**位置：** `native/src/tatr.cpp:45`；`scripts/setup-deps.mjs:192–207`；`native/CMakeLists.txt:105–119`。

**现状：** 构建脚本指定了 Release/Vulkan，没有确保有效 OpenMP；macOS addon 直接链接静态 NCNN，也没有显式携带 OpenMP 依赖。

对当前安装二进制的 nm/otool 检查显示没有 libomp、__kmpc/GOMP 调用。反汇编结果为：

```text
ncnn::get_omp_num_threads():     mov w0,#1; ret
ncnn::set_omp_num_threads(int):  ret
ncnn::get_omp_thread_num():      mov w0,#0; ret
```

这是 NCNN 未启用 OpenMP 的实现分支。`NCNN_THREADS=ON` 和生成配置里的 `OPENMP ON` 都不能证明算子并行生效。[NCNN CPU 实现](https://github.com/Tencent/ncnn/blob/20260113/src/cpu.cpp#L2979)

**建议改法：** 隔离构建中先恢复有效 OpenMP。可以先测 NCNN 自带 `NCNN_SIMPLEOMP`；若使用 libomp，NCNN 构建和最终 addon 都要有正确条件及打包依赖。之后再测 1/2/4/性能核数。[NCNN 构建条件](https://github.com/Tencent/ncnn/blob/20260113/src/CMakeLists.txt#L217)

**预期收益：** **推测，需实测。** 当前 TATR 为 61.35 ms/页；若整个阶段达到 2×/3×，分别省 30.7/40.9 ms/页。理想 4×上限为 46.0 ms/页，实际受串行预处理、线程和内存开销限制。

**验证方法：** 同一组 crop 比较有无并行的结果；确认有效工作线程、CPU time/wall time，再比较行列和 Markdown。分别测独立 TATR 与 layout 同时运行的最佳线程数。

**风险：** 大小核调度、线程启动和内存争用可能抵消收益；浮点归约次序变化。Windows/Linux 不应直接套用 macOS 配置。

### 2.2 高优先：当前默认环境下 TATR 走 CPU，Vulkan 驱动链缺失

**位置：** `packages/docext/src/index.ts:60–71`；`tatr.cpp:32–45,239–245`；`CMakeLists.txt:105–119,134–140`；`.github/workflows/docext-publish.yml:150–166`。

**现状：** 包装层仅在 GPU count＞0 时启用 Vulkan。本次独立进程探测返回：

```text
vulkanGpuCount: 0
libvulkan.1.dylib dlopen failed
no static linked moltenvk
load vulkan driver failed
```

otool 显示 Vulkan 为弱依赖，RPATH 包含构建机 SDK 路径。发布步骤打包 addon 和 ORT，没有完整 Vulkan/MoltenVK runtime。

代码里没有原生 NCNN Metal 推理调用。采用 MoltenVK 时的路径是 **NCNN Vulkan → MoltenVK → Metal**；链接 Metal framework 本身不会改变 NCNN CPU 后端。[NCNN 驱动加载说明](https://github.com/Tencent/ncnn/wiki/vulkan-driver-loader)

**建议改法：** 先做带可定位驱动的隔离包，验证 fp32 Vulkan 输出。发布时选择显式链接/随包携带 MoltenVK，或完整携带 loader、驱动和定位资源；保留 CPU 回退，并报告实际后端。

**预期收益：** **推测，需实测。** 公式：

```text
节省 ms/页 = (281.5 − 新调用耗时) × 34 / 156
```

新调用为 100/150 ms 时，分别省 39.6/28.7 ms/页。历史 Windows 的 20–25 ms 不能作为该 Mac 的保证。

**验证方法：** 在未安装 Vulkan SDK 的干净环境验证 GPU count、实际算子执行和 CPU/GPU 往返；分别测 shader 冷启动、热态和整篇质量。

**风险：** MoltenVK 覆盖、同步开销、签名/分发，以及与 CoreML GPU 竞争。最终也可能是修好的 CPU 路径更合适。

### 2.3 FP16 禁用有失败依据，本次没有证据推翻

**位置：** `tatr.cpp:37–43`；`setup-deps.mjs:25,74–77`；`docs/plans/2026-05-06-ocr-pipeline-upgrade-design.md:182–188`。

**现状：** Vulkan 分支关闭 packed/storage/arithmetic 三种 fp16。历史失败为 125 个 query 全预测背景、0 行0列，关闭后恢复。当前脚本仍指定 NCNN 20260113，本次也没有可用 Vulkan，无法证明问题已修复。

CPU 分支未显式关闭这些选项，不能把当前 CPU 路径描述成已经强制全 fp32。

**建议改法：** 保留生产 Vulkan 默认关闭。GPU 跑通后，逐项测试 storage/packed 与 arithmetic，先复查历史失败表。

**预期收益：** **当前 CPU 路径 0 ms/页**；Vulkan 精度组合收益未知，推测，需实测。

**验证方法：** 检查 logits、背景类分布、行列数量、合并表头、数值归属和 JATS F1，不能只验证结果非空。

**风险：** 静默空表和结构错误，且可能因 GPU/驱动而异。NCNN 的版本字符串可来自构建日期，本地头的 `20261020` 本身不能证明源码已经升级。

### 2.4 确定的重复工作：旋转表 padding 重试仍用相同图

**位置：** `LocalExtractor.ts:204–218,234–241,668–742,749–771`；`TableStructure.ts:574–598`；`tatr.cpp:224–235`。

**现状：**

- 普通表和旋转表二选一执行第一次 TATR。
- 旋转要求竖向文本占多数且至少3行，触发条件有文本方向依据。
- 旋转表先紧贴 tableBox 裁图，旋转后 structureBox 为整张 crop。
- 四种几何重建均失败后，加24像素边距重试；此时边距被 crop 尺寸夹回原范围，输入仍为 `[0,0,width,height]`。

**次数修正：** 每个 detection 通常一次、失败再一次；旋转前没有额外未旋转推理。并排表拆分会追加子 detection，父一次加两个子表可能达到三次，子表还可继续拆分/重试，所以源区域没有固定“三次上限”。

拆分已有数字列数量、行对齐、跨界文字等条件，未发现可以直接删除它的依据。

**建议改法：** 比较夹取后的实际输入；相同时复用第一次结构和错误信息，直接走既有 fallback。需要新上下文时，从原页扩边再旋转。没有可读 PDF 文字等确定不能靠改像素裁图修好的失败，也应避免重复推理。

**预期收益：** 全部6次重试占 **11.1 ms/页**，这是全部删除的上限。`51ddc5dbb9b9` 第22页第二次为280.3 ms，折算1.8 ms/页；该页88/95行是旋转方向，与上述路径吻合，但 trace 缺表框及重试原因，**把这1.8归入同图重试仍属推测，需实测**。

**验证方法：** 记录实际 crop 范围/hash、旋转状态、重试原因及前后结构。复查上述第22页和 `ff31b22722fa` 第56/57/59/60/61页。

**风险：** 不同输入的重试可能修好表；只能直接去掉等价或确定无效的输入，不能全面停用重试。

## 3. 并行度

### 3.1 TATR 可以与下一页 layout 重叠

**位置：** `LocalExtractor.ts:486–507,659–712,983–984`；`layout.cpp:39,148–158`；`tatr.cpp:25,71–82`；`LocalExtractorWorker.ts:27–41`。

**现状：** 单篇按页等待 layout、逐表等待 TATR，再开始下一页。两模型使用不同 mutex、不同 AsyncWorker，原生层允许这两类工作重叠。生产 worker 已允许多文档 job 交错，因此跨文档可能已有重叠。

**建议改法：** 在当前提取线程中提前准备下一页 pageData/layout promise，同时处理当前页 TATR；最多提前一页，按页号汇入结果。保留模型锁，不新建会再次初始化全局模型的 JS Worker。

**预期收益：** **推测，需实测。** 按现有 trace 逐页计算：

```text
min(本页全部 TATR 时间, 下一页 layout 时间)
```

跨文档不配对，折算 **32.4 ms/页**。这是提前一页且无资源争用的可隐藏时间估计。

**验证方法：** 比较整篇墙钟、原生执行时间、RSS及真实重叠；分别测试当前 CPU、有效 CPU 并行、Vulkan。

**风险：** CPU/GPU争用可能抵消重叠；取消后需停止排新页、处理在途 promise，保持 deadline、错误传播和阅读顺序。

### 3.2 MuPDF 可同步提前一页；提交侧长锁值得量化

**位置：** `LocalExtractor.ts:400–436,506–508`；`mupdf_context.cpp:45–66`；`pdf_page.cpp:198–208`；`layout.cpp:302–307`；`tatr.cpp:228–235`。

**现状：** MuPDF 同步调用有全局锁，layout/TATR不使用该锁。可发出当前页 layout 后，在 await 前同步提取下一页。

另一个并发隐患：提交 detectLayout/TATR 的 JS 回调也获取长推理持有的锁；其他任务正在推理时，提交调用会阻塞整个提取线程。

**建议改法：** 先做一页同步预取。提交等锁确有影响后，再分开短提交/代际获取与长推理保护；不能直接删除锁或无同步读取 generation。

**预期收益：** **推测，需实测。** 预取最多隐藏 page_text 约6.6 ms/页及少量repair；已缓存页没有收益。提交锁对串行基准收益为0，多文档收益目前无法量化。

**验证方法：** 分别计提交回调、Execute 等锁时间，检查 promise 完成和取消响应。

**风险：** MuPDF 仅缓存一个 document，跨文档切换会清字形缓存、重开文件。同步图像导出也会延迟回调；流水线后不能继续把 await 墙钟全部解释为纯推理时间。

## 4. 渲染

### 4.1 当前每次 extractPage 只渲染一次2×整页

**位置：** `PipelineConstants.ts:7`；`LocalExtractor.ts:405,608,830–838,879–887`；`pdf_page.cpp:231–244`。

**现状：** zoom＝2。Letter 页为1224×1584，约5.82 MB RGB；A4约1190×1684。

extractPage 解释一次页面生成 display list，再用于一次光栅渲染、结构化文字和字形采集。当前没有 PNG 编码/解码环节。TATR、旋转和裁图复用 RGB，不重新渲染整页。extractImages 会另解析页面并解码内嵌图。

**建议改法：** 保留每页2×图时，再渲染低清 layout 图会增加工作。若试低清，应是“低清 layout → 只有表/需导图的页补2×图”，文字只提一次，并明确坐标比例。先用现有 RGB 降采样验证精度。

**预期收益：** 额外渲染一份，预期收益≤0 ms/页。选择性替代路径的渲染/封送收益受 **6.6 ms/页** page_text 总预算限制，另有少量预处理收益；**推测，需实测**。模型仍运行800×800，推理主体不会自动减少。

**验证方法：** 比较细线、小表、页眉、图注和正文；计入补渲染成本及触发比例。

**风险：** 低分辨率 PDF 光栅化与高分辨率缩小的抗锯齿不同；多处函数固定依赖 zoom＝2，必须全局核对映射，并保留输出图片可读性。

## 5. 其他浪费

### 5.1 内嵌图先写 JPEG，之后才被覆盖过滤

**位置：** `LocalExtractor.ts:863–909`；`pdf_page.cpp:294–354`；`image_ops.cpp:82–93`。

**现状：** extractImages 先解码、转换并写出所有满足 minDim 的图片；随后导出完整 figure PNG，最后跳过被整图、表格或排除区覆盖的内嵌图。被跳过的 JPEG 已付出编码与写盘成本。该调用还重新解释同页。

**建议改法：** 先获取 bbox/尺寸元信息，选定保留对象后再编码导出，复用现有能力。复用 display list 放到细分计时之后考虑。

**预期收益：** **推测，需实测。** 本样本上限为整个 image_ops 的7.2 ms/页；实际只省被丢弃图片的部分，目前无法给点估计。

**验证方法：** 拆分枚举、decode、encode、写盘计时，统计导出后丢弃的像素量；比较最终图、图注和 bbox。

**风险：** completeFigureRegions 需要全部元信息；不能简单改成“只有 imageDets 才提取内嵌图”，否则可能漏图。

### 5.2 预检删除抽样缓存，导致重复 extractPage

**位置：** `LocalExtractor.ts:400–436,446–455,468–469`。

**现状：** 跨文档最多5页抽样，除第0页外立即删缓存，字体抽样或主循环又提取一次，包含 RGB 渲染。

**建议改法：** 保留最多4张抽样页直到正常消费，复用完整结果。

**预期收益：** **推测，需实测。** 每篇约 `4×6.6＝26.4 ms`，6篇/156页约 **1.0 ms/页**，另省少量repair。

**验证方法：** 对比 page_text 调用数、预检与字号结果、RSS。

**风险：** 每篇额外约24 MB RGB及文字对象；取消/失败时释放，避免扩成整篇缓存。

## 验证顺序

1. 分别验证有效 OpenMP CPU 和可分发 Vulkan 包，选择 TATR 路径。
2. 独立验证 mask 裁图，记录分区、覆盖、Run 时间与输出。
3. 在选定后端上测一页流水线，单独验收相同输入重试复用。
4. 冷启动缓存单独报告；内存、渲染和图像导出优化以细分计时决定。

沿用43页逐框对照、156页热态计时和300篇JATS质量回归。同一时段交替多轮，报告墙钟、p50/p95和RSS；已有±15–30%波动，单轮小差异不足以证明提速。



