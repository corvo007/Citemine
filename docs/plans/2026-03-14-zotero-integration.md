# Zotero 集成与联动

**日期**: 2026-03-14
**状态**: 规划中
**前置**: 多论文库支持完成后

## 动机

用户使用 Zotero 管理文献库是学术工作流的标配。CiteMine 需要和 Zotero 双向联动：
1. **从 Zotero 导入** — 用户已有大量文献在 Zotero，不想重新下载/OCR
2. **向 Zotero 导出** — CiteMine 在线搜索下载的论文自动加入 Zotero，保持文献管理统一
3. **同步状态** — Zotero 里新加的论文自动出现在 CiteMine，CiteMine 里的论文元数据回写 Zotero

## Zotero API 调研

### 三种接入方式

| 方式 | 端点 | 读 | 写 | 需要 Zotero 运行 |
|------|------|---|---|-----------------|
| **Zotero 7 Local HTTP API** | `http://localhost:23119/api/...` | ✅ | ⚠️ 计划中 | 是 |
| **Zotero Web API v3** | `https://api.zotero.org/...` | ✅ | ✅ | 否（云端） |
| **直接读 SQLite** | `~/Zotero/zotero.sqlite` | ✅ | ❌（不推荐） | 否 |

### 推荐方案：三层 fallback

1. **Zotero 运行中** → Local HTTP API（`localhost:23119`），读写都走这个
2. **Zotero 未运行但有云端 key** → Web API（`api.zotero.org`），需要 API key
3. **离线且无 key** → 直读 `zotero.sqlite`（只读，定位 PDF 文件 + 元数据）

### Local HTTP API（Zotero 7，推荐）

```bash
# 检测 Zotero 是否运行
curl -s http://localhost:23119/api/users/0/items?limit=1

# 获取所有论文
curl http://localhost:23119/api/users/0/items?itemType=journalArticle&limit=100

# 获取附件（PDF）
curl http://localhost:23119/api/users/0/items/{itemKey}/children

# 搜索
curl http://localhost:23119/api/users/0/items?q=quantum+error+correction&qmode=everything

# 获取集合（文件夹）
curl http://localhost:23119/api/users/0/collections
```

- 和 Web API v3 格式完全一致，可复用同一套代码
- 不需要分页（本地 API 无限制）
- 可获取 saved search 的实际结果（Web API 做不到）
- 无需认证（本地回环）

### Web API v3（云端，用于写入）

```bash
# 创建新 item
POST https://api.zotero.org/users/{userID}/items
Authorization: Bearer {apiKey}
Content-Type: application/json

[{
  "itemType": "journalArticle",
  "title": "...",
  "creators": [{"creatorType": "author", "firstName": "...", "lastName": "..."}],
  "DOI": "10.1234/...",
  "date": "2024",
  "publicationTitle": "Nature"
}]

# 上传 PDF 附件
POST https://api.zotero.org/users/{userID}/items
[{
  "itemType": "attachment",
  "linkMode": "imported_file",
  "parentItem": "{parentItemKey}",
  "title": "Full Text PDF",
  "contentType": "application/pdf",
  "filename": "paper.pdf"
}]
# 然后 POST 文件到返回的 upload URL
```

## 功能设计

### Phase 1: 从 Zotero 导入（只读）

**触发方式**：
- `POST /api/libraries/import-zotero` — 按集合或全量导入

**流程**：
1. 检测 Zotero（Local API → fallback SQLite）
2. 列出 Zotero 集合，用户选择要导入的
3. 获取集合内论文的元数据 + PDF 附件路径
4. PDF 复制到 CiteMine Library 目录
5. 通过 `runIngestionPipeline` 跑 OCR + embedding
6. 元数据（DOI、作者、年份、期刊）直接写入 works 表，不需要再搜索

**PDF 定位**（Zotero 存储结构）：
```
~/Zotero/storage/{8-char-key}/filename.pdf
```
Local API 返回的 attachment data 里有 `path` 字段指向实际文件。

### Phase 2: 向 Zotero 导出（写入）

**触发方式**：
- 在线搜索下载的论文自动加入 Zotero（可配置开关）
- 手动：`POST /api/libraries/export-zotero`

**流程**：
1. 用 Web API 创建 item（元数据）
2. 上传 PDF 作为 attachment
3. 记录 `zoteroItemKey` 到 CiteMine works 表，建立双向映射

**需要**：Zotero API key + userID（在 settings 里配置）

### Phase 3: 增量同步

**定期检查**（可配置间隔，默认 30 分钟）：

- **Zotero → CiteMine**：用 `If-Modified-Since-Version` 检查新增/修改的 item，增量导入
- **CiteMine → Zotero**：新 ingest 的论文自动推到 Zotero（如果开启了自动导出）
- **冲突处理**：元数据以 Zotero 为准（Zotero 是文献管理的 single source of truth），CiteMine 只管全文检索和 AI 分析

### 配置

```json
// providers.json
{
  "zotero": {
    "enabled": true,
    "apiKey": "",
    "userId": "",
    "autoExport": true,
    "syncIntervalMinutes": 30,
    "zoteroDataDir": "~/Zotero"
  }
}
```

## API

```
POST /api/zotero  { action: "status" }          → 检测 Zotero 连接状态
POST /api/zotero  { action: "collections" }      → 列出 Zotero 集合
POST /api/zotero  { action: "import", collection: "..." }  → 导入指定集合
POST /api/zotero  { action: "export", workIds: [...] }     → 导出论文到 Zotero
POST /api/zotero  { action: "sync" }             → 手动触发增量同步
```

## 不做

- 不做 Zotero 的完整替代（分类、标签、笔记管理留在 Zotero）
- 不做 Zotero Web Library（浏览器版）集成
- 不做 Mendeley/EndNote 集成（优先级低）
- 不直接写 Zotero SQLite（官方明确不推荐，会导致数据损坏）

## 参考

- [Zotero Web API v3](https://www.zotero.org/support/dev/web_api/v3/basics)
- [Zotero 7 Local HTTP API](https://groups.google.com/g/zotero-dev/c/ElvHhIFAXrY)
- [Zotero Direct SQLite Access](https://www.zotero.org/support/dev/client_coding/direct_sqlite_database_access)
- [ZotServer Plugin](https://forums.zotero.org/discussion/97980/new-plugin-zotserver-for-local-zotero-integrations)
