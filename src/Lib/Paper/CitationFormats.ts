import { decodeHtmlEntities } from "@/Lib/Html/HtmlEntities";
import { splitPersonName } from "@/Lib/Paper/PersonName";
import { UNTITLED_TITLE, type PaperMetadata } from "@/Types/Library";

/**
 * RIS and BibTeX for reference managers (Zotero, EndNote, Mendeley, BibTeX/LaTeX), from the works
 * table's metadata. Names are written "Family, Given": without the comma a reference manager takes
 * the last word as the family name, which reverses PubMed-style names such as "Barth RF".
 */

function pageRange(pages: string | null): { first: string; last: string | null } | null {
  if (pages == null || pages.trim().length === 0) return null;
  const [first, last] = oneLine(pages).split(/\s*[-–—]+\s*/u);
  if (first == null || first.length === 0) return null;
  return { first, last: last != null && last.length > 0 ? last : null };
}

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();
const isConference = (paper: PaperMetadata): boolean => paper.paperType === "conference";
const yearOf = (paper: PaperMetadata): number | null => (paper.year > 0 ? paper.year : null);
const journalOf = (paper: PaperMetadata): string | null =>
  paper.journal.length > 0 ? oneLine(decodeHtmlEntities(paper.journal)) : null;

// Titles from PubMed and Crossref can carry escaped inline HTML ("&lt;i&gt;in vivo&lt;/i&gt;"), and
// PubMed ends them with a period, which reference managers drop on their own imports. A work stored
// without a title has none here: the placeholder the library shows is not its title.
const INLINE_TAG = /<(\/?)(i|em|b|strong|sub|sup|span)\b[^>]*>/giu;
const titleOf = (paper: PaperMetadata): string =>
  paper.title === UNTITLED_TITLE ? "" : oneLine(decodeHtmlEntities(paper.title)).replace(/(?<!\.)\.$/u, "");
const plainTitle = (paper: PaperMetadata): string => titleOf(paper).replace(INLINE_TAG, "");

/** Whether a reference manager can place the record: it has a title, a DOI or a PMID. */
export function isCitable(paper: PaperMetadata): boolean {
  return plainTitle(paper).length > 0 || paper.doi != null || paper.pmid != null;
}

function risType(paper: PaperMetadata): string {
  if (isConference(paper)) return "CPAPER";
  return journalOf(paper) != null || paper.paperType !== "other" ? "JOUR" : "GEN";
}

export function formatRis(papers: readonly PaperMetadata[]): string {
  return papers
    .map((paper) => {
      // A RIS field is one line; RIS has no field Zotero reads a PMID into, so the link carries it.
      const lines: string[] = [];
      const tag = (name: string, value: string | number | null) => {
        if (value != null && String(value).trim().length > 0) lines.push(`${name}  - ${oneLine(String(value))}`);
      };
      tag("TY", risType(paper));
      tag("TI", plainTitle(paper));
      for (const author of paper.authors) {
        const name = splitPersonName(author);
        tag("AU", name.given.length > 0 ? `${name.family}, ${name.given}` : `${name.family},`);
      }
      tag("PY", yearOf(paper));
      // Zotero reads a conference paper's proceedings title from C3; T2 is dropped there.
      tag(isConference(paper) ? "C3" : "T2", journalOf(paper));
      tag("VL", paper.volume);
      tag("IS", paper.issue);
      const pages = pageRange(paper.pages);
      tag("SP", pages?.first ?? null);
      tag("EP", pages?.last ?? null);
      tag("DO", paper.doi);
      tag(
        "UR",
        paper.doi != null
          ? `https://doi.org/${paper.doi}`
          : paper.pmid != null
            ? `https://pubmed.ncbi.nlm.nih.gov/${paper.pmid}/`
            : null,
      );
      tag("AB", paper.abstract);
      lines.push("ER  - ");
      return lines.join("\r\n");
    })
    .join("\r\n\r\n")
    .concat("\r\n");
}

