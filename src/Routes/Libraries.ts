import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import type { LibraryListResponse } from "@/Types/Api";
import { libraryActionSchema, type LibraryDeletionImpact } from "@/Types/Library";
import {
  listLibraries,
  createLibrary,
  deleteLibrary,
  renameLibrary,
  getPaperCountByLibrary,
  getLibraryDeletionImpact,
} from "@/Services/Library";

export const librariesRoute = new Hono();

/** GET /api/libraries/:id/deletion — what deleting the library would do, for the user to read first */
librariesRoute.get(
  "/:id/deletion",
  describeRoute({
    tags: ["Libraries"],
    summary: "删除库之前：论文与运行各有多少受影响",
    description:
      "papers: 库里的论文；onlyHere: 其中只在这个库里的（删库后成为无库论文，守护进程下次启动时连同 PDF 删除）；runsDeleted: 只检索这个库的快搜（随库删除）；runsKept: 记着这个库的其他运行（检索全部论文的运行、所有 DR，保留）；running: 还没结束的运行（有则删库被拒绝）。",
    responses: { 200: { description: "LibraryDeletionImpact" }, 404: { description: "库不存在" } },
  }),
  (c) => {
    const payload: LibraryDeletionImpact = getLibraryDeletionImpact(c.req.param("id"));
    return c.json(payload);
  },
);

/** POST /api/libraries — action-based CRUD */
librariesRoute.post(
  "/",
  describeRoute({
    tags: ["Libraries"],
    summary: "Library CRUD (action-based)",
    description:
      "Actions: list, create, delete, rename. There is no current library: reads span every library unless a request names one, and writes name their target.",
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
        };
        return c.json(payload);
      }

      case "create":
        return c.json(createLibrary(body.displayName, body.description), 201);

      case "delete":
        await deleteLibrary(body.id);
        return c.json({ deleted: body.id });

      case "rename":
        return c.json(renameLibrary(body.id, body.displayName));
    }
  },
);
