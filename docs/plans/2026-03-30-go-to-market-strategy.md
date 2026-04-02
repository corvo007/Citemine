# Go-to-Market 策略与数据飞轮

**日期**：2026-03-30
**状态**：设计完成，待实施（前置：前端开发）

## 一、开源版上手策略

**目标：5 分钟内跑通。**

### 最小配置路径

```
1. 注册硅基流动 → 2. 复制 API key → 3. 粘贴到设置页 → 4. 开始搜索
```

- **内置 SiliconFlow 为默认 provider**：endpoint、model name 全部预填
  - LLM：DeepSeek R1 / V3
  - Embedding：BAAI/bge-m3
  - Reranker：BAAI/bge-reranker-v2-m3
- 用户只需填一个 API key，零决策成本
- 不需要选模型、不需要理解 embedding 和 reranker 的区别

### 开源版数据源

四个免费公开 API，用户零成本：

| Provider | 覆盖领域 | 说明 |
|----------|---------|------|
| OpenAlex | 全学科 | 2.5 亿+ 论文，免费 API |
| CrossRef | 全学科 | DOI 元数据权威来源 |
| PubMed | 生物医学 | 3600 万+ 生医文献 |
| Semantic Scholar | CS + 生医 | 引用图谱、S2 enrichment |

这四个已超过 95% 开源项目（30 个项目调研结论：大部分只有 arXiv 一个数据源）。

### 初期不做的事

- **视觉 embedding**：图表走文本 caption 足够（MinerU 解析时提取），等用户反馈再加 VL 模型
- **自建 GPU 模型**：全部走 API，降低部署门槛
- **高级配置**：预设模式先跑通，高级用户自己去设置页改

## 二、遥测与数据收集

### 三层策略

| 版本 | 遥测策略 | 实现 |
|------|---------|------|
| 开源自建版 | 默认 opt-in，可关闭 | 首次启动一行说明；关闭开关放关于页（非设置首页） |
| 桌面云端版 | 默认 opt-in，可关闭 | 请求过云端，日志自然存在 |
| 网页版（全托管） | 无 opt-out | 服务端数据，ToS 写清楚即可 |

### 合规与信任

- **开源 = 最好的隐私背书**：代码公开，传了什么清清楚楚，不需要长篇隐私政策自证
- 不想要遥测的用户可以自己编译剔除遥测逻辑
- 商业版数据发到服务端，收集是架构的副产品——不收集反而要额外写代码去删
- 默认开启 + 开关放关于页 = 关闭率最低的合规设计

### 收集的数据项

| 数据 | 匿名化 | 用途 |
|------|--------|------|
| **获客渠道来源** (`source`) | 是 | npm/mcp/plugin/web/docker/sdk — 渠道转化效果、形态留存率、跨形态迁移路径分析 |
| **产品形态** (`runtime`) | 是 | cli/web/electron/cloud — 最多用户的形态 → 优先打磨 |
| 用户查询文本 | 是 | query 分布分析、多查询扩展优化 |
| 检索结果 + 用户点击 | 是 | 召回质量评估、reranker 微调信号 |
| DR 报告 + 用户编辑 | 是 | prompt 迭代、报告质量提升 |
| 模型配置选择 | 是 | 云端版默认配置依据 |
| 学科/领域分布 | 是 | 下一步接哪些领域数据库 |
| 全文获取成功/失败 | 是 | per-provider 成功率量化 |
| 错误日志 | 是 | bug 修复、稳定性提升 |

## 三、数据资产价值

### 短期价值（产品优化）

- 真实 query → 改进多查询扩展和 routing 策略
- 检索点击 → 评估召回质量、调整 RRF 权重
- DR 用户反馈 → prompt 迭代
- 学科分布 → 决定下一步接入哪些领域数据库

### 长期价值（数据飞轮）

学术用户 = 高智力用户，query 质量天然高。这种数据在市面上几乎不存在：

| 数据资产 | 潜在用途 |
|----------|---------|
| 查询 → 论文相关性标注 | 训练学术专用 reranker |
| 查询 → 报告 → 用户编辑 | RLHF/DPO 微调学术写作模型 |
| 中英双语查询对 | 学术跨语言检索模型训练 |
| per-publisher 可访问性图谱 | 全文获取策略全局优化 |

