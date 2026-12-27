import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { streamSSE } from "hono/streaming";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { MAX_PLUGIN_ZIP_BYTES } from "@/Lib/Plugins/PluginZip";
import { zValidator } from "@/Lib/Server/Validator";
import {
  getPluginListResponse,
  importPluginZip,
  openPluginsDirectory,
  reloadAllPlugins,
  reloadSinglePlugin,
  setPluginEnabled,
  subscribePluginUpdates,
  uninstallPlugin,
} from "@/Services/Plugins/PluginManager";
import { pluginActionSchema } from "@/Types/Plugins";

export const pluginsRoute = new Hono();

const MULTIPART_ENVELOPE_OVERHEAD_BYTES = 256 * 1024;

async function readBoundedStreamBytes(req: Request, maxBytes: number): Promise<Buffer> {
  const body = req.body;
  if (body == null) {
    throw new BadRequestError("Empty plugin ZIP upload");
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value != null) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new BadRequestError(`Plugin ZIP exceeds maximum size of ${MAX_PLUGIN_ZIP_BYTES / (1024 * 1024)} MB`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) {
    throw new BadRequestError("Empty plugin ZIP upload");
  }
  return Buffer.concat(chunks);
}

async function readZipBytesFromRequest(req: Request): Promise<Uint8Array> {
  const contentType = req.headers.get("content-type") ?? "";
  const isMultipart = contentType.toLowerCase().includes("multipart/form-data");
  const maxBodyBytes = isMultipart ? MAX_PLUGIN_ZIP_BYTES + MULTIPART_ENVELOPE_OVERHEAD_BYTES : MAX_PLUGIN_ZIP_BYTES;
  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
    throw new BadRequestError(`Plugin ZIP exceeds maximum size of ${MAX_PLUGIN_ZIP_BYTES / (1024 * 1024)} MB`);
  }

  // Always enforce a streaming byte ceiling BEFORE parsing multipart formData().
  const rawBody = await readBoundedStreamBytes(req, maxBodyBytes);

  if (isMultipart) {
    const boundedReq = new Request(req.url, {
      method: req.method,
      headers: req.headers,
      body: new Uint8Array(rawBody),
    });
    const form = await boundedReq.formData();
    const entry = form.get("file");
    if (!(entry instanceof File)) {
      throw new BadRequestError('Multipart upload must include a "file" field containing the .zip plugin');
    }
    if (entry.size > MAX_PLUGIN_ZIP_BYTES) {
      throw new BadRequestError(`Plugin ZIP exceeds maximum size of ${MAX_PLUGIN_ZIP_BYTES / (1024 * 1024)} MB`);
    }
    return new Uint8Array(await entry.arrayBuffer());
  }

  return new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
}

pluginsRoute.get(
  "/",
  describeRoute({
    tags: ["Plugins"],
    summary: "列出已发现的运行时 Provider 插件状态",
    responses: { 200: { description: "PluginListResponse" } },
  }),
  (c) => c.json(getPluginListResponse()),
);

pluginsRoute.get(
  "/events",
  describeRoute({
    tags: ["Plugins"],
    summary: "订阅插件热重载与启停变更 SSE 流",
    responses: { 200: { description: "SSE stream emitting plugins_updated" } },
  }),
  (c) => {
    c.header("X-Accel-Buffering", "no");
    c.header("Cache-Control", "no-cache, no-transform");
    return streamSSE(c, async (stream) => {
      let closed = false;
      let release!: () => void;
      const keepAlive = new Promise<void>((resolve) => {
        release = resolve;
      });
      const detach = subscribePluginUpdates((payload) => {
        if (closed) return;
        void stream.writeSSE({ event: "plugins_updated", data: JSON.stringify(payload) }).catch(() => {
          closed = true;
          release();
        });
      });
      stream.onAbort(() => {
        closed = true;
        detach();
        release();
      });
      const heartbeat = setInterval(() => {
        if (closed) return;
        void stream.write(": ping\n\n").catch(() => {
          closed = true;
          release();
        });
      }, 25_000);
      heartbeat.unref();
      try {
        await keepAlive;
      } finally {
        closed = true;
        detach();
        clearInterval(heartbeat);
      }
    });
  },
);

pluginsRoute.post(
  "/",
  describeRoute({
    tags: ["Plugins"],
    summary: "执行运行时插件管理操作（reload_all / reload / set_enabled / uninstall / open_dir）",
    responses: { 200: { description: "PluginMutationResponse | { pluginsDir }" } },
  }),
  zValidator("json", pluginActionSchema),
  async (c) => {
    const body = c.req.valid("json");
    switch (body.action) {
      case "reload_all":
        return c.json(await reloadAllPlugins());
      case "reload":
        return c.json(await reloadSinglePlugin(body.pluginId));
      case "set_enabled":
        return c.json(await setPluginEnabled(body.pluginId, body.enabled));
      case "uninstall":
        return c.json(await uninstallPlugin(body.pluginId, { purgeSettings: body.purgeSettings }));
      case "open_dir":
        return c.json(openPluginsDirectory());
    }
  },
);

pluginsRoute.post(
  "/import",
  describeRoute({
    tags: ["Plugins"],
    summary: "上传并免重启热加载 .zip 插件包",
    responses: { 200: { description: "PluginMutationResponse" } },
  }),
  async (c) => {
    const bytes = await readZipBytesFromRequest(c.req.raw);
    return c.json(await importPluginZip(bytes));
  },
);
