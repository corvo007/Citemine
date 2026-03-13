# Paper-QA Web UI 后端详细设计

## 背景

为 paper-qa 项目构建 Web UI 后端，实现：
1. 提问 → 混合检索（本地 + 在线）
2. 在线检索并自动下载论文
3. 自动筛选相关段落、图、表
4. 元数据筛选（日期、期刊分区等）
5. AI 总结 + topX 相关段落、图、表展示

**技术栈**：
- FastAPI + SQLAlchemy + SQLite
- 异步 I/O (asyncio + httpx)
- SSE 流式响应

## 数据库设计

### 表结构

**queries** - 查询历史（仅用于浏览，不用于缓存）
```sql
CREATE TABLE queries (
    id TEXT PRIMARY KEY,              -- UUID
    question TEXT NOT NULL,
    search_mode TEXT NOT NULL,        -- local/online/hybrid
    status TEXT NOT NULL,             -- pending/running/completed/failed
    answer TEXT,
    raw_answer TEXT,
    references TEXT,
    cost REAL,
    duration REAL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP,
    error_message TEXT
);
```

**contexts** - 证据上下文
```sql
CREATE TABLE contexts (
    id TEXT PRIMARY KEY,              -- pqac-xxx
    query_id TEXT NOT NULL,
    summary TEXT NOT NULL,            -- LLM 生成的摘要
    score INTEGER NOT NULL,           -- 0-10
    source_text TEXT,                 -- 原始文本块
    doc_title TEXT,
    doc_authors TEXT,                 -- JSON array
    doc_year INTEGER,
    doc_journal TEXT,
    doc_doi TEXT,
    doc_citation TEXT,
    doc_source_quality INTEGER,
    FOREIGN KEY (query_id) REFERENCES queries(id) ON DELETE CASCADE
);
```

**media** - 图表数据（文件系统存储）
```sql
CREATE TABLE media (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    context_id TEXT NOT NULL,
    media_index INTEGER NOT NULL,
    media_type TEXT NOT NULL,         -- image/table
    file_path TEXT,                   -- 图片文件路径
    table_markdown TEXT,              -- 表格 markdown
    description TEXT,
    page_num INTEGER,
    FOREIGN KEY (context_id) REFERENCES contexts(id) ON DELETE CASCADE,
    UNIQUE(context_id, media_index)
);
```

**papers** - 论文库（已移除，直接使用 paper-qa 索引）

**query_filters** - 查询筛选条件
```sql
CREATE TABLE query_filters (
    query_id TEXT PRIMARY KEY,
    min_year INTEGER,
    max_year INTEGER,
    min_citation_count INTEGER,
    min_source_quality INTEGER,
    exclude_retracted BOOLEAN,
    FOREIGN KEY (query_id) REFERENCES queries(id) ON DELETE CASCADE
);
```

## 后端项目结构

```
backend/
├── pyproject.toml
├── alembic.ini                        # 数据库迁移配置
├── alembic/
│   └── versions/                      # 迁移脚本
├── app/
│   ├── __init__.py
│   ├── main.py                        # FastAPI 应用
│   ├── config.py                      # 配置管理
│   ├── database.py                    # SQLAlchemy 引擎和会话
│   ├── models/
│   │   ├── __init__.py
│   │   ├── query.py                   # Query, Context ORM 模型
│   │   ├── media.py                   # Media ORM 模型
│   │   └── paper.py                   # Paper ORM 模型
│   ├── schemas/
│   │   ├── __init__.py
│   │   ├── query.py                   # Pydantic 请求/响应模型
│   │   ├── paper.py
│   │   └── media.py
│   ├── crud/
│   │   ├── __init__.py
│   │   ├── query.py                   # 查询 CRUD 操作
│   │   ├── context.py                 # 上下文 CRUD
│   │   ├── media.py                   # 媒体 CRUD
│   │   └── paper.py                   # 论文 CRUD
│   ├── services/
│   │   ├── __init__.py
│   │   ├── query_executor.py          # 核心：执行 paper-qa agent
│   │   ├── semantic_scholar.py        # S2 API 集成
│   │   ├── paper_downloader.py        # PDF 下载服务
│   │   └── sse_manager.py             # SSE 事件管理
│   ├── routes/
│   │   ├── __init__.py
│   │   ├── queries.py                 # 查询接口
│   │   ├── papers.py                  # 论文管理接口
│   │   └── media.py                   # 媒体接口
│   └── dependencies.py                # FastAPI 依赖注入
```

## API 接口设计

### 1. 查询接口 (routes/queries.py)

**POST /api/queries** - 提交查询
```python
Request:
{
  "question": "What are the latest advances in immunology?",
  "search_mode": "hybrid",  # local/online/hybrid
  "filters": {
    "min_year": 2020,
    "max_year": 2024,
    "min_citation_count": 10,
    "min_source_quality": 2,
    "exclude_retracted": true
  },
  "top_k": 5
}

Response:
{
  "query_id": "uuid",
  "status": "pending"
}
```

**GET /api/queries/{query_id}/stream** - SSE 流式进度
```
事件类型：
- status: {"step": "searching", "detail": "..."}
- evidence: {"context_id": "...", "summary": "...", "score": 8}
- answer: {"answer": "...", "references": "..."}
- error: {"message": "..."}
- done: {}
```

**GET /api/queries/{query_id}** - 获取查询结果
```python
Response:
{
  "id": "uuid",
  "question": "...",
  "status": "completed",
  "answer": "...",
  "references": "...",
  "cost": 0.05,
  "duration": 12.3,
  "contexts": [
    {
      "id": "pqac-xxx",
      "summary": "...",
      "score": 8,
      "source_text": "...",
      "doc_title": "...",
      "doc_authors": ["..."],
      "doc_year": 2023,
      "media": [
        {
          "media_index": 0,
          "media_type": "image",
          "url": "/api/media/{context_id}/0",
          "description": "..."
        }
      ]
    }
  ]
}
```

**GET /api/queries** - 查询历史列表
```python
Query params: ?limit=20&offset=0
Response: {
  "total": 100,
  "items": [...]
}
```

### 2. 论文管理接口 (routes/papers.py)

**GET /api/papers** - 列出已索引论文
**POST /api/papers/upload** - 上传 PDF
**POST /api/papers/search** - 在线搜索论文（Semantic Scholar）
**POST /api/papers/import** - 导入在线论文
**DELETE /api/papers/{paper_id}** - 删除论文

