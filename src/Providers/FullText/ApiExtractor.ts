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
import { htmlTableToMarkdown, tableRowsToMarkdown, type TableCell } from "@/Lib/HtmlTable";
import { http } from "@/Lib/HttpClient";
import type { FullTextResult, ApiExtractionInput, ExtractedFullText } from "./types";
import { splitJatsPdfText } from "./JatsPdfText";
import { sourceTextHash, createSourceParentRecorder, orderSourceParents } from "@/Lib/SourceProvenance";
import type { SourceSnapshot } from "@/Types/SourceProvenance";
import { readablePrivateCharacter, readableTex } from "@/Lib/HtmlParser";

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

/**
 * fast-xml-parser counts every standard entity (&lt; &amp;) toward a 1000-expansion cap meant for
 * DOCTYPE entity bombs; a long article spells more "<" than that and failed to parse. DOCTYPE
 * entities stay bounded by the library's expanded-length limit.
 */
const ENTITIES = { enabled: true, maxTotalExpansions: 1_000_000 };

/** Parser configured to preserve attributes and text content */
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false,
  processEntities: ENTITIES,
  htmlEntities: true,
  isArray: (_name, jpath) =>
    /\.(ce:section|ce:para|ce:simple-para|ce:figure|ce:link|sec|p|fig|graphic|ref|ce:row|ce:entry|ce:table|tr|td|th|table-wrap)$/.test(
      jpath,
    ),
});

/** Order-preserving parser — used only for section body extraction to maintain para/table interleaving */
const orderParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false,
  processEntities: ENTITIES,
  htmlEntities: true,
  trimValues: false,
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

const NAMED_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&ndash;": "–",
  "&mdash;": "—",
  "&nbsp;": " ",
  "&ensp;": " ",
  "&emsp;": " ",
  "&alpha;": "α",
  "&beta;": "β",
  "&gamma;": "γ",
  "&delta;": "δ",
  "&epsilon;": "ε",
  "&zeta;": "ζ",
  "&eta;": "η",
  "&theta;": "θ",
  "&kappa;": "κ",
  "&lambda;": "λ",
  "&mu;": "μ",
  "&micro;": "µ",
  "&pi;": "π",
  "&sigma;": "σ",
  "&tau;": "τ",
  "&omega;": "ω",
  "&deg;": "°",
  "&plusmn;": "±",
  "&times;": "×",
  "&divide;": "÷",
  "&le;": "≤",
  "&ge;": "≥",
  "&ne;": "≠",
  "&asymp;": "≈",
  "&prime;": "′",
  "&Prime;": "″",
  "&infin;": "∞",
  "&rarr;": "→",
  "&larr;": "←",
  "&harr;": "↔",
  "&lsquo;": "‘",
  "&rsquo;": "’",
  "&ldquo;": "“",
  "&rdquo;": "”",
  "&hellip;": "…",
  "&trade;": "™",
  "&reg;": "®",
  "&copy;": "©",
  "&sup2;": "²",
  "&sup3;": "³",
};
const ENTITY_RE = new RegExp(
  Object.keys(NAMED_ENTITIES)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|"),
  "g",
);

