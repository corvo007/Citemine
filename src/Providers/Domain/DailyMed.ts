import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { NotFoundError } from "@/Lib/Errors/ApiError";
import { fdaDrugLabelSchema, type FdaDrugLabel, type FdaLabelSection } from "@/Types/Domain";
import { databaseFetch, databaseJson } from "./DatabaseShared";

/**
 * DailyMed SPL access. openFDA's label endpoint omits some current applicant labels (for semaglutide
 * on 2026-10-24 it held only repackager copies of Ozempic and Wegovy), while DailyMed carries every
 * SPL version submitted to FDA. Labels read here have the same structure as openFDA labels.
 */

const API = "https://dailymed.nlm.nih.gov/dailymed/services/v2";

export function dailymedLabelUrl(setId: string): string {
  return `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setId)}`;
}

const splListSchema = z.object({
  data: z.array(
    z.object({ setid: z.string(), spl_version: z.number().int(), published_date: z.string(), title: z.string() }),
  ),
});

export interface DailyMedSpl {
  setId: string;
  version: number;
  publishedDate: string;
  /** The labeler named in brackets at the end of the DailyMed title. */
  labeler: string | null;
}

/** Every SPL DailyMed lists for one application number. */
export async function listDailyMedSpls(applicationNumber: string, signal?: AbortSignal): Promise<DailyMedSpl[]> {
  const url = `${API}/spls.json?${new URLSearchParams({ application_number: applicationNumber, pagesize: "50" })}`;
  const { data } = splListSchema.parse(await databaseJson(url, signal));
  return data.map((spl) => ({
    setId: spl.setid,
    version: spl.spl_version,
    publishedDate: spl.published_date,
    labeler: /\[([^\]]+)\]\s*$/u.exec(spl.title)?.[1]?.trim() ?? null,
  }));
}

const CORPORATE_SUFFIX = /\b(?:INC|INCORPORATED|LLC|LP|LTD|LIMITED|CORP|CORPORATION|CO|COMPANY|PLC|AG|SA|GMBH|AS)\b/gu;
/** Generic leading words shared across unrelated labelers/repackagers (e.g. "American Health Packaging" vs "AMERICAN REGENT"). */
const GENERIC_FIRST_TOKENS = new Set([
  "AMERICAN",
  "NATIONAL",
  "UNITED",
  "GENERAL",
  "GLOBAL",
  "INTERNATIONAL",
  "US",
  "USA",
  "NORTH",
  "SOUTH",
  "EAST",
  "WEST",
  "CENTRAL",
  "PACIFIC",
  "ATLANTIC",
  "FIRST",
  "NEW",
  "MAJOR",
  "QUALITY",
  "PREFERRED",
  "ADVANCED",
  "HEALTH",
  "MEDICAL",
  "PHARMA",
  "DRUG",
  "CLINICAL",
]);

function companyTokens(name: string): string[] {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/gu, " ")
    .replace(CORPORATE_SUFFIX, " ")
    .split(/\s+/u)
    .filter((token) => token.length > 0);
}

function tokensAgree(a: string, b: string): boolean {
  return a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));
}

/**
 * Whether a label's labeler is the application holder. Drugs@FDA often abbreviates a distinctive
 * sponsor to a single word ("NOVO" for Novo Nordisk), but two multi-word names must agree on their
 * first two significant words (prefix match allowed for abbreviations like PHARMA/PHARMACEUTICAL)
 * so unrelated companies sharing a generic prefix ("American Health Packaging" vs "AMERICAN REGENT")
 * are not conflated.
 */
export function labelerMatchesApplicant(labeler: string, applicant: string): boolean {
  const labelerTokens = companyTokens(labeler);
  const applicantTokens = companyTokens(applicant);
  const [labelerFirst, labelerSecond] = labelerTokens;
  const [applicantFirst, applicantSecond] = applicantTokens;
  if (labelerFirst == null || applicantFirst == null || labelerFirst !== applicantFirst) return false;
  if (labelerSecond != null && applicantSecond != null) return tokensAgree(labelerSecond, applicantSecond);
  if (labelerTokens.length === 1 && applicantTokens.length === 1) return true;
  return !GENERIC_FIRST_TOKENS.has(labelerFirst);
}

// LOINC section codes used by FDA SPL documents for the sections CiteMine reads.
const SECTION_CODES: Record<string, FdaLabelSection> = {
  "34066-1": "boxed_warning",
  "34067-9": "indications_and_usage",
  "34068-7": "dosage_and_administration",
  "34070-3": "contraindications",
  "43685-7": "warnings_and_cautions",
  "34071-1": "warnings_and_cautions",
  "34084-4": "adverse_reactions",
  "34073-7": "drug_interactions",
  "34090-1": "clinical_pharmacology",
  "43679-0": "mechanism_of_action",
  "43681-6": "pharmacodynamics",
  "43682-4": "pharmacokinetics",
  "34092-7": "clinical_studies",
  "42228-7": "pregnancy",
  "34081-0": "pediatric_use",
  "34082-8": "geriatric_use",
  "43684-0": "use_in_specific_populations",
};

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "",
  textNodeName: "#text",
  parseTagValue: false,
  processEntities: { enabled: true, maxTotalExpansions: 1_000_000 },
  htmlEntities: true,
  trimValues: false,
});

type XmlNode = Record<string, unknown>;

const isNode = (value: unknown): value is XmlNode =>
  value != null && typeof value === "object" && !Array.isArray(value);