### 3. 媒体接口 (routes/media.py)

**GET /api/media/{context_id}/{media_index}** - 获取图表
```python
Response: PNG 字节流 (Content-Type: image/png)
```

## 核心服务层设计

### 1. query_executor.py - 查询执行器

这是最核心的模块，负责：
- 包装 paper-qa 的 `run_agent`
- 注入 SSE 回调
- 提取并保存媒体数据
- 持久化查询结果

```python
class QueryExecutor:
    def __init__(self, db: AsyncSession, settings: Settings):
        self.db = db
        self.settings = settings
        self.sse_manager = SSEManager()

    async def execute_query(
        self,
        query_id: str,
        question: str,
        search_mode: str,
        filters: MetadataFilters | None
    ) -> None:
        """后台任务执行查询"""

        # 1. 更新查询状态为 running
        await crud.query.update_status(self.db, query_id, "running")

        try:
            # 2. 构建 paper-qa Settings
            pqa_settings = self._build_pqa_settings(filters)

            # 3. 创建 Docs 实例
            docs = Docs()

            # 4. 如果是 online/hybrid 模式，先搜索并下载论文
            if search_mode in ("online", "hybrid"):
                await self._search_and_download(question, docs)

            # 5. 注入回调
            pqa_settings.agent.callbacks = self._build_callbacks(query_id)
            runner_kwargs = self._build_runner_callbacks(query_id)

            # 6. 执行 agent
            response = await run_agent(
                docs, question, pqa_settings, **runner_kwargs
            )

            # 7. 保存结果到数据库
            await self._save_results(query_id, response)

            # 8. 发送完成事件
            await self.sse_manager.emit(query_id, "done", {})

        except Exception as e:
            await crud.query.update_status(
                self.db, query_id, "failed", error_message=str(e)
            )
            await self.sse_manager.emit(query_id, "error", {"message": str(e)})

    def _build_callbacks(self, query_id: str) -> dict:
        """构建 paper-qa agent 回调"""
        return {
            "gather_evidence_completed": [
                lambda state: asyncio.create_task(
                    self._on_evidence_gathered(query_id, state)
                )
            ],
            "gen_answer_completed": [
                lambda state: asyncio.create_task(
                    self._on_answer_generated(query_id, state)
                )
            ]
        }

    async def _on_evidence_gathered(self, query_id: str, state: EnvironmentState):
        """证据收集完成回调 - 提取并保存媒体"""
        for ctx in state.session.contexts:
            # 保存 context 到数据库
            await crud.context.create(self.db, query_id, ctx)

            # 提取并保存媒体
            for i, media in enumerate(ctx.text.media):
                await crud.media.create(
                    self.db, ctx.id, i, media
                )

            # 发送 SSE 事件
            await self.sse_manager.emit(query_id, "evidence", {
                "context_id": ctx.id,
                "summary": ctx.context,
                "score": ctx.score
            })

    async def _on_answer_generated(self, query_id: str, state: EnvironmentState):
        """答案生成完成回调"""
        await self.sse_manager.emit(query_id, "answer", {
            "answer": state.session.answer,
            "references": state.session.references
        })
```

### 2. sse_manager.py - SSE 事件管理器

```python
class SSEManager:
    """管理 SSE 连接和事件分发"""

    def __init__(self):
        self._queues: dict[str, asyncio.Queue] = {}

    def create_queue(self, query_id: str) -> asyncio.Queue:
        """为查询创建事件队列"""
        queue = asyncio.Queue()
        self._queues[query_id] = queue
        return queue

    def get_queue(self, query_id: str) -> asyncio.Queue | None:
        """获取查询的事件队列"""
        return self._queues.get(query_id)

    async def emit(self, query_id: str, event_type: str, data: dict):
        """发送事件到队列"""
        queue = self._queues.get(query_id)
        if queue:
            await queue.put({"type": event_type, "data": data})

    def cleanup(self, query_id: str):
        """清理队列"""
        self._queues.pop(query_id, None)
```

### 3. semantic_scholar.py - Semantic Scholar 集成

```python
class SemanticScholarService:
    BASE_URL = "https://api.semanticscholar.org/graph/v1"

    async def search_papers(
        self,
        query: str,
        limit: int = 10,
        min_year: int | None = None,
        max_year: int | None = None,
        open_access_only: bool = False
    ) -> list[dict]:
        """搜索论文"""
        params = {
            "query": query,
            "limit": limit,
            "fields": "paperId,title,abstract,year,authors,citationCount,openAccessPdf,externalIds,venue"
        }

        if min_year or max_year:
            year_filter = f"{min_year or ''}-{max_year or ''}"
            params["year"] = year_filter

        if open_access_only:
            params["openAccessPdf"] = ""

        async with httpx.AsyncClient() as client:
            resp = await client.get(
                f"{self.BASE_URL}/paper/search",
                params=params,
                headers=self._get_headers()
            )
            resp.raise_for_status()
            data = resp.json()

        return data.get("data", [])

    def _get_headers(self) -> dict:
        """获取 API headers（包含 API key）"""
        # 从环境变量读取 S2_API_KEY
        api_key = os.getenv("S2_API_KEY")
        if api_key:
            return {"x-api-key": api_key}
        return {}
```

### 4. paper_downloader.py - 论文下载服务

```python
class PaperDownloader:
    def __init__(self, paper_dir: Path):
        self.paper_dir = paper_dir

    async def download_paper(
        self,
        pdf_url: str | None,
        doi: str | None,
        title: str | None
    ) -> Path | None:
        """下载论文 PDF"""

        # 如果没有 PDF URL，尝试通过 DOI 从 Unpaywall 获取
        if not pdf_url and doi:
            pdf_url = await self._resolve_pdf_from_doi(doi)

        if not pdf_url:
            return None

        # 下载 PDF
        async with httpx.AsyncClient(follow_redirects=True, timeout=30.0) as client:
            resp = await client.get(pdf_url)
            resp.raise_for_status()

        # 保存文件
        filename = self._sanitize_filename(title or doi or "paper") + ".pdf"
        dest = self.paper_dir / filename
        dest.write_bytes(resp.content)

        return dest

    async def _resolve_pdf_from_doi(self, doi: str) -> str | None:
        """通过 Unpaywall 解析 DOI 到 PDF URL"""
        email = os.getenv("UNPAYWALL_EMAIL", "user@example.com")
        url = f"https://api.unpaywall.org/v2/{doi}?email={email}"

        async with httpx.AsyncClient() as client:
            resp = await client.get(url)
            if resp.status_code == 200:
                data = resp.json()
                best_oa = data.get("best_oa_location")
                if best_oa:
                    return best_oa.get("url_for_pdf")
        return None

    def _sanitize_filename(self, name: str) -> str:
        """清理文件名"""
        return "".join(c for c in name if c.isalnum() or c in (' ', '-', '_'))[:100]
```

