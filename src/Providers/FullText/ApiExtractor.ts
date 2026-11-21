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
import { decodeHtmlEntities } from "@/Lib/Html/HtmlEntities";
import { htmlTableToMarkdown, tableRowsToMarkdown, type TableCell } from "@/Lib/Html/HtmlTable";
import { http } from "@/Lib/HttpClient";
import type { FullTextResult, ApiExtractionInput, ExtractedFullText } from "./Types";
import { splitJatsPdfText } from "./JatsPdfText";
import { readablePrivateCharacter, readableTex } from "@/Lib/Html/HtmlParser";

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

/** Clean extracted text: collapse whitespace + decode XML/HTML entities */
function clean(text: string): string {
  return decodeHtmlEntities(text).replace(/\s+/g, " ").trim();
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
    // One image in several formats (a graphical abstract) has no text form, like a lone graphic.
    const imageOnly = children.every(
      (child: unknown) =>
        child == null ||
        typeof child !== "object" ||
        ("#text" in child && String(child["#text"]).trim() === "") ||
        ["graphic", "inline-graphic", "media"].includes(tagOfPO(child as PONode) ?? ""),
    );
    return imageOnly ? "" : "[unresolved formula]";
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
    // ce:source: where the table's data come from ("Source. National Survey of …").
    return tag === "ce:table-footnote" || tag === "ce:legend" || tag === "ce:source"
      ? [clean(textOfPO((node as PONode)[tag]))]
      : [];
  });
  const prefix = [label, caption].flatMap((n) => (n ? [clean(textOfPO(n))] : [])).filter(Boolean);
  // A table in several tgroups: each further part follows under "Table N (continued)", as in JATS.
  const continued = label != null && clean(textOfPO(label)).length > 0 ? `${clean(textOfPO(label))} (continued)` : "";
  const parts = tables.flatMap((table, i) => (i === 0 ? [prefix.join(": "), table] : [continued, table]));
  return [...parts, ...footnotes].filter(Boolean).join("\n\n");
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * A JATS table-wrap's tables as HTML, one per <table> (a wrap may hold several parts): row/column spans
 * kept, cell text flattened. PLOS puts the table in <alternatives>, next to its image.
 */
function jatsTablesHtmlPO(wrapChildren: unknown[]): string[] {
  const tables = [
    ...findAllChildrenPO(wrapChildren, "table"),
    ...findAllChildrenPO(findChildPO(wrapChildren, "alternatives") ?? [], "table"),
  ];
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
            return value == null ? [] : [`${name}="${escapeHtml(String(value))}"`];
          })
          .join(" ");
        return `<${tag} ${attrs}>${escapeHtml(clean(textOfPO(children)))}</${tag}>`;
      })
      .join("");
  return tables.map((table) => `<table>${renderRows(table)}</table>`);
}

/**
 * Convert JATS spans before flattening cells, including direct tr and multiple tbody groups. Each
 * further <table> of the wrap follows as its own table under "Table N (continued)".
 */
export function jatsTableToMarkdownPO(wrapChildren: unknown[]): string {
  const markdown = jatsTablesHtmlPO(wrapChildren)
    .map((html) => htmlTableToMarkdown(html))
    .filter(Boolean);
  if (markdown.length === 0) return clean(textOfPO(wrapChildren));
  const label = clean(textOfPO(findChildPO(wrapChildren, "label") ?? []));
  const caption = clean(textOfPO(findChildPO(wrapChildren, "caption") ?? []));
  const footnote = findChildPO(wrapChildren, "table-wrap-foot");
  const continued = label.length > 0 ? `${label} (continued)` : "";
  const parts = markdown.flatMap((table, i) => [
    i === 0 ? [label, caption].filter(Boolean).join(": ") : continued,
    table,
  ]);
  return [...parts, footnote ? clean(textOfPO(footnote)) : ""].filter(Boolean).join("\n");
}

