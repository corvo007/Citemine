import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import { zoteroActionSchema } from "@/Types/Zotero";
import {
  getZoteroStatus,
  listZoteroCollections,
  importFromZotero,
  exportToZotero,
  syncFromZotero,
} from "@/Services/Zotero";
import { getCurrentLibraryId } from "@/Services/Library";

export const zoteroRoute = new Hono();

zoteroRoute.post(
  "/",
  describeRoute({
    tags: ["Zotero"],
    summary: "Zotero 集成（action-based）",
    description: "action: status | collections | import | export | sync",
    responses: {
      200: { description: "根据 action 返回不同结果" },
      400: { description: "请求错误" },
    },
  }),
  zValidator("json", zoteroActionSchema),
  async (c) => {
    const body = c.req.valid("json");
    const libraryId = getCurrentLibraryId(); // snapshot at entry

    switch (body.action) {
      case "status":
        return c.json(await getZoteroStatus());

      case "collections":
        return c.json(await listZoteroCollections());

      case "import":
        return c.json(await importFromZotero(body.collectionKey, libraryId));

      case "export":
        return c.json(await exportToZotero(body.bbtToken, body.workIds, body.collectionKey, libraryId));

      case "sync":
        return c.json(await syncFromZotero(body.collectionKey, libraryId));
    }
  },
);