## CRUD 层设计

### crud/query.py
```python
async def create(db: AsyncSession, question: str, search_mode: str, filters: dict | None) -> str:
    """创建查询记录，返回 query_id"""
    query_id = str(uuid.uuid4())
    query = Query(
        id=query_id,
        question=question,
        search_mode=search_mode,
        status="pending"
    )
    db.add(query)

    if filters:
        query_filter = QueryFilter(query_id=query_id, **filters)
        db.add(query_filter)

    await db.commit()
    return query_id

async def update_status(db: AsyncSession, query_id: str, status: str, **kwargs):
    """更新查询状态"""
    result = await db.execute(select(Query).where(Query.id == query_id))
    query = result.scalar_one_or_none()
    if query:
        query.status = status
        for key, value in kwargs.items():
            setattr(query, key, value)
        await db.commit()

async def get_query(db: AsyncSession, query_id: str) -> Query | None:
    """获取查询详情"""
    result = await db.execute(
        select(Query).where(Query.id == query_id)
    )
    return result.scalar_one_or_none()

async def list_queries(db: AsyncSession, limit: int, offset: int) -> tuple[list[Query], int]:
    """查询历史列表（支持分页）"""
    # 获取总数
    count_result = await db.execute(select(func.count(Query.id)))
    total = count_result.scalar()

    # 获取分页数据
    result = await db.execute(
        select(Query)
        .order_by(Query.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    queries = result.scalars().all()

    return queries, total
```

### crud/context.py
```python
async def create(db: AsyncSession, query_id: str, context: Context) -> str:
    """保存证据上下文"""

async def get_by_query(db: AsyncSession, query_id: str) -> list[Context]:
    """获取查询的所有上下文"""
```

### crud/media.py
```python
async def create(db: AsyncSession, context_id: str, media_index: int, media: ParsedMedia):
    """保存媒体数据到文件系统"""
    media_dir = Path("./media")
    media_dir.mkdir(exist_ok=True)

    if media.data:
        # 保存图片
        file_path = media_dir / f"{context_id}_{media_index}.png"
        file_path.write_bytes(media.data)

        # 数据库存路径
        db_media = Media(
            context_id=context_id,
            media_index=media_index,
            media_type="image",
            file_path=str(file_path),
            description=media.info.get("enriched_description"),
            page_num=media.info.get("page_num")
        )
    elif media.text:
        # 表格存 markdown
        db_media = Media(
            context_id=context_id,
            media_index=media_index,
            media_type="table",
            table_markdown=media.text,
            description=media.info.get("enriched_description")
        )

    db.add(db_media)
    await db.commit()

async def get(db: AsyncSession, context_id: str, media_index: int) -> Media | None:
    """获取媒体"""
```

### crud/paper.py（已移除，直接使用 paper-qa 索引）

## 路由实现要点

### routes/queries.py

```python
@router.post("/queries")
async def create_query(
    request: QueryRequest,
    db: AsyncSession = Depends(get_db),
    executor: QueryExecutor = Depends(get_executor)
):
    # 1. 创建查询记录
    query_id = await crud.query.create(db, request.question, request.search_mode, request.filters)

    # 2. 启动后台任务
    asyncio.create_task(
        executor.execute_query(query_id, request.question, request.search_mode, request.filters)
    )

    return {"query_id": query_id, "status": "pending"}


@router.get("/queries/{query_id}/stream")
async def stream_query(query_id: str, sse_manager: SSEManager = Depends()):
    queue = sse_manager.get_queue(query_id)
    if not queue:
        # 如果没有队列，说明查询已完成或不存在，返回 404
        raise HTTPException(404)

    async def event_generator():
        try:
            while True:
                event = await queue.get()
                yield f"event: {event['type']}\ndata: {json.dumps(event['data'])}\n\n"
                if event['type'] == 'done':
                    break
        finally:
            sse_manager.cleanup(query_id)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    )


@router.get("/queries/{query_id}")
async def get_query(query_id: str, db: AsyncSession = Depends(get_db)):
    query = await crud.query.get_query(db, query_id)
    if not query:
        raise HTTPException(404)

    # 构建响应，包含 contexts 和 media URLs
    contexts = await crud.context.get_by_query(db, query_id)

    return {
        "id": query.id,
        "question": query.question,
        "status": query.status,
        "answer": query.answer,
        "references": query.references,
        "cost": query.cost,
        "duration": query.duration,
        "created_at": query.created_at,
        "completed_at": query.completed_at,
        "contexts": [
            {
                "id": ctx.id,
                "summary": ctx.summary,
                "score": ctx.score,
                "source_text": ctx.source_text,
                "doc_title": ctx.doc_title,
                "doc_authors": json.loads(ctx.doc_authors) if ctx.doc_authors else [],
                "doc_year": ctx.doc_year,
                "doc_journal": ctx.doc_journal,
                "doc_doi": ctx.doc_doi,
                "media": [
                    {
                        "media_index": m.media_index,
                        "media_type": m.media_type,
                        "url": f"/api/media/{ctx.id}/{m.media_index}",
                        "description": m.description
                    }
                    for m in ctx.media
                ]
            }
            for ctx in contexts
        ]
    }


@router.get("/queries")
async def list_queries(
    db: AsyncSession = Depends(get_db),
    limit: int = 20,
    offset: int = 0
):
    """查询历史列表（支持分页）"""
    queries, total = await crud.query.list_queries(db, limit, offset)

    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": [
            {
                "id": q.id,
                "question": q.question,
                "status": q.status,
                "search_mode": q.search_mode,
                "created_at": q.created_at,
                "completed_at": q.completed_at,
                "duration": q.duration
            }
            for q in queries
        ]
    }
```

