# Electron 桌面分发架构方案

> 日期：2026-03-14
> 状态：**进程内方案已作废（2026-10-26）**，由 `docs/plans/2026-10-26-desktop-app-and-hosted-frontend.md` 取代：Electron 只做薄壳，拉起自带 SEA（`citemine serve --daemon`），窗口加载守护进程托管的页面。作废原因：better-sqlite3 要按 Electron ABI 重编；主进程跑 OCR / DR 会冻住 UI；与 CLI / MCP 拉起的守护进程抢库；动态端口让浏览器连接器连不上。下文保留作历史记录，其中 IPC 白名单与安全清单在新方案里仍适用

## 1. 核心决策：HTTP 内嵌 + IPC 原生能力

Electron 进程间通信采用**双通道架构**：

- **HTTP 通道**：承载全部业务 API（Hono 路由），dev 和 Electron 共享同一套代码
- **IPC 通道**：仅承载 Electron 独占的原生能力（文件对话框、系统菜单、窗口管理等）

### 为什么不用纯 IPC

| 维度 | HTTP 内嵌 + IPC 原生 | 纯 IPC |
|------|---------------------|--------|
| 代码复用 | 100% — 路由代码零改动 | 0% — 每个路由重写为 `ipcMain.handle` |
| SSE 流式 | `EventSource` 原生支持 | 需自建推送协议 |
| Zod 验证 | `zValidator` 中间件复用 | 需在 IPC handler 重新接入 |
| 安全性 | `127.0.0.1` 本机绑定 ≈ IPC | IPC |
| 调试 | DevTools Network 面板可视 | 需 console.log |
| OpenAPI | 可直接生成 Swagger UI | 不可能 |
| 性能 | loopback ~0.1ms ≈ IPC 序列化开销 | 略快（省 HTTP 头） |

性能差距可忽略：loopback 不走网卡，0.1ms 级别延迟与 IPC 的序列化/反序列化开销在同一量级。

## 2. 进程架构

```
┌─ Electron Main Process (Node.js) ──────────────────────┐
│                                                         │
│  ┌─ Hono Server ──────────────────────────────────┐    │
│  │  127.0.0.1:{dynamicPort}                        │    │
│  │  ├─ /api/settings    (GET/POST)                 │    │
│  │  ├─ /api/papers      (GET/POST upload)          │    │
│  │  ├─ /api/queries     (POST → SSE / GET)         │    │
│  │  ├─ /api/media/:id   (GET → binary)             │    │
│  │  └─ /health          (GET)                      │    │
│  └─────────────────────────────────────────────────┘    │
│                                                         │
│  ┌─ Native Services ──────────────────────────────┐    │
│  │  SQLite (better-sqlite3) + LanceDB              │    │
│  │  Patchright (browser automation, optional)       │    │
│  └─────────────────────────────────────────────────┘    │
│                                                         │
│  ┌─ IPC Handlers (ipcMain.handle) ────────────────┐    │
│  │  open-file-dialog   → dialog.showOpenDialog     │    │
│  │  open-external      → shell.openExternal        │    │
│  │  get-app-path       → app.getPath               │    │
│  │  get-api-base       → "http://127.0.0.1:{port}" │    │
│  │  show-notification  → new Notification()        │    │
│  │  export-to-file     → dialog.showSaveDialog     │    │
│  └─────────────────────────────────────────────────┘    │
│                                                         │
└─────────────────────────────────────────────────────────┘
         ▲ fetch() / EventSource      ▲ ipcRenderer.invoke()
         │                             │
┌─ Renderer Process (Chromium sandbox) ──────────────────┐
│                                                         │
│  contextIsolation: true                                 │
│  sandbox: true                                          │
│  nodeIntegration: false                                 │
│                                                         │
│  window.electronAPI   ← contextBridge (IPC 桥接)       │
│  fetch(API_BASE + "…") ← HTTP 业务调用                 │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

## 3. 关键文件规划

```
src/
  electron/
    main.ts           # Electron 入口：创建窗口、启动 Hono、注册 IPC
    preload.ts         # contextBridge 暴露 electronAPI
    ipc-handlers.ts    # ipcMain.handle 集中注册
  App.ts               # Hono app（已有，零改动）
  Entry.ts             # Node.js dev 入口（已有，零改动）
```

### 3.1 `main.ts`

```typescript
import { app, BrowserWindow } from "electron";
import { serve } from "@hono/node-server";
import { initializeDatabase } from "@/DB/Seed";
import honoApp from "@/App";
import { registerIpcHandlers } from "./ipc-handlers";
import { AddressInfo } from "node:net";

// 单实例锁
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let mainWindow: BrowserWindow | null = null;

