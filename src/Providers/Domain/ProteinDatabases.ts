import { z } from "zod";
import { BadRequestError, ProviderError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import {
  databaseFetch,
  databaseJson,
  recordFromSections,
  searchCursor,
  searchToken,
  pageOffset,
} from "./DatabaseShared";
import {
  isJsonObject,
  jsonSection,
  pickKeys,
  remainingKeySections,
  renderJson,
  type InlineRule,
  type JsonObject,
} from "@/Lib/Evidence/DatabaseRecordText";

const proteinSchema = z.object({
  primaryAccession: z.string(),
  organism: z.object({ taxonId: z.number() }).optional(),
  proteinDescription: z
    .object({ recommendedName: z.object({ fullName: z.object({ value: z.string() }) }).optional() })
    .optional(),
  entryAudit: z.object({ lastAnnotationUpdateDate: z.string(), entryVersion: z.number() }).optional(),
});
const UNIPROT = "https://rest.uniprot.org/uniprotkb/";
const PROTEIN_CONTEXT =
  "UniProt annotation with organism and evidence references; annotations are not new independent experiments.";
export async function searchUniprot(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const url = new URL(UNIPROT + "search");
  url.searchParams.set("query", p.taxonId == null ? p.query : "(" + p.query + ") AND organism_id:" + p.taxonId);
  url.searchParams.set("size", String(p.pageSize));
  url.searchParams.set("format", "json");
  const token = searchToken(p);
  if (token != null) url.searchParams.set("cursor", token);
  const response = await databaseFetch(url.href, signal);
  const data = z.object({ results: z.array(proteinSchema) }).parse(await response.json());
  const next = response.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/u)?.[1];
  const count = response.headers.get("x-total-results");
  return {
    source: "uniprot",
    query: p.query,
    sourceUrl: url.href,
    items: data.results.map((x) => ({
      id: x.primaryAccession,
      title: x.proteinDescription?.recommendedName?.fullName.value ?? x.primaryAccession,
      url: "https://www.uniprot.org/uniprotkb/" + x.primaryAccession,
      taxonId: x.organism?.taxonId ?? null,
    })),
    total: count == null ? null : Number(count),
    nextCursor: searchCursor(p, next == null ? null : new URL(next).searchParams.get("cursor")),
    coverage: PROTEIN_CONTEXT,
  };
}
export async function readUniprot(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  if (!/^[A-Z0-9]+(?:-\d+)?$/u.test(id)) throw new BadRequestError("Use a UniProt accession.");
  const sourceUrl = UNIPROT + id + ".json",
    raw = await databaseJson(sourceUrl, signal),
    p = proteinSchema.parse(raw);
  return recordFromSections(
    {
      source: "uniprot",
      id: p.primaryAccession,
      title: p.proteinDescription?.recommendedName?.fullName.value ?? id,
      url: "https://www.uniprot.org/uniprotkb/" + p.primaryAccession,
      sourceUrl,
      version: p.entryAudit == null ? null : p.entryAudit.entryVersion + " / " + p.entryAudit.lastAnnotationUpdateDate,
      taxonId: p.organism?.taxonId ?? null,
      coverage: PROTEIN_CONTEXT,
    },
    raw,
    uniprotSections(evidenceLast(raw)),
    ["overview", "function", "location", "disease"],
  );
}

// ── UniProt record sections ──

/** A feature end: UniProt's default modifier EXACT is implied; the others are written. */
function featurePosition(end: JsonObject): string {
  const value = end["value"] == null ? "?" : String(end["value"]);
  const modifier = end["modifier"];
  return modifier == null || modifier === "EXACT" ? value : `${value} (${String(modifier)})`;
}
/** UniProt's repeated small objects on one line: evidence, a feature's span, a key/value property. */
const uniprotRule: InlineRule = (o) => {
  const keys = Object.keys(o);
  const { evidenceCode, start, end, key, value } = o;
  if (typeof evidenceCode === "string" && keys.every((k) => ["evidenceCode", "source", "id"].includes(k)))
    return [evidenceCode, [o["source"], o["id"]].filter((x) => x != null).join(":")].filter((x) => x !== "").join(" ");
  if (keys.length === 2 && start !== undefined && end !== undefined && isJsonObject(start) && isJsonObject(end)) {
    const [from, to] = [featurePosition(start), featurePosition(end)];
    return from === to ? from : `${from}..${to}`;
  }
  if (
    keys.length === 2 &&
    typeof key === "string" &&
    value !== undefined &&
    (value == null || typeof value !== "object")
  )
    return `${key}: ${String(value)}`;
  return null;
};