### routes/papers.py

```python
@router.post("/papers/upload")
async def upload_papers(
    files: list[UploadFile],
    config: Config = Depends(get_config)
):
    uploaded = []
    for file in files:
        # 保存文件到 paper_directory
        dest = config.paper_directory / file.filename
        dest.write_bytes(await file.read())
        uploaded.append({"filename": file.filename, "path": str(dest)})

    # 触发索引重建
    asyncio.create_task(rebuild_index(config))

    return {"uploaded": uploaded}


@router.get("/papers")
async def list_papers(settings: Settings = Depends()):
    """直接从 paper-qa 索引读取论文列表"""
    index = await get_directory_index(settings, build=False)
    index_files = await index.index_files

    papers = []
    for file_path, docs_data in index_files.items():
        docs = pickle.loads(docs_data)
        doc = next(iter(docs.docs.values()))
        papers.append({
            "file_location": file_path,
            "title": doc.dockey,
            "citation": doc.citation,
            "docname": doc.docname
        })
    return {"papers": papers}


@router.post("/papers/search")
async def search_papers(
    request: SearchRequest,
    s2_service: SemanticScholarService = Depends()
):
    results = await s2_service.search_papers(
        request.query,
        request.limit,
        request.min_year,
        request.max_year,
        request.open_access_only
    )
    return {"results": results}


@router.post("/papers/import")
async def import_paper(
    request: ImportRequest,
    downloader: PaperDownloader = Depends(),
    config: Config = Depends()
):
    # 下载 PDF
    pdf_path = await downloader.download_paper(
        request.pdf_url, request.doi, request.title
    )

    if not pdf_path:
        raise HTTPException(400, "Failed to download paper")

    # 触发索引重建
    asyncio.create_task(rebuild_index(config))

    return {"path": str(pdf_path), "status": "downloaded"}


@router.delete("/papers/{file_path:path}")
async def delete_paper(file_path: str, config: Config = Depends()):
    """删除论文文件并重建索引"""
    full_path = Path(file_path)
    if full_path.exists():
        full_path.unlink()
        asyncio.create_task(rebuild_index(config))
        return {"status": "deleted"}
    raise HTTPException(404, "Paper not found")
```

### routes/media.py

```python
@router.get("/media/{context_id}/{media_index}")
async def get_media(
    context_id: str,
    media_index: int,
    db: AsyncSession = Depends(get_db)
):
    media = await crud.media.get(db, context_id, media_index)
    if not media:
        raise HTTPException(404)

    if media.media_type == "image":
        # 从文件系统读取图片
        file_path = Path(media.file_path)
        if not file_path.exists():
            raise HTTPException(404, "Media file not found")
        return FileResponse(file_path, media_type="image/png")

    elif media.media_type == "table":
        # 返回表格 markdown
        return {"type": "table", "markdown": media.table_markdown, "description": media.description}
```

## 配置管理 (config.py)

```python
from pydantic_settings import BaseSettings

class Config(BaseSettings):
    # 数据库
    database_url: str = "sqlite+aiosqlite:///./paperqa.db"

    # 论文目录
    paper_directory: Path = Path("./papers")

    # LLM API Keys
    openai_api_key: str | None = None
    anthropic_api_key: str | None = None

    # Semantic Scholar
    s2_api_key: str | None = None

    # Unpaywall
    unpaywall_email: str = "user@example.com"

    # paper-qa 索引目录
    index_directory: Path = Path("./index")

    class Config:
        env_file = ".env"
```

## 数据库初始化 (database.py)

```python
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import declarative_base

Base = declarative_base()

engine = create_async_engine(
    config.database_url,
    echo=False,
    future=True
)

async_session_maker = async_sessionmaker(
    engine, class_=AsyncSession, expire_on_commit=False
)

async def get_db() -> AsyncSession:
    async with async_session_maker() as session:
        yield session

async def init_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
```

## 实现步骤

### Phase 1: 数据库和基础设施 (1天)

1. **项目初始化**
   - 创建 `backend/pyproject.toml`
   - 依赖：fastapi, uvicorn, sqlalchemy[asyncio], aiosqlite, httpx, pydantic-settings
   - 依赖本地 paper-qa: `../paper-qa`

2. **数据库层**
   - `database.py`: SQLAlchemy 引擎和会话
   - `models/`: ORM 模型（Query, Context, Media, Paper）
   - `alembic/`: 迁移脚本
   - 运行 `alembic init` 和首次迁移

3. **配置和依赖注入**
   - `config.py`: Pydantic Settings
   - `dependencies.py`: get_db, get_config, get_executor 等

### Phase 2: 核心查询服务 (2天)

4. **查询执行器**
   - `services/query_executor.py`: QueryExecutor 类
   - 实现 `execute_query()` 方法
   - 注入 paper-qa 回调
   - 媒体数据提取和保存

5. **SSE 管理器**
   - `services/sse_manager.py`: SSEManager 类
   - 队列管理和事件分发

6. **CRUD 层**
   - `crud/query.py`: 查询 CRUD
   - `crud/context.py`: 上下文 CRUD
   - `crud/media.py`: 媒体 CRUD

7. **查询接口**
   - `routes/queries.py`: POST /queries, GET /queries/{id}/stream, GET /queries/{id}
   - `schemas/query.py`: 请求/响应模型

### Phase 3: 论文管理 (1天)

8. **在线搜索服务**
   - `services/semantic_scholar.py`: SemanticScholarService
   - `services/paper_downloader.py`: PaperDownloader

9. **论文管理接口**
   - `crud/paper.py`: 论文 CRUD
   - `routes/papers.py`: 上传、搜索、导入、列表、删除
   - `schemas/paper.py`: 请求/响应模型

10. **媒体接口**
    - `routes/media.py`: GET /media/{context_id}/{media_index}

### Phase 4: 集成和测试 (1天)

11. **主应用**
    - `main.py`: FastAPI 应用，注册路由，CORS，lifespan

12. **端到端测试**
    - 启动服务器
    - 测试查询流程：提交 → SSE 流 → 结果获取
    - 测试论文管理：上传 → 搜索 → 导入
    - 测试媒体获取

## 关键技术要点

### 1. 在线搜索与自动下载

