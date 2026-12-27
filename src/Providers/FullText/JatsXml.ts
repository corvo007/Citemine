/** JATS full-text XML (Springer Nature, PMC): sections in reading order, floats, figures, tables and references. */

import { htmlTableToMarkdown } from "@/Lib/Html/HtmlTable";
import type { FullTextResult, ExtractedFullText } from "@/Providers/FullText/Types";
import { splitJatsPdfText } from "@/Providers/FullText/JatsPdfText";
import {
  findAllChildrenPO,
  findChildPO,
  tagOfPO,
  attrOfPO,
  escapeHtml,
  clean,
  textOfPO,
  orderParser,
  stripDoctype,
  parser,
  xmlGet,
  findNestedPO,
  nodesPO,
  textOf,
  asArray,
  findAllNested,
  sectionsToMarkdown,
} from "@/Providers/FullText/PublisherXml";
import type { PONode, Section, Figure, XmlNode } from "@/Providers/FullText/PublisherXml";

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

// ── Springer Nature (JATS standard) ──────────────────────────────

export function parseSpringerContent(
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
const FIGURE_DESCRIPTIONS: ReadonlySet<string> = new Set(["alt-text", "long-desc"]);
const XREF: ReadonlySet<string> = new Set(["xref"]);

/** Block containers in JATS sec/body whose header (label/title/caption/speaker) precedes recursive block children. */
const JATS_BLOCK_CONTAINERS: ReadonlySet<string> = new Set([
  "boxed-text",
  "disp-quote",
  "statement",
  "speech",
  "table-wrap-group",
  "fig-group",
  "disp-formula-group",
  "question-wrap",
  "question-wrap-group",
  "question",
  "answer",
  "answer-set",
  "explanation",
  "option",
  "glossary",
]);

const CONTAINER_HEADER_TAGS: ReadonlySet<string> = new Set(["label", "title", "caption", "speaker"]);

/** Leaf text-bearing JATS elements that may appear directly under sec/body or inside block containers. */
const JATS_LEAF_TEXT_TAGS: ReadonlySet<string> = new Set([
  "attrib",
  "related-article",
  "related-object",
  "address",
  "code",
  "mml:math",
  "tex-math",
]);

function listMarker(listType: string, label: string, index: number): string {
  if (label.length > 0) {
    return /^[•·▪▫◦–—-]$/.test(label) ? "-" : label;
  }
  if (listType === "order") return `${index + 1}.`;
  if (listType === "alpha-lower") return `${String.fromCharCode(97 + (index % 26))}.`;
  if (listType === "alpha-upper") return `${String.fromCharCode(65 + (index % 26))}.`;
  return "-";
}

function jatsListToMarkdownPO(listNode: unknown, listChildren: unknown[], depth = 0): string {
  const listType = attrOfPO(listNode, "list-type") ?? "";
  const indent = "  ".repeat(depth);
  const lines: string[] = [];
  const label = clean(textOfPO(findChildPO(listChildren, "label")));
  const title = clean(textOfPO(findChildPO(listChildren, "title")));
  const header = [label, title].filter(Boolean).join(": ");
  if (header.length > 0) lines.push(`${indent}${header}`);

  let itemIndex = 0;
  for (const child of listChildren) {
    if (child == null || typeof child !== "object") continue;
    const tag = tagOfPO(child as PONode);
    if (tag !== "list-item") continue;
    const itemChildren = (child as PONode)[tag] as unknown[];
    const itemLabel = clean(textOfPO(findChildPO(itemChildren, "label")));
    const nestedLines: string[] = [];
    const textParts: string[] = [];
    for (const part of itemChildren) {
      if (part == null || typeof part !== "object") continue;
      const partTag = tagOfPO(part as PONode);
      if (partTag == null || partTag === "label") continue;
      if (partTag === "list") {
        const nested = jatsListToMarkdownPO(part, (part as PONode)[partTag] as unknown[], depth + 1);
        if (nested.length > 0) nestedLines.push(nested);
      } else if (partTag === "def-list") {
        const nested = jatsDefListToMarkdownPO((part as PONode)[partTag] as unknown[], depth + 1);
        if (nested.length > 0) nestedLines.push(nested);
      } else {
        const text = clean(textOfPO([part]));
        if (text.length > 0) textParts.push(text);
      }
    }
    const marker = listMarker(listType, itemLabel, itemIndex++);
    const itemText = textParts.join(" ").trim();
    if (itemText.length > 0) lines.push(`${indent}${marker} ${itemText}`);
    else if (nestedLines.length > 0) lines.push(`${indent}${marker}`);
    lines.push(...nestedLines);
  }
  return lines.join("\n");
}

function jatsDefListToMarkdownPO(children: unknown[], depth = 0): string {
  const indent = "  ".repeat(depth);
  const lines: string[] = [];
  const label = clean(textOfPO(findChildPO(children, "label")));
  const title = clean(textOfPO(findChildPO(children, "title")));
  const header = [label, title].filter(Boolean).join(": ");
  if (header.length > 0) lines.push(`${indent}${header}`);

  for (const child of children) {
    if (child == null || typeof child !== "object") continue;
    const tag = tagOfPO(child as PONode);
    if (tag === "def-item") {
      const itemChildren = (child as PONode)[tag] as unknown[];
      const term = clean(textOfPO(findChildPO(itemChildren, "term")));
      const defs = findAllChildrenPO(itemChildren, "def")
        .map((def) => clean(textOfPO(def)))
        .filter(Boolean)
        .join("; ");
      const entry = [term, defs].filter(Boolean).join(": ");
      if (entry.length > 0) lines.push(`${indent}- ${entry}`);
    } else if (tag === "def-list") {
      const nested = jatsDefListToMarkdownPO((child as PONode)[tag] as unknown[], depth + 1);
      if (nested.length > 0) lines.push(nested);
    }
  }
  return lines.join("\n");
}

function jatsVerseGroupToTextPO(children: unknown[]): string {
  const lines: string[] = [];
  for (const child of children) {
    if (child == null || typeof child !== "object") continue;
    const tag = tagOfPO(child as PONode);
    if (tag == null) continue;
    const val = (child as PONode)[tag] as unknown[];
    if (tag === "verse-group") {
      const nested = jatsVerseGroupToTextPO(val);
      if (nested.length > 0) lines.push(nested);
    } else {
      const text = clean(textOfPO(val));
      if (text.length > 0) lines.push(text);
    }
  }
  return lines.join("\n");
}

function jatsArrayToMarkdownPO(arrayChildren: unknown[]): string {
  const syntheticWrap = [{ table: arrayChildren }];
  const markdown = jatsTablesHtmlPO(syntheticWrap)
    .map((html) => htmlTableToMarkdown(html))
    .filter(Boolean);
  if (markdown.length > 0) return markdown.join("\n");
  return clean(textOfPO(arrayChildren));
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
  const placeCitedFloats = (nodes: unknown[]) => {
    if (cited == null) return;
    for (const xref of nodesPO(nodes, XREF)) {
      if (!["table", "fig"].includes(attrOfPO(xref, "ref-type") ?? "")) continue;
      for (const id of (attrOfPO(xref, "rid") ?? "").split(/\s+/)) {
        const float = cited.floats.get(id);
        if (float == null || cited.placed.has(id)) continue;
        cited.placed.add(id);
        visit([float]);
      }
    }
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
        placeCitedFloats(val);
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
      } else if (tag === "list") {
        const text = jatsListToMarkdownPO(sc, val);
        if (text.length > 0) bodyParts.push(text);
        placeCitedFloats(val);
      } else if (tag === "def-list") {
        const text = jatsDefListToMarkdownPO(val);
        if (text.length > 0) bodyParts.push(text);
      } else if (JATS_BLOCK_CONTAINERS.has(tag)) {
        const label = clean(textOfPO(findChildPO(val, "label")));
        const title = clean(textOfPO(findChildPO(val, "title")));
        const caption = clean(textOfPO(findChildPO(val, "caption")));
        const speaker = clean(textOfPO(findChildPO(val, "speaker")));
        const header = [label, title, caption, speaker].filter(Boolean).join(": ");
        if (header.length > 0) bodyParts.push(header);
        const inner = val.filter((node) => {
          if (node == null || typeof node !== "object") return false;
          const childTag = tagOfPO(node as PONode);
          return childTag != null && !CONTAINER_HEADER_TAGS.has(childTag);
        });
        visit(inner);
      } else if (tag === "verse-group") {
        const text = jatsVerseGroupToTextPO(val);
        if (text.length > 0) bodyParts.push(text);
      } else if (tag === "array") {
        const text = jatsArrayToMarkdownPO(val);
        if (text.length > 0) bodyParts.push(text);
      } else if (tag === "preformat") {
        // PMC-generated preformat blocks (pmc-pdf-text, pmc-ocr-text) are handled separately at body level.
        if ((attrOfPO(sc, "preformat-type") ?? "").startsWith("pmc-")) continue;
        const text = clean(textOfPO(val));
        if (text.length > 0) bodyParts.push(text);
      } else if (tag === "supplementary-material" || tag === "media" || tag === "chem-struct-wrap") {
        const label = clean(textOfPO(findChildPO(val, "label")));
        const caption = clean(textOfPO(findChildPO(val, "caption")));
        const header = [label, caption].filter(Boolean).join(": ");
        if (header.length > 0) bodyParts.push(header);
        if (tag === "chem-struct-wrap") {
          const chem = clean(textOfPO(findChildPO(val, "chem-struct")));
          if (chem.length > 0 && !header.includes(chem)) bodyParts.push(chem);
        }
      } else if (tag === "graphic") {
        const label = clean(textOfPO(findChildPO(val, "label")));
        const caption = clean(textOfPO(findChildPO(val, "caption")));
        const header = [label, caption].filter(Boolean).join(": ");
        if (header.length > 0) bodyParts.push(header);
      } else if (tag === "alternatives" || tag === "block-alternatives") {
        // Emit only the first representation that yields content to avoid duplicating alternatives.
        const beforeParts = bodyParts.length;
        const beforeSections = sections.length;
        for (const alt of val) {
          visit([alt]);
          if (bodyParts.length > beforeParts || sections.length > beforeSections) break;
        }
      } else if (JATS_LEAF_TEXT_TAGS.has(tag)) {
        const text = clean(textOfPO(val));
        if (text.length > 0) bodyParts.push(text);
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