app.whenReady().then(async () => {
  // 1. 初始化 DB
  await initializeDatabase();

  // 2. 启动 Hono（动态端口）
  const server = serve({
    fetch: honoApp.fetch,
    port: 0,                  // OS 分配空闲端口
    hostname: "127.0.0.1",
  });
  const port = (server.address() as AddressInfo).port;

  // 3. 注册 IPC
  registerIpcHandlers(port);

  // 4. 创建窗口
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  // dev 模式加载 Vite dev server，生产模式加载打包产物
  if (process.env["ELECTRON_DEV"]) {
    mainWindow.loadURL("http://localhost:5173");
  } else {
    mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
});
```

### 3.2 `preload.ts`

```typescript
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("electronAPI", {
  // API 基地址（前端用来拼 fetch URL）
  getApiBase: (): Promise<string> => ipcRenderer.invoke("get-api-base"),

  // 原生文件对话框
  openFileDialog: (opts: { filters?: Array<{ name: string; extensions: string[] }> }) =>
    ipcRenderer.invoke("open-file-dialog", opts),

  // 导出文件
  exportToFile: (opts: { defaultName: string; content: string }) =>
    ipcRenderer.invoke("export-to-file", opts),

  // 用系统浏览器打开链接
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke("open-external", url),

  // 平台信息
  platform: process.platform,
});
```

### 3.3 `ipc-handlers.ts`

```typescript
import { ipcMain, dialog, shell } from "electron";
import { writeFile } from "node:fs/promises";

export function registerIpcHandlers(serverPort: number): void {
  ipcMain.handle("get-api-base", () => `http://127.0.0.1:${serverPort}`);

  ipcMain.handle("open-file-dialog", async (_, opts) => {
    const result = await dialog.showOpenDialog({
      properties: ["openFile", "multiSelections"],
      filters: opts?.filters ?? [{ name: "PDF", extensions: ["pdf"] }],
    });
    return result.filePaths;
  });

  ipcMain.handle("export-to-file", async (_, opts) => {
    const result = await dialog.showSaveDialog({ defaultPath: opts.defaultName });
    if (!result.canceled && result.filePath) {
      await writeFile(result.filePath, opts.content, "utf-8");
      return result.filePath;
    }
    return null;
  });

  ipcMain.handle("open-external", (_, url: string) => shell.openExternal(url));
}
```

## 4. 前端适配层

前端只需一个获取 API 基地址的辅助函数，dev 和 Electron 自动切换：

```typescript
// lib/api.ts
let cachedBase: string | null = null;

export async function getApiBase(): Promise<string> {
  if (cachedBase) return cachedBase;

  if (window.electronAPI) {
    cachedBase = await window.electronAPI.getApiBase();
  } else {
    cachedBase = `http://localhost:${location.port || 3000}`;
  }
  return cachedBase;
}

// 使用：
const base = await getApiBase();
const settings = await fetch(`${base}/api/settings`).then(r => r.json());
const sse = new EventSource(`${base}/api/queries/${id}`);
```

## 5. 构建约束

### 5.1 原生模块处理

| 模块 | 处理方式 |
|------|---------|
| `better-sqlite3` | 需要 `@electron/rebuild`，`.node` 文件 `asarUnpack` |
| `lancedb` | 预编译 N-API，无需 rebuild |
| `patchright` | 外部浏览器二进制，`asarUnpack` chromium 目录 |

### 5.2 `package.json` 打包配置（electron-builder）

```jsonc
{
  "build": {
    "appId": "com.paperqa.desktop",
    "files": ["dist/**/*"],
    "asarUnpack": [
      "**/*.node",
      "node_modules/patchright-core/.local-browsers/**"
    ],
    "mac": { "target": ["dmg"] },
    "win": { "target": ["nsis"] },
    "linux": { "target": ["AppImage"] }
  }
}
```

### 5.3 安全清单

- [x] `contextIsolation: true` + `sandbox: true`
- [x] `nodeIntegration: false`
- [x] HTTP 绑定 `127.0.0.1`，禁止 `0.0.0.0`
- [x] `app.requestSingleInstanceLock()` 防多实例
- [x] 动态端口（`port: 0`），避免端口冲突
- [x] Preload 只暴露白名单方法，不暴露 `ipcRenderer.send/on`
- [x] 渲染进程无法直接访问 Node.js API

## 6. dev / production 双模式

| 维度 | dev 模式 | Electron 生产 |
|------|---------|---------------|
| 启动命令 | `tsx src/Entry.ts` | `electron .` |
| HTTP 服务 | `Entry.ts` → `:3000` | `main.ts` → `:动态端口` |
| 前端 | Vite dev server `:5173` | 打包后 `index.html` |
| 业务代码 | 同一份 `App.ts` + 路由 | 同一份 |
| IPC | 不存在 | `preload.ts` 桥接 |

**关键**：`App.ts` 和所有 `Routes/`、`Services/`、`Providers/` 代码在两种模式下完全共享，零 `if (isElectron)` 分支。

## 7. 预计安装体积

| 组件 | 大小 |
|------|------|
| Electron 运行时 | ~80MB |
| 前端产物 | ~5MB |
| better-sqlite3 | ~5MB |
| LanceDB | ~15MB |
| Patchright Chromium（可选） | ~100MB |
| 其他依赖 | ~20MB |
| **合计（不含 Patchright）** | **~120MB** |
| **合计（含 Patchright）** | **~220MB** |

## 8. 待定决策

- **是否内置 Patchright Chromium？** 体积 +100MB，但 S2 browser search 和 anti-bot PDF 下载依赖它。可做可选下载。
- **自动更新**：`electron-updater` vs 手动检查 GitHub releases。
- **前端框架**：未决定（Vue / React / Solid），不影响本方案。
- **系统托盘**：是否允许后台运行、最小化到托盘。