**用户决策**：在 online/hybrid 模式下，搜索后自动下载所有找到的开放获取论文

**实现方案**：
```python
async def _search_and_download(self, question: str, docs: Docs):
    """在线搜索并自动下载论文"""
    # 1. 直接用用户问题搜索 Semantic Scholar
    results = await self.s2_service.search_papers(question, limit=10)

    # 2. 自动下载所有开放获取的论文
    for result in results:
        pdf_url = result.get("openAccessPdf", {}).get("url")
        if pdf_url:
            pdf_path = await self.downloader.download_paper(
                pdf_url,
                result.get("externalIds", {}).get("DOI"),
                result.get("title")
            )
            if pdf_path:
                await docs.aadd(path=str(pdf_path), settings=self.settings)
                await self.sse_manager.emit(
                    self.query_id, "status",
                    {"step": "downloaded", "detail": result["title"]}
                )
```

### 2. 索引管理机制

**paper-qa 索引工作原理**：
- `get_directory_index(settings, build=True)` 会扫描 `paper_directory`
- 如果 `sync_with_paper_directory=True`，自动增量更新索引
- 删除不存在的文件，添加新文件
- 使用 tantivy 全文搜索 + pickle 存储 Docs 对象

**实现方案**：
```python
# 上传/导入论文后，调用索引更新
async def rebuild_index(settings: Settings):
    """触发索引重建/更新"""
    await get_directory_index(settings=settings, build=True)
    # build=True 会自动增量更新，不是全量重建
```

**并发处理**：索引更新期间，查询仍可使用旧索引（paper-qa 内部处理）

### 3. SSE 队列生命周期管理

**用户决策**：实现完整的查询历史浏览功能（分页、搜索、筛选）

**SSE 队列创建时机**（推荐方案）：在 POST /queries 时立即创建队列

**理由**：
- 实现最简单，逻辑清晰
- 用户体验最好，不会丢失任何进度事件
- 配合 TTL 清理机制，内存开销可控
- 查询数量不会太大，内存压力可接受

**实现方案**：
```python
# routes/queries.py
@router.post("/queries")
async def create_query(
    request: QueryRequest,
    db: AsyncSession = Depends(get_db),
    executor: QueryExecutor = Depends(get_executor),
    sse_manager: SSEManager = Depends(get_sse_manager)
):
    # 1. 创建查询记录
    query_id = await crud.query.create(db, request.question, request.search_mode, request.filters)

    # 2. 立即创建 SSE 队列（确保不丢失事件）
    sse_manager.create_queue(query_id)

    # 3. 启动后台任务
    asyncio.create_task(
        executor.execute_query(query_id, request.question, request.search_mode, request.filters)
    )

    return {"query_id": query_id, "status": "pending"}
```
```python
class SSEManager:
    def __init__(self):
        self._queues: dict[str, asyncio.Queue] = {}
        self._created_at: dict[str, float] = {}  # 记录创建时间

    def create_queue(self, query_id: str) -> asyncio.Queue:
        queue = asyncio.Queue()
        self._queues[query_id] = queue
        self._created_at[query_id] = time.time()
        return queue

    def cleanup(self, query_id: str):
        """SSE 连接关闭时清理"""
        self._queues.pop(query_id, None)
        self._created_at.pop(query_id, None)

    async def cleanup_old_queues(self):
        """定期清理超过 1 小时的队列"""
        now = time.time()
        to_remove = [
            qid for qid, created in self._created_at.items()
            if now - created > 3600
        ]
        for qid in to_remove:
            self.cleanup(qid)
```

**启动后台清理任务**：
```python
# main.py
@asynccontextmanager
async def lifespan(app: FastAPI):
    # 启动清理任务
    cleanup_task = asyncio.create_task(periodic_cleanup(sse_manager))
    yield
    cleanup_task.cancel()

async def periodic_cleanup(sse_manager: SSEManager):
    while True:
        await asyncio.sleep(600)  # 每 10 分钟清理一次
        await sse_manager.cleanup_old_queues()
```

### 4. 简化数据库设计 - 移除 papers 表

**用户反馈**：不维护两个数据库，直接用 paper-qa

**调整后的表结构**：
```sql
-- 移除 papers 表
-- 论文信息直接从 paper-qa 索引获取

-- 保留的表：
- queries (查询历史)
- contexts (证据上下文)
- media (图表数据 - 仅存储路径)
- query_filters (查询筛选条件)
```

**论文列表 API 实现**：
```python
@router.get("/papers")
async def list_papers(settings: Settings = Depends()):
    # 直接从 paper-qa 索引读取
    index = await get_directory_index(settings, build=False)
    index_files = await index.index_files

    papers = []
    for file_path, docs_data in index_files.items():
        # docs_data 是 pickle 序列化的 Docs 对象
        docs = pickle.loads(docs_data)
        doc = next(iter(docs.docs.values()))
        papers.append({
            "file_location": file_path,
            "title": doc.title,
            "authors": doc.authors,
            "year": doc.year,
            ...
        })
    return {"papers": papers}
```

### 5. 媒体存储方案 - 文件系统 + 路径

**用户反馈**：文件系统存储 + 数据库存路径

**调整后的 media 表**：
```sql
CREATE TABLE media (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    context_id TEXT NOT NULL,
    media_index INTEGER NOT NULL,
    media_type TEXT NOT NULL,         -- image/table
    file_path TEXT,                   -- 文件系统路径（图片）
    table_markdown TEXT,              -- 表格 markdown
    description TEXT,
    page_num INTEGER,
    FOREIGN KEY (context_id) REFERENCES contexts(id) ON DELETE CASCADE,
    UNIQUE(context_id, media_index)
);
```

**存储逻辑**：
```python
async def save_media(context_id: str, media_index: int, media: ParsedMedia):
    """保存媒体到文件系统"""
    if media.data:
        # 保存图片到文件系统
        media_dir = Path("./media")
        media_dir.mkdir(exist_ok=True)

        file_path = media_dir / f"{context_id}_{media_index}.png"
        file_path.write_bytes(media.data)

        # 数据库只存路径
        await crud.media.create(db, context_id, media_index, {
            "media_type": "image",
            "file_path": str(file_path),
            "description": media.info.get("enriched_description"),
            "page_num": media.info.get("page_num")
        })

    if media.text:
        # 表格直接存 markdown
        await crud.media.create(db, context_id, media_index, {
            "media_type": "table",
            "table_markdown": media.text,
            ...
        })
```

