import { z } from "zod";
import { candidateEvidenceSchema, type CandidateEvidence } from "@/Types/Query";
import { objectTypeSchema, viewTypeSchema, sourceModeSchema } from "@/Types/Retrieval";
import { elasticRequest, getElasticConfig, ElasticSearchError } from "@/Services/Query/Search/ElasticClient";

export const elasticScopeSchema = z
  .object({
    libraryIds: z.array(z.string().min(1)).optional(),
    workIds: z.array(z.string().min(1)).optional(),
  })
  .refine(
    (scope) => scope.libraryIds !== undefined || scope.workIds !== undefined,
    "An explicit search scope is required",
  );
export type ElasticScope = z.infer<typeof elasticScopeSchema>;
const limitSchema = z.number().int().min(1).max(10_000);
const vectorSchema = z
  .array(z.number().finite())
  .length(4096)
  .refine((values) => values.some((value) => value !== 0), "Cosine search requires a nonzero vector");
const sourceSchema = z.object({
  view_id: z.string(),
  object_id: z.string(),
  work_id: z.string(),
  object_type: objectTypeSchema,
  view_type: viewTypeSchema,
  content: z.string(),
  page_num: z.number().nullable(),
  caption: z.string().nullable(),
  source_mode: sourceModeSchema,
  library_ids: z.array(z.string()),
});
const responseSchema = z.object({
  timed_out: z.boolean(),
  _shards: z.object({ failed: z.number() }),
  hits: z.object({ hits: z.array(z.object({ _id: z.string(), _score: z.number(), _source: sourceSchema })) }),
});
const jsonSchema = z.json();
type Json = z.infer<typeof jsonSchema>;

function scopeFilters(input: ElasticScope) {
  const scope = elasticScopeSchema.parse(input);
  const filters: Json[] = [];
  if (scope.libraryIds !== undefined) filters.push({ terms: { library_ids: scope.libraryIds } });
  if (scope.workIds !== undefined) filters.push({ terms: { work_id: scope.workIds } });
  return filters;
}

function emptyScope(scope: ElasticScope): boolean {
  elasticScopeSchema.parse(scope);
  return scope.libraryIds?.length === 0 || scope.workIds?.length === 0;
}

async function search(
  query: Json,
  limit: number,
  scope: ElasticScope,
  strategy: "fts" | "ann",
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  const { index } = getElasticConfig();
  const response = responseSchema.parse(
    await elasticRequest(`/${index}/_search`, {
      method: "POST",
      signal,
      body: {
        size: limitSchema.parse(limit),
        query: jsonSchema.parse(query),
        track_total_hits: false,
        _source: Object.keys(sourceSchema.shape),
      },
    }),
  );
  if (response.timed_out || response._shards.failed > 0)
    throw new ElasticSearchError("Elasticsearch returned incomplete search results");
  const seen = new Set<string>();
  return response.hits.hits.map((hit, i) => {
    const source = hit._source;
    if (hit._id !== source.view_id || seen.has(hit._id))
      throw new ElasticSearchError("Elasticsearch returned inconsistent view identities");
    if (scope.workIds !== undefined && !scope.workIds.includes(source.work_id))
      throw new ElasticSearchError("Elasticsearch violated paper scope");
    if (scope.libraryIds !== undefined && !scope.libraryIds.some((id) => source.library_ids.includes(id)))
      throw new ElasticSearchError("Elasticsearch violated library scope");
    seen.add(hit._id);
    return candidateEvidenceSchema.parse({
      viewId: source.view_id,
      objectId: source.object_id,
      workId: source.work_id,
      objectType: source.object_type,
      viewType: source.view_type,
      content: source.content,
      pageNum: source.page_num,
      caption: source.caption,
      sourceMode: source.source_mode,
      strategy,
      rank: i + 1,
      rrfScore: 0,
      rerankScore: null,
    });
  });
}

function lexicalQuery(words: string[], entities: Set<string>, scope: ElasticScope): Json {
  const entityWords = words.filter((word) => entities.has(word.toLowerCase()));
  const contextWords = words.filter((word) => !entities.has(word.toLowerCase()));
  const clauses = (tokens: string[]) => tokens.map((word) => ({ match_phrase: { content: word } }));
  const text: Json =
    entityWords.length === 0
      ? { bool: { should: clauses(words), minimum_should_match: 1 } }
      : {
          bool: {
            must: [
              ...clauses(entityWords),
              ...(contextWords.length > 0
                ? [{ bool: { should: clauses(contextWords), minimum_should_match: 1 } }]
                : []),
            ],
          },
        };
  return { bool: { filter: scopeFilters(scope), must: [text] } };
}

/** Compatibility policy: each rewrite has its own rank list; retain AND→OR relaxation. */
export async function elasticLexicalSearch(
  phrases: string[],
  limit: number,
  scope: ElasticScope,
  coreEntities?: string[],
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  signal?.throwIfAborted();
  limitSchema.parse(limit);
  if (emptyScope(scope)) return [];
  const entities = new Set((coreEntities ?? []).flatMap((entity) => entity.toLowerCase().split(/\s+/)));
  const lists = await Promise.all(
    phrases
      .filter((phrase) => phrase.trim().length > 0)
      .map(async (phrase) => {
        const words = phrase.trim().split(/\s+/);
        const rows = await search(lexicalQuery(words, entities, scope), limit, scope, "fts", signal);
        if (rows.length > 0 || entities.size === 0) return rows;
        return search(lexicalQuery(words, new Set(), scope), limit, scope, "fts", signal);
      }),
  );
  return lists.flat();
}

export async function elasticEntitySearch(
  entities: string[],
  limit: number,
  scope: ElasticScope,
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  signal?.throwIfAborted();
  limitSchema.parse(limit);
  if (emptyScope(scope) || entities.length === 0) return [];
  return search(
    { bool: { filter: scopeFilters(scope), must: entities.map((entity) => ({ match_phrase: { content: entity } })) } },
    limit,
    scope,
    "fts",
    signal,
  );
}

/** A nested vector match returns each parent view once per query vector. */
export async function elasticVectorSearch(
  vectors: number[][],
  limit: number,
  scope: ElasticScope,
  signal?: AbortSignal,
): Promise<CandidateEvidence[]> {
  signal?.throwIfAborted();
  limitSchema.parse(limit);
  if (emptyScope(scope) || vectors.length === 0) return [];
  const lists = await Promise.all(
    vectors.map((vector) =>
      search(
        {
          nested: {
            path: "vector_parts",
            score_mode: "max",
            query: {
              knn: {
                field: "vector_parts.vector",
                query_vector: vectorSchema.parse(vector),
                k: limit,
                num_candidates: Math.min(10_000, Math.max(100, limit * 4)),
                // Restore float-vector ordering after int8 candidate generation.
                rescore_vector: { oversample: Math.min(2, 10_000 / limit) },
                filter: scopeFilters(scope),
              },
            },
          },
        },
        limit,
        scope,
        "ann",
        signal,
      ),
    ),
  );
  return lists.flat();
}
