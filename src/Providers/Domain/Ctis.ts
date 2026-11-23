import { z } from "zod";
import { BadRequestError, NotFoundError, ProviderError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import { databaseJson, pageOffset, recordFromSections, searchCursor } from "./DatabaseShared";
import {
  childObject,
  isJsonObject,
  jsonSection,
  omitKeys,
  pickKeys,
  renderJson,
  type JsonObject,
} from "@/Lib/Evidence/DatabaseRecordText";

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
  return recordFromSections(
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
    ctisSections(raw),
    ["overview", "identifiers", "trial_information"],
  );
}

type Json = DatabaseRecord["raw"];
/** `value` with every `*Translations` field taken out and collected, with its path, into `out`. */
function withoutTranslations(value: Json, path: string, out: JsonObject[]): Json {
  if (Array.isArray(value)) return value.map((item, index) => withoutTranslations(item, `${path}[${index}]`, out));
  if (!isJsonObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      if (/Translations$/u.test(key)) {
        out.push({ field: path === "" ? key : `${path}.${key}`, translations: item });
        return [];
      }
      return [[key, withoutTranslations(item, path === "" ? key : `${path}.${key}`, out)]];
    }),
  );
}
const TOP_OVERVIEW = [
  "ctNumber",
  "ctStatus",
  "decisionDate",
  "publishDate",
  "ctPublicStatusCode",
  "trialRegion",
  "trialRegionCode",
];
/**
 * The trial's identity, title and design first; eligibility, products, sponsors, national parts,
 * documents and the translations of every text field (moved out of place, with their paths) after.
 */
function ctisSections(raw: Json): DatabaseRecord["sections"] {
  const translations: JsonObject[] = [];
  const record = withoutTranslations(raw, "", translations);
  if (!isJsonObject(record)) return [{ id: "record", title: "Record", text: renderJson(raw) }];
  const application = childObject(record, "authorizedApplication");
  const partI = childObject(application, "authorizedPartI");
  const details = childObject(partI, "trialDetails");
  const information = childObject(details, "trialInformation");
  const partIDesign = [
    "rowSubjectCount",
    "therapeuticAreas",
    "medicalConditions",
    "trialCategoryCode",
    "isLowIntervention",
    "partOneTherapeuticAreas",
    "trialCategoryJustificationComment",
  ];
  const placed = {
    top: [...TOP_OVERVIEW, "authorizedApplication", "events", "results", "documents", "correctiveMeasures"],
    application: [
      "eudraCt",
      "memberStatesConcerned",
      "authorizedPartI",
      "authorizedPartsII",
      "applicationInfo",
      "trialGlobalEnd",
    ],
    partI: [...partIDesign, "trialDetails", "products", "productRoleGroupInfos", "sponsors"],
    details: ["clinicalTrialIdentifiers", "trialInformation", "protocolInformation"],
  };
  return [
    jsonSection("overview", "Trial status, dates and member states", {
      ...pickKeys(record, TOP_OVERVIEW),
      ...pickKeys(application, ["eudraCt", "memberStatesConcerned"]),
    }),
    jsonSection("identifiers", "Titles and identifiers", details["clinicalTrialIdentifiers"] ?? null),
    jsonSection("trial_information", "Design, condition, objectives, endpoints and population", {
      ...omitKeys(information, ["eligibilityCriteria"]),
      ...pickKeys(details, ["protocolInformation"]),
      ...pickKeys(partI, partIDesign),
    }),
    jsonSection("eligibility", "Inclusion and exclusion criteria", information["eligibilityCriteria"] ?? null),
    jsonSection("products", "Products", pickKeys(partI, ["products", "productRoleGroupInfos"])),
    jsonSection("sponsors", "Sponsors", partI["sponsors"] ?? null),
    jsonSection(
      "other_trial_details",
      "Scientific advice, PIP, associated trials and references",
      omitKeys(details, placed.details),
    ),
    jsonSection("other_part_i", "Other Part I fields", omitKeys(partI, placed.partI)),
    jsonSection(
      "national_parts",
      "Part II per member state (sites, recruitment)",
      application["authorizedPartsII"] ?? null,
    ),
    jsonSection("application", "Application information and global end", {
      ...pickKeys(application, ["applicationInfo", "trialGlobalEnd"]),
      ...omitKeys(application, placed.application),
    }),
    jsonSection(
      "events",
      "Trial events, halts and safety measures",
      pickKeys(record, ["events", "correctiveMeasures"]),
    ),
    jsonSection("results", "Results", record["results"] ?? null),
    jsonSection("documents", "Documents (metadata)", record["documents"] ?? null),
    jsonSection("other", "Other fields", omitKeys(record, placed.top)),
    jsonSection("translations", "Translations of text fields, with their paths", translations),
  ].filter((section) => section != null);
}

/** Coverage and query inputs for the database guide. */
export const ctisGuide =
  "ctis: EU/EEA CTIS public free-text search, then exact EU CT number. Full published JSON includes results/documents metadata and cross-registration IDs when available.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const ctisExamples: readonly DatabaseExample[] = [{ query: "semaglutide", id: "2025-523772-22-00" }];
