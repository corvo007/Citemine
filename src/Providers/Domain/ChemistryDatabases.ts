import { z } from "zod";
import { BadRequestError, ProviderError } from "@/Lib/Errors/ApiError";
import type { DatabaseSearch, DatabasePage, DatabaseRecord, DatabaseExample } from "@/Types/Database";
import { databaseJson, recordFromSections, searchCursor, pageOffset } from "./DatabaseShared";
import {
  isJsonObject,
  jsonSection,
  pickKeys,
  remainingKeySections,
  renderJson,
  sectionsByKey,
  type JsonObject,
} from "@/Lib/Evidence/DatabaseRecordText";

const CHEMBL = "https://www.ebi.ac.uk/chembl/api/data/";
const CONTEXT =
  "ChEMBL curated assay data. Preserve assay, organism, units, relation and publication; database and original paper are not independent replications. Binding, inhibition and cellular effects differ.";
const rowSchema = z.object({
  target_chembl_id: z.string().nullish(),
  molecule_chembl_id: z.string().nullish(),
  assay_chembl_id: z.string().nullish(),
  document_chembl_id: z.string().nullish(),
  activity_id: z.number().optional(),
  pref_name: z.string().nullish(),
  assay_description: z.string().nullish(),
  title: z.string().nullish(),
  standard_type: z.string().nullish(),
  standard_value: z.string().nullish(),
  standard_units: z.string().nullish(),
  tax_id: z.number().nullish(),
});
const resourceSchema = z.enum(["target", "molecule", "activity", "assay", "document"]);
function chemblId(row: z.infer<typeof rowSchema>, resource: z.infer<typeof resourceSchema>): string {
  const id =
    resource === "activity"
      ? row.activity_id
      : row[
          resource === "target"
            ? "target_chembl_id"
            : resource === "molecule"
              ? "molecule_chembl_id"
              : resource === "assay"
                ? "assay_chembl_id"
                : "document_chembl_id"
        ];
  if (id == null) throw new ProviderError("ChEMBL response missing resource identifier.", "chembl", false);
  return resource + ":" + id;
}
function chemblUrl(id: string): string {
  return CHEMBL + id.replace(":", "/") + ".json";
}
export async function searchChembl(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const resource = resourceSchema.parse(p.resource ?? "target"),
    offset = pageOffset(p);
  const accession = /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/u.test(p.query);
  const filter = resource === "activity" || (resource === "target" && accession);
  const url = new URL(CHEMBL + resource + (filter ? ".json" : "/search.json"));
  if (resource === "activity") {
    if (!/^CHEMBL\d+$/u.test(p.query)) throw new BadRequestError("ChEMBL activity search requires a target CHEMBL ID.");
    url.searchParams.set("target_chembl_id", p.query);
  } else url.searchParams.set(filter ? "target_components__accession" : "q", p.query);
  url.searchParams.set("limit", String(p.pageSize));
  url.searchParams.set("offset", String(offset));
  if (p.taxonId != null) {
    if (!["target", "activity", "assay"].includes(resource))
      throw new BadRequestError("ChEMBL taxonId applies to targets, assays and activities.");
    url.searchParams.set(
      resource === "activity" ? "target_tax_id" : resource === "assay" ? "assay_tax_id" : "tax_id",
      String(p.taxonId),
    );
  }
  const raw = await databaseJson(url.href, signal);
  const data = z
    .object({ page_meta: z.object({ total_count: z.number().int(), next: z.string().nullable() }) })
    .catchall(z.json())
    .parse(raw);
  const key = resource === "activity" ? "activities" : resource + "s",
    rows = z.array(rowSchema).parse(data[key]);
  return {
    source: "chembl",
    query: p.query,
    sourceUrl: url.href,
    total: data.page_meta.total_count,
    items: rows.map((row) => {
      const id = chemblId(row, resource);
      return {
        id,
        title: row.pref_name ?? row.title ?? row.assay_description ?? id,
        url: chemblUrl(id),
        description: [row.standard_type, row.standard_value, row.standard_units].filter((v) => v != null).join(" "),
        taxonId: row.tax_id ?? null,
      };
    }),
    nextCursor: searchCursor(p, data.page_meta.next == null ? null : String(offset + rows.length)),
    coverage: CONTEXT,
  };
}
export async function readChembl(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  const match = id.match(/^(target|molecule|activity|assay|document):(CHEMBL\d+|\d+)$/u);
  if (match == null) throw new BadRequestError("Use a typed ChEMBL ID, e.g. target:CHEMBL4459 or activity:3307971.");
  const resource = resourceSchema.parse(match[1]),
    sourceUrl = chemblUrl(id),
    raw = await databaseJson(sourceUrl, signal),
    row = rowSchema.parse(raw);
  if (chemblId(row, resource) !== id) throw new ProviderError("ChEMBL identity mismatch.", "chembl", false);
  return recordFromSections(
    {
      source: "chembl",
      id,
      title: row.pref_name ?? row.title ?? row.assay_description ?? id,
      url: sourceUrl,
      sourceUrl,
      version: null,
      taxonId: row.tax_id ?? null,
      coverage: CONTEXT,
    },
    raw,
    chemblSections(raw, resource),
    ["overview", ...CHEMBL_CORE[resource]],
  );
}

