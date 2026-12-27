import { z } from "zod";
import { BadRequestError, ProviderError, NotFoundError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import { databaseJson, recordFromSections, pageOffset, searchCursor, searchToken } from "./DatabaseShared";
import { isJsonObject, jsonSection, sectionsByKey } from "@/Lib/Evidence/DatabaseRecordText";
const ENDPOINT = "https://api.platform.opentargets.org/api/v4/graphql";
const CONTEXT =
  "Open Targets aggregates heterogeneous evidence. Association scores are not causal effects or treatment efficacy; inspect datasource IDs and linked literature.";
const evidencePageSchema = z.object({
  target: z.object({
    evidences: z.object({ count: z.number().int(), cursor: z.string().nullable(), rows: z.array(z.json()) }),
  }),
});
async function graphql(
  query: string,
  variables: { query?: string; index?: number; size?: number; id?: string; disease?: string; cursor?: string | null },
  signal?: AbortSignal,
) {
  const raw = await databaseJson(ENDPOINT, signal, JSON.stringify({ query, variables }));
  const response = z
    .object({ data: z.json().optional(), errors: z.array(z.object({ message: z.string() })).optional() })
    .parse(raw);
  if (response.errors != null)
    throw new ProviderError(response.errors.map((e) => e.message).join("; "), "opentargets", false);
  if (response.data == null) throw new ProviderError("Open Targets returned no data.", "opentargets", false);
  return response.data;
}
export async function searchOpenTargets(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const offset = pageOffset(p),
    index = Math.floor(offset / p.pageSize);
  if (p.resource === "disease") {
    if (!/^ENSG\d+$/u.test(p.query))
      throw new BadRequestError("Open Targets disease associations require a target ENSG ID.");
    const data = await graphql(
      "query($id:String!,$index:Int!,$size:Int!){target(ensemblId:$id){associatedDiseases(page:{index:$index,size:$size}){count rows{disease{id name} score}}}}",
      { id: p.query, index, size: p.pageSize },
      signal,
    );
    const parsed = z
      .object({
        target: z
          .object({
            associatedDiseases: z.object({
              count: z.number(),
              rows: z.array(z.object({ disease: z.object({ id: z.string(), name: z.string() }), score: z.number() })),
            }),
          })
          .nullable(),
      })
      .parse(data);
    if (parsed.target == null) throw new NotFoundError("Open Targets target not found.");
    const page = parsed.target.associatedDiseases;
    return {
      source: "opentargets",
      query: p.query,
      sourceUrl: ENDPOINT,
      total: page.count,
      items: page.rows.map((x) => ({
        id: "association:" + p.query + ":" + x.disease.id,
        title: x.disease.name,
        description: "Association score " + x.score,
        url: "https://platform.opentargets.org/evidence/" + p.query + "/" + x.disease.id,
      })),
      nextCursor: searchCursor(p, offset + page.rows.length < page.count ? String(offset + page.rows.length) : null),
      coverage: CONTEXT,
    };
  }
  const data = await graphql(
    'query($query:String!,$index:Int!,$size:Int!){search(queryString:$query,entityNames:["target"],page:{index:$index,size:$size}){total hits{id name entity}}}',
    { query: p.query, index, size: p.pageSize },
    signal,
  );
  const page = z
    .object({
      search: z.object({
        total: z.number(),
        hits: z.array(z.object({ id: z.string(), name: z.string(), entity: z.string() })),
      }),
    })
    .parse(data).search;
  return {
    source: "opentargets",
    query: p.query,
    sourceUrl: ENDPOINT,
    total: page.total,
    items: page.hits.map((x) => ({
      id: "target:" + x.id,
      title: x.name,
      url: "https://platform.opentargets.org/target/" + x.id,
      taxonId: 9606,
    })),
    nextCursor: searchCursor(p, offset + page.hits.length < page.total ? String(offset + page.hits.length) : null),
    coverage: CONTEXT,
  };
}
export async function readOpenTargets(id: string, signal?: AbortSignal, dataCursor?: string): Promise<DatabaseRecord> {
  const association = id.match(/^association:(ENSG\d+):([A-Za-z0-9_]+)$/u);
  const target = id.match(/^(?:target:)?(ENSG\d+)$/u)?.[1] ?? association?.[1];
  if (target == null) throw new BadRequestError("Use target:ENSG... or association:ENSG...:EFO_... from search.");
  const disease = association?.[2];
  const paging: DatabaseSearch = { source: "opentargets", query: id, pageSize: 50, cursor: dataCursor };
  const token = searchToken(paging);
  const position =
    token == null
      ? { cursor: null, offset: 0, count: null }
      : z
          .object({ cursor: z.string(), offset: z.number().int().nonnegative(), count: z.number().int().nonnegative() })
          .parse(JSON.parse(token));
  const query =
    disease == null
      ? "query($id:String!){target(ensemblId:$id){id approvedSymbol approvedName biotype proteinIds{id source} synonyms{label source}}}"
      : "query($id:String!,$disease:String!,$cursor:String){target(ensemblId:$id){id approvedSymbol evidences(efoIds:[$disease],size:50,cursor:$cursor){count cursor rows{id datasourceId datatypeId literature disease{id name} resourceScore}}}}";
  const variables = { id: target, ...(disease == null ? {} : { disease, cursor: position.cursor }) };
  const first = await graphql(query, variables, signal);
  const parsed = z.object({ target: z.object({ id: z.string(), approvedSymbol: z.string() }).nullable() }).parse(first);
  if (parsed.target == null) throw new NotFoundError("Open Targets target not found.");
  const page = disease == null ? null : evidencePageSchema.parse(first).target.evidences;
  const end = position.offset + (page?.rows.length ?? 0);
  if (page != null && position.count != null && position.count !== page.count)
    throw new ProviderError("Open Targets evidence count changed; restart pagination.", "opentargets", false);
  if (
    page != null &&
    end < page.count &&
    (page.cursor == null || page.rows.length === 0 || page.cursor === position.cursor)
  )
    throw new ProviderError("Open Targets omitted/repeated a required evidence cursor.", "opentargets", false);
  const nextDataCursor =
    page != null && end < page.count
      ? searchCursor(paging, JSON.stringify({ cursor: page.cursor, offset: end, count: page.count }))
      : null;
  const recordId = disease == null ? "target:" + target : id;
  return recordFromSections(
    {
      source: "opentargets",
      id: recordId,
      title: parsed.target.approvedSymbol + (disease == null ? "" : " / " + disease),
      url:
        "https://platform.opentargets.org/" +
        (disease == null ? "target/" + target : "evidence/" + target + "/" + disease),
      sourceUrl: ENDPOINT,
      version: null,
      taxonId: 9606,
      ...(page == null ? {} : { dataCursor, nextDataCursor }),
      coverage:
        CONTEXT +
        (disease == null
          ? " Selected target identity fields; use resource=disease search for paginated associations."
          : ` Evidence rows ${position.offset + (page?.rows.length === 0 ? 0 : 1)}–${end} of ${page?.count}. Continue upstream evidence with nextDataCursor, separately from text cursor. Selected fields retain IDs, source/type, literature and scores; datasource-specific fields remain at linked sources.`),
    },
    { query, variables, response: first },
    openTargetsSections(first, query, variables),
    ["overview", "synonyms", "evidences"],
  );
}

/** The target's fields (an association's evidence page included), then the GraphQL request that fetched them. */
function openTargetsSections(
  response: DatabaseRecord["raw"],
  query: string,
  variables: Record<string, string | null>,
): DatabaseRecord["sections"] {
  const target = isJsonObject(response) ? response["target"] : undefined;
  const placed = isJsonObject(response) ? { ...response, target: null } : response;
  return [
    ...(target !== undefined && isJsonObject(target)
      ? sectionsByKey(target, {
          titles: { evidences: "Evidence rows", proteinIds: "Protein IDs", synonyms: "Synonyms" },
        })
      : []),
    jsonSection("response_other", "Other response fields", placed),
    jsonSection("request", "GraphQL request", { query, variables }),
  ].filter((section) => section != null);
}

/** Coverage and query inputs for the database guide. */
export const openTargetsGuide =
  "opentargets: target annotations, target-disease associations and underlying evidence. Start with target text search; resource=disease with query=ENSG ID pages through that target's associated diseases, not disease-name search. Read returned target/association ID. Association records expose nextDataCursor for the next 50 underlying evidence rows; pass dataCursor and omit text cursor. Aggregate association score and evidence-row resourceScore are different quantities; association does not itself establish causality or drug efficacy.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const openTargetsExamples: readonly DatabaseExample[] = [
  { query: "SLC7A5", id: "target:ENSG00000103257" },
  { query: "ENSG00000103257", id: "association:ENSG00000103257:MONDO_0002081", resource: "disease" },
];