/** Each JATS table that carries a DOI, as an HTML table followed by its notes, keyed by that DOI. */
export function jatsTablesByDoi(xml: string): Map<string, string> {
  const tables = new Map<string, string>();
  const visit = (nodes: unknown[]): void => {
    for (const node of nodes) {
      if (node == null || typeof node !== "object") continue;
      const tag = tagOfPO(node as PONode);
      const children = tag == null ? undefined : (node as PONode)[tag];
      if (!Array.isArray(children)) continue;
      if (tag !== "table-wrap") {
        visit(children);
        continue;
      }
      const id = children.find((c) => c != null && typeof c === "object" && "object-id" in c);
      const doi = attrOfPO(id, "pub-id-type") === "doi" ? clean(textOfPO((id as PONode)["object-id"])) : "";
      const html = jatsTablesHtmlPO(children).join("");
      if (doi.length === 0 || html.length === 0) continue;
      const foot = findChildPO(children, "table-wrap-foot");
      const notes = foot == null ? "" : clean(textOfPO(foot));
      tables.set(doi, notes.length > 0 ? `${html}<p>${escapeHtml(notes)}</p>` : html);
    }
  };
  visit(orderParser.parse(stripDoctype(xml)) as unknown[]);
  return tables;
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
  figureCaptions: string[];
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

  // Tables and figures in Elsevier are in ce:floats, apart from ce:sections; a ce:float-anchor in a
  // paragraph marks where each belongs, and the section text takes it right after that paragraph.
  // Figure images are not extracted; each figure's label and caption are kept as text so they are indexed.
  const orderedDoc = orderParser.parse(xml) as unknown[];
  const floats = elsevierFloatsPO(findNestedPO(orderedDoc, "ce:floats") ?? []);
  const placed = new Set<string>();
  // Sections: use order-aware parser for correct para/table interleaving
  const orderedSectionsContainer = findNestedPO(orderedDoc, "ce:sections");
  const sections =
    orderedSectionsContainer != null
      ? extractElsevierSectionsOrdered(orderedSectionsContainer, floats, placed, "Body")
      : extractElsevierSections(
          xmlGet(originalText, "xocs:doc", "xocs:serial-item", "ja:article", "ja:body", "ce:sections") ??
            findNested(originalText, "ce:sections"),
        );
  // Appendices are article content too (a glossary, extra tables), as JATS app-group is; their
  // supplementary-file entries (ce:e-component) are not, as JATS supplementary-material is not.
  const orderedAppendices = findNestedPO(orderedDoc, "ce:appendices");
  if (orderedAppendices != null) {
    sections.push(
      ...extractElsevierSectionsOrdered(withoutPO(orderedAppendices, E_COMPONENT), floats, placed, "Appendix"),
    );
  }
  // Floats that no kept paragraph anchors go after the sections.
  const unplaced = [...floats].filter(([id, float]) => !placed.has(id) && float.text.length > 0).map(([, f]) => f);
  const floatTables = unplaced.filter((float) => float.kind === "table").map((float) => float.text);
  const figureCaptions = unplaced.filter((float) => float.kind === "figure").map((float) => float.text);

  const figures = elsevierFiguresPO(orderedDoc, pii);
  return { title, abstract, sections, figures, floatTables, figureCaptions };
}

type ElsevierFloat = { kind: "table" | "figure"; text: string };

/** ce:floats tables (Markdown) and figures ("label: caption", with alt text that says more), by id. */
function elsevierFloatsPO(container: unknown[]): Map<string, ElsevierFloat> {
  const floats = new Map<string, ElsevierFloat>();
  for (const [index, child] of container.entries()) {
    if (child == null || typeof child !== "object") continue;
    const id = attrOfPO(child, "id") ?? `float-${index}`;
    if ("ce:table" in (child as PONode)) {
      floats.set(id, { kind: "table", text: elsevierTableToMarkdownPO((child as PONode)["ce:table"] as unknown[]) });
    } else if ("ce:figure" in (child as PONode)) {
      const figure = (child as PONode)["ce:figure"] as unknown[];
      const label = clean(textOfPO(findChildPO(figure, "ce:label")));
      const caption = clean(textOfPO(findChildPO(figure, "ce:caption")));
      const alt = clean(textOfPO(findChildPO(figure, "ce:alt-text")));
      const described = alt.length > 0 && alt !== label && !caption.includes(alt);
      const text = [
        [label, caption].filter(Boolean).join(": "),
        described ? `${label || "Figure"} (alt-text): ${alt}` : "",
      ];
      floats.set(id, { kind: "figure", text: caption.length > 0 ? text.filter(Boolean).join("\n\n") : "" });
    }
  }
  return floats;
}

