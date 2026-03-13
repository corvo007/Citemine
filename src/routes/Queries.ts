import { Hono } from "hono";
import { db } from "@/DB/Client";
import { queries, contexts } from "@/DB/Schema";
import { executeQuery } from "@/Services/Query/QueryExecutor";
import { createSseResponse } from "@/Lib/SSE";
import type { QueryFilters } from "@/Types/Query";
import { eq, desc } from "drizzle-orm";

export const queriesRoute = new Hono();

/**
 * POST /api/queries — Create and execute a query, returning SSE stream.
 *
 * The query executes within the SSE response: the client receives
 * status → evidence → done events in real-time.
 */
queriesRoute.post("/", async (c) => {
  const body = (await c.req.json()) as {
    question?: string;
    searchMode?: string;
    filters?: Partial<QueryFilters>;
    customPrompt?: string;
  };

  const question = body.question?.trim();
  if (question === undefined || question.length === 0) {
    return c.json({ error: "question is required" }, 400);
  }

  const searchMode =
    body.searchMode === "online"
      ? ("online" as const)
      : body.searchMode === "hybrid"
        ? ("hybrid" as const)
        : ("local" as const);

  const queryId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const filters = body.filters !== undefined ? parseFilters(body.filters) : undefined;
  const customPrompt = typeof body.customPrompt === "string" ? body.customPrompt.trim() : undefined;

  return createSseResponse(c, async (write) => {
    await executeQuery(queryId, question, searchMode, filters, customPrompt, write);
  });
});

/** GET /api/queries/:id — Retrieve persisted query result */
queriesRoute.get("/:id", (c) => {
  const queryId = c.req.param("id");
  const row = db.select().from(queries).where(eq(queries.id, queryId)).get();

  if (row === undefined) {
    return c.json({ error: "Query not found" }, 404);
  }

  const ctxRows = db.select().from(contexts).where(eq(contexts.queryId, queryId)).all();

  return c.json({
    ...row,
    timings: row.timings !== null ? (JSON.parse(row.timings) as Record<string, number>) : null,
    references: row.references !== null ? (JSON.parse(row.references) as unknown[]) : null,
    candidateTrace: row.candidateTrace !== null ? (JSON.parse(row.candidateTrace) as unknown[]) : null,
    contexts: ctxRows,
  });
});

/** GET /api/queries — List recent queries */
queriesRoute.get("/", (c) => {
  const rows = db.select().from(queries).orderBy(desc(queries.createdAt)).limit(50).all();

  return c.json(rows);
});

// --- Helpers ---

function parseFilters(raw: Partial<QueryFilters>): QueryFilters | undefined {
  const filters: QueryFilters = {};
  let hasAny = false;

  if (typeof raw.minYear === "number") {
    filters.minYear = raw.minYear;
    hasAny = true;
  }
  if (typeof raw.maxYear === "number") {
    filters.maxYear = raw.maxYear;
    hasAny = true;
  }
  if (typeof raw.minCitationCount === "number") {
    filters.minCitationCount = raw.minCitationCount;
    hasAny = true;
  }
  if (typeof raw.minSourceQuality === "number") {
    filters.minSourceQuality = raw.minSourceQuality;
    hasAny = true;
  }
  if (typeof raw.minImpactFactor === "number") {
    filters.minImpactFactor = raw.minImpactFactor;
    hasAny = true;
  }
  if (
    raw.maxSciQuartile === "Q1" ||
    raw.maxSciQuartile === "Q2" ||
    raw.maxSciQuartile === "Q3" ||
    raw.maxSciQuartile === "Q4"
  ) {
    filters.maxSciQuartile = raw.maxSciQuartile;
    hasAny = true;
  }
  if (typeof raw.excludeWarned === "boolean") {
    filters.excludeWarned = raw.excludeWarned;
    hasAny = true;
  }
  if (typeof raw.excludeRetracted === "boolean") {
    filters.excludeRetracted = raw.excludeRetracted;
    hasAny = true;
  }

  return hasAny ? filters : undefined;
}