/** Characters TeX reads as commands, written so they print as themselves. */
function escapeTex(text: string): string {
  return text.replace(/[\\{}%&$#_~^<>]/gu, (char) => {
    if (char === "\\") return "\\textbackslash{}";
    // TeX's default font prints a bare < and > as ¡ and ¿.
    if (char === "<") return "\\textless{}";
    if (char === ">") return "\\textgreater{}";
    if (char === "~") return "\\textasciitilde{}";
    if (char === "^") return "\\textasciicircum{}";
    return `\\${char}`;
  });
}

const TEX_COMMAND: Record<string, string> = {
  i: "\\textit{",
  em: "\\textit{",
  b: "\\textbf{",
  strong: "\\textbf{",
  sub: "\\textsubscript{",
  sup: "\\textsuperscript{",
  span: "{",
};

/** A title for TeX: its inline HTML as TeX commands, or plain text when the tags do not pair up. */
function texTitle(paper: PaperMetadata): string {
  const title = titleOf(paper);
  let depth = 0;
  let text = "";
  let last = 0;
  for (const match of title.matchAll(INLINE_TAG)) {
    text += escapeTex(title.slice(last, match.index));
    last = match.index + match[0].length;
    const closing = match[1] === "/";
    depth += closing ? -1 : 1;
    if (depth < 0) return escapeTex(plainTitle(paper));
    text += closing ? "}" : (TEX_COMMAND[(match[2] ?? "").toLowerCase()] ?? "{");
  }
  return depth === 0 ? text + escapeTex(title.slice(last)) : escapeTex(plainTitle(paper));
}

const escapeTexOrNull = (text: string | null): string | null => (text == null ? null : escapeTex(oneLine(text)));

const asciiWord = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9]/gu, "")
    .toLowerCase();

/**
 * "barth2018boron": first author's family name, year, first word of the title of four letters or more;
 * a record with none of them is keyed by its DOI or PMID ("doi101038s41586…").
 */
function citationKey(paper: PaperMetadata): string {
  const first = paper.authors[0];
  const family = first != null ? asciiWord(splitPersonName(first).family) : "";
  const word =
    plainTitle(paper)
      .split(/\s+/u)
      .map(asciiWord)
      .find((part) => part.length >= 4) ?? "";
  const key = `${family}${yearOf(paper) ?? ""}${word}`;
  if (key.length > 0) return key;
  return paper.doi != null ? `doi${asciiWord(paper.doi)}` : `pmid${asciiWord(paper.pmid ?? paper.paperId)}`;
}

function bibtexAuthor(author: string): string {
  const name = splitPersonName(author);
  if (name.given.length === 0) return `{${escapeTex(name.family)}}`;
  return `${escapeTex(name.family)}, ${escapeTex(name.given)}`;
}

export function formatBibtex(papers: readonly PaperMetadata[]): string {
  const used = new Map<string, number>();
  return papers
    .map((paper) => {
      const base = citationKey(paper);
      const seen = used.get(base) ?? 0;
      used.set(base, seen + 1);
      // A second "barth2018boron" becomes "barth2018borona", then "…b".
      const key = seen === 0 ? base : `${base}${String.fromCharCode(96 + Math.min(seen, 26))}`;
      const pages = pageRange(paper.pages);
      const fields: Array<[string, string | number | null]> = [
        ["title", texTitle(paper)],
        ["author", paper.authors.length > 0 ? paper.authors.map(bibtexAuthor).join(" and ") : null],
        [isConference(paper) ? "booktitle" : "journal", escapeTexOrNull(journalOf(paper))],
        ["year", yearOf(paper)],
        ["volume", escapeTexOrNull(paper.volume)],
        ["number", escapeTexOrNull(paper.issue)],
        ["pages", pages == null ? null : pages.last == null ? pages.first : `${pages.first}--${pages.last}`],
        ["doi", paper.doi],
        ["pmid", paper.pmid ?? null],
        ["abstract", escapeTexOrNull(paper.abstract)],
      ];
      const body = fields
        .filter((field): field is [string, string | number] => field[1] != null && String(field[1]).length > 0)
        .map(([name, value]) => `  ${name} = {${value}}`)
        .join(",\n");
      return `@${isConference(paper) ? "inproceedings" : "article"}{${key},\n${body}\n}`;
    })
    .join("\n\n")
    .concat("\n");
}