function extractElsevierSections(container: unknown, parents: string[] = []): Section[] {
  if (container == null) return [];
  const sections: Section[] = [];
  const secArray = asArray((container as Record<string, unknown>)["ce:section"]);

  for (const sec of secArray) {
    if (sec == null || typeof sec !== "object") continue;
    const obj = sec as Record<string, unknown>;
    const heading = clean(textOf(obj["ce:section-title"]));
    if (heading.length < 2 || heading.length > 200) continue;
    const path = [...parents, heading];

    const paras = asArray(obj["ce:para"]);
    const text = paras.map((p) => clean(textOf(p))).join("\n\n");
    if (text.length > 50) sections.push({ heading, text, path });

    // Recurse into nested ce:section (subsections)
    const nested = extractElsevierSections(obj, path);
    sections.push(...nested);
  }
  return sections;
}

/** A paragraph's text, then each float it anchors that no other kept paragraph has taken. */
function elsevierParagraphParts(
  para: unknown[],
  floats: ReadonlyMap<string, ElsevierFloat>,
  placed: ReadonlySet<string>,
  anchored: string[],
): string[] {
  // Tables and figures displayed inside the paragraph (appendices) follow its text, as floats do.
  const displayedNodes = nodesPO(para, DISPLAYED_FLOATS);
  const displayed = [...elsevierFloatsPO(displayedNodes).values()].map((float) => float.text).filter(Boolean);
  const parts = [clean(textOfPO(displayedNodes.length > 0 ? withoutPO(para, DISPLAYED_FLOATS) : para)), ...displayed];
  for (const anchor of nodesPO(para, FLOAT_ANCHOR)) {
    for (const id of (attrOfPO(anchor, "refid") ?? "").split(/\s+/)) {
      const float = floats.get(id);
      if (float == null || float.text.length === 0 || placed.has(id) || anchored.includes(id)) continue;
      anchored.push(id);
      parts.push(float.text);
    }
  }
  return parts;
}

/**
 * Extract sections from preserveOrder tree — preserves para/table interleaving. Paragraphs directly in
 * ce:sections (an untitled introduction, a Lancet "Research in context" panel) go under `loose`, as
 * JATS body paragraphs go under "Body"; only the top-level call passes it.
 */
function extractElsevierSectionsOrdered(
  children: unknown[],
  floats: ReadonlyMap<string, ElsevierFloat>,
  placed: Set<string>,
  loose?: string,
  /** Titles of the enclosing sections. */
  parents: string[] = [],
): Section[] {
  const sections: Section[] = [];
  const looseParts: string[] = [];
  const looseAnchored: string[] = [];
  const flushLoose = () => {
    const text = looseParts.splice(0).join("\n\n");
    if (loose != null && text.length > 50) {
      sections.push({ heading: loose, text, path: parents });
      for (const id of looseAnchored) placed.add(id);
    }
    looseAnchored.splice(0);
  };
  for (const child of children) {
    if (child == null || typeof child !== "object") continue;
    const obj = child as PONode;
    if (loose != null && "ce:para" in obj) {
      looseParts.push(...elsevierParagraphParts(obj["ce:para"] as unknown[], floats, placed, looseAnchored));
      continue;
    }
    if (!("ce:section" in obj)) continue;
    flushLoose();
    const secChildren = obj["ce:section"] as unknown[];

    let heading = "";
    let label = "";
    const bodyParts: string[] = [];
    const anchored: string[] = [];
    for (const sc of secChildren) {
      if (sc == null || typeof sc !== "object") continue;
      const tag = tagOfPO(sc as PONode);
      const val = (sc as PONode)[tag!] as unknown[]; // eslint-disable-line @typescript-eslint/no-non-null-assertion
      if (tag === "ce:section-title") heading = clean(textOfPO(val));
      else if (tag === "ce:label") label = clean(textOfPO(val));
      else if (tag === "ce:table") bodyParts.push(elsevierTableToMarkdownPO(val));
      else if (tag === "ce:para") bodyParts.push(...elsevierParagraphParts(val, floats, placed, anchored));
    }
    // An untitled section ("Appendix" with only a label) keeps its text under the label, or the
    // level's heading when the label is only a number.
    if (heading.length < 2) heading = label.length >= 2 ? label : (loose ?? heading);
    const titled = heading.length >= 2 && heading.length <= 200;
    const path = titled ? [...parents, heading] : parents;

    if (titled) {
      const text = bodyParts.join("\n\n");
      if (text.length > 50) {
        sections.push({ heading, text, path });
        for (const id of anchored) placed.add(id);
      }
    }
    sections.push(...extractElsevierSectionsOrdered(secChildren, floats, placed, undefined, path));
  }
  flushLoose();
  return sections;
}

