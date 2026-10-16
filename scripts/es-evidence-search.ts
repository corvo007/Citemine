import { z } from "zod";
import { candidateEvidenceSchema } from "@/Types/Query";
import { elasticRequest } from "@/Services/Query/Search/ElasticClient";
import { elasticScopeSchema, type ElasticScope } from "@/Services/Query/Search/ElasticBackend";
import { baseDocumentSchema } from "./es-projection";
import { evidenceFieldsSchema } from "./es-evidence-projection";

export const armSchema = z.object({
  name: z.enum(["A", "B", "C", "A-old"]),
  index: z.string().regex(/^citemine-es-experiment[a-z0-9-]*$/),
  lexicalField: z.enum(["content", "body"]),
  eligible: z.boolean(),
});
export type EvidenceArm = z.infer<typeof armSchema>;
const sourceSchema = baseDocumentSchema.extend(evidenceFieldsSchema.partial().shape);
const responseSchema = z.object({
  timed_out: z.boolean(),
  _shards: z.object({ failed: z.number() }),
  hits: z.object({ hits: z.array(z.object({ _id: z.string(), _score: z.number(), _source: sourceSchema })) }),
});
const jsonSchema = z.json();
type Json = z.infer<typeof jsonSchema>;
function filters(scope: ElasticScope, arm: EvidenceArm): Json[] {
  elasticScopeSchema.parse(scope);
  return [
    ...(scope.libraryIds === undefined ? [] : [{ terms: { library_ids: scope.libraryIds } }]),
    ...(scope.workIds === undefined ? [] : [{ terms: { work_id: scope.workIds } }]),
    ...(arm.eligible ? [{ term: { evidence_eligible: true } }] : []),
  ];
}

async function search(
  arm: EvidenceArm,
  scope: ElasticScope,
  query: Json,
  limit: number,
  strategy: "fts" | "ann",
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  armSchema.parse(arm);
  elasticScopeSchema.parse(scope);
  z.number().int().min(1).max(10000).parse(limit);
  if (scope.libraryIds?.length === 0 || scope.workIds?.length === 0) return [];
  const response = responseSchema.parse(
    await elasticRequest(`/${arm.index}/_search`, {
      method: "POST",
      signal,
      body: {
        size: limit,
        query: jsonSchema.parse(query),
        track_total_hits: false,
        _source: Object.keys(sourceSchema.shape),
      },
    }),
  );
  if (response.timed_out || response._shards.failed !== 0) throw new Error("Incomplete experimental ES search");
  const seen = new Set<string>();
  return response.hits.hits.map((hit, i) => {
    const source = hit._source;
    if (
      hit._id !== source.view_id ||
      seen.has(hit._id) ||
      (scope.libraryIds !== undefined && !scope.libraryIds.some((id) => source.library_ids.includes(id))) ||
      (scope.workIds !== undefined && !scope.workIds.includes(source.work_id))
    )
      throw new Error("Experiment returned duplicate identity or out-of-scope evidence");
    if (arm.name !== "A-old") evidenceFieldsSchema.parse(source);
    if (arm.eligible && source.evidence_eligible !== true) throw new Error("ES violated eligibility prefilter");
    seen.add(hit._id);
    return {
      score: hit._score,
      fields: evidenceFieldsSchema.partial().parse(source),
      candidate: candidateEvidenceSchema.parse({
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
      }),
    };
  });
}

function lexicalQuery(words: string[], entities: Set<string>, scope: ElasticScope, arm: EvidenceArm): Json {
  const entityWords = words.filter((word) => entities.has(word.toLowerCase()));
  const contextWords = words.filter((word) => !entities.has(word.toLowerCase()));
  const clauses = (tokens: string[]) => tokens.map((word) => ({ match_phrase: { [arm.lexicalField]: word } }));
  const text: Json =
    entityWords.length === 0
      ? { bool: { should: clauses(words), minimum_should_match: 1 } }
      : {
          bool: {
            must: [
              ...clauses(entityWords),
              ...(contextWords.length === 0
                ? []
                : [{ bool: { should: clauses(contextWords), minimum_should_match: 1 } }]),
            ],
          },
        };
  return { bool: { filter: filters(scope, arm), must: [text] } };
}

export async function evidenceLexicalSearch(
  arm: EvidenceArm,
  phrases: string[],
  entities: string[],
  scope: ElasticScope,
  limit: number,
  signal?: AbortSignal,
) {
  const entityWords = new Set(entities.flatMap((entity) => entity.toLowerCase().split(/\s+/)));
  const lists = await Promise.all(
    phrases
      .filter((text) => text.trim().length > 0)
      .map(async (phrase) => {
        const words = phrase.trim().split(/\s+/);
        const first = await search(arm, scope, lexicalQuery(words, entityWords, scope, arm), limit, "fts", signal);
        return first.length > 0 || entityWords.size === 0
          ? first
          : search(arm, scope, lexicalQuery(words, new Set(), scope, arm), limit, "fts", signal);
      }),
  );
  signal?.throwIfAborted();
  return lists.flat();
}

export async function evidenceVectorSearch(
  arm: EvidenceArm,
  vector: number[],
  scope: ElasticScope,
  limit: number,
  signal?: AbortSignal,
) {
  z.array(z.number().finite())
    .length(4096)
    .refine((values) => values.some((v) => v !== 0))
    .parse(vector);
  return search(
    arm,
    scope,
    {
      nested: {
        path: "vector_parts",
        score_mode: "max",
        query: {
          knn: {
            field: "vector_parts.vector",
            query_vector: vector,
            k: limit,
            num_candidates: Math.min(10000, Math.max(100, limit * 4)),
            rescore_vector: { oversample: Math.min(2, 10000 / limit) },
            filter: filters(scope, arm),
          },
        },
      },
    },
    limit,
    "ann",
    signal,
  );
}

/** Exact float-vector oracle for bridge audits; deliberately separate from measured ANN latency. */
export async function evidenceExactSearch(
  arm: EvidenceArm,
  vector: number[],
  scope: ElasticScope,
  limit: number,
  signal?: AbortSignal,
) {
  z.array(z.number().finite())
    .length(4096)
    .refine((values) => values.some((v) => v !== 0))
    .parse(vector);
  return search(
    arm,
    scope,
    {
      bool: {
        filter: filters(scope, arm),
        must: [
          {
            nested: {
              path: "vector_parts",
              score_mode: "max",
              query: {
                script_score: {
                  query: { match_all: {} },
                  script: {
                    source: "cosineSimilarity(params.vector, 'vector_parts.vector') + 1.0",
                    params: { vector },
                  },
                },
              },
            },
          },
        ],
      },
    },
    limit,
    "ann",
    signal,
  );
}
