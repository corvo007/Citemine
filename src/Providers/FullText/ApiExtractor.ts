/**
 * API-based full-text extraction for major publishers.
 * API keys are read from provider config (DB-backed Settings), NOT from env vars.
 *
 * Both Elsevier and Springer APIs return full XML with sections, figures, and references.
 * - Elsevier: ce:section / ce:section-title / ce:para / ce:figure / ce:caption
 * - Springer: JATS standard sec / title / p / fig / caption / graphic
 *
 * XML is parsed with fast-xml-parser (not hand-written regex).
 */

import { XMLParser } from "fast-xml-parser";
import { http } from "@/Lib/HttpClient";
import type { FullTextResult, ApiExtractionInput, ExtractedFullText } from "./types";

type Section = ExtractedFullText["sections"][number];
type Figure = ExtractedFullText["figures"][number];

/** Loosely typed XML node from fast-xml-parser. Recursive string-keyed object. */
type XmlNode = Record<string, unknown>;

/** Safe nested access on parsed XML (returns XmlNode or empty object). */
function xmlGet(node: unknown, ...keys: string[]): XmlNode {
  let current: unknown = node;
  for (const key of keys) {
    if (current == null || typeof current !== "object") return {};
    current = (current as XmlNode)[key];
  }
  return (current != null && typeof current === "object" ? current : {}) as XmlNode;
}

/** Strip DOCTYPE declarations that fast-xml-parser can't handle (JATS entity refs) */
function stripDoctype(xml: string): string {
  return xml.replace(/<!DOCTYPE[\s\S]*?]>/, "");
}

/** Parser configured to preserve attributes and text content */
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false,
  processEntities: false,
  // Force arrays for elements that may appear 0-N times
  isArray: (_name, jpath) =>
    /\.(ce:section|ce:para|ce:simple-para|ce:figure|ce:link|sec|p|fig|graphic|ref)$/.test(jpath),
});

/** Recursively extract text from a parsed XML node (strips all tags) */
function textOf(node: unknown): string {
  if (node == null) return "";
  if (typeof node === "string") return node;
  if (typeof node === "number" || typeof node === "boolean") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (typeof node === "object") {
    return Object.entries(node)
      .filter(([k]) => !k.startsWith("@_")) // skip attributes
      .map(([, v]) => textOf(v))
      .join(" ");
  }
  return "";
}

/** Clean extracted text: collapse whitespace */
function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Extract full text from publisher API */
export async function extractFromApi(input: ApiExtractionInput): Promise<FullTextResult> {
  const { doi, providerConfig, endpoint, timeoutMs } = input;

  switch (providerConfig.provider) {
    case "elsevier_api":
      return extractFromElsevier(doi, endpoint, providerConfig.apiKey, providerConfig.insttoken, timeoutMs);
    case "springer_api":
      return extractFromSpringer(doi, endpoint, providerConfig.apiKey, timeoutMs);
    case "html_scraper":
      return { success: false, error: "html_scraper is not an API provider" };
  }
}

// ── Elsevier (ce: namespace) ──────────────────────────────────────

function parseElsevierContent(xml: string): {
  title: string;
  abstract: string;
  sections: Section[];
  figures: Figure[];
} {
  const doc = parser.parse(xml) as XmlNode;
  const root = xmlGet(doc, "full-text-retrieval-response");
  const hasRoot = Object.keys(root).length > 0;
  const coredata = xmlGet(hasRoot ? root : doc, "coredata");
  const originalText = xmlGet(hasRoot ? root : doc, "originalText");

  const title = clean(textOf(coredata["dc:title"]));
  const abstract = clean(textOf(coredata["dc:description"]));
  const rawPii = coredata["pii"];
  const pii = typeof rawPii === "string" ? rawPii.replace(/[-()]/g, "") : "";

  // Sections: walk ce:sections → ce:section[]
  const sectionsContainer =
    xmlGet(originalText, "xocs:doc", "xocs:serial-item", "ja:article", "ja:body", "ce:sections") ??
    findNested(originalText, "ce:sections");
  const sections = extractElsevierSections(sectionsContainer);

  // Figures: search the entire originalText tree (figures can be inside or outside ce:sections)
  const figures = extractElsevierFigures(originalText, pii);

  return { title, abstract, sections, figures };
}