/** Every ce:figure in document order, its caption read in source order. */
function elsevierFiguresPO(tree: unknown[], pii: string): Figure[] {
  return nodesPO(tree, ELSEVIER_FIGURE).map((node, i) => {
    const figure = (node as PONode)["ce:figure"] as unknown[];
    const caption = clean(textOfPO(findChildPO(figure, "ce:caption"))) || `Figure ${i + 1}`;
    const link = figure.find((part) => part != null && typeof part === "object" && "ce:link" in part);
    const locator = attrOfPO(link, "locator") ?? `gr${i + 1}`;
    const imgUrl = pii ? `https://ars.els-cdn.com/content/image/${pii}-${locator}_lrg.jpg` : "";
    return { id: attrOfPO(node, "id") ?? `fig${i + 1}`, caption, imgUrl, downloaded: false };
  });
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
    return { success: true, content: parseElsevierXml(await response.text(), url) };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Parse an Elsevier full-text retrieval response without HTTP, settings or database access. */
export function parseElsevierXml(xml: string, sourceUrl: string): ExtractedFullText {
  const { title, abstract, sections, figures, floatTables, figureCaptions } = parseElsevierContent(xml);

  let markdown = sectionsToMarkdown(sections, abstract);
  // Without a heading of their own, tables left over here would be filed under the last section.
  if (floatTables.length > 0) markdown += "\n\n## Tables";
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
  if (figureCaptions.length > 0) markdown += `\n\n## Figures\n\n${figureCaptions.join("\n\n")}`;

  return {
    title,
    abstract,
    sections,
    figures,
    references: [], // Elsevier full-text XML references are not extracted; Springer fills this field
    source: "api",
    sourceUrl,
    markdown,
  };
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
  // Publishers may place every figure and table in <floats-group>, a sibling of <body>. The first
  // paragraph that cites one takes it right after itself, so it is read in its section; the rest are
  // read as a "Figures and tables" section. Captions, table cells and table notes are indexed; images
  // are not extracted.
  const floatNodes = nodesPO(findNestedPO(orderedDoc, "floats-group") ?? [], JATS_FLOATS);
  const cited: CitedFloats = { floats: new Map(), placed: new Set() };
  for (const node of floatNodes) {
    const id = attrOfPO(node, "id");
    if (id != null) cited.floats.set(id, node);
  }
  const sections =
    orderedBody != null ? extractJatsSectionsOrdered(orderedBody, "Body", cited) : extractJatsSections(body);
  // PMC may supply the entire PDF text instead of JATS sec/p nodes.
  // Only accept this explicit body node; never fall back to front/back text.
  let pdfTextIndex = 0;
  for (const node of orderedBody ?? []) {
    if (attrOfPO(node, "preformat-type") !== "pmc-pdf-text") continue;
    const children = findChildPO([node], "preformat");
    if (children == null) continue;
    sections.push(...splitJatsPdfText(textOfPO(children), textOf(meta.fpage), textOf(meta.lpage), ++pdfTextIndex));
  }
  const uncited = floatNodes.filter((node) => !cited.placed.has(attrOfPO(node, "id") ?? ""));
  if (uncited.length > 0) sections.push(...extractJatsSectionsOrdered(uncited, "Figures and tables"));
  // Back matter holds article content too: appendices, and on some deposits (MDPI) a section with every
  // figure and table. Appendices are read whole; other back sections give only their figures and
  // tables, since their text is declarations, notes and references.
  const orderedBack = findNestedPO(orderedDoc, "back");
  if (orderedBack != null) {
    for (const app of findAllChildrenPO(findChildPO(orderedBack, "app-group") ?? [], "app")) {
      const appTitle = clean(textOfPO(findChildPO(app, "title"))) || "Appendix";
      sections.push(...extractJatsSectionsOrdered(app, appTitle, undefined, [appTitle]));
    }
    const backFloats = nodesPO(
      orderedBack.filter((node) => tagOfPO(node as PONode) !== "app-group"),
      JATS_FLOATS,
    );
    if (backFloats.length > 0) sections.push(...extractJatsSectionsOrdered(backFloats, "Figures and tables"));
  }

  const figures = extractJatsFigures(orderedBody ?? [], doi);
  const references = extractJatsReferences(back);

  return { title, abstract, sections, figures, references };
}

const JATS_FLOATS: ReadonlySet<string> = new Set(["fig", "table-wrap"]);
const FLOAT_ANCHOR: ReadonlySet<string> = new Set(["ce:float-anchor"]);
const DISPLAYED_FLOATS: ReadonlySet<string> = new Set(["ce:table", "ce:figure"]);
const E_COMPONENT: ReadonlySet<string> = new Set(["ce:e-component"]);
const ELSEVIER_FIGURE: ReadonlySet<string> = new Set(["ce:figure"]);
const FIGURE_DESCRIPTIONS: ReadonlySet<string> = new Set(["alt-text", "long-desc"]);
const XREF: ReadonlySet<string> = new Set(["xref"]);

/** Nodes with one of these tags anywhere under these nodes, in document order (not looking inside them). */
function nodesPO(nodes: unknown[], tags: ReadonlySet<string>): unknown[] {
  return nodes.flatMap((node) => {
    if (node == null || typeof node !== "object") return [];
    const tag = tagOfPO(node as PONode);
    if (tag != null && tags.has(tag)) return [node];
    const children = tag == null || tag === "#text" ? undefined : (node as PONode)[tag];
    return Array.isArray(children) ? nodesPO(children as unknown[], tags) : [];
  });
}

/** The tree without the elements whose tag is in `tags`, wherever they sit. */
function withoutPO(nodes: unknown[], tags: ReadonlySet<string>): unknown[] {
  return nodes.flatMap((node) => {
    if (node == null || typeof node !== "object") return [node];
    const tag = tagOfPO(node as PONode);
    if (tag != null && tags.has(tag)) return [];
    const children = tag == null || tag === "#text" ? undefined : (node as PONode)[tag];
    return Array.isArray(children) && tag != null
      ? [{ ...(node as PONode), [tag]: withoutPO(children, tags) }]
      : [node];
  });
}

function extractJatsSections(body: unknown, parents: string[] = []): Section[] {
  if (body == null || typeof body !== "object") return [];
  const sections: Section[] = [];
  const secArray = asArray((body as Record<string, unknown>).sec);

  for (const sec of secArray) {
    if (sec == null || typeof sec !== "object") continue;
    const obj = sec as Record<string, unknown>;
    const heading = clean(textOf(obj.title));
    if (heading.length < 2 || heading.length > 200) continue;
    const path = [...parents, heading];

    const paras = asArray(obj.p);
    const text = paras.map((p) => clean(textOf(p))).join("\n\n");
    if (text.length > 50) sections.push({ heading, text, path });

    // Recurse into nested <sec>
    const nested = extractJatsSections(obj, path);
    sections.push(...nested);
  }
  return sections;
}

/** Extract sections from preserveOrder tree — preserves para/table-wrap interleaving */
/** Figures and tables kept apart from the text (floats-group) by id, and those already placed. */
type CitedFloats = { floats: Map<string, unknown>; placed: Set<string> };

/** `path`: titles of the enclosing sections, this one's last (empty above the first titled section). */
function extractJatsSectionsOrdered(
  children: unknown[],
  heading = "Body",
  cited?: CitedFloats,
  path: string[] = [],
): Section[] {
  const sections: Section[] = [];
  const bodyParts: string[] = [];
  const flush = () => {
    const text = bodyParts.splice(0).join("\n\n");
    if (text.length > 0) sections.push({ heading, text, path });
  };
  const visit = (nodes: unknown[], from = 0, to = nodes.length) => {
    for (const [nodeIndex, sc] of nodes.entries()) {
      if (nodeIndex < from || nodeIndex >= to) continue;
      if (sc == null || typeof sc !== "object") continue;
      const tag = tagOfPO(sc as PONode);
      if (tag == null || tag === "#text") continue;
      const val = (sc as PONode)[tag] as unknown[];
      if (tag === "sec") {
        flush();
        if (["pdf-only-notice", "ref-list"].includes(attrOfPO(sc, "sec-type") ?? "")) continue;
        const title = clean(textOfPO(findChildPO(val, "title")));
        // An untitled section continues the one it sits in, at the same level.
        const sourceHeading = title || heading;
        sections.push(...extractJatsSectionsOrdered(val, sourceHeading, cited, title ? [...path, title] : path));
      } else if (tag === "p") {
        const embedded = val.some(
          (node) => node != null && typeof node === "object" && ("table-wrap" in node || "fig" in node),
        );
        if (!embedded) bodyParts.push(clean(textOfPO(val)));
        else visitParagraph(val);
        if (cited != null) {
          for (const xref of nodesPO(val, XREF)) {
            if (!["table", "fig"].includes(attrOfPO(xref, "ref-type") ?? "")) continue;
            for (const id of (attrOfPO(xref, "rid") ?? "").split(/\s+/)) {
              const float = cited.floats.get(id);
              if (float == null || cited.placed.has(id)) continue;
              cited.placed.add(id);
              visit([float]);
            }
          }
        }
      } else if (tag === "table-wrap") {
        bodyParts.push(jatsTableToMarkdownPO(val));
      } else if (tag === "disp-formula") {
        const text = clean(textOfPO(val));
        if (text.length > 0) bodyParts.push(text);
      } else if (tag === "fig") {
        const label = clean(textOfPO(findChildPO(val, "label")));
        const caption = clean(textOfPO(findChildPO(val, "caption")));
        if (caption.length > 0) bodyParts.push([label, caption].filter(Boolean).join(": "));
        // Descriptions may sit on the figure or on its graphic (also inside <alternatives>); one that
        // only repeats the label or the caption adds nothing.
        const seen = new Set<string>();
        for (const node of nodesPO(val, FIGURE_DESCRIPTIONS)) {
          const descriptionTag = tagOfPO(node as PONode) ?? "alt-text";
          const description = clean(textOfPO((node as PONode)[descriptionTag] as unknown[]));
          if (description.length === 0 || description === label || caption.includes(description)) continue;
          if (seen.has(description)) continue; // the same text on the figure and its graphic
          seen.add(description);
          bodyParts.push(`${label || "Figure"} (${descriptionTag}): ${description}`);
        }
      }
    }
  };
  const visitParagraph = (nodes: unknown[]) => {
    let start = 0;
    const flushInline = (end: number) => {
      const text = clean(textOfPO(nodes.slice(start, end)));
      if (text.length > 0) bodyParts.push(text);
    };
    for (const [index, node] of nodes.entries()) {
      if (node == null || typeof node !== "object" || !("table-wrap" in node || "fig" in node)) continue;
      flushInline(index);
      visit(nodes, index, index + 1);
      start = index + 1;
    }
    flushInline(nodes.length);
  };
  visit(children);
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
    const { title, abstract, sections, figures, references } = parseSpringerContent(xml, doi);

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
      },
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Reconstruct Markdown from sections for downstream markdownToRegions routing */
/**
 * A section nested n levels deep is written as an (n + 1)-level heading, so the hierarchy reaches
 * markdownToRegions. A section with no text of its own ("Results" holding only subsections) yields no
 * section entry, so its heading is written just before its first subsection.
 */
function sectionsToMarkdown(sections: Section[], abstract?: string): string {
  const parts: string[] = [];
  const hashes = (depth: number): string => "#".repeat(Math.min(6, 1 + Math.max(1, depth)));
  if (abstract != null && abstract.length > 0) parts.push(`## Abstract\n\n${abstract}`);
  let written: string[] = [];
  for (const s of sections) {
    const path = s.path ?? [];
    let shared = 0;
    while (shared < path.length - 1 && written[shared] === path[shared]) shared++;
    for (let i = shared; i < path.length - 1; i++) parts.push(`${hashes(i + 1)} ${path[i]}`);
    parts.push(`${hashes(path.length)} ${s.heading}\n\n${s.text}`);
    written = path;
  }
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
