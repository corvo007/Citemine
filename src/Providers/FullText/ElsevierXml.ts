/** Elsevier full-text XML (ce: namespace): sections in reading order, floats, figures and tables. */

import type { ExtractedFullText } from "@/Providers/FullText/Types";
import {
  tagOfPO,
  clean,
  textOfPO,
  findChildPO,
  findAllChildrenPO,
  rowsToMarkdown,
  parser,
  xmlGet,
  textOf,
  orderParser,
  findNestedPO,
  findNested,
  withoutPO,
  attrOfPO,
  asArray,
  nodesPO,
  sectionsToMarkdown,
} from "@/Providers/FullText/PublisherXml";
import type { PONode, Section, Figure, XmlNode } from "@/Providers/FullText/PublisherXml";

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
const FLOAT_ANCHOR: ReadonlySet<string> = new Set(["ce:float-anchor"]);
const DISPLAYED_FLOATS: ReadonlySet<string> = new Set(["ce:table", "ce:figure"]);
const E_COMPONENT: ReadonlySet<string> = new Set(["ce:e-component"]);
const ELSEVIER_FIGURE: ReadonlySet<string> = new Set(["ce:figure"]);