**获取媒体**：
```python
@router.get("/media/{context_id}/{media_index}")
async def get_media(context_id: str, media_index: int, db: AsyncSession = Depends()):
    media = await crud.media.get(db, context_id, media_index)
    if not media:
        raise HTTPException(404)

    # 从文件系统读取
    file_path = Path(media.file_path)
    if not file_path.exists():
        raise HTTPException(404)

    return FileResponse(file_path, media_type="image/png")
```



```python
async def _search_and_download(self, question: str, docs: Docs):
    """在线搜索并下载论文（使用 paper-qa 的查询改写）"""

    # 1. 让 paper-qa 的 LLM 生成搜索查询
    # 复用 PaperSearch 工具的查询生成逻辑
    search_query = await self._generate_search_query(question)

    # 2. 调用 Semantic Scholar 搜索
    results = await self.s2_service.search_papers(search_query, limit=5)

    # 3. 下载 PDF 并添加到 Docs
    for result in results:
        pdf_path = await self.downloader.download_paper(
            result.get("openAccessPdf", {}).get("url"),
            result.get("externalIds", {}).get("DOI"),
            result.get("title")
        )

        if pdf_path:
            await docs.aadd(path=str(pdf_path), settings=self.settings)
            await self.sse_manager.emit(
                self.query_id, "status",
                {"step": "downloaded", "detail": result["title"]}
            )
```

### 5. 元数据筛选

- 年份范围：通过 `PaperSearch` 工具的 `min_year/max_year` 参数
- 撤稿论文：`doc_filters = [{"!is_retracted": True}]`
- 引用数和期刊质量：在保存 contexts 时后置过滤

## 测试驱动开发 (TDD)

### 核心原则

**所有生产代码必须先有失败的测试**

实现流程：
1. **RED** - 编写失败的测试
2. **验证 RED** - 运行测试，确认失败原因正确
3. **GREEN** - 编写最小代码使测试通过
4. **验证 GREEN** - 运行测试，确认通过
5. **REFACTOR** - 重构代码，保持测试通过

### 测试范围

**必须测试的模块**：

1. **核心服务层**
   - `QueryExecutor.execute_query()` - 查询执行流程
   - `SSEManager` - 队列创建、事件发送、清理
   - `SemanticScholarService.search_papers()` - API 调用
   - `PaperDownloader.download_paper()` - 下载逻辑

2. **CRUD 层**
   - `crud.query` - 创建、更新、查询、列表
   - `crud.context` - 创建、查询
   - `crud.media` - 文件系统存储和读取

3. **API 端点**
   - POST /api/queries - 查询创建
   - GET /api/queries/{id}/stream - SSE 流
   - GET /api/queries/{id} - 结果获取
   - GET /api/queries - 历史列表
   - POST /api/papers/upload - 文件上传
   - GET /api/papers - 论文列表
   - GET /api/media/{context_id}/{media_index} - 媒体获取

### 测试示例

**示例 1: SSE 队列管理**
```python
# RED - 编写失败测试
def test_sse_queue_creation():
    manager = SSEManager()
    query_id = "test-123"
    queue = manager.create_queue(query_id)
    assert queue is not None
    assert manager.get_queue(query_id) == queue
```

**示例 2: 查询创建**
```python
@pytest.mark.asyncio
async def test_create_query_returns_uuid():
    async with AsyncSession() as db:
        query_id = await crud.query.create(db, "test question", "hybrid", None)
        assert query_id is not None
        assert len(query_id) == 36
```

**示例 3: 媒体文件存储**
```python
@pytest.mark.asyncio
async def test_save_media_creates_file():
    media = ParsedMedia(data=b"fake_png_data", info={})
    await crud.media.create(db, "ctx-123", 0, media)
    file_path = Path("./media/ctx-123_0.png")
    assert file_path.exists()
```

### 测试工具

- **pytest** - 测试框架
- **pytest-asyncio** - 异步测试支持
- **httpx** - API 端点测试
- **pytest-mock** - Mock 外部依赖

### 集成到实现步骤

每个 Phase 的实现流程：
1. 为新功能编写失败测试
2. 验证测试失败原因正确
3. 实现最小代码
4. 验证所有测试通过
5. 重构（保持测试通过）

**禁止**：先写代码再写测试、测试立即通过、"稍后再写测试"、跳过验证步骤

## 验证方案

### 后端启动
```bash
cd backend
pip install -e .
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

### 测试场景

**1. 查询流程测试**
```bash
# 提交查询
curl -X POST http://localhost:8000/api/queries \
  -H "Content-Type: application/json" \
  -d '{
    "question": "What are the latest advances in immunology?",
    "search_mode": "hybrid",
    "filters": {"min_year": 2020, "exclude_retracted": true}
  }'

# 连接 SSE 流
curl -N http://localhost:8000/api/queries/{query_id}/stream

# 获取结果
curl http://localhost:8000/api/queries/{query_id}
```

**2. 论文管理测试**
```bash
# 上传 PDF
curl -X POST http://localhost:8000/api/papers/upload \
  -F "files=@paper1.pdf" \
  -F "files=@paper2.pdf"

# 在线搜索
curl -X POST http://localhost:8000/api/papers/search \
  -H "Content-Type: application/json" \
  -d '{"query": "machine learning", "limit": 5}'

# 导入论文
curl -X POST http://localhost:8000/api/papers/import \
  -H "Content-Type: application/json" \
  -d '{"doi": "10.xxx/xxx"}'
```

**3. 媒体获取测试**
```bash
# 获取图片
curl http://localhost:8000/api/media/{context_id}/0 --output figure.png
```

## 关键文件清单

**需要读取的 paper-qa 文件**：
- `D:\onedrive\codelab\paper-qa-ui\paper-qa\src\paperqa\agents\main.py` - `run_agent` 函数
- `D:\onedrive\codelab\paper-qa-ui\paper-qa\src\paperqa\agents\tools.py` - `EnvironmentState`, 回调时机
- `D:\onedrive\codelab\paper-qa-ui\paper-qa\src\paperqa\types.py` - 数据模型
- `D:\onedrive\codelab\paper-qa-ui\paper-qa\src\paperqa\settings.py` - `AgentSettings.callbacks`

**需要创建的核心文件**：
- `backend/app/services/query_executor.py` - 最关键，包装 agent + 回调
- `backend/app/services/sse_manager.py` - SSE 事件管理
- `backend/app/database.py` - 数据库引擎
- `backend/app/models/query.py` - ORM 模型
- `backend/app/crud/query.py` - 查询 CRUD
- `backend/app/routes/queries.py` - 查询接口

## 核心 API 设计

### 后端接口

**POST /api/query** - 提交问题
```python
class QueryRequest(BaseModel):
    question: str
    search_mode: Literal["local", "online", "hybrid"] = "hybrid"
    filters: MetadataFilters | None = None
    top_k: int = 5

