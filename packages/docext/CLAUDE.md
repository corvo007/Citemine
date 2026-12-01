# @citemine/docext

本目录专属约束，读到本目录文件时自动加载；跨目录规则在仓库根目录 `CLAUDE.md`。

## 管线

```
PDF → MuPDF（渲染 / 结构化文字 / 嵌入图片）
    → PP-DocLayoutV3（ORT：DML / CoreML ML Program / CPU，25 类版面）
    → TATR（NCNN：Vulkan / Metal / CPU，表格结构；11-11 起默认 PubTables-v2 微调版，表头框按重叠去重）+ MuPDF 文字匹配 → Markdown 表格
    → PostProcessor → ParaSplit → TextAssembler → ContentRegion[]
```

最后一行的 TS 后处理在 `src/Providers/OCR/`，不在本包；native addon 只经 `src/Lib/Docext.ts` 加载。

包在 `packages/docext/`，GitHub Actions 三平台预编译（win32-x64、darwin-arm64、linux-x64；12-01 起不发 Intel Mac）；模型在 `resources/models/`（Git LFS）。有 GPU 用 GPU，否则 CPU，`CITEMINE_FORCE_CPU=1` 强制 CPU。**docext 不带也不链接 ORT**：`initLayout` 按路径打开 `onnxruntime-node`（peerDependency）自带的那份库、按名字取 `OrtGetApiBase`，整个进程只有一份 ORT；头文件版本由 `setup-deps.mjs` 从 `yarn.lock` 读，不能高于运行库（`docs/plans/2026-12-01-unified-inference-runtime.md`）。

## 教训（全文见 `docs/architecture-lessons.md`）

- **#71** 加速后端先看节点覆盖率与分区数，再看毫秒；换精度的后端与 CPU 逐框比对
- **#79** 构建选项不等于二进制能力：发布的原生二进制用 `nm` / `otool` / 反汇编核实关键能力（线程运行时、GPU 驱动链、动态库路径），构建日志里的 ON 和源码里的 `num_threads = 4` 都不是证据
- **#82** DETR 类检测器（TATR）没有硬 NMS：对重叠会改变语义的类目（如表头），后处理按类目做几何去重、保留紧凑框；局部变差逐个看真实样例找机制，不打启发式补丁
