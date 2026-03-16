# 多论文库（主题论文库）支持

**日期**: 2026-03-14
**状态**: 规划中
**前置**: Phase 7 (OHR-Bench) 完成后

## 动机

当前所有论文存在一个全局库（`data/app.db` + `data/lancedb/`）。用户可能同时研究多个不相关的课题（如量子计算、蛋白质设计、LLM 对齐），全局库会导致：

1. **检索噪声** — 搜 "error correction" 可能召回蛋白质折叠相关的 "error"
2. **管理混乱** — 无法按课题浏览、导出、删除
3. **存储膨胀** — 不相关论文的 embedding 占用 LanceDB 空间，拖慢 ANN 搜索

## 设计

### 核心概念：Library（论文库）

```
data/
  files/                  ← 全局文件存储（PDF + media），所有 Library 共享
    papers/
      {content-hash}.pdf  ← 按内容 hash 命名，天然去重
    media/
      {content-hash}/     ← OCR 提取的图片等
  libraries/
    quantum-computing/
      app.db              ← SQLite（元数据 + FTS5，引用 files/ 里的路径）
      lancedb/            ← LanceDB（向量）
    protein-design/
      app.db
      lancedb/
  global/
    settings.db           ← 全局设置（不随 library 切换）
```

**文件只存一份**：PDF 和 media 文件按 content hash 存在全局 `data/files/` 目录，DB 记录路径引用。同一篇论文被多个 Library 引用时，文件不复制，只增加一条 DB 记录。跨 Library 导入 = 复制 DB 元数据 + embedding，不复制文件。

### Library 生命周期

| 操作 | 说明 |
|------|------|
| 创建 | 指定名称 + 可选描述，自动初始化空 DB |
| 切换 | 热切换当前 Library，不重启服务 |
| 导入 | 从全局库或其他 Library 按 DOI/标题导入论文（复制 DB 记录 + embedding，文件不复制） |
| 导出 | 导出为 ZIP（PDF + 元数据 JSON），可导入到其他 CiteMine 实例 |
| 删除 | 删除 Library 的 DB + LanceDB，共享文件不删除（引用计数为 0 时可 GC） |
| 合并 | 将一个 Library 的论文合并到另一个（去重） |

### API

```
POST /api/libraries       { action: "list" | "create" | "switch" | "delete" | "export" | "import", ... }
GET  /api/libraries/current    当前 Library 信息
```

### 实现要点

1. **DB Client 改为 Library-aware** — `getDb()` 根据当前 Library 路径返回对应的 SQLite/LanceDB 实例
2. **Settings 全局化** — 设置（LLM 连接、provider 配置）不随 Library 切换，存在 `global/settings.db`
3. **查询隔离** — 每次查询只搜索当前 Library 的 FTS5 和 LanceDB
4. **在线搜索入库** — 下载的论文存入当前 Library
5. **跨库搜索（可选）** — 高级模式：同时搜索多个 Library，结果标注来源

### 迁移策略

- 现有 `data/` 目录自动成为 "Default" Library
- 不破坏现有数据，首次启动自动迁移
- `data/global/settings.db` 从 `data/app.db` 的 settings 表拆出

### 不做

- 不做 Library 内的子分类/标签系统（用 Zotero 管理分类）
- 不做多 Library 同时查询的常态化支持（太复杂，需求不明确）
- 不做 Library 权限/共享（单用户桌面应用）
