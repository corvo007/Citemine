import { randomUUID } from "node:crypto";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/DB/Client";
import { queries, queryGroups, queryGroupMembers, followUps } from "@/DB/Schema";
import { ConflictError, NotFoundError } from "@/Lib/Errors/ApiError";
import { isTaskRunning } from "@/Lib/Pipeline/TaskRegistry";
import { queryGroupSchema, type QueryGroupAction } from "@/Types/QueryHistory";

export function listQueryGroups() {
  return queryGroupSchema
    .array()
    .parse(db.select().from(queryGroups).orderBy(asc(queryGroups.name), asc(queryGroups.id)).all());
}

/** Read only one page's bounded matching text; never send whole reports to the search dialog. */
export function getQueryPreviews(ids: string[], search: string): Map<string, string> {
  if (ids.length === 0) return new Map();
  const body = sql`coalesce(nullif(${queries.answer}, ''), ${queries.question})`;
  const source =
    search.length === 0
      ? body
      : sql`CASE
    WHEN instr(lower(coalesce(${queries.answer}, '')), lower(${search})) > 0 THEN ${queries.answer}
    WHEN instr(lower(${queries.question}), lower(${search})) > 0 THEN ${queries.question}
    ELSE ${body} END`;
  const start = search.length === 0 ? sql`1` : sql`max(1, instr(lower(${source}), lower(${search})) - 60)`;
  const rows = db
    .select({ id: queries.id, preview: sql<string>`substr(${source}, ${start}, 240)` })
    .from(queries)
    .where(inArray(queries.id, ids))
    .all();
  return new Map(rows.map((row) => [row.id, row.preview]));
}

export function changeQueryGroup(action: QueryGroupAction) {
  if (action.action === "create") {
    const group = queryGroupSchema.parse({ id: randomUUID(), name: action.name });
    db.insert(queryGroups).values(group).run();
    return group;
  }
  requireGroup(action.id);
  if (action.action === "rename") {
    db.update(queryGroups).set({ name: action.name }).where(eq(queryGroups.id, action.id)).run();
    return queryGroupSchema.parse({ id: action.id, name: action.name });
  }
  // Cascades only to folder membership. The answers and all papers remain.
  db.delete(queryGroups).where(eq(queryGroups.id, action.id)).run();
  return null;
}

function requireGroup(id: string): void {
  if (db.select({ id: queryGroups.id }).from(queryGroups).where(eq(queryGroups.id, id)).get() == null) {
    throw new NotFoundError(`Answer group not found: ${id}`);
  }
}

function requireQuery(id: string): void {
  if (db.select({ id: queries.id }).from(queries).where(eq(queries.id, id)).get() == null) {
    throw new NotFoundError(`Query not found: ${id}`);
  }
}

export function assignQueryGroup(queryId: string, groupId: string | null): void {
  requireQuery(queryId);
  if (groupId == null) {
    db.delete(queryGroupMembers).where(eq(queryGroupMembers.queryId, queryId)).run();
    return;
  }
  requireGroup(groupId);
  db.insert(queryGroupMembers)
    .values({ queryId, groupId })
    .onConflictDoUpdate({ target: queryGroupMembers.queryId, set: { groupId } })
    .run();
}

/** Query IDs among `queryIds` that have an active answer task or an active follow-up turn. */
export function findActiveQueryTaskIds(queryIds: readonly string[]): Set<string> {
  const active = new Set<string>();
  if (queryIds.length === 0) return active;
  for (const id of queryIds) {
    if (isTaskRunning(id)) active.add(id);
  }
  const BATCH = 900;
  for (let i = 0; i < queryIds.length; i += BATCH) {
    const batch = queryIds.slice(i, i + BATCH);
    const turns = db
      .select({ id: followUps.id, queryId: followUps.queryId })
      .from(followUps)
      .where(inArray(followUps.queryId, batch))
      .all();
    for (const turn of turns) {
      if (isTaskRunning(turn.id)) active.add(turn.queryId);
    }
  }
  return active;
}

/** Only the run and its child snapshots/events/turns are deleted; never its paper collection. */
export function deleteQuery(queryId: string): void {
  requireQuery(queryId);
  if (findActiveQueryTaskIds([queryId]).size > 0) {
    throw new ConflictError("Stop the running answer or follow-up before deleting this answer");
  }
  // All checks and deletion are synchronous: a task cannot start between them.
  db.delete(queries).where(eq(queries.id, queryId)).run();
}
