# AMiner 竞品调研报告

> 日期：2026-03-24
> 测试账号：oscar15@126.com
> 网址：https://aminer.org/

## 产品概览

AMiner 是智谱 AI（Zhipu AI）旗下的学术搜索平台，底层使用 GLM-4.5/4.6 模型，定位"AI 赋能科技情报挖掘"。
1.3 亿学者数据库，面向中国高校/研究机构用户。2005 年上线，2026 年全面接入 GLM-4.6。

## 核心功能矩阵

### 1. 智能搜索（/v2/intelsearch）

- **双模式**：简单搜索（关键词匹配）+ 智能搜索（agent 链式调用）
- **智能搜索流程**：规划专家（分析意图）→ 论文调查员（API 调用搜索）→ 总结（生成结构化报告）
- **可折叠的"思考过程"展示**：agent 推理过程对用户可见，增加透明度
- **联网开关**：可选是否联网搜索
- **模型选择**：GLM-4.5 Air / GLM-4.6
- **示例问题**：提供 3 个预设示例引导用户

**对 CiteMine 启发**：
- "思考过程"折叠 UI 可以借鉴——我们的 query plan / agent reasoning 也可以这样展示
- agent 角色命名（规划专家/论文调查员/总结）对用户友好

### 2. AI 阅读（/chat/s/explain）

- 上传 PDF（≤50MB，不支持扫描件）
- 多语言论文的高精准翻译
- 对论文中文本、图片、公式高精准解读与问答
- 推荐阅读经典论文（Attention is All You Need, GPT-3, BERT）
- 可从"学术空间"直接进入 AI 阅读

**对 CiteMine 启发**：
- 单篇论文 AI 阅读是高频需求，后续可考虑
- "不支持扫描件"说明他们也没有 OCR 管线（我们有优势）

### 3. Research Labs（/v2/litmind）

- **类 NotebookLM 概念**：创建"笔记本"，聚合多个来源进行研究
- **精选笔记本模板**：GEO 研究、AI 科学家多智能体系统、诺奖论文研究等
- 每个笔记本显示：日期 + 来源数 + 浏览量
- 支持列表/卡片两种视图

**对 CiteMine 启发**：
- 我们的 library-per-research 概念类似，但可以考虑更好的可视化
- 精选模板/案例能降低用户上手门槛

### 4. AMiner 沉思（/v2/research）— Deep Research 直接竞品

- **4 种模式**：
  1. 文献综述（Literature Review）
  2. 开题报告（Research Proposal）
  3. 行业调研（Industry Research）
  4. 通用模式（General）
- 支持附件上传
- 使用 GLM-4.6 模型
- 基于真实引文生成研究报告
- 免费 10 次/天，月度会员 20 次/天，年度会员不限

**对 CiteMine 启发**：
- **4 种模式分类非常值得借鉴**——我们的 Deep Research 可以提供预设模板
- 特别是"开题报告"和"行业调研"模式，是学术用户的强需求

### 5. 溯源树（/v2/mrt）

- **引用关系可视化**：单篇论文的引用溯源图谱
- **四步处理**：检索 → 阅读 → 构图 → 推理
- 需要计算时间，结果通过邮件发送
- 付费：5 元/次，VIP 含额度
- 经典案例：BERT、ResNet、GAN、XLNet、GraphSage

**对 CiteMine 启发**：
- **非常有创意的功能**，值得纳入产品路线图
- 我们已有 S2 引用链 API（`similar_papers` / `citations`），可以做类似可视化

### 6. 其他功能

- **AI 文库**（/v2/library）：AI 驱动的文献管理
- **AMiner 亮点**：每篇论文的被引细节分析（每篇消耗一次权益）
- **AI2000**：AI 领域最有影响力学者排行榜
- **学者库**：学者画像、合作关系图谱
- **期刊/会议**：期刊影响因子、会议排名
- **数据集**：学术数据集索引
- **学术空间**：个人论文收藏管理
- **论文 Feed**：首页瀑布流推荐，按关注学者/推荐分类，支持"仅看 arXiv"
- **学术 API**：对外提供数据接口（OpenClaw 平台）

## 定价策略

| 功能 | 免费 | 月度 ¥48/月 | 年度 ¥268/年 |
|------|------|------------|-------------|
| 智能搜索 | 2次/天 (GLM-4.5/4.6) | 不限 | 不限 |
| AI 文库 | 20次/天, GLM-4.6 2次/天 | 500次/天 | 不限 |
| AI 阅读 | 20次/天 | 500次/天 + 多模态解析 | 不限 + 多模态 |
| AMiner 沉思 | 10次/天 | 20次/天 | 不限 (MAX) |
| AMiner 亮点 | 5次/月 | 50次/月 | 50次/月 |
| 溯源树 | 5元/次 | 含额度 | 含额度 |

**启发**：freemium 模型清晰——免费体验足够，频次限制推动付费。年度折扣 53%（¥576→¥268）。

## 技术架构观察

### 前端

- **SSR + SPA 混合**：`ssr.aminer.cn` 提供服务端渲染
- **多子域名架构**：
  - `aminer.org` — 主站（SSR）
  - `open.aminer.cn` — Research Labs / 沉思 / 亮点（独立 SPA）
  - `v2.aminer.cn` — V2 版功能（Vite 构建）
  - `backend.aminer.cn` — BFF 层（登录、绑定）
  - `apiv2.aminer.cn` — 核心 API（RPC 风格）
  - `searchtest.aminer.cn` — 搜索服务
  - `user-event-log.aminer.cn` — 用户行为日志
  - `datacenter.aminer.cn` — 数据中心
  - `cdn.aminer.cn` — 静态资源
  - `originalfileserver.aminer.cn` — 文件存储