/** Beyond the overview of scalar fields, what each ChEMBL resource reads by default. */
const CHEMBL_CORE: Record<z.infer<typeof resourceSchema>, string[]> = {
  target: ["target_components", "cross_references"],
  molecule: ["molecule_properties", "molecule_structures", "molecule_hierarchy"],
  activity: ["activity_properties", "ligand_efficiency"],
  assay: ["assay_parameters", "assay_classifications"],
  document: [],
};
/** A target's components keep their identity in the core; their long cross-reference lists get a section of their own. */
function chemblSections(
  raw: DatabaseRecord["raw"],
  resource: z.infer<typeof resourceSchema>,
): DatabaseRecord["sections"] {
  if (!isJsonObject(raw)) return [{ id: "record", title: "Record", text: renderJson(raw) }];
  const components = (Array.isArray(raw["target_components"]) ? raw["target_components"] : []).filter(isJsonObject);
  const record: JsonObject =
    resource !== "target" || components.length === 0
      ? raw
      : {
          ...raw,
          target_components: components.map(({ target_component_xrefs: _xrefs, ...component }) => component),
          component_cross_references: components.map((component) =>
            pickKeys(component, ["accession", "component_id", "target_component_xrefs"]),
          ),
        };
  return sectionsByKey(record, { order: CHEMBL_CORE[resource] });
}
const PUBCHEM = "https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/";
const COMPOUND_CONTEXT =
  "PubChem compound identity and properties. Molecular weight and masses are PubChem-computed, in g/mol (Da). Confirm stereochemistry, isotopes and salt form; chemical identity does not establish efficacy.";
/** Property lines longer than this (names, InChI, SMILES, fingerprints) leave the core section. */
const LONG_PROPERTY = 120;
export async function searchPubchem(p: DatabaseSearch, signal?: AbortSignal): Promise<DatabasePage> {
  const sourceUrl = PUBCHEM + "name/" + encodeURIComponent(p.query) + "/cids/JSON";
  const data = z
    .object({ IdentifierList: z.object({ CID: z.array(z.number().int()) }) })
    .parse(await databaseJson(sourceUrl, signal));
  const ids = data.IdentifierList.CID,
    offset = pageOffset(p);
  return {
    source: "pubchem",
    query: p.query,
    sourceUrl,
    total: ids.length,
    items: ids.slice(offset, offset + p.pageSize).map((id) => ({
      id: String(id),
      title: p.query + " (CID " + id + ")",
      url: "https://pubchem.ncbi.nlm.nih.gov/compound/" + id,
    })),
    nextCursor: searchCursor(p, offset + p.pageSize < ids.length ? String(offset + p.pageSize) : null),
    coverage: COMPOUND_CONTEXT,
  };
}
export async function readPubchem(id: string, signal?: AbortSignal): Promise<DatabaseRecord> {
  if (!/^\d+$/u.test(id)) throw new BadRequestError("PubChem requires a numeric CID.");
  const sourceUrl = PUBCHEM + "cid/" + id + "/JSON";
  // The full record has only systematic names; Title is the name PubChem shows for the compound.
  const [raw, titleRaw] = await Promise.all([
    databaseJson(sourceUrl, signal),
    databaseJson(PUBCHEM + "cid/" + id + "/property/Title/JSON", signal),
  ]);
  const data = z
    .object({ PC_Compounds: z.array(z.object({ id: z.object({ id: z.object({ cid: z.number() }) }) })) })
    .parse(raw);
  if (String(data.PC_Compounds[0]?.id.id.cid) !== id)
    throw new ProviderError("PubChem identity mismatch.", "pubchem", false);
  const name = z
    .object({ PropertyTable: z.object({ Properties: z.array(z.object({ Title: z.string().optional() })) }) })
    .parse(titleRaw).PropertyTable.Properties[0]?.Title;
  return recordFromSections(
    {
      source: "pubchem",
      id,
      title: name ?? "PubChem compound CID " + id,
      url: "https://pubchem.ncbi.nlm.nih.gov/compound/" + id,
      sourceUrl,
      version: null,
      taxonId: null,
      coverage: COMPOUND_CONTEXT,
    },
    raw,
    pubchemSections(raw),
    ["identity", "properties"],
  );
}

