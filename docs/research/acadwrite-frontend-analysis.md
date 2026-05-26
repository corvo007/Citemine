# Acadwrite Frontend Bundle Analysis

**Date**: 2026-05-16
**Method**: Playwright navigation + JS bundle download + grep analysis
**Target**: https://acadwrite.cn/apps/papersearch

---

## 1. Framework Identification

| Component | Value |
|-----------|-------|
| **Framework** | Next.js (App Router, RSC streaming mode) |
| **Bundler** | Turbopack (not Webpack) |
| **Next.js version** | ~16.x (Sentry SDK version: `@sentry/nextjs 16.2.3`) |
| **React version** | 19.3.x (inferred from bundle string `"19.3."`) |
| **State management** | Zustand (persist middleware) |
| **Data fetching** | TanStack Query (`useQuery`, `useMutation`) |
| **UI components** | Radix UI primitives + Lucide icons (shadcn/ui pattern) |
| **Rich text editor** | Slate.js |
| **Dark mode** | next-themes (`useTheme`, `ThemeProvider`) |
| **HTTP client** | Axios (with interceptors for auth token injection) |
| **Error monitoring** | Sentry (with `/monitoring` tunnel to avoid ad-blockers) |
| **Analytics** | Google Analytics 4 (gtag.js) |
| **Agent backend** | LangGraph SDK (client-side, connects to LangGraph Cloud or self-hosted) |
| **Hosting** | Self-hosted (not Vercel -- `X-Powered-By: Next.js` header only, no Vercel headers) |

## 2. API Endpoint Inventory

### 2.1 Backend API (`https://api.acadwrite.cn`)

Base URL constructed in bundle: `axios.create({ baseURL: getApiUrl(), timeout: 600000 })` (10-minute timeout).

**Auth endpoints:**
| Method | Path | Description |
|--------|------|-------------|
| POST | `/v1/login/sms` | SMS login |
| POST | `/v1/login/email` | Email login |
| POST | `/v1/login/sendSMSCode` | Send SMS verification code |
| POST | `/v1/login/logout` | Logout |
| POST | `/v1/register/doRegistry` | Register new account |
| POST | `/v1/register/registerCode` | Send registration code |
| POST | `/v1/register/resetPassword` | Reset password |
| POST | `/v1/register/resetPasswordCode` | Send password reset code |

**User endpoints:**
| Method | Path | Description |
|--------|------|-------------|
| GET | `/v1/user/info` | Get user info (returns `{"success":false,"errorMsg":"您未登录"}` without auth) |
| GET | `/v1/userVip/getUserVipInfo` | Get VIP subscription status |

**Payment endpoints:**
| Method | Path | Description |
|--------|------|-------------|
| GET | `/v1/payment/getVipListAll` | Get all VIP plans (requires auth, 401 without) |
| POST | `/v1/payment/v3/nativePay` | Create WeChat native payment |
| GET | `/v1/payment/v3/query?outTradeNo={id}` | Query payment status |
| POST | `/v1/pointFlow/list` | Get point transaction history |
| POST | `/v1/points-grant/apply` | Submit point grant application (screenshot upload) |

**Knowledge Base endpoints:**
| Method | Path | Description |
|--------|------|-------------|
| GET/POST | `/v1/knowledgeBase/workspace` | List / create workspace |
| GET | `/v1/knowledgeBase/workspace/{id}` | Get workspace details |
| PUT | `/v1/knowledgeBase/workspace/{id}` | Update workspace |
| DELETE | `/v1/knowledgeBase/workspace/{id}` | Delete workspace |
| GET | `/v1/knowledgeBase/workspace/{id}/document` | List documents in workspace |
| POST | `/v1/knowledgeBase/workspace/{id}/document` | Upload document to workspace |
| POST | `/v1/knowledgeBase/workspace/{id}/document/addByContent` | Add document by text content |
| GET | `/v1/knowledgeBase/workspace/{wid}/document/{did}` | Get document |
| PUT | `/v1/knowledgeBase/workspace/{wid}/document/{did}` | Update document |
| DELETE | `/v1/knowledgeBase/workspace/{wid}/document/{did}` | Delete document |
| GET | `/v1/knowledgeBase/chunk/text/{wid}/{did}` | Get document chunks |
| GET | `/v1/knowledgeBase/getTitle` | Get knowledge base title |
| GET | `/v1/knowledgeBase/v2/asset/detail/{a}/{b}/{c}` | Get asset detail (v2) |
| GET | `/v1/knowledgeBase/v2/document/{wid}/{did}/pdfUrl` | Get PDF URL (v2) |
| POST | `/v1/knowledgeBase/v2/ingest/{id}` | Ingest document (v2) |
| GET | `/v1/knowledgeBase/v2/document/{wid}/{did}/assets` | Get document assets (v2) |
| GET | `/v1/knowledgeBase/v2/document/{wid}/{did}/markdown` | Get document as markdown (v2) |
| GET | `/v1/knowledgeBase/legacy-doc/{id}` | Legacy document access |