class MetadataFilters(BaseModel):
    min_year: int | None = None
    max_year: int | None = None
    min_citation_count: int | None = None
    min_source_quality: int | None = None  # 0-3
    exclude_retracted: bool = True
```

**GET /api/query/{query_id}/stream** - SSE 流式进度

事件类型：
- `status`: `{"step": "searching", "detail": "..."}`
- `evidence`: 增量返回证据上下文
- `answer`: 完整 QueryResponse
- `done`: 完成信号

**GET /api/papers** - 列出已索引论文
**POST /api/papers/upload** - 上传 PDF
**POST /api/papers/search-online** - Semantic Scholar 搜索
**POST /api/papers/import** - 下载并导入在线论文
**GET /api/media/{query_id}/{context_id}/{media_index}** - 获取图表

## 关键实现细节

### 1. 图表数据保留策略

**问题**：paper-qa 的 `AnswerResponse` 构造时会调用 `filter_content_for_user()`，自动删除 `Text.media` 和 `Text.text`，导致图表数据丢失。

**解决方案**：
- 使用 `settings.agent.callbacks` 在 `gen_answer_completed` 回调中拦截
- 此时 `EnvironmentState.session.contexts` 仍包含完整的 `ParsedMedia` 数据
- 提取并缓存到 `SessionStore.media[query_id][context_id][index]`
- API 响应中返回 `MediaRef` 对象，包含 `/api/media/...` URL
- 前端通过 URL 获取图片字节流

### 2. 在线检索集成

**Semantic Scholar 主题搜索**：
```python
# search_service.py
async def search_semantic_scholar(query: str, limit: int = 10):
    url = "https://api.semanticscholar.org/graph/v1/paper/search"
    params = {
        "query": query,
        "limit": limit,
        "fields": "paperId,title,abstract,year,authors,citationCount,openAccessPdf,externalIds,venue"
    }
    # 返回 OnlineSearchResult 列表
```

**下载流程**：
1. 从 `openAccessPdf.url` 获取 PDF URL
2. 如果为空，通过 DOI 查询 Unpaywall API
3. 下载 PDF 到 `paper_directory`
4. 触发索引重建

**混合检索模式**：
- 在 `execute_query()` 中，调用 `run_agent` 之前
- 先执行 `search_semantic_scholar(question)`
- 下载找到的论文并添加到 `Docs` 实例
- 然后 agent 搜索本地索引（包含新下载的论文）

### 3. SSE 流式进度

**后端实现** (`routes/query.py`):
```python
@router.get("/query/{query_id}/stream")
async def stream_query(query_id: str, store: SessionStore = Depends()):
    event_queue = store.get_event_queue(query_id)

    async def event_generator():
        while True:
            event = await event_queue.get()
            yield f"event: {event.type}\ndata: {json.dumps(event.data)}\n\n"
            if event.type == "done":
                break

    return StreamingResponse(event_generator(), media_type="text/event-stream")
```

**回调注入** (`query_service.py`):
```python
settings.agent.callbacks = {
    "gather_evidence_completed": [
        lambda state: event_queue.put_nowait(SSEEvent("evidence", ...))
    ],
    "gen_answer_completed": [
        lambda state: cache_media_and_emit(state, event_queue, query_id)
    ]
}

runner_kwargs = {
    "on_agent_action_callback": lambda action, state:
        event_queue.put_nowait(SSEEvent("status", {"step": action.tool_name}))
}
```

### 4. 元数据筛选

**UI 筛选 → paper-qa doc_filters 映射**：
- `exclude_retracted: True` → `{"!is_retracted": True}`
- 年份范围通过 `PaperSearch` 工具的 `min_year/max_year` 参数传递
- 引用数和期刊质量在后端对返回的 contexts 进行后置过滤

## 前端组件架构

```
AppShell
├── Sidebar
│   ├── PaperList (已索引论文，显示数量)
│   ├── PaperUpload (拖放上传区)
│   └── OnlineSearch (可展开面板)
│       └── 搜索结果 + "导入"按钮
└── MainContent
    ├── QueryInput
    │   ├── 问题输入框
    │   ├── MetadataFilters (可折叠筛选条)
    │   ├── SearchMode (本地/在线/混合)
    │   └── 提交按钮
    ├── QueryProgress (查询执行时显示)
    │   └── 步骤指示器 + SSE 实时状态
    ├── AnswerDisplay (完成后显示)
    │   ├── 答案文本 + 内联引用
    │   └── 状态徽章 + 成本/时长
    └── EvidenceList
        └── EvidenceCard[] (按分数降序)
            ├── 分数徽章 (0-10 颜色编码)
            ├── 摘要文本
            ├── 来源引用 + 元数据
            ├── 可展开原文
            └── MediaGallery (内联缩略图)
```

**数据流**：
```
用户提问 → POST /api/query → 返回 query_id
         ↓
    GET /api/query/{id}/stream (SSE)
         ↓
    [事件流] status → evidence → answer → done
         ↓
    渲染 AnswerDisplay + EvidenceList + MediaGallery
         ↓
    点击图片 → GET /api/media/{query_id}/{ctx_id}/{idx}
