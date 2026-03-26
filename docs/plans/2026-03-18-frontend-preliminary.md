# 前端初步讨论

> 状态：初步选型完成，待功能/版面/样式设计
> 日期：2026-03-18

## 技术选型（已确定）

| 类别 | 选择 | 说明 |
|------|------|------|
| 框架 | React 19 | Electron 生态最成熟 |
| 构建 | Vite | 开发体验 + 构建速度 |
| UI 组件 | shadcn/ui | 可定制、非黑盒、基于 Radix |
| 样式 | Tailwind CSS v4 | 纯 CSS 层，`@theme` 指令配置 |
| 图标 | Lucide React | shadcn 默认搭配 |
| 状态管理 | Zustand | 轻量，SSE 流状态天然适配 |
| 国际化 | i18next + react-i18next | 中英双语 |
| 虚拟滚动 | react-virtuoso | 论文列表性能 |
| 动画 | framer-motion | 过渡动画 |
| 路由 | SPA（待定具体方案） | 单页应用 |

## 目录结构（已确定）

```
项目根/
├── src/                    # 后端（现有，不动）
│   ├── Routes/
│   ├── Services/
│   ├── Types/              ← 前端编译时引用（唯一类型来源）
│   └── ...
├── frontend/               # React SPA
│   ├── app/                # 页面
│   ├── components/         # UI 组件
│   ├── stores/             # Zustand stores
│   ├── lib/                # 工具函数
│   ├── index.html
│   └── main.tsx
├── electron/               # Electron 入口（后续）
│   ├── main.ts
│   └── preload.ts
├── vite.config.ts
├── tsconfig.json           # 后端
└── tsconfig.frontend.json  # 前端（含 JSX）
```

### 为什么前端不在 `src/` 下

后端已占据 `src/`，混在一起会导致 tsconfig、构建流程、依赖方向混乱。物理隔离更清晰。

### 为什么不提取 `shared/` 目录

讨论过是否把 `src/Types/` 提取为 `shared/` 供前后端共同引用，结论是**不提取**：

1. `src/Types/` 里的 Zod schema 是后端业务逻辑的一部分（runtime 校验、Drizzle 推导、route validator），不是纯粹的"共享类型"
2. 提取后后端要 `import ../shared/`，破坏现有 `@/` alias 体系
3. 两边 tsconfig 都要加 paths，维护成本翻倍
4. 容易滑坡成垃圾抽屉

正确做法：**后端拥有类型，前端单向引用。**

```ts
// vite.config.ts
resolve: {
  alias: {
    '@backend': resolve(__dirname, 'src'),
  }
}
```

前端 import：`import { queryFiltersSchema } from '@backend/Types/Query'`

Zod schema 的类型信息在编译时通过 `z.infer<>` 提取，运行时被 tree-shake 擦除，不会把后端代码打进前端 bundle。

## 三种发布形态

| 形态 | 后端 | 前端 | 说明 |
|------|------|------|------|
| CLI/服务 | `src/` 独立运行 | 无 | 现有模式，不变 |
| 纯 Web | 远程部署 | `vite build` 静态文件 | `VITE_API_BASE` 指向后端地址 |
| Electron | 主进程跑 Hono | BrowserWindow 加载前端 | 两者打包在一起 |

三种形态互不干扰。前端对后端的运行时依赖只有 HTTP API + SSE，编译时依赖只有 Zod schema 类型推导。

## 后端 API 就绪状态

6 个路由模块已完备：

| 路由 | 端点 | 功能 |
|------|------|------|
| Settings | `GET/POST /api/settings/*` | 配置管理 |
| Queries | `POST /api/queries`(SSE), `GET /api/queries` | 查询 + 流式推送 + 历史 |
| Papers | `GET /api/papers`, `POST /api/papers/upload` | 论文列表 + PDF 上传 |
| Libraries | `POST /api/libraries`, `GET /api/libraries/current` | 多库管理 |
| Zotero | `POST /api/zotero` | Zotero 集成 |
| Media | `GET /api/media/:id` | 媒体资源服务 |

SSE 事件类型：`status` → `evidence` → `answer_delta` → `answer` → `done`（+ `error`）

## 待讨论（下次）

- [ ] 功能范围：哪些页面、哪些功能、优先级
- [ ] 版面设计：布局、交互流程、信息层级
- [ ] 样式方案：主题色、暗色模式、字体
- [ ] 以上确定后出正式设计方案和实施计划