**Thread / History endpoints:**
| Method | Path | Description |
|--------|------|-------------|
| POST | `/v1/userThreads/page` | Paginated thread list |
| GET | `/v1/userThreads/getThreadById` | Get specific thread |
| POST | `/v1/userThreads/updateThread` | Update thread metadata |
| GET | `/v1/userThreads/payForThread?threadId={id}` | Pay for thread access |

**File parsing endpoints:**
| Method | Path | Description |
|--------|------|-------------|
| PUT | `/v1/parse_file/uploadSample` | Upload file for parsing (FormData) |
| GET | `/v1/parse_file/getParseState?id={id}` | Poll parsing status |
| GET | `/v1/parse_file/parse/{id}/getPresignedUrl` | Get presigned download URL |

**Other endpoints:**
| Method | Path | Description |
|--------|------|-------------|
| POST | `/v1/featureScore/score` | Submit feature scoring |
| POST | `/v1/textEditor/query` | Text editor query |
| GET | `/v1/file/getUserFileStructure` | Get user's file tree |
| GET | `/v1/place` | Unknown -- possibly Google Maps embed related |

### 2.2 LangGraph API (`/v1/lgThreads` via api.acadwrite.cn)

The frontend uses the **LangGraph JS SDK** (`@langchain/langgraph-sdk`) to communicate with a LangGraph Cloud backend. The SDK constructs URLs relative to a base.

**SDK URL resolution logic:**
```
if (NEXT_PUBLIC_USE_LOCAL_LANGGRAPH === "true")
  apiUrl = window.location.origin + "/api/langgraph"   // Next.js API route proxy
else
  apiUrl = getApiUrl() + "/v1/lgThreads"                // api.acadwrite.cn
```

**LangGraph SDK endpoints** (relative to base):
- `POST /threads` / `GET /threads/search` / `POST /threads/count`
- `POST /threads/{id}/runs` / `POST /threads/{id}/runs/stream` / `GET /threads/{id}/stream`
- `POST /runs/stream` / `POST /runs/batch` / `POST /runs/wait`
- `GET /assistants/{id}` / `GET /assistants/search` / `POST /assistants/count`
- `POST /runs/crons` / `GET /runs/crons/search` / `POST /runs/crons/count`
- `POST /store/items` / `POST /store/items/search` / `POST /store/namespaces`

**LangGraph assistant IDs** (14 registered agents):

| Internal Key | Assistant ID | URL Slug | Display Name |
|-------------|-------------|----------|-------------|
| PAPER_SEARCH | `search_and_group` | papersearch | 文献检索 |
| SURVEY_PIPELINE | `survey_pipeline` | writing | 文献综述 |
| PPT_GENERATION | `ppt_generation` | ppt-gen | PPT 生成 |
| INTRODUCTION_WRITING | `introduction_writing` | introduction-writing | 引言 |
| CITATION_AUTO_FINDER | `citation_auto_finder` | citation-auto-finder | 引文匹配 |
| OPINION_PARAGRAPH | `opinion_paragraph` | opinion-paragraph | 观点段落 |
| ARBITRARY_WRITING | `arbitrary_writing` | arbitrary-writing | 任意写作 |
| VIEWPOINT_SUGGESTION | `viewpoint_suggestion` | viewpoint-suggestion | 观点推荐 |
| CRITIC_REVIEW | `critic_review` | critic | 毒舌教授 |
| AIGC_HARMONIZER | `aigc_harmonizer` | checkpass | 降AIGC率 |
| AIGC_DETECTOR | `aigc_detector` | aigc-detector | AIGC 检测 |
| POLISH_TEXT | `polish_text` | polish | 文段润色 |
| REDUCE_SIMILARITY | `reduce_similarity` | checkpass | 降重 |
| KNOWLEDGE_ASSISTANT | `knowledge_assistant` | knowledge-base | 知识库问答 |

