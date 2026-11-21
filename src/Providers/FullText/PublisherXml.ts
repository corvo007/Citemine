/** Shared parsing for publisher full-text XML (fast-xml-parser, plain and preserveOrder trees): text, inline markup, tables, sections. */

import { XMLParser } from "fast-xml-parser";
import { decodeHtmlEntities } from "@/Lib/Html/HtmlEntities";
import { tableRowsToMarkdown, type TableCell } from "@/Lib/Html/HtmlTable";
import type { ExtractedFullText } from "@/Providers/FullText/Types";
import { readablePrivateCharacter, readableTex } from "@/Lib/Html/HtmlParser";

export type Section = ExtractedFullText["sections"][number];
export type Figure = ExtractedFullText["figures"][number];

/** Loosely typed XML node from fast-xml-parser. Recursive string-keyed object. */
export type XmlNode = Record<string, unknown>;

/** Safe nested access on parsed XML (returns XmlNode or empty object). */
export function xmlGet(node: unknown, ...keys: string[]): XmlNode {
  let current: unknown = node;
  for (const key of keys) {
    if (current == null || typeof current !== "object") return {};
    current = (current as XmlNode)[key];
  }
  return (current != null && typeof current === "object" ? current : {}) as XmlNode;
}

/** Strip DOCTYPE declarations that fast-xml-parser can't handle (JATS entity refs) */
export function stripDoctype(xml: string): string {
  return xml.replace(/<!DOCTYPE[\s\S]*?]>/, "");
}

/**
 * fast-xml-parser counts every standard entity (&lt; &amp;) toward a 1000-expansion cap meant for
 * DOCTYPE entity bombs; a long article spells more "<" than that and failed to parse. DOCTYPE
 * entities stay bounded by the library's expanded-length limit.
 */
const ENTITIES = { enabled: true, maxTotalExpansions: 1_000_000 };

/** Parser configured to preserve attributes and text content */
export const parser = new XMLParser({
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
export const orderParser = new XMLParser({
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
export function textOf(node: unknown): string {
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
export function clean(text: string): string {
  return decodeHtmlEntities(text).replace(/\s+/g, " ").trim();
}

// ── preserveOrder helpers ────────────────────────────────────────

export type PONode = Record<string, unknown>;

/** Render inline nodes in source order; markup boundaries are not word boundaries. */
export function textOfPO(children: unknown): string {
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
export function findChildPO(children: unknown[], tag: string): unknown[] | null {
  for (const child of children) {
    if (child != null && typeof child === "object" && tag in (child as PONode))
      return (child as PONode)[tag] as unknown[];
  }
  return null;
}

/** Find ALL children with a given tag, return each child's children array */
export function findAllChildrenPO(children: unknown[], tag: string): unknown[][] {
  const results: unknown[][] = [];
  for (const child of children) {
    if (child != null && typeof child === "object" && tag in (child as PONode))
      results.push((child as PONode)[tag] as unknown[]);
  }
  return results;
}

/** Get the tag name of a preserveOrder node (the single key that isn't ":@") */
export function tagOfPO(node: PONode): string | null {
  for (const key of Object.keys(node)) {
    if (key !== ":@") return key;
  }
  return null;
}

/** Get a PO node's attribute value (from the ":@" sibling key) */
export function attrOfPO(nodeWrapper: unknown, attr: string): string | undefined {
  if (nodeWrapper == null || typeof nodeWrapper !== "object") return undefined;
  const attrs = (nodeWrapper as PONode)[":@"] as PONode | undefined;
  return attrs?.[`@_${attr}`] as string | undefined;
}

/** Render CALS entries using colspec positions when supplied; unnamed cells remain positional. */
export function rowsToMarkdown(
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

export const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Nodes with one of these tags anywhere under these nodes, in document order (not looking inside them). */
export function nodesPO(nodes: unknown[], tags: ReadonlySet<string>): unknown[] {
  return nodes.flatMap((node) => {
    if (node == null || typeof node !== "object") return [];
    const tag = tagOfPO(node as PONode);
    if (tag != null && tags.has(tag)) return [node];
    const children = tag == null || tag === "#text" ? undefined : (node as PONode)[tag];
    return Array.isArray(children) ? nodesPO(children as unknown[], tags) : [];
  });
}

/** The tree without the elements whose tag is in `tags`, wherever they sit. */
export function withoutPO(nodes: unknown[], tags: ReadonlySet<string>): unknown[] {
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

/** DFS search for a tag in the preserveOrder tree, returns its children array */
export function findNestedPO(tree: unknown[], tag: string): unknown[] | null {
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

/** Reconstruct Markdown from sections for downstream markdownToRegions routing */
/**
 * A section nested n levels deep is written as an (n + 1)-level heading, so the hierarchy reaches
 * markdownToRegions. A section with no text of its own ("Results" holding only subsections) yields no
 * section entry, so its heading is written just before its first subsection.
 */
export function sectionsToMarkdown(sections: Section[], abstract?: string): string {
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
export function asArray(val: unknown): unknown[] {
  if (val == null) return [];
  return Array.isArray(val) ? val : [val];
}

/** Find a named key anywhere in the parsed tree (first match, DFS) */
export function findNested(obj: unknown, key: string): unknown {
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
export function findAllNested(obj: unknown, key: string): unknown[] {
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