const COMMENT_GROUPS: ReadonlyArray<{ id: string; title: string; types: readonly string[] }> = [
  {
    id: "function",
    title: "Function",
    types: ["FUNCTION", "ACTIVITY REGULATION", "PATHWAY", "COFACTOR"],
  },
  { id: "kinetics", title: "Kinetics and biophysical properties", types: ["BIOPHYSICOCHEMICAL PROPERTIES"] },
  { id: "catalytic_activity", title: "Catalytic activity", types: ["CATALYTIC ACTIVITY"] },
  {
    id: "location",
    title: "Subcellular location and expression",
    types: ["SUBCELLULAR LOCATION", "TISSUE SPECIFICITY", "INDUCTION", "DEVELOPMENTAL STAGE"],
  },
  {
    id: "disease",
    title: "Disease, variants and pharmaceutical use",
    types: [
      "DISEASE",
      "POLYMORPHISM",
      "DISRUPTION PHENOTYPE",
      "PHARMACEUTICAL",
      "ALLERGEN",
      "TOXIC DOSE",
      "BIOTECHNOLOGY",
    ],
  },
  { id: "interaction", title: "Subunit and interactions", types: ["SUBUNIT", "INTERACTION"] },
];
const ENTRY_KEYS = [
  "entryType",
  "primaryAccession",
  "secondaryAccessions",
  "uniProtkbId",
  "entryAudit",
  "annotationScore",
  "organism",
  "proteinExistence",
  "proteinDescription",
  "genes",
];
const KEY_TITLES: Record<string, string> = {
  features: "Sequence features",
  keywords: "Keywords",
  references: "References",
  uniProtKBCrossReferences: "Cross-references",
  sequence: "Sequence",
  extraAttributes: "Annotation counts",
};

/** "Sequence features" plus the feature types the entry has, so the index shows where transmembrane spans or sites are. */
function featuresTitle(features: DatabaseRecord["raw"]): string {
  const types = new Set(
    (Array.isArray(features) ? features : []).flatMap((feature) =>
      isJsonObject(feature) && typeof feature["type"] === "string" ? [feature["type"]] : [],
    ),
  );
  return types.size === 0 ? "Sequence features" : `Sequence features: ${[...types].join(", ")}`;
}

/** The same value with each object's `evidences` moved after the text it supports. */
function evidenceLast(value: DatabaseRecord["raw"]): DatabaseRecord["raw"] {
  if (Array.isArray(value)) return value.map(evidenceLast);
  if (!isJsonObject(value)) return value;
  const { evidences, ...rest } = value;
  const moved = Object.fromEntries(Object.entries(rest).map(([key, item]) => [key, evidenceLast(item)]));
  return evidences === undefined ? moved : { ...moved, evidences };
}

/** Comments grouped by type, each written with its type first; ungrouped types go to "Other annotations". */
function uniprotSections(record: DatabaseRecord["raw"]): DatabaseRecord["sections"] {
  if (!isJsonObject(record)) return [{ id: "record", title: "Record", text: renderJson(record) }];
  const raw = record;
  const comments = (Array.isArray(raw["comments"]) ? raw["comments"] : []).filter(isJsonObject).map((comment) => {
    const { commentType, ...rest } = comment;
    return { commentType: commentType ?? null, ...rest };
  });
  const grouped = new Set(COMMENT_GROUPS.flatMap((group) => group.types));
  const ofTypes = (types: readonly string[]) =>
    comments.filter((c) => typeof c.commentType === "string" && types.includes(c.commentType));
  const sections = [
    jsonSection("overview", "Entry, names and organism", pickKeys(raw, ENTRY_KEYS), uniprotRule),
    ...COMMENT_GROUPS.map((group) => jsonSection(group.id, group.title, ofTypes(group.types), uniprotRule)),
    jsonSection(
      "other_annotations",
      "Other annotations",
      comments.filter((c) => typeof c.commentType !== "string" || !grouped.has(c.commentType)),
      uniprotRule,
    ),
    ...Object.entries(KEY_TITLES).map(([key, title]) =>
      jsonSection(key, key === "features" ? featuresTitle(raw[key] ?? null) : title, raw[key] ?? null, uniprotRule),
    ),
    ...remainingKeySections(raw, [...ENTRY_KEYS, "comments", ...Object.keys(KEY_TITLES)], uniprotRule),
  ];
  return sections.filter((section) => section != null);
}

const HPA_CONTEXT =
  "Human Protein Atlas gene-level annotation. RNA abundance, antibody staining and inferred localization are distinct evidence; inspect tissue, cell type and reliability.";