/** A property's name as PubChem labels it, e.g. "IUPAC Name (Preferred)". */
function propertyName(urn: JsonObject): string {
  return (
    [urn["label"], urn["name"]]
      .filter((part) => part != null)
      .map(String)
      .join(" (") + (urn["name"] != null && urn["label"] != null ? ")" : "")
  );
}
/**
 * Per compound: identity, one line per computed property, where each property was computed, and
 * the atom/bond/coordinate tables.
 */
function pubchemSections(raw: DatabaseRecord["raw"]): DatabaseRecord["sections"] {
  const compounds =
    isJsonObject(raw) && Array.isArray(raw["PC_Compounds"]) ? raw["PC_Compounds"].filter(isJsonObject) : [];
  if (!isJsonObject(raw) || compounds.length === 0) return [{ id: "record", title: "Record", text: renderJson(raw) }];
  const sections = compounds.flatMap((compound, index) => {
    const prefix = index === 0 ? "" : `compound_${index + 1}_`;
    const props = (Array.isArray(compound["props"]) ? compound["props"] : []).filter(isJsonObject);
    const urnOf = (prop: JsonObject): JsonObject => {
      const urn = prop["urn"];
      return urn !== undefined && isJsonObject(urn) ? urn : {};
    };
    // Short values (formula, weight, counts, InChIKey) in the core, shortest first; long strings
    // (IUPAC names, InChI, SMILES, fingerprints) in a section of their own, so the core fits a page.
    const lines = props
      .map((prop) => `${propertyName(urnOf(prop))}: ${renderJson(prop["value"] ?? null).replace(/^\w+: /u, "")}`)
      .sort((a, b) => a.length - b.length);
    const properties = lines.filter((line) => line.length <= LONG_PROPERTY);
    const longProperties = lines.filter((line) => line.length > LONG_PROPERTY);
    const provenance = props.map((prop) => {
      const { label: _label, name: _name, ...detail } = urnOf(prop);
      return { [propertyName(urnOf(prop))]: detail };
    });
    const placed = ["id", "charge", "count", "props", "atoms", "bonds", "stereo", "coords"];
    return [
      jsonSection(prefix + "identity", "Identity and counts", pickKeys(compound, ["id", "charge", "count"])),
      properties.length === 0
        ? null
        : { id: prefix + "properties", title: "Computed properties", text: properties.join("\n") },
      longProperties.length === 0
        ? null
        : {
            id: prefix + "names_and_notations",
            title: "IUPAC names, InChI, SMILES and fingerprints",
            text: longProperties.join("\n"),
          },
      jsonSection(prefix + "property_provenance", "Property provenance (software, version, release)", provenance),
      jsonSection(
        prefix + "structure",
        "Structure: atoms, bonds, stereo, coordinates",
        pickKeys(compound, ["atoms", "bonds", "stereo", "coords"]),
      ),
      ...remainingKeySections(compound, placed).map((section) => ({ ...section, id: prefix + section.id })),
    ];
  });
  return [...sections, ...remainingKeySections(raw, ["PC_Compounds"])].filter((section) => section != null);
}

/** Coverage and query inputs for the database guide. */
export const pubchemGuide =
  "pubchem: chemical identity, synonyms, structure and properties. Compound name lookup, then numeric CID. Useful first for resolving salts, stereochemistry and isotopes; chemical identity alone does not establish biological activity.";

/** Coverage and query inputs for the database guide. */
export const chemblGuide =
  "chembl: bioactivity, tested targets, molecules, assays and source documents. resource target (default), molecule, activity, assay or document. Target search accepts UniProt accession or text. Activity query requires target CHEMBL ID. Read typed IDs (target:CHEMBL4459). Inspect assay type, target/organism, endpoint, units and relation before comparing potency.";

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const pubchemExamples: readonly DatabaseExample[] = [
  { query: "semaglutide", id: "56843331" },
  { query: "aspirin", id: "2244" },
];

/** Live samples for `yarn test:domain`: a search that returns hits and a record to read. */
export const chemblExamples: readonly DatabaseExample[] = [
  { query: "P43220", id: "target:CHEMBL1784" },
  { query: "aspirin", id: "molecule:CHEMBL25", resource: "molecule" },
];
