# @citemine/docext

本目录专属规范在读取本目录文件时自动加载；跨目录规范见仓库根目录 `CLAUDE.md`。

## 处理管线

```
PDF → MuPDF（渲染 / 结构化文字 / 嵌入图片）
    → PP-DocLayoutV3（ORT：DML / CoreML ML Program / Linux 有 GPU 时 WebGPU / CPU，25 类版面）
    → TATR（ORT，同上；`tatr_structure.onnx`，权重以 fp16 存储、加载时转为 fp32；2026-11-11 起默认采用 PubTables-v2 微调版，表头框按重叠去重）+ MuPDF 文字匹配 → Markdown 表格
    → PostProcessor → ParaSplit → TextAssembler → ContentRegion[]
```

最后一步的 TypeScript 后处理位于 `src/Providers/OCR/`，不在本包内；原生插件仅经由 `src/Lib/Native/Docext.ts` 加载。

本包位于 `packages/docext/`，由 GitHub Actions 预编译三平台产物（`win32-x64`、`darwin-arm64`、`linux-x64`；2026-12-01 起停止发布 Intel Mac）；模型权重存于 Hugging Face `Corvo007/citemine-models`，应用首次使用时下载到数据目录的 `models/`（开发为仓库 `data/models/`，清单 `resources/local-models.json`，`src/Lib/LocalModels/`）。运行时优先启用 GPU 加速，未检测到时回退至 CPU，设置 `CITEMINE_FORCE_CPU=1` 可强制使用 CPU。**进程内唯一推理运行时**：ORT 1.31.1 动态库随平台包与 `docext.node` 同目录分发（运行库取自 `onnxruntime-node` npm 包，头文件取自 NuGet，详见 `setup-deps.mjs`；NuGet 的 Windows 与 Linux 版本仅含 CPU），原生插件不静态链接该库，而是由 `initOnnxRuntime` 按路径动态加载并按符号名解析 `OrtGetApiBase`，头文件版本不得高于运行库版本。会话配置（CoreML ML Program 及编译缓存、DirectML、WebGPU）与 GPU 回退逻辑（启用 GPU 时先试跑，空白输入异常或 WebGPU 慢于 CPU 时回退至 CPU）均收敛于 `ort_runtime.cpp`；宿主模型（如语篇分类器）经由 `createSession` 与 `runSession` 调用。原生插件可能被多个工作线程独立加载：抽取模型与 MuPDF 资源归属调用 `initLayout` 的线程，其他线程退出时不得释放它们；ORT 运行库与环境由各会话（`ModelSession`）共同持有，待最后线程退出且全部会话与在途推理完成后方可关闭（详见 `docs/plans/2026-12-01-unified-inference-runtime.md` 与 `docs/reports/2026-12-02-unified-ort-review.md`）。

## 工程教训（全文见 `docs/architecture-lessons.md`）

- **#71** 评估加速后端时须先核查节点覆盖率与分区数，再比较毫秒耗时；涉及精度变化的后端须与 CPU 结果逐框比对。
- **#79** 构建选项不等价于二进制实际能力：发布原生二进制前须以 `nm`、`otool` 或反汇编核实关键能力（线程运行时、GPU 驱动链、动态库路径），构建日志中的 `ON` 与源码中的 `num_threads = 4` 均不足为证。
- **#82** DETR 类检测器（如 TATR）不具备硬非极大值抑制（NMS）：对于重叠会改变语义的类别（如表头），后处理须按类别执行几何去重并保留紧凑框；局部退化须逐例排查真实样本定位机制，不叠加启发式补丁。
