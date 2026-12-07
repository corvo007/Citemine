/** Vector (LanceDB ANN) retrieval for one or several query vectors. */

import { z } from "zod";
import { getLanceDb } from "@/DB/Client";
import { createEmbeddingProvider } from "@/Providers/Embedding/Factory";
import { getSettings } from "@/Services/Settings";
import {
  captureEmbeddingRead,
  assertEmbeddingReadUnchanged,
  type EmbeddingReadSnapshot,
} from "@/Services/Ingestion/EmbeddingProvenance";
import { getReadTableName } from "@/Lib/Vector/EmbeddingTableRouter";
import type { CandidateEvidence } from "@/Types/Query";
import { nullTracer, PID, type Tracer } from "@/Lib/Pipeline/Tracer";
import { objectTypeSchema, viewTypeSchema, sourceModeSchema } from "@/Types/Retrieval";
import type { LibraryScope } from "@/Types/Library";
import { annScopeFilter } from "@/Services/Query/RetrievalScope";

// --- ANN (LanceDB) ---

/** LanceDB search results: the columns a search reads back, never the 4096-dim vector (16 KB a hit). */
const annResultRowSchema = z.object({
  id: z.string(),
  objectId: z.string(),
  workId: z.string(),
  objectType: objectTypeSchema,
  viewType: viewTypeSchema,
  pageNum: z.number(),
  caption: z.string(),
  sourceMode: sourceModeSchema,
  _distance: z.number(),
});
const annResultArraySchema = z.array(annResultRowSchema);
const ANN_RESULT_COLUMNS = annResultRowSchema.keyof().options;

/**
 * Vector (LanceDB ANN) retrieval returning one ranked route per query text.
 * Embeds all query texts in a single batch and opens the LanceDB table once.
 */
export async function annSearchRoutes(
  queryTexts: string[],
  limit: number,
  scope: LibraryScope,
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<CandidateEvidence[][]> {
  const trimmed = queryTexts.map((t) => t.trim()).filter((t) => t.length > 0);
  if (trimmed.length === 0) return [];
  signal?.throwIfAborted();
  const settings = getSettings();
  const embeddingSnapshot = captureEmbeddingRead(settings.embedding, settings.retrieval.skipImages);
  if (embeddingSnapshot == null) return [];
  // Short-circuit before calling the remote embedding API when the target scope is empty
  // or the LanceDB vector table does not exist yet (e.g. cold empty library in hybrid mode).
  const filter = annScopeFilter(scope);
  if (filter == null) return [];
  const lanceDb = await getLanceDb();
  const tableName = getReadTableName();
  if (!(await lanceDb.tableNames()).includes(tableName)) return [];

  const provider = createEmbeddingProvider(embeddingSnapshot.config);

  const t = tracer ?? nullTracer;
  const embedSpan = t.startSpan("ann_embed", {
    kind: "embedding",
    pid: PID.PIPELINE,
    tid: 1,
    attrs: { queryCount: trimmed.length },
  });
  let vectors: number[][];
  try {
    // embedBatch retries each request itself
    vectors = await provider.embedBatch(trimmed, "query", signal, (usage) => {
      embedSpan.setAttr("input_tokens", usage.inputTokens);
    });
  } catch (err) {
    embedSpan.setStatus("error");
    throw err;
  } finally {
    embedSpan.end();
  }
  signal?.throwIfAborted();

  const lanceSpan = t.startSpan("ann_lance", {
    kind: "retriever",
    pid: PID.PIPELINE,
    tid: 1,
    attrs: { queryCount: trimmed.length },
  });
  try {
    const routes = await annSearchRoutesWithVectors(vectors, limit, filter.where);
    signal?.throwIfAborted();
    verifyEmbeddingRead(embeddingSnapshot);
    lanceSpan.setAttr(
      "resultCount",
      routes.reduce((sum, route) => sum + route.length, 0),
    );
    return routes;
  } catch (err) {
    lanceSpan.setStatus("error");
    throw err;
  } finally {
    lanceSpan.end();
  }
}

export async function annSearch(
  queryTexts: string[],
  limit: number,
  scope: LibraryScope,
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<CandidateEvidence[]> {
  return (await annSearchRoutes(queryTexts, limit, scope, signal, tracer)).flat();
}

/** ANN search with pre-computed vectors, opening the LanceDB table once and returning one route per vector. */
export async function annSearchRoutesWithVectors(
  vectors: number[][],
  limit: number,
  where: string | undefined,
): Promise<CandidateEvidence[][]> {
  if (vectors.length === 0) return [];
  const lanceDb = await getLanceDb();
  const tableName = getReadTableName();
  const tableNames = await lanceDb.tableNames();
  if (!tableNames.includes(tableName)) return [];

  const table = await lanceDb.openTable(tableName);
  const perVector = await Promise.all(
    vectors.map((vector) => {
      const query = table.search(vector).limit(limit).select(ANN_RESULT_COLUMNS);
      return (where == null ? query : query.where(where)).toArray();
    }),
  );

  return perVector.map((raw) => {
    const results = annResultArraySchema.parse(raw);
    return results.map((r, i) => ({
      viewId: r.id,
      objectId: r.objectId,
      workId: r.workId,
      objectType: r.objectType,
      viewType: r.viewType,
      content: "", // Filled later from SQLite
      pageNum: r.pageNum,
      caption: r.caption,
      sourceMode: r.sourceMode,
      strategy: "ann" as const,
      rank: i + 1,
      rrfScore: 0,
      rerankScore: null,
    }));
  });
}

/** ANN search with pre-computed vectors, pre-filtered by `where` (annScopeFilter); none reads every vector. */
export async function annSearchWithVectors(
  vectors: number[][],
  limit: number,
  where: string | undefined,
): Promise<CandidateEvidence[]> {
  return (await annSearchRoutesWithVectors(vectors, limit, where)).flat();
}

/** Checked once after each ANN read: a reindex cutover between query embedding and the read would mix models. */
export function verifyEmbeddingRead(snapshot: EmbeddingReadSnapshot): void {
  const current = getSettings();
  assertEmbeddingReadUnchanged(snapshot, current.embedding, current.retrieval.skipImages);
}
