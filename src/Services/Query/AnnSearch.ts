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

export async function annSearch(
  queryTexts: string[],
  limit: number,
  scope: LibraryScope,
  signal?: AbortSignal,
  tracer?: Tracer,
): Promise<CandidateEvidence[]> {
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
    const results = await annSearchWithVectors(vectors, limit, filter.where);
    signal?.throwIfAborted();
    verifyEmbeddingRead(embeddingSnapshot);
    lanceSpan.setAttr("resultCount", results.length);
    return results;
  } catch (err) {
    lanceSpan.setStatus("error");
    throw err;
  } finally {
    lanceSpan.end();
  }
}

/** ANN search with pre-computed vectors, pre-filtered by `where` (annScopeFilter); none reads every vector. */
export async function annSearchWithVectors(
  vectors: number[][],
  limit: number,
  where: string | undefined,
): Promise<CandidateEvidence[]> {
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

  const allResults: CandidateEvidence[] = [];
  for (const raw of perVector) {
    const results = annResultArraySchema.parse(raw);
    for (const [i, r] of results.entries()) {
      allResults.push({
        viewId: r.id,
        objectId: r.objectId,
        workId: r.workId,
        objectType: r.objectType,
        viewType: r.viewType,
        content: "", // Filled later from SQLite
        pageNum: r.pageNum,
        caption: r.caption,
        sourceMode: r.sourceMode,
        strategy: "ann",
        rank: i + 1,
        rrfScore: 0,
        rerankScore: null,
      });
    }
  }

  return allResults;
}

/** Checked once after each ANN read: a reindex cutover between query embedding and the read would mix models. */
export function verifyEmbeddingRead(snapshot: EmbeddingReadSnapshot): void {
  const current = getSettings();
  assertEmbeddingReadUnchanged(snapshot, current.embedding, current.retrieval.skipImages);
}