function extractElsevierSections(container: unknown): Section[] {
  if (container == null) return [];
  const sections: Section[] = [];
  const secArray = asArray((container as Record<string, unknown>)["ce:section"]);

  for (const sec of secArray) {
    if (sec == null || typeof sec !== "object") continue;
    const obj = sec as Record<string, unknown>;
    const heading = clean(textOf(obj["ce:section-title"]));
    if (heading.length < 2 || heading.length > 200) continue;

    const paras = asArray(obj["ce:para"]);
    const text = paras.map((p) => clean(textOf(p))).join("\n\n");
    if (text.length > 50) sections.push({ heading, text });

    // Recurse into nested ce:section (subsections)
    const nested = extractElsevierSections(obj);
    sections.push(...nested);
  }
  return sections;
}

function extractElsevierFigures(container: unknown, pii: string): Figure[] {
  if (container == null) return [];
  const figures: Figure[] = [];
  const allFigs = findAllNested(container, "ce:figure");

  for (const [i, fig] of allFigs.entries()) {
    if (fig == null || typeof fig !== "object") continue;
    const obj = fig as Record<string, unknown>;
    const id = (obj["@_id"] as string) ?? `fig${i + 1}`;

    // Caption from ce:caption → ce:simple-para[]
    const captionNode = obj["ce:caption"];
    const captionParts = captionNode != null ? asArray((captionNode as Record<string, unknown>)["ce:simple-para"]) : [];
    const caption = captionParts.map((p) => clean(textOf(p))).join(" — ") || `Figure ${i + 1}`;

    // Image URL from ce:link locator attribute
    const links = asArray(obj["ce:link"]);
    const locator =
      links.length > 0
        ? (((links[0] as Record<string, unknown>)["@_locator"] as string) ?? `gr${i + 1}`)
        : `gr${i + 1}`;
    const imgUrl = pii ? `https://ars.els-cdn.com/content/image/${pii}-${locator}_lrg.jpg` : "";

    figures.push({ id, caption, imgUrl, downloaded: false });
  }
  return figures;
}