function tagOf(node: XmlNode): string | null {
  return Object.keys(node).find((key) => key !== ":@" && key !== "#text") ?? null;
}

function childrenOf(node: XmlNode): XmlNode[] {
  const tag = tagOf(node);
  const value = tag == null ? null : node[tag];
  return Array.isArray(value) ? value.filter(isNode) : [];
}

function attribute(node: XmlNode, name: string): string | null {
  const attributes = node[":@"];
  if (!isNode(attributes)) return null;
  const value = attributes[name];
  return typeof value === "string" ? value : null;
}

function child(node: XmlNode, tag: string): XmlNode | null {
  return childrenOf(node).find((item) => tagOf(item) === tag) ?? null;
}

function findAll(nodes: XmlNode[], tag: string, out: XmlNode[] = []): XmlNode[] {
  for (const node of nodes) {
    if (tagOf(node) === tag) out.push(node);
    findAll(childrenOf(node), tag, out);
  }
  return out;
}

const BLOCK_TAGS = new Set(["paragraph", "title", "item", "tr", "caption", "section", "list", "table"]);

function textOf(nodes: XmlNode[], inCell = false): string {
  let out = "";
  for (const node of nodes) {
    const text = node["#text"];
    if (typeof text === "string") {
      out += text;
      continue;
    }
    const tag = tagOf(node);
    // Highlights excerpts repeat the full section text in summary form.
    if (tag === "code" || tag === "id" || tag === "effectiveTime" || tag === "excerpt") continue;
    if (tag === "br") {
      out += inCell ? " " : "\n";
      continue;
    }
    const isCell = tag === "td" || tag === "th";
    const inner = textOf(childrenOf(node), inCell || isCell);
    out += tag != null && BLOCK_TAGS.has(tag) ? `\n${inner}\n` : isCell ? ` ${inner} ` : inner;
  }
  return out;
}

const clean = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.replace(/\s+/gu, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");

const unique = (values: Array<string | null>): string[] => [
  ...new Set(values.map((value) => value?.trim() ?? "").filter((value) => value.length > 0)),
];

/** Read one SPL set from DailyMed and normalize it to the openFDA label structure. */
export async function getDailyMedLabel(setId: string, signal?: AbortSignal): Promise<FdaDrugLabel | null> {
  const url = `${API}/spls/${encodeURIComponent(setId)}.xml`;
  try {
    return parseDailyMedSpl(await (await databaseFetch(url, signal, { html: true })).text(), setId, url);
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

/** Normalize one SPL XML document. Returns null when the payload is not an SPL document. */
export function parseDailyMedSpl(xml: string, setId: string, sourceUrl: string): FdaDrugLabel | null {
  const parsed: unknown = parser.parse(xml);
  const root = Array.isArray(parsed) ? parsed.filter(isNode) : [];
  const document = root.find((node) => tagOf(node) === "document");
  if (document == null) return null;
  const nodes = childrenOf(document);

  const sections: Partial<Record<FdaLabelSection, string[]>> = {};
  for (const section of findAll(nodes, "section")) {
    const code = child(section, "code");
    const key = code == null ? undefined : SECTION_CODES[attribute(code, "code") ?? ""];
    if (key == null) continue;
    const text = clean(textOf(childrenOf(section)));
    if (text.length > 0) (sections[key] ??= []).push(text);
  }

  const nameOf = (node: XmlNode | null): string | null => (node == null ? null : clean(textOf(childrenOf(node))));
  const products = findAll(nodes, "manufacturedProduct").map((product) => nameOf(child(product, "name")));
  const labeler = nameOf(findAll(nodes, "representedOrganization").map((org) => child(org, "name"))[0] ?? null);
  const effective = attribute(child(document, "effectiveTime") ?? {}, "value");
  const documentType = attribute(child(document, "code") ?? {}, "displayName");

  return fdaDrugLabelSchema.parse({
    setId: attribute(child(document, "setId") ?? {}, "root") ?? setId,
    splId: attribute(child(document, "id") ?? {}, "root"),
    version: attribute(child(document, "versionNumber") ?? {}, "value"),
    effectiveTime: effective != null && /^\d{8}/u.test(effective) ? effective.slice(0, 8) : null,
    applicationNumbers: unique(
      findAll(nodes, "approval").map((approval) => attribute(child(approval, "id") ?? {}, "extension")),
    ),
    productTypes: unique([documentType?.replace(/\s+LABEL$/iu, "") ?? null]),
    brandNames: unique(products),
    genericNames: unique(findAll(nodes, "genericMedicine").map((generic) => nameOf(child(generic, "name")))),
    substanceNames: unique(
      findAll(nodes, "ingredient")
        .filter((ingredient) => attribute(ingredient, "classCode")?.startsWith("ACT") === true)
        .map((ingredient) => nameOf(child(child(ingredient, "ingredientSubstance") ?? {}, "name"))),
    ),
    manufacturers: unique([labeler]),
    routes: unique(findAll(nodes, "routeCode").map((route) => attribute(route, "displayName"))),
    productRxcuis: [],
    dailymedUrl: dailymedLabelUrl(setId),
    // Drugs@FDA names the holder (LabelApplicants.ts); an SPL on its own does not.
    applicant: null,
    labelerIsApplicant: null,
    labelSource: "dailymed",
    datasetLastUpdated: null,
    sourceUrl,
    sections,
  });
}