### 2.3 Next.js Internal Routes

- `POST /monitoring` -- Sentry tunnel (rewrites to `o4510777006620672.ingest.us.sentry.io`)
- `GET /apps/*?_rsc={hash}` -- React Server Component payloads (prefetch)
- `GET /content/share-messages.md` -- Static markdown for share dialog

## 3. Environment Variables

| Variable | Value / Usage |
|----------|---------------|
| `NEXT_PUBLIC_USE_LOCAL_LANGGRAPH` | `"true"` routes LangGraph to `/api/langgraph` (Next.js proxy); production uses `api.acadwrite.cn/v1/lgThreads` |
| `NEXT_PUBLIC_VERCEL_ENV` | Referenced but value not exposed (likely undefined in self-hosted deployment) |

No other `NEXT_PUBLIC_*` or `VITE_*` variables found.

## 4. Exposed Secrets & Sensitive Data

### 4.1 Sentry Configuration (public, by design)

| Item | Value |
|------|-------|
| Sentry DSN | `https://81671763d22be5e2f24b11b7f7b1f327@o4510777006620672.ingest.us.sentry.io/4510777030344704` |
| Sentry public key | `81671763d22be5e2f24b11b7f7b1f327` |
| Sentry org ID | `4510777006620672` |
| Sentry project ID | `4510777030344704` |
| Sentry release hash | `84ba2ee5ff98ae0a9db6ba01e6bda3dde5087375` |
| Sentry environment | `production` |
| Sentry org slug | `tsingyuai-tech-ltd` (from sentry-example-page link) |
| Sentry tunnel | `/monitoring` path proxied by Next.js |

### 4.2 Google Analytics

| Item | Value |
|------|-------|
| GA4 Measurement ID | `G-M6B9KHZNZZ` |

### 4.3 No Hardcoded API Keys Found

No `sk-*`, `pk-*`, `ghp_*`, or other credential patterns found in any bundle. Token injection is done via Zustand store at runtime.

## 5. Authentication Flow

1. Login via SMS (`/v1/login/sms`) or email (`/v1/login/email`)
2. Token stored in `useUserStore` (Zustand with persist middleware)
3. Axios request interceptor injects `Authorization` header from store
4. Auth-related requests (`/login/`, `/register/`, `/sendSMSCode`) skip token injection
5. 404 responses trigger `EndpointNotExistError`
6. LangGraph SDK has separate `onRequest` hook that reads token from `useUserStore.getState().token`

## 6. Source Maps

- **Source map comments present**: All chunks contain `//# sourceMappingURL=<hash>.js.map`
- **Source maps NOT accessible**: All `.map` file URLs return HTTP 404
- Map filenames use different hashes than the chunk filenames (e.g., `0_-sh-qdhut2y.js` maps to `0copd28c43_7m.js.map`)

## 7. Application Routes (Sitemap)

**Public pages** (from sitemap.xml, 823 total URLs):

| Route | Purpose |
|-------|---------|
| `/` | Landing page |
| `/signin` | Login/register page |
| `/profile` | User profile |
| `/showcase` | Feature showcase |
| `/apps/papersearch` | Literature research |
| `/apps/papersearch/result/{uuid}` | Research result page (810 indexed) |
| `/apps/writing` | Literature review (Review) |
| `/apps/essay` | Opinion research (Essay) |
| `/apps/polish` | Text polishing |
| `/apps/checkpass` | AI rate reduction / similarity reduction |
| `/apps/critic` | "Harsh professor" review |
| `/apps/editor` | Full-text polishing |
| `/apps/ppt` | Academic PPT |
| `/apps/history` | History page |
| `/apps/knowledge-base` | Knowledge base management |
| `/apps/workflow/citation-auto-finder` | Citation matching |
| `/apps/workflow/introduction-writing` | Introduction writing |
| `/apps/workflow/ppt-gen` | PPT generation |

**Hidden/debug pages**:
- `/sentry-example-page` -- Exposed Sentry test page (blocked in `robots.txt` via `Disallow: /api/` + `Disallow: /sentry-example-page`). Links to Sentry project at `tsingyuai-tech-ltd.sentry.io`.

