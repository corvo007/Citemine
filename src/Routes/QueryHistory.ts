import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import { cancelTask, isTaskRunning } from "@/Lib/Pipeline/TaskRegistry";
import { explainTaskId } from "@/Services/Query/RunRationale";
import { listQueries } from "@/Services/Query/QueryRepository";
import {
  assignQueryGroup,
  changeQueryGroup,
  deleteQuery,
  getQueryPreviews,
  listQueryGroups,
} from "@/Services/Query/HistoryRepository";
import { queryListParamsSchema, queryStatusSchema, searchModeSchema } from "@/Types/Query";
import { queryGroupActionSchema, queryGroupAssignmentSchema } from "@/Types/QueryHistory";
import type { RecentQuery } from "@/Types/Api";

export const queryHistoryRoute = new Hono();

queryHistoryRoute.get("/groups", describeRoute({ tags: ["Queries"], summary: "List manual answer groups" }), (c) =>
  c.json(listQueryGroups()),
);
queryHistoryRoute.post(
  "/groups",
  describeRoute({ tags: ["Queries"], summary: "Create, rename or delete an answer group (keeps answers and papers)" }),
  zValidator("json", queryGroupActionSchema),
  (c) => c.json(changeQueryGroup(c.req.valid("json"))),
);
queryHistoryRoute.post(
  "/:id/group",
  describeRoute({ tags: ["Queries"], summary: "Move an answer into a group, or leave it ungrouped (groupId: null)" }),
  zValidator("json", queryGroupAssignmentSchema),
  (c) => {
    assignQueryGroup(c.req.param("id"), c.req.valid("json").groupId);
    return c.body(null, 204);
  },
);
queryHistoryRoute.post(
  "/:id/delete",
  describeRoute({
    tags: ["Queries"],
    summary: "Delete an idle answer and its run records; keep all papers and libraries",
  }),
  (c) => {
    const queryId = c.req.param("id");
    cancelTask(explainTaskId(queryId, "unread"));
    cancelTask(explainTaskId(queryId, "missing"));
    deleteQuery(queryId);
    return c.body(null, 204);
  },
);
queryHistoryRoute.get(
  "/",
  describeRoute({
    tags: ["Queries"],
    summary: "Search and page through answer history",
    description:
      "?search= literal substring of title, question or answer; ?groupId= folder ID or ungrouped; ?kind= quick or deep_research; ?libraryId= paper library; ?limit=1–200 (50); ?offset=0. For stable paging use both beforeId and beforeCreatedAt (empty for null) instead of offset. ?preview=true adds up to 240 matching characters per row.",
    responses: {
      200: {
        description:
          "Newest first; lightweight metadata with optional bounded previews, never full answer bodies or event logs",
      },
    },
  }),
  zValidator("query", queryListParamsSchema),
  (c) => {
    const params = c.req.valid("query");
    const rows = listQueries(params);
    const previews = params.preview
      ? getQueryPreviews(
          rows.map((row) => row.id),
          params.search ?? "",
        )
      : null;
    const payload: RecentQuery[] = rows.map((q) => ({
      ...q,
      searchMode: searchModeSchema.parse(q.searchMode),
      libraryScope: q.libraryScope === "all" ? "all" : "library",
      status: queryStatusSchema.parse(q.status),
      isRunning: isTaskRunning(q.id),
      ...(previews != null ? { preview: previews.get(q.id) ?? "" } : {}),
    }));
    return c.json(payload);
  },
);