```

## 实现步骤

### Phase 1: 后端核心 (2天)

1. **项目初始化**
   - 创建 `backend/pyproject.toml`，依赖 `../paper-qa`
   - 配置 FastAPI + uvicorn + pydantic-settings

2. **核心服务层**
   - `config.py`: 环境配置（论文目录、LLM keys）
   - `session_store.py`: 内存存储实现
   - `query_service.py`:
     - `execute_query()` 函数包装 `run_agent`
     - 注入 `settings.agent.callbacks` 和 `runner_kwargs`
     - 在 `gen_answer_completed` 回调中提取 `ParsedMedia`

3. **查询接口**
   - `routes/query.py`: POST /query + GET /query/{id}/stream
   - `schemas/query.py`: QueryRequest, QueryResponse, EvidenceContext, MediaRef
   - 测试：curl 提交查询，连接 SSE，观察事件流

### Phase 2: 论文管理 (1天)

4. **在线搜索服务**
   - `search_service.py`: Semantic Scholar API 包装
   - 实现 `search_semantic_scholar()` 和 `download_and_add_paper()`

5. **论文管理接口**
   - `paper_service.py`: 上传、列表、删除、导入
   - `routes/papers.py`: GET /papers, POST /papers/upload, POST /papers/search-online, POST /papers/import
   - `routes/index.py`: POST /index/rebuild, GET /index/status

6. **媒体服务**
   - `media_service.py`: 从 SessionStore 提取 ParsedMedia
   - `routes/media.py`: GET /media/{query_id}/{context_id}/{media_index}

### Phase 3: 前端基础 (2天)

7. **项目初始化**
   - `npm create vite@latest frontend -- --template react-ts`
   - 安装 Tailwind CSS
   - 配置 Vite proxy 指向后端 (http://localhost:8000)

8. **API 客户端层**
   - `api/client.ts`: axios 实例，baseURL 配置
   - `api/queries.ts`: submitQuery, getQueryResult
   - `api/papers.ts`: listPapers, uploadPapers, searchOnline, importPaper
   - `api/sse.ts`: EventSource 包装器
   - `types/index.ts`: TypeScript 接口（匹配后端 schemas）

9. **核心 Hooks**
   - `hooks/useQuery.ts`: 管理问题提交 → SSE 连接 → 结果显示
   - `hooks/usePapers.ts`: 论文库状态管理
   - `hooks/useSSE.ts`: 通用 SSE 连接逻辑

10. **布局组件**
    - `components/layout/AppShell.tsx`: 侧边栏 + 主内容区
    - `components/layout/Sidebar.tsx`: 导航 + 论文库面板

### Phase 4: 前端功能组件 (2天)

11. **查询相关组件**
    - `components/query/QueryInput.tsx`: 问题输入 + 搜索模式选择
    - `components/filters/MetadataFilters.tsx`: 日期、质量、引用数筛选
    - `components/query/QueryProgress.tsx`: 实时步骤显示（SSE 驱动）
    - `components/query/AnswerDisplay.tsx`: AI 答案展示

12. **证据展示组件**
    - `components/query/EvidenceCard.tsx`: 单个证据卡片
    - `components/query/EvidenceList.tsx`: 证据列表容器
    - `components/query/MediaGallery.tsx`: 图表查看器（lightbox + markdown 表格渲染）

13. **论文管理组件**
    - `components/papers/PaperList.tsx`: 已索引论文浏览
    - `components/papers/PaperCard.tsx`: 论文元数据卡片
    - `components/papers/PaperUpload.tsx`: 拖放上传
    - `components/papers/OnlineSearch.tsx`: Semantic Scholar 搜索界面

14. **集成与测试**
    - 连接所有组件到 AppShell
    - 端到端测试：提问 → 流式进度 → 答案展示 → 图表查看

### Phase 5: 优化与部署 (1天)

15. **错误处理与加载状态**
    - 网络错误重试逻辑
    - 加载骨架屏
    - 错误边界组件

16. **性能优化**
    - SessionStore TTL 清理（避免内存泄漏）
    - 图片懒加载
    - 虚拟滚动（大量证据时）

17. **文档与部署**
    - README: 安装、配置、运行说明
    - 环境变量示例文件
    - Docker Compose 配置（可选）

## 关键文件清单

**需要读取的 paper-qa 文件**：
- `paper-qa/src/paperqa/agents/main.py` - `run_agent` 入口
- `paper-qa/src/paperqa/agents/tools.py` - `EnvironmentState`, 工具回调
- `paper-qa/src/paperqa/types.py` - 数据模型，`filter_content_for_user`
- `paper-qa/src/paperqa/agents/models.py` - `AnswerResponse` 验证器
- `paper-qa/src/paperqa/clients/semantic_scholar.py` - S2 API 模式

**需要创建的核心文件**：
- `backend/app/services/query_service.py` - 最关键，包装 agent + SSE
- `backend/app/routes/query.py` - SSE 端点实现
- `backend/app/session_store.py` - 媒体缓存
- `backend/app/services/search_service.py` - S2 主题搜索
- `frontend/src/hooks/useQuery.ts` - SSE 客户端逻辑
- `frontend/src/components/query/MediaGallery.tsx` - 图表展示

## 验证方案

### 后端验证
```bash
cd backend
pip install -e .
uvicorn app.main:app --reload

# 测试查询接口
curl -X POST http://localhost:8000/api/query \
  -H "Content-Type: application/json" \
  -d '{"question": "What are the latest advances in immunology?", "search_mode": "hybrid"}'

# 测试 SSE 流
curl -N http://localhost:8000/api/query/{query_id}/stream
```

### 前端验证
```bash
cd frontend
npm install
npm run dev

# 访问 http://localhost:5173
# 测试流程：
# 1. 上传 PDF 或搜索在线论文
# 2. 提交问题，观察实时进度
# 3. 查看答案、证据卡片
# 4. 点击图表缩略图，验证图片加载
# 5. 测试元数据筛选（年份、质量）
```

### 端到端测试场景
1. **本地检索**：上传 3 篇 PDF → 提问 → 验证从本地论文提取证据
2. **在线检索**：选择 online 模式 → 提问 → 验证自动下载论文
3. **混合检索**：hybrid 模式 → 验证同时搜索本地和在线
4. **图表展示**：提问涉及图表的问题 → 验证 MediaGallery 显示图片和表格
5. **元数据筛选**：设置年份 2020-2024 → 验证只返回该范围论文的证据

## 架构决策调整

**使用 SQLite 数据库持久化**：
- 查询历史、论文元数据、媒体数据全部持久化
- 支持查询历史浏览、结果缓存
- 重启后状态保留

**前后端完全分离**：
- 后端纯 REST API + SSE
- 前端独立部署，通过 API 通信
- 可独立扩展和部署