async function extractFromElsevier(
  doi: string,
  endpoint: string,
  apiKey: string,
  insttoken: string,
  timeoutMs: number,
): Promise<FullTextResult> {
  if (apiKey.length === 0) return { success: false, error: "Elsevier API key not configured" };

  try {
    const url = `${endpoint}/doi/${doi}`;
    const headers: Record<string, string> = { "X-ELS-APIKey": apiKey, Accept: "text/xml" };
    if (insttoken.length > 0) headers["X-ELS-Insttoken"] = insttoken;

    const response = await http.fetch(url, { headers, timeout: timeoutMs });
    if (!response.ok) return { success: false, error: `Elsevier API: ${response.status}` };

    const xml = await response.text();
    const { title, abstract, sections, figures } = parseElsevierContent(xml);

    return {
      success: true,
      content: { title, abstract, sections, figures, references: [], source: "api", sourceUrl: url },
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ── Springer Nature (JATS standard) ──────────────────────────────

function parseSpringerContent(
  xml: string,
  doi: string,
): { title: string; abstract: string; sections: Section[]; figures: Figure[]; references: string[] } {
  const doc = parser.parse(stripDoctype(xml)) as XmlNode;
  // Springer wraps in <response><records><article>
  const nested = xmlGet(doc, "response", "records", "article");
  const article = Object.keys(nested).length > 0 ? nested : xmlGet(doc, "article");
  const resolved = Object.keys(article).length > 0 ? article : doc;
  const front = xmlGet(resolved, "front");
  const body = xmlGet(resolved, "body");
  const back = xmlGet(resolved, "back");

  const meta = xmlGet(front, "article-meta");
  const title = clean(textOf(xmlGet(meta, "title-group")["article-title"]));
  const abstract = clean(textOf(meta["abstract"]));

  const sections = extractJatsSections(body);
  const figures = extractJatsFigures(body, doi);
  const references = extractJatsReferences(back);

  return { title, abstract, sections, figures, references };
}

function extractJatsSections(body: unknown): Section[] {
  if (body == null || typeof body !== "object") return [];
  const sections: Section[] = [];
  const secArray = asArray((body as Record<string, unknown>).sec);

  for (const sec of secArray) {
    if (sec == null || typeof sec !== "object") continue;
    const obj = sec as Record<string, unknown>;
    const heading = clean(textOf(obj.title));
    if (heading.length < 2 || heading.length > 200) continue;

    const paras = asArray(obj.p);
    const text = paras.map((p) => clean(textOf(p))).join("\n\n");
    if (text.length > 50) sections.push({ heading, text });

    // Recurse into nested <sec>
    const nested = extractJatsSections(obj);
    sections.push(...nested);
  }
  return sections;
}

function extractJatsFigures(body: unknown, doi: string): Figure[] {
  const figures: Figure[] = [];
  const allFigs = findAllNested(body, "fig");
  const encodedDoi = encodeURIComponent(`10.${doi.split("10.")[1] ?? ""}`);

  for (const [i, fig] of allFigs.entries()) {
    if (fig == null || typeof fig !== "object") continue;
    const obj = fig as Record<string, unknown>;
    const id = (obj["@_id"] as string) ?? `fig${i + 1}`;

    // Caption: prefer <caption><title>, fall back to <caption><p>, then <label>
    const captionNode = obj.caption as Record<string, unknown> | undefined;
    const captionTitle = captionNode ? clean(textOf(captionNode.title)) : "";
    const captionPara = !captionTitle && captionNode ? clean(textOf(asArray(captionNode.p)[0])) : "";
    const label = clean(textOf(obj.label));
    const caption = captionTitle || captionPara || label || `Figure ${i + 1}`;

    // Image URL from <graphic xlink:href="...">
    const graphics = asArray(obj.graphic);
    const href =
      graphics.length > 0 ? (((graphics[0] as Record<string, unknown>)["@_xlink:href"] as string) ?? "") : "";
    const imgUrl = href ? `https://static-content.springer.com/image/art%3A${encodedDoi}/${href}` : "";

    figures.push({ id, caption, imgUrl, downloaded: false });
  }
  return figures;
}

function extractJatsReferences(back: unknown): string[] {
  if (back == null || typeof back !== "object") return [];
  const refList = (back as Record<string, unknown>)["ref-list"];
  if (refList == null || typeof refList !== "object") return [];
  const refs = asArray((refList as Record<string, unknown>).ref);
  return refs.map((r) => clean(textOf(r))).filter((t) => t.length > 15);
}

// ── Shared helpers ───────────────────────────────────────────────

async function extractFromSpringer(
  doi: string,
  endpoint: string,
  apiKey: string,
  timeoutMs: number,
): Promise<FullTextResult> {
  if (apiKey.length === 0) return { success: false, error: "Springer API key not configured" };

  try {
    const url = `${endpoint}?q=doi:${doi}&api_key=${apiKey}`;
    const response = await http.fetch(url, { timeout: timeoutMs });
    if (!response.ok) return { success: false, error: `Springer API: ${response.status}` };

    const xml = await response.text();
    const { title, abstract, sections, figures, references } = parseSpringerContent(xml, doi);

    return {
      success: true,
      content: { title, abstract, sections, figures, references, source: "api", sourceUrl: url },
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Normalize to array — handles single value, array, or undefined */
function asArray(val: unknown): unknown[] {
  if (val == null) return [];
  return Array.isArray(val) ? val : [val];
}

/** Find a named key anywhere in the parsed tree (first match, DFS) */
function findNested(obj: unknown, key: string): unknown {
  if (obj == null || typeof obj !== "object") return undefined;
  const o = obj as Record<string, unknown>;
  if (key in o) return o[key];
  for (const v of Object.values(o)) {
    const found = findNested(v, key);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Collect all values matching a key anywhere in the tree (DFS) */
function findAllNested(obj: unknown, key: string): unknown[] {
  const results: unknown[] = [];
  function walk(node: unknown): void {
    if (node == null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const o = node as Record<string, unknown>;
    if (key in o) {
      const val = o[key];
      if (Array.isArray(val)) results.push(...val);
      else results.push(val);
    }
    for (const [k, v] of Object.entries(o)) {
      if (k !== key) walk(v);
    }
  }
  walk(obj);
  return results;
}