/** Clean extracted text: collapse whitespace + decode XML/HTML entities */
function clean(text: string): string {
  return text
    .replace(ENTITY_RE, (m) => NAMED_ENTITIES[m] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

// ── preserveOrder helpers ────────────────────────────────────────

type PONode = Record<string, unknown>;

/** Render inline nodes in source order; markup boundaries are not word boundaries. */
function textOfPO(children: unknown): string {
  if (!Array.isArray(children)) return typeof children === "string" ? children : "";
  const parts: string[] = [];
  for (const child of children) {
    if (child == null || typeof child !== "object") continue;
    const obj = child as PONode;
    if ("#text" in obj) {
      parts.push(String(obj["#text"]));
    } else {
      const tag = tagOfPO(obj);
      if (tag != null) parts.push(inlineTextPO(tag, obj[tag], child));
    }
  }
  return parts.join("");
}

function inlineTextPO(tag: string, children: unknown, node: unknown): string {
  const local = tag.replace(/^.*:/, "");
  if (tag.startsWith("?") || ["glyph-data", "svg", "graphic", "inline-graphic"].includes(local)) return "";
  if (local === "private-char")
    return readablePrivateCharacter(attrOfPO(node, "description") ?? attrOfPO(node, "name") ?? "");
  if (local === "alternatives" && Array.isArray(children)) {
    for (const name of ["tex-math", "mml:math", "math", "alt-text"]) {
      const alternative = findChildPO(children, name);
      if (alternative != null) return inlineTextPO(name, alternative, node);
    }
    return "[unresolved formula]";
  }
  const text = textOfPO(children);
  if (local === "tex-math") return readableTex(text);
  if (local === "break" || local === "br") return "\n";
  if (local === "sup" || local === "sub") return `${local === "sup" ? "^" : "_"}(${text})`;
  if (["msup", "msub", "msubsup", "mfrac", "msqrt"].includes(local) && Array.isArray(children))
    return mathTextPO(local, children);
  if (["annotation", "annotation-xml"].includes(local)) return "";
  if (["p", "title", "ce:para", "ce:simple-para"].includes(tag)) return `\n${text}\n`;
  return text;
}

function mathTextPO(tag: string, children: unknown[]): string {
  const atoms = children.flatMap((child) => {
    if (child == null || typeof child !== "object") return [];
    if ("#text" in child && String(child["#text"]).trim().length === 0) return [];
    return [textOfPO([child])];
  });
  const base = atoms[0] ?? "";
  if (tag === "mfrac") return `(${base})/(${atoms[1] ?? ""})`;
  if (tag === "msqrt") return `sqrt(${atoms.join("")})`;
  if (tag === "msubsup") return `${base}_(${atoms[1] ?? ""})^(${atoms[2] ?? ""})`;
  return `${base}${tag === "msup" ? "^" : "_"}(${atoms[1] ?? ""})`;
}

/** Find first child with a given tag in preserveOrder array, return its children */
function findChildPO(children: unknown[], tag: string): unknown[] | null {
  for (const child of children) {
    if (child != null && typeof child === "object" && tag in (child as PONode))
      return (child as PONode)[tag] as unknown[];
  }
  return null;
}

/** Find ALL children with a given tag, return each child's children array */
function findAllChildrenPO(children: unknown[], tag: string): unknown[][] {
  const results: unknown[][] = [];
  for (const child of children) {
    if (child != null && typeof child === "object" && tag in (child as PONode))
      results.push((child as PONode)[tag] as unknown[]);
  }
  return results;
}

/** Get the tag name of a preserveOrder node (the single key that isn't ":@") */
function tagOfPO(node: PONode): string | null {
  for (const key of Object.keys(node)) {
    if (key !== ":@") return key;
  }
  return null;
}

/** Get a PO node's attribute value (from the ":@" sibling key) */
function attrOfPO(nodeWrapper: unknown, attr: string): string | undefined {
  if (nodeWrapper == null || typeof nodeWrapper !== "object") return undefined;
  const attrs = (nodeWrapper as PONode)[":@"] as PONode | undefined;
  return attrs?.[`@_${attr}`] as string | undefined;
}

/** Render CALS entries using colspec positions when supplied; unnamed cells remain positional. */
function rowsToMarkdown(
  headerRows: unknown[][],
  bodyRows: unknown[][],
  cellTag: string,
  colSpecs: unknown[] = [],
  spanSpecs: unknown[] = [],
): string {
  const allRows = [...headerRows, ...bodyRows];
  const columns = new Map<string, number>();
  let nextColumn = 0;
  for (const spec of colSpecs) {
    const declared = Number(attrOfPO(spec, "colnum"));
    const index = Number.isInteger(declared) && declared > 0 ? declared - 1 : nextColumn;
    const name = attrOfPO(spec, "colname");
    if (index > 255 || (name != null && columns.has(name))) return "";
    if (name != null && name.length > 0) columns.set(name, index);
    nextColumn = index + 1;
  }
  // Some publisher XML omits colspec but names every column in its first row.
  if (colSpecs.length === 0) {
    const names = (allRows[0] ?? [])
      .filter((n) => n != null && typeof n === "object" && cellTag in (n as PONode))
      .map((n) => attrOfPO(n, "colname"));
    if (names.length > 0 && names.every(Boolean) && new Set(names).size === names.length) {
      names.forEach((name, i) => {
        if (name != null && name.length > 0) columns.set(name, i);
      });
    }
  }
  let invalid = false;
  const rows = allRows.map((row, rowIndex) =>
    row.flatMap((node): TableCell[] => {
      if (node == null || typeof node !== "object" || !(cellTag in (node as PONode))) return [];
      const spanName = attrOfPO(node, "spanname");
      const span = spanName != null ? spanSpecs.find((s) => attrOfPO(s, "spanname") === spanName) : undefined;
      if (spanName != null && span == null) invalid = true;
      const startName = attrOfPO(node, "namest") ?? attrOfPO(span, "namest") ?? attrOfPO(node, "colname");
      const endName = attrOfPO(node, "nameend") ?? attrOfPO(span, "nameend");
      const column = startName != null ? columns.get(startName) : undefined;
      const end = endName != null ? columns.get(endName) : column;
      if ((startName != null && column == null) || (endName != null && (column == null || end == null || end < column)))
        invalid = true;
      const more = Number(attrOfPO(node, "morerows") ?? 0);
      const groupRemaining = rowIndex < headerRows.length ? headerRows.length - rowIndex : allRows.length - rowIndex;
      return [
        {
          text: clean(textOfPO((node as PONode)[cellTag])),
          column,
          colSpan: column != null && end != null ? end - column + 1 : 1,
          rowSpan: Number.isInteger(more) && more >= 0 ? Math.min(more + 1, groupRemaining) : 1,
        },
      ];
    }),
  );
  return invalid ? "" : tableRowsToMarkdown(rows, headerRows.length);
}

/** Convert Elsevier ce:table (preserveOrder children) to Markdown pipe table. */
export function elsevierTableToMarkdownPO(tableChildren: unknown[]): string {
  // Keep sibling groups in source order, including documents mixing namespace prefixes.
  const groups = tableChildren.flatMap((node): unknown[][] => {
    if (node == null || typeof node !== "object") return [];
    const tag = tagOfPO(node as PONode);
    if (tag !== "ce:tgroup" && tag !== "tgroup") return [];
    const children = (node as PONode)[tag];
    return Array.isArray(children) ? [children] : [];
  });
  if (groups.length === 0) return clean(textOfPO(tableChildren));
  const tables = groups.map((tgroup) => {
    const thead = findChildPO(tgroup, "ce:thead") ?? findChildPO(tgroup, "thead");
    const tbody = findChildPO(tgroup, "ce:tbody") ?? findChildPO(tgroup, "tbody");
    const rowTag = [thead, tbody, tgroup].some(
      (group) => group != null && findAllChildrenPO(group, "ce:row").length > 0,
    )
      ? "ce:row"
      : "row";
    const entryTag = rowTag === "ce:row" ? "ce:entry" : "entry";
    const headerRows = thead ? findAllChildrenPO(thead, rowTag) : [];
    const bodyRows = findAllChildrenPO(tbody ?? tgroup, rowTag);
    const specs = (tag: string) =>
      tgroup.filter((n) => n != null && typeof n === "object" && (tag in n || `ce:${tag}` in n));
    return (
      rowsToMarkdown(headerRows, bodyRows, entryTag, specs("colspec"), specs("spanspec")) || clean(textOfPO(tgroup))
    );
  });
  const label = findChildPO(tableChildren, "ce:label");
  const caption = findChildPO(tableChildren, "ce:caption");
  const footnotes = tableChildren.flatMap((node): string[] => {
    if (node == null || typeof node !== "object") return [];
    const tag = tagOfPO(node as PONode);
    return tag === "ce:table-footnote" || tag === "ce:legend" ? [clean(textOfPO((node as PONode)[tag]))] : [];
  });
  const prefix = [label, caption].flatMap((n) => (n ? [clean(textOfPO(n))] : [])).filter(Boolean);
  return [prefix.join(": "), ...tables, ...footnotes].filter(Boolean).join("\n\n");
}

/** Convert JATS spans before flattening cells, including direct tr and multiple tbody groups. */
export function jatsTableToMarkdownPO(wrapChildren: unknown[]): string {
  const table = findChildPO(wrapChildren, "table");
  if (!table) return clean(textOfPO(wrapChildren));
  const escape = (text: string) =>
    text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const renderRows = (nodes: unknown[]): string =>
    nodes
      .map((node) => {
        if (node == null || typeof node !== "object") return "";
        const tag = tagOfPO(node as PONode);
        if (tag == null) return "";
        const children = (node as PONode)[tag] as unknown[];
        if (["thead", "tbody", "tfoot", "tr"].includes(tag)) return `<${tag}>${renderRows(children)}</${tag}>`;
        if (tag !== "td" && tag !== "th") return "";
        const attrs = ["rowspan", "colspan", "scope"]
          .flatMap((name) => {
            const value = attrOfPO(node, name);
            return value == null ? [] : [`${name}="${escape(String(value))}"`];
          })
          .join(" ");
        return `<${tag} ${attrs}>${escape(clean(textOfPO(children)))}</${tag}>`;
      })
      .join("");
  const markdown = htmlTableToMarkdown(`<table>${renderRows(table)}</table>`);
  if (!markdown) return clean(textOfPO(wrapChildren));
  const label = findChildPO(wrapChildren, "label");
  const caption = findChildPO(wrapChildren, "caption");
  const footnote = findChildPO(wrapChildren, "table-wrap-foot");
  const prefix = [label, caption].flatMap((n) => (n ? [clean(textOfPO(n))] : [])).filter(Boolean);
  return [prefix.join(": "), markdown, footnote ? clean(textOfPO(footnote)) : ""].filter(Boolean).join("\n");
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
  floatTables: string[];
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

  // Sections: use order-aware parser for correct para/table interleaving
  const orderedDoc = orderParser.parse(xml) as unknown[];
  const orderedSectionsContainer = findNestedPO(orderedDoc, "ce:sections");
  const sections =
    orderedSectionsContainer != null
      ? extractElsevierSectionsOrdered(orderedSectionsContainer)
      : extractElsevierSections(
          xmlGet(originalText, "xocs:doc", "xocs:serial-item", "ja:article", "ja:body", "ce:sections") ??
            findNested(originalText, "ce:sections"),
        );

  // Tables in Elsevier are in ce:floats (separate from ce:sections)
  const floatTables: string[] = [];
  const floatsContainer = findNestedPO(orderedDoc, "ce:floats");
  if (floatsContainer != null) {
    for (const child of floatsContainer) {
      if (child == null || typeof child !== "object") continue;
      if ("ce:table" in (child as PONode)) {
        floatTables.push(elsevierTableToMarkdownPO((child as PONode)["ce:table"] as unknown[]));
      }
    }
  }

  const figures = extractElsevierFigures(originalText, pii);
  return { title, abstract, sections, figures, floatTables };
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

/** Extract sections from preserveOrder tree — preserves para/table interleaving */
function extractElsevierSectionsOrdered(children: unknown[]): Section[] {
  const sections: Section[] = [];
  for (const child of children) {
    if (child == null || typeof child !== "object") continue;
    const obj = child as PONode;
    if (!("ce:section" in obj)) continue;
    const secChildren = obj["ce:section"] as unknown[];

    let heading = "";
    const bodyParts: string[] = [];
    for (const sc of secChildren) {
      if (sc == null || typeof sc !== "object") continue;
      const tag = tagOfPO(sc as PONode);
      const val = (sc as PONode)[tag!] as unknown[]; // eslint-disable-line @typescript-eslint/no-non-null-assertion
      if (tag === "ce:section-title") heading = clean(textOfPO(val));
      else if (tag === "ce:para") bodyParts.push(clean(textOfPO(val)));
      else if (tag === "ce:table") bodyParts.push(elsevierTableToMarkdownPO(val));
    }

    if (heading.length >= 2 && heading.length <= 200) {
      const text = bodyParts.join("\n\n");
      if (text.length > 50) sections.push({ heading, text });
    }
    sections.push(...extractElsevierSectionsOrdered(secChildren));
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
    const { title, abstract, sections, figures, floatTables } = parseElsevierContent(xml);

    let markdown = sectionsToMarkdown(sections, abstract);
    for (const ft of floatTables) {
      const firstLine = ft.split("\n")[0] ?? "";
      const hasHeading = firstLine.length > 0 && !firstLine.startsWith("|");
      if (hasHeading) {
        const rest = ft.slice(firstLine.length + 1);
        markdown += `\n\n## ${firstLine}\n\n${rest}`;
      } else {
        markdown += `\n\n${ft}`;
      }
    }

    return {
      success: true,
      content: {
        title,
        abstract,
        sections,
        figures,
        references: [],
        source: "api",
        sourceUrl: url,
        markdown,
      },
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ── Springer Nature (JATS standard) ──────────────────────────────

function parseSpringerContent(
  xml: string,
  doi: string,
): {
  title: string;
  abstract: string;
  sections: Section[];
  figures: Figure[];
  references: string[];
  sourceSnapshot?: SourceSnapshot;
} {
  const doc = parser.parse(stripDoctype(xml)) as XmlNode;
  // Springer wraps in <response><records><article>
  const nested = xmlGet(doc, "response", "records", "article");
  const article = Object.keys(nested).length > 0 ? nested : xmlGet(doc, "article");
  const resolved = Object.keys(article).length > 0 ? article : doc;
  const front = xmlGet(resolved, "front");
  const body = xmlGet(resolved, "body");
  const back = xmlGet(resolved, "back");

  const meta = xmlGet(front, "article-meta");
  const orderedDoc = orderParser.parse(stripDoctype(xml)) as unknown[];
  const orderedMeta = findNestedPO(orderedDoc, "article-meta") ?? [];
  const titleGroup = findChildPO(orderedMeta, "title-group") ?? [];
  const title = clean(textOfPO(findChildPO(titleGroup, "article-title")));
  const abstract = findAllChildrenPO(orderedMeta, "abstract")
    .map((node) => clean(textOfPO(node)))
    .join("\n\n");
  const orderedBody = findNestedPO(orderedDoc, "body");
  const sourceSnapshot: SourceSnapshot = {
    version: 3,
    format: "jats",
    offsetUnit: "utf16",
    sourceSha256: sourceTextHash(xml),
    sourceText: xml,
    parents: [],
  };
  const sections =
    orderedBody != null ? extractJatsSectionsOrdered(orderedBody, sourceSnapshot) : extractJatsSections(body);
  // PMC may supply the entire PDF text instead of JATS sec/p nodes.
  // Only accept this explicit body node; never fall back to front/back text.
  let pdfTextIndex = 0;
  for (const node of orderedBody ?? []) {
    if (attrOfPO(node, "preformat-type") !== "pmc-pdf-text") continue;
    const children = findChildPO([node], "preformat");
    if (children == null) continue;
    sections.push(...splitJatsPdfText(textOfPO(children), textOf(meta.fpage), textOf(meta.lpage), ++pdfTextIndex));
  }

  const figures = extractJatsFigures(orderedBody ?? [], doi);
  const references = extractJatsReferences(back);

  orderSourceParents(sourceSnapshot.parents);
  return {
    title,
    abstract,
    sections,
    figures,
    references,
    ...(sourceSnapshot.parents.length > 0 ? { sourceSnapshot } : {}),
  };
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

/** Preserve only text markup whose existing renderer has an unambiguous textual meaning. */
function canRecordInlinePO(children: unknown[]): boolean {
  const inlineTags = new Set([
    "xref",
    "ext-link",
    "italic",
    "bold",
    "underline",
    "sc",
    "monospace",
    "sub",
    "sup",
    "named-content",
    "styled-content",
    "break",
    "abbrev",
    "email",
    "uri",
  ]);
  return children.every((child) => {
    if (child == null || typeof child !== "object") return false;
    const tag = tagOfPO(child as PONode);
    if (tag === "#text") return true;
    const value = tag == null ? null : (child as PONode)[tag];
    return tag != null && inlineTags.has(tag) && Array.isArray(value) && canRecordInlinePO(value);
  });
}

function canRecordCaptionPO(children: unknown[]): boolean {
  return children.every((child) => {
    if (child == null || typeof child !== "object") return false;
    const tag = tagOfPO(child as PONode);
    if (tag === "#text") return true;
    const value = tag == null ? null : (child as PONode)[tag];
    return (tag === "title" || tag === "p") && Array.isArray(value) && canRecordInlinePO(value);
  });
}

/** Extract sections from preserveOrder tree — preserves para/table-wrap interleaving */
function extractJatsSectionsOrdered(
  children: unknown[],
  snapshot?: SourceSnapshot,
  parentPath = "(//body)[1]",
  parentOrder: number[] = [],
  heading = "Body",
  sectionId: string | null = null,
): Section[] {
  const sections: Section[] = [];
  const recorder = createSourceParentRecorder(snapshot, parentPath, sectionId, heading);
  const bodyParts: string[] = [];
  const flush = () => {
    recorder.flush();
    const text = bodyParts.splice(0).join("\n\n");
    if (text.length > 0) sections.push({ heading, text });
  };
  const visit = (nodes: unknown[], path: string, order: number[], from = 0, to = nodes.length) => {
    const tagOrdinals = new Map<string, number>();
    for (const [nodeIndex, sc] of nodes.entries()) {
      if (sc == null || typeof sc !== "object") continue;
      const tag = tagOfPO(sc as PONode);
      if (tag == null || tag === "#text") continue;
      const val = (sc as PONode)[tag] as unknown[];
      const ordinal = (tagOrdinals.get(tag ?? "") ?? 0) + 1;
      tagOrdinals.set(tag ?? "", ordinal);
      if (nodeIndex < from || nodeIndex >= to) continue;
      const record = (text: string, kind: "paragraph" | "table" | "figure_caption") =>
        recorder.append(text, `${path}/${tag}[${ordinal}]`, attrOfPO(sc, "id") ?? null, kind, [...order, nodeIndex]);
      if (tag === "sec") {
        flush();
        if (["pdf-only-notice", "ref-list"].includes(attrOfPO(sc, "sec-type") ?? "")) continue;
        const sourceHeading = clean(textOfPO(findChildPO(val, "title"))) || heading;
        sections.push(
          ...extractJatsSectionsOrdered(
            val,
            snapshot,
            `${path}/sec[${ordinal}]`,
            [...order, nodeIndex],
            sourceHeading,
            attrOfPO(sc, "id") ?? null,
          ),
        );
      } else if (tag === "p") {
        const embedded = val.some(
          (node) => node != null && typeof node === "object" && ("table-wrap" in node || "fig" in node),
        );
        if (!embedded) {
          const text = clean(textOfPO(val));
          bodyParts.push(text);
          if (!canRecordInlinePO(val)) recorder.flush();
          else record(text, "paragraph");
        } else {
          visitParagraph(val, `${path}/p[${ordinal}]`, [...order, nodeIndex]);
        }
      } else if (tag === "table-wrap") {
        const text = jatsTableToMarkdownPO(val);
        bodyParts.push(text);
        record(text, "table");
      } else if (tag === "disp-formula") {
        const text = clean(textOfPO(val));
        if (text.length > 0) bodyParts.push(text);
        // Complex formula renderings do not yet have an exact source span representation.
        recorder.flush();
      } else if (tag === "fig") {
        const label = clean(textOfPO(findChildPO(val, "label")));
        const captionNode = findChildPO(val, "caption");
        const caption = clean(textOfPO(captionNode));
        const text = [label, caption].filter(Boolean).join(": ");
        if (caption.length > 0) bodyParts.push(text);
        if (caption.length > 0 && captionNode != null && canRecordCaptionPO(captionNode))
          record(text, "figure_caption");
        else recorder.flush();
        const descriptionOrdinals = new Map<string, number>();
        for (const [index, node] of val.entries()) {
          if (node == null || typeof node !== "object") continue;
          const descriptionTag = tagOfPO(node as PONode);
          if (descriptionTag !== "long-desc" && descriptionTag !== "alt-text") continue;
          const children = (node as PONode)[descriptionTag] as unknown[];
          const description = clean(textOfPO(children));
          const count = (descriptionOrdinals.get(descriptionTag) ?? 0) + 1;
          descriptionOrdinals.set(descriptionTag, count);
          if (description.length === 0) continue;
          const text = `${label || "Figure"} (${descriptionTag}): ${description}`;
          bodyParts.push(text);
          if (canRecordInlinePO(children) || canRecordCaptionPO(children))
            recorder.append(
              text,
              `${path}/fig[${ordinal}]/${descriptionTag}[${count}]`,
              attrOfPO(node, "id") ?? null,
              "paragraph",
              [...order, nodeIndex, index],
            );
          else recorder.flush();
        }
      } else if (tag !== "title") {
        recorder.flush();
      }
    }
  };
  const visitParagraph = (nodes: unknown[], path: string, order: number[]) => {
    let start = 0;
    const flushInline = (end: number) => {
      const inline = nodes.slice(start, end),
        text = clean(textOfPO(inline));
      if (text.length > 0) {
        bodyParts.push(text);
        if (canRecordInlinePO(inline))
          recorder.append(text, `${path}/node()[position()>=${start + 1} and position()<=${end}]`, null, "paragraph", [
            ...order,
            start,
          ]);
        else recorder.flush();
      }
    };
    for (const [index, node] of nodes.entries()) {
      if (node == null || typeof node !== "object" || !("table-wrap" in node || "fig" in node)) continue;
      flushInline(index);
      // Count original siblings for stable XML ordinals, but render only this block.
      visit(nodes, path, order, index, index + 1);
      start = index + 1;
    }
    flushInline(nodes.length);
  };
  visit(children, parentPath, parentOrder);
  flush();
  return sections;
}

/** DFS search for a tag in the preserveOrder tree, returns its children array */
function findNestedPO(tree: unknown[], tag: string): unknown[] | null {
  for (const node of tree) {
    if (node == null || typeof node !== "object") continue;
    const obj = node as PONode;
    if (tag in obj) return obj[tag] as unknown[];
    for (const [key, val] of Object.entries(obj)) {
      if (key === ":@" || key === "#text") continue;
      if (Array.isArray(val)) {
        const found = findNestedPO(val, tag);
        if (found != null) return found;
      }
    }
  }
  return null;
}

function extractJatsFigures(body: unknown[], doi: string): Figure[] {
  const figures: Figure[] = [];
  const allFigs: unknown[] = [];
  const visit = (nodes: unknown[]) => {
    for (const node of nodes) {
      if (node == null || typeof node !== "object") continue;
      const tag = tagOfPO(node as PONode);
      if (tag === "fig") allFigs.push(node);
      else if (tag != null && Array.isArray((node as PONode)[tag])) visit((node as PONode)[tag] as unknown[]);
    }
  };
  visit(body);
  const encodedDoi = encodeURIComponent(`10.${doi.split("10.")[1] ?? ""}`);

  for (const [i, fig] of allFigs.entries()) {
    const children = findChildPO([fig], "fig") ?? [];
    const id = attrOfPO(fig, "id") ?? `fig${i + 1}`;

    // The title and every caption paragraph are complementary parts of one figure caption.
    const label = clean(textOfPO(findChildPO(children, "label")));
    const captionBody = clean(textOfPO(findChildPO(children, "caption")));
    const caption = [label, captionBody].filter(Boolean).join(": ") || `Figure ${i + 1}`;

    // Image URL from <graphic xlink:href="...">
    const graphic = children.find((node) => node != null && typeof node === "object" && "graphic" in node);
    const href = attrOfPO(graphic, "xlink:href") ?? "";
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

/** Structural guard, not a claim that every section of the original article is present. */
export function hasArticleBody(content: ExtractedFullText): boolean {
  return content.sections.some(({ heading, text }) => {
    const nonBody =
      /^(?:abstract|graphical abstract|references|bibliography|acknowledg\w*|author information|contributor information|access this article|additional information|rights and permissions|funding|competing interests|conflicts? of interest)$/i;
    return (
      text.trim().length > 0 &&
      !nonBody.test(heading.trim()) &&
      !/find articles by|search for more papers by this author/i.test(text)
    );
  });
}

/** Parse a saved Europe PMC response without HTTP, settings or database access. */
export function parsePmcXml(xml: string, pmcid: string, requirePdfText = false): FullTextResult {
  if (!/^PMC\d+$/.test(pmcid)) return { success: false, error: "Invalid PMCID" };
  const doc = parser.parse(stripDoctype(xml)) as XmlNode;
  const meta = xmlGet(doc, "article", "front", "article-meta");
  if (
    requirePdfText &&
    !asArray(xmlGet(doc, "article", "body").preformat).some(
      (node) => xmlGet(node)["@_preformat-type"] === "pmc-pdf-text",
    )
  ) {
    return { success: false, error: "PMC XML has no PDF-text body; retain existing HTML extraction" };
  }
  const articleIds = findAllNested(meta, "article-id");
  const identity = articleIds.find((n) => xmlGet(n)["@_pub-id-type"] === "pmcid");
  if (clean(textOf(identity)) !== pmcid) return { success: false, error: "PMC article identity mismatch" };
  const doi = clean(textOf(articleIds.find((n) => xmlGet(n)["@_pub-id-type"] === "doi")));
  const parsed = parseSpringerContent(xml, doi);
  const content: ExtractedFullText = {
    ...parsed,
    // Springer image URLs are not valid for PMC; retain captions without inventing asset URLs.
    figures: parsed.figures.map((figure) => ({ ...figure, imgUrl: "" })),
    source: "api",
    sourceUrl: `https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`,
    markdown: sectionsToMarkdown(parsed.sections, parsed.abstract),
  };
  return hasArticleBody(content)
    ? { success: true, content }
    : { success: false, error: "PMC XML has no article body" };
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
    const { title, abstract, sections, figures, references, sourceSnapshot } = parseSpringerContent(xml, doi);

    return {
      success: true,
      content: {
        title,
        abstract,
        sections,
        figures,
        references,
        source: "api",
        sourceUrl: `${endpoint}?q=doi:${doi}`,
        markdown: sectionsToMarkdown(sections, abstract),
        ...(sourceSnapshot != null ? { sourceSnapshot } : {}),
      },
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Reconstruct Markdown from sections for downstream markdownToRegions routing */
function sectionsToMarkdown(sections: Section[], abstract?: string): string {
  const parts: string[] = [];
  if (abstract != null && abstract.length > 0) parts.push(`## Abstract\n\n${abstract}`);
  for (const s of sections) parts.push(`## ${s.heading}\n\n${s.text}`);
  return parts.join("\n\n");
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