**类比**：Google Scholar 的壁垒不是爬虫技术，是十几年积累的用户行为数据。CiteMine 从第一天就在建这个飞轮。

### 与未来产品的关系

数据积累直接服务于未来的 AI 科研写作助手——什么样的证据组合能支撑什么样的论点，这种 pattern 只有从真实学术用户行为中才能学到。

## 四、多渠道分发（Node.js 生态优势）

### 核心原则：同一套引擎、同一个 npm 包，多种入口形态

TypeScript + Node.js 的分发生态远强于 Python 竞品（如 ScholarAIO 只有 GitHub + pip 两个入口）。CiteMine 可以触达的渠道：

| 渠道 | 入口形态 | 触达用户 |
|------|---------|---------|
| **npm** | `npx citemine` / `npm install -g citemine` | 全球最大包管理器，搜索可见，零安装体验 |
| **MCP 目录** | `npx citemine --mcp` 注册为 MCP server | 所有 Claude / Cursor / Windsurf 用户 |
| **Claude Code Plugin** | marketplace 发布 | Claude Code 用户，搜索+DR 能力直达终端 |
| **Codex / OpenClaw Skill** | 同一 CLI 包装成 skill | OpenAI agent 生态用户 |
| **VS Code / JetBrains** | MCP server 天然兼容 IDE agent | IDE 内学术搜索，不切换工具 |
| **GitHub** | 开源仓库 + Topic 矩阵 SEO | CS 开发者、学术工具用户（参考 MioSub GTM 方法论） |
| **Web** | citemine.cloud 零安装 | 搜索引擎导流，非技术用户主入口 |
| **Docker Hub** | `docker run citemine` | 自建部署用户，一行启动 |
| **SDK** | `import { search, deepResearch } from 'citemine'` | 开发者在自己程序中集成学术搜索能力 |

### 为什么 Python 竞品做不到

- **`npx` 零安装**：Python 没有等价方案，`pip install` 需要环境管理
- **预编译 native**：CiteMine 的 better-sqlite3 / lancedb / impit 均有 prebuild；Python 的 FAISS / BERTopic / sentence-transformers 需本地编译 C 扩展，Windows 上大概率失败
- **SDK 嵌入**：Node.js 包天然可被 `import`；Python 包的 C 扩展在嵌入场景下冲突频发
- **MCP 生态**：MCP server 标准基于 stdio/SSE，Node.js 是一等公民；Python 需要额外包装层

### 渠道策略

**Phase 1（与前端并行）**：npm 包 + CLI + TUI 配置向导 + MCP server — Agent 线，不依赖 web UI
**Phase 2（前端完成后）**：Web + Claude Code Plugin + Codex Skill — 用户线
**Phase 3（Cloud 上线后）**：Docker Hub + SDK + IDE 扩展 — 扩展线

每个渠道的安装链路目标：**3 步以内可用**（安装 → 配置 API key → 开始搜索）。

## 五、种子用户获取

### 第一批（自然触达）

1. **自己**——药学背景，真实痛点，最严格的测试者
2. **同实验室 / 同学科同学**——相同痛点，能给高质量反馈
3. **CS 开源社区**——有动手能力，会提 PR 和 issue，甚至贡献 provider

### CS 用户的额外价值

- 会看代码、提 issue、贡献 PR
- 可能自己写 provider 提交（开源飞轮）
- 在技术社区传播（Hacker News / GitHub Trending / V2EX）

### 转化路径

```
开源版（免费，自建）→ 觉得好用 → 云端版（省部署，功能更多）→ 团队版（协作，更贵）
```

## 六、PMF 验证信号

2026-03-30 开源全景调研结论：

- **供给侧空白**：30 个 GitHub 项目没有一个做全文段落级检索 + 多源 provider 架构
- **需求侧验证**：Undermind 已获融资，证明学术深度搜索有付费意愿
- **差异化明确**：开源项目 95% 只有 1 个数据源或纯 prompt 模板

**结论：PMF 大概率存在。瓶颈不是产品方向，是前端交付速度。**
