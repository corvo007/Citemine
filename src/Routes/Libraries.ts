import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import type { LibraryListResponse } from "@/Types/Api";
import { libraryActionSchema } from "@/Types/Library";
import {
  getCurrentLibraryId,
  listLibraries,
  getLibrary,
  createLibrary,
  switchLibrary,
  deleteLibrary,
  renameLibrary,
  getPaperCountByLibrary,
} from "@/Services/Library";

export const librariesRoute = new Hono();

/** POST /api/libraries — action-based CRUD */
librariesRoute.post(
  "/",
  describeRoute({
    tags: ["Libraries"],
    summary: "Library CRUD (action-based)",
    description: "Actions: list, create, switch, delete, rename",
    responses: {
      200: { description: "操作结果" },
      400: { description: "请求错误" },
    },
  }),
  zValidator("json", libraryActionSchema),
  async (c) => {
    const body = c.req.valid("json");

    switch (body.action) {
      case "list": {
        const libs = listLibraries();
        const counts = getPaperCountByLibrary();
        const payload: LibraryListResponse = {
          libraries: libs.map((lib) => ({ ...lib, paperCount: counts.get(lib.id) ?? 0 })),
          currentLibrary: getCurrentLibraryId(),
        };
        return c.json(payload);
      }

      case "create":
        return c.json(createLibrary(body.displayName, body.description), 201);

      case "switch":
        return c.json(switchLibrary(body.id));

      case "delete":
        await deleteLibrary(body.id);
        return c.json({ deleted: body.id });

      case "rename":
        return c.json(renameLibrary(body.id, body.displayName));
    }
  },
);

/** GET /api/libraries/current — current library info */
librariesRoute.get(
  "/current",
  describeRoute({
    tags: ["Libraries"],
    summary: "获取当前 library 信息",
    responses: { 200: { description: "当前 library 记录" } },
  }),
  (c) => {
    const id = getCurrentLibraryId();
    return c.json(getLibrary(id));
  },
);
