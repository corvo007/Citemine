import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Validator";
import type { LibraryListResponse } from "@/Types/Api";
import { libraryActionSchema } from "@/Types/Library";
import { listLibraries, createLibrary, deleteLibrary, renameLibrary, getPaperCountByLibrary } from "@/Services/Library";

export const librariesRoute = new Hono();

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