const hpaHitSchema = z.object({ Gene: z.string(), Ensembl: z.string(), "Gene description": z.string().optional() });
export async function searchHpa(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const url = new URL("https://www.proteinatlas.org/api/search_download.php");
  for (const [key, value] of Object.entries({ search: p.query, format: "json", columns: "g,gs,eg", compress: "no" }))
    url.searchParams.set(key, value);
  const raw = await databaseJson(url.href, signal);
  const hits = z.array(hpaHitSchema).parse(raw),
    offset = pageOffset(p);
  return {
    source: "hpa",
    query: p.query,
    sourceUrl: url.href,
    total: hits.length,
    items: hits.slice(offset, offset + p.pageSize).map((x) => ({
      id: x.Ensembl,
      title: x.Gene,
      description: x["Gene description"],
      url: "https://www.proteinatlas.org/" + x.Ensembl,
      taxonId: 9606,
    })),
    nextCursor: searchCursor(p, offset + p.pageSize < hits.length ? String(offset + p.pageSize) : null),
    coverage: HPA_CONTEXT + " Search-download endpoint returns a matched set; paging is local to that set.",
  };
}
export async function readHpa(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  if (!/^ENSG\d+$/u.test(id)) throw new BadRequestError("HPA requires a human Ensembl gene ID (ENSG...).");
  const sourceUrl = "https://www.proteinatlas.org/" + id + ".json",
    raw = await databaseJson(sourceUrl, signal);
  const p = hpaHitSchema.parse(raw);
  if (p.Ensembl !== id) throw new ProviderError("HPA identity mismatch.", "hpa", false);
  return recordFromSections(
    {
      source: "hpa",
      id,
      title: p.Gene,
      url: "https://www.proteinatlas.org/" + id,
      sourceUrl,
      version: null,
      taxonId: 9606,
      coverage: HPA_CONTEXT,
    },
    raw,
    hpaSections(raw),
    ["identity", "rna_expression", "protein_expression", "subcellular"],
  );
}

/** HPA's flat gene row grouped by evidence type; a key goes to the first group that claims it. */
const HPA_GROUPS: ReadonlyArray<{ id: string; title: string; claims: (key: string) => boolean }> = [
  {
    id: "identity",
    title: "Gene identity, protein class and evidence",
    claims: (key) =>
      !/^(RNA|Protein|Spatial|Antibody|Reliability|Subcellular|Secretome|CCD|Blood|Cancer)\b|expression cluster$/u.test(
        key,
      ),
  },
  {
    id: "rna_animal_brain",
    title: "RNA in macaque, mouse, pig and rat brain",
    claims: (key) => /^RNA (macaque|mouse|pig|rat) /u.test(key),
  },
  {
    id: "rna_expression",
    title: "Human RNA expression (tissue, single cell, brain, blood, cell line, cancer)",
    claims: (key) => key.startsWith("RNA "),
  },
  {
    id: "protein_expression",
    title: "Protein expression, antibodies and reliability",
    claims: (key) => /^(Protein|Spatial|Antibody|Reliability)\b/u.test(key),
  },
  {
    id: "subcellular",
    title: "Subcellular location and secretome",
    claims: (key) => /^(Subcellular|Secretome|CCD)\b/u.test(key),
  },
  {
    id: "blood_and_clusters",
    title: "Blood concentration and expression clusters",
    claims: (key) => /^Blood\b|expression cluster$/u.test(key),
  },
  {
    id: "cancer_prognostics",
    title: "Cancer prognostics (TCGA and validation cohorts)",
    claims: (key) => key.startsWith("Cancer prognostics"),
  },
];
function hpaSections(raw: DatabaseRecord["raw"]): DatabaseRecord["sections"] {
  if (!isJsonObject(raw)) return [{ id: "record", title: "Record", text: renderJson(raw) }];
  const owner = (key: string) => HPA_GROUPS.find((group) => group.claims(key))?.id;
  return HPA_GROUPS.map((group) =>
    jsonSection(
      group.id,
      group.title,
      pickKeys(
        raw,
        Object.keys(raw).filter((key) => owner(key) === group.id),
      ),
    ),
  ).filter((section) => section != null);
}

/** Coverage and query inputs for the database guide. */
export const uniprotGuide =
  "uniprot: protein identity, gene names, organism, sequence and functional annotations. Use UniProt query syntax (e.g. gene:SLC7A5), optional taxonId; then read accession Q01650. Useful first for resolving protein identity and cross-references before pathway/activity queries.";

/** Coverage and query inputs for the database guide. */
export const hpaGuide =
  "hpa: Human Protein Atlas tissue/cell expression and localization annotations; gene-symbol search (e.g. SLC7A5), then human ENSG ID. Human only. Distinguish RNA expression from protein evidence and inspect the measured tissue/cell context.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const uniprotExamples: readonly DatabaseExample[] = [
  { query: "gene:SLC7A5", id: "Q01650", taxonId: 9606 },
  { query: "gene:GLP1R", id: "P43220", taxonId: 9606 },
];

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const hpaExamples: readonly DatabaseExample[] = [{ query: "SLC7A5", id: "ENSG00000103257" }];