### API 风格

- **RPC-over-POST**：`POST apiv2.aminer.cn/magic?a=__user.GetMe___`
- 方法名嵌入 URL query param `a`
- 请求体包含 `parameters` + `schema`（类似 GraphQL 的字段选择）
- 搜索用独立的 agent API：`open.aminer.cn/hub/amglm/agent/api/call/pro`

### 反 bot / 指纹

- **WASM 指纹模块**：`am_metrics_bg.wasm`（Rust 编译）
- **UUID 生成**：`collect.min.nano.update.js` 持续生成用户标识
- **百度统计**：`hm.baidu.com` 行为追踪

## 安全分析

### 严重问题

#### 1. 认证安全

| 问题 | 严重性 | 详情 |
|------|--------|------|
| JWT 有效期 30 天 | **高** | `exp - iat = 2,592,000s = 30天`，行业标准 1-24h |
| Token 双重存储 | **高** | JWT 同时存 cookie（无 HttpOnly）+ localStorage，XSS 可窃取 |
| Refresh Token 明文 | **高** | UUID 格式 `4d94d9a8-0e4b-48eb-...` 存 localStorage |
| 角色信息泄露 | **中** | `roles: { god: false, admin: false, ... }` 完整暴露在客户端 |
| 登录方式暴露 | **低** | JWT payload 含 `login_type: 2`, `t: "Password"` |
| 邮箱加密值暴露 | **低** | `email_encrypt: "S/O7V3BvBOXjdLxBjEKSIw=="` 存客户端 |

#### 2. HTTP 安全头（全部缺失）

10/10 关键安全头 = **0 配置**：

- `Content-Security-Policy` — 无 CSP，XSS 零防护
- `Strict-Transport-Security` — 无 HSTS，可 SSL 降级攻击
- `X-Frame-Options` — 可被 iframe 嵌入（clickjacking）
- `X-Content-Type-Options` — MIME 嗅探攻击
- `X-XSS-Protection` — 浏览器 XSS 过滤器未启用
- `Referrer-Policy` — referrer 信息泄露
- `Permissions-Policy` — 浏览器功能未限制
- `Cross-Origin-Opener-Policy` — 缺失
- `Cross-Origin-Resource-Policy` — 缺失
- `Cross-Origin-Embedder-Policy` — 缺失

#### 3. 其他安全问题

| 问题 | 详情 |
|------|------|
| 服务器版本泄露 | `Server: nginx/1.18.0 (Ubuntu)` |
| Mixed Content | 溯源树页面 13 个 HTTP→HTTPS 混合内容警告 |
| API 动作名暴露 | `?a=__user.GetMe___` RPC 方法名裸露 |
| 查询 Base64 伪加密 | URL `q=cmV0cmlldmFs...` 只是 base64 编码 |
| 登录无 CAPTCHA | 未观察到验证码或速率限制 |
| 第三方追踪 | 百度统计 + WASM 指纹采集 |

### 安全评分：D 级

最大攻击面：XSS → localStorage JWT 窃取 → 30 天账户接管。
作为 1.3 亿用户数据的平台，安全水平远低于行业标准。

## CiteMine vs AMiner 对比

| 维度 | AMiner | CiteMine |
|------|--------|----------|
| 数据源 | 自有 1.3 亿论文库 | 多源聚合（S2 + CrossRef + OpenAlex + Unpaywall + 出版商） |
| 全文检索 | 仅标题/摘要 | OCR + HTML 全文提取，段落级证据 |
| LLM 选择 | 锁定 GLM-4.5/4.6 | 多 Provider（OpenAI/Anthropic/Gemini/本地 vLLM） |
| 部署模式 | 云端 SaaS | 开源 + 本地部署 |
| 引用溯源 | 溯源树（可视化好，付费） | 引用追溯到原文段落（免费） |
| Deep Research | 4 种模式（文献综述/开题/行业/通用） | 多 Agent 协作，可定制 |
| 安全性 | D 级 | 本地部署，数据主权在用户 |
| AI 阅读 | 有（PDF 上传 + 对话） | 暂无（后续考虑） |
| 论文 Feed | 有（学者关注 + 推荐） | 暂无 |
| 定价 | freemium（免费 + ¥48/月 + ¥268/年） | 开源免费（LLM API 自费） |

## 行动建议

### 短期可借鉴（Phase 8 优化）

1. **Deep Research 模式分类**：增加预设模板（文献综述/开题报告/行业调研/通用），不同模式影响 Coordinator prompt
2. **"思考过程"UI**：agent 推理过程可折叠展示，增加用户对系统的信任

### 中期可考虑

3. **引用关系可视化**：利用已有 S2 引用链 API 做类似"溯源树"的图谱功能
4. **单篇论文 AI 阅读**：上传 PDF → 全文提取（已有管线）→ 对话问答

### 长期产品规划

5. **论文发现 Feed**：基于用户研究兴趣推荐新论文（需要用户画像）
6. **学者画像**：利用 S2 作者数据做作者影响力分析
