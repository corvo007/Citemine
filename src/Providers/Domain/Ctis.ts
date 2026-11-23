import { z } from "zod";
import { BadRequestError, NotFoundError, ProviderError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import { databaseJson, pageOffset, recordFromJson, searchCursor } from "./DatabaseShared";

const API = "https://euclinicaltrials.eu/ctis-public-api";
const PORTAL = "https://euclinicaltrials.eu/ctis-public/view/";
const COVERAGE =
  "EU/EEA CTIS public trial registration under Regulation 536/2014. Authorisation to conduct a trial is not marketing authorisation or evidence of efficacy. Also search legacy euctr for older records. Transferred or cross-registered trials are one study, not independent replications.";
const rowSchema = z
  .object({
    ctNumber: z.string(),
    ctTitle: z.string(),
    ctStatus: z.number(),
    sponsor: z.string(),
    trialPhase: z.string().optional(),
    lastUpdated: z.string().optional(),
  })
  .catchall(z.json());
const searchSchema = z.object({
  showWarning: z.boolean().optional(),
  pagination: z.object({ totalRecords: z.number().int(), currentPage: z.number().int(), nextPage: z.boolean() }),
  data: z.array(rowSchema),
});
export async function searchCtis(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const offset = pageOffset(p);
  if (offset % p.pageSize !== 0) throw new BadRequestError("Invalid CTIS page offset.");
  const body = {
    pagination: { page: offset / p.pageSize + 1, size: p.pageSize },
    sort: { property: "decisionDate", direction: "DESC" },
    searchCriteria: { containAll: p.query, containAny: "", containNot: "" },
  };
  const response = searchSchema.parse(await databaseJson(API + "/search", signal, JSON.stringify(body)));
  if (response.pagination.nextPage && response.data.length === 0)
    throw new ProviderError("CTIS returned an empty nonterminal page.", "ctis", false);
  return {
    source: "ctis",
    query: p.query,
    sourceUrl: API + "/search",
    total: response.pagination.totalRecords,
    items: response.data.map((r) => ({
      id: r.ctNumber,
      title: r.ctTitle,
      url: PORTAL + r.ctNumber,
      description: `Sponsor: ${r.sponsor}; CTIS status code: ${r.ctStatus}; phase: ${r.trialPhase ?? "not supplied"}. Read the full record for status and country details.`,
    })),
    nextCursor: searchCursor(p, response.pagination.nextPage ? String(offset + p.pageSize) : null),
    coverage:
      COVERAGE +
      (response.showWarning === true
        ? " Upstream search warning flag is set; verify coverage in the public portal."
        : ""),
  };
}
export async function readCtis(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  if (!/^\d{4}-\d{6}-\d{2}-\d{2}$/u.test(id))
    throw new BadRequestError("CTIS requires an EU CT number, e.g. 2026-525612-34-00.");
  const url = API + "/retrieve/" + id,
    raw = await databaseJson(url, signal);
  if (raw != null && typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).length === 0)
    throw new NotFoundError("CTIS trial not found.");
  const record = z
    .object({
      ctNumber: z.string(),
      ctStatus: z.string(),
      publishDate: z.string().nullable().optional(),
      authorizedApplication: z.object({
        authorizedPartI: z.object({
          trialDetails: z.object({ clinicalTrialIdentifiers: z.object({ fullTitle: z.string() }) }),
        }),
      }),
    })
    .parse(raw);
  if (record.ctNumber !== id) throw new ProviderError("CTIS trial identity mismatch.", "ctis", false);
  return recordFromJson(
    {
      source: "ctis",
      id,
      title: record.authorizedApplication.authorizedPartI.trialDetails.clinicalTrialIdentifiers.fullTitle,
      url: PORTAL + id,
      sourceUrl: url,
      version: record.publishDate ?? null,
      taxonId: 9606,
      coverage:
        COVERAGE +
        " Full public JSON, including translations, posted results and document metadata when present. Linked PDF content is not included; unpublished/redacted fields remain unavailable.",
    },
    raw,
  );
}

/** Coverage and query inputs for the database guide. */
export const ctisGuide =
  "ctis: EU/EEA CTIS public free-text search, then exact EU CT number. Full published JSON includes results/documents metadata and cross-registration IDs when available.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const ctisExamples: readonly DatabaseExample[] = [{ query: "semaglutide", id: "2025-523772-22-00" }];