## 8. Zustand Stores

| Store | Purpose |
|-------|---------|
| `useUserStore` | User auth state (token, userInfo, vipInfo, durWordsLeft) |
| `usePaperSearchStore` | Paper search UI state (activeGroup, topic, sources, languages, yearRange, jcrQuartiles) |
| `usePluginStore` | Plugin/extension state |
| `usePopupQueueStore` | Popup/notification queue |
| `useSubscriptionDialogStore` | Subscription dialog open/close |

## 9. Third-Party Services

| Service | Integration |
|---------|------------|
| **LangGraph Cloud** | Primary agent execution backend (14 assistants) |
| **LangSmith** | Tracing (`langsmith_tracer`, `langsmithTracer` references) |
| **Sentry** | Error monitoring + performance tracing |
| **Google Analytics 4** | Usage analytics |
| **Google Tag Manager** | Tag management |
| **WeChat Pay** | Payment processing (native pay QR code flow) |
| **Feishu (Lark)** | Customer feedback forms (2 form URLs linked to `tsingyuai` tenant) |

## 10. Company Information

| Item | Value |
|------|-------|
| Legal entity | 清屿科技有限公司 (Tsingyu Co., Ltd.) |
| ICP registration | 京ICP备20240537274 |
| WeChat support | `tsingyuai` |
| WeChat public account | `acadwrite` |
| Sentry org | `tsingyuai-tech-ltd` |
| Feishu tenant | `tsingyuai` |

## 11. Architecture Summary

```
Browser (Next.js 16 + Turbopack + React 19 + RSC)
  ├─ Zustand stores (auth, UI state)
  ├─ Axios → api.acadwrite.cn/v1/* (REST API, JWT auth)
  ├─ LangGraph SDK → api.acadwrite.cn/v1/lgThreads/* (agent execution, SSE streaming)
  ├─ Sentry → /monitoring (tunnel) → o4510777006620672.ingest.us.sentry.io
  └─ GA4 → G-M6B9KHZNZZ

api.acadwrite.cn
  ├─ /v1/login|register|user|userVip/* — Auth & user management
  ├─ /v1/payment/* — WeChat Pay integration
  ├─ /v1/knowledgeBase/* — Document/workspace CRUD + RAG ingestion
  ├─ /v1/parse_file/* — PDF/file parsing pipeline
  ├─ /v1/userThreads/* — Conversation history
  ├─ /v1/lgThreads/* — LangGraph Cloud proxy (14 assistants)
  ├─ /v1/textEditor/query — Editor operations
  └─ /v1/featureScore/score — Feature scoring
```

**Key architectural observations**:
1. **LangGraph as the entire agent layer** -- all 14 features are LangGraph assistants, not custom agent loops. The backend is essentially a CRUD API + LangGraph Cloud proxy.
2. **Frontend drives all orchestration** -- the LangGraph SDK in the browser creates threads, submits runs, and handles streaming directly. The `/v1/lgThreads` endpoint is likely a thin auth-injecting proxy.
3. **No custom retrieval engine visible** -- unlike CiteMine's FTS+ANN+RRF pipeline, there's no evidence of a sophisticated search backend. Literature search likely happens inside the LangGraph agents (tool calls to external APIs like Semantic Scholar, PubMed).
4. **Knowledge base v2 migration in progress** -- both legacy and v2 endpoints exist side by side.
5. **Payment-gated thread access** -- `payForThread` endpoint suggests individual research results can be purchased separately from VIP.

## 12. Bundle Statistics

| Metric | Value |
|--------|-------|
| Total JS chunks loaded | 27 |
| Largest chunk | `chunk-16w1.js` (537 KB, contains Sentry + Next.js runtime) |
| Second largest | `chunk-0s-s.js` (139 KB) |
| Main entry (non-async) | `main-03yq.js` (113 KB) |
| Total JS payload | ~1.5 MB (uncompressed) |
| CSS files | 2 (`08a9m5ucznh_o.css`, `0k6ak.qvsglh5.css`) |
| Fonts | 2 Google Fonts (woff2, preloaded) |
| Build timestamp | Fri, 15 May 2026 05:43:58 GMT (from Last-Modified header) |
