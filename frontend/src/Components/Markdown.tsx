import { Children, cloneElement, isValidElement, memo, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import type { Root } from "hast";
import { splitAnswerCitations } from "@/Features/Search/Citations";
import { captionParagraphs } from "@/Lib/Captions";
import { paperChipLabel } from "@/Lib/PaperLabel";
import { isCitedRecord, type CitedEvidence } from "@/Lib/References";
import { headingSlug } from "@/Lib/Outline";
import { asRecord } from "@/Lib/Records";
import { remarkTextHighlights, type TextHighlight } from "@/Lib/MarkdownHighlights";
import { CANONICAL_CITATION_ID_SOURCE } from "../../../src/Lib/Report/CitationRepair";
import { cn } from "./Ui";
import { MermaidFigure } from "./MermaidFigure";
import { ImagePreview } from "./ImagePreview";
import { ReferenceEntry } from "./ReferenceEntry";
import { CitationChip, type CitationPreviewData } from "./CitationChip";
import { renderCalloutBox } from "./CalloutBox";

/** The source of a ```mermaid fence, when a <pre> wraps exactly that; otherwise null. */
function mermaidSource(children: ReactNode): string | null {
  const only = Children.toArray(children);
  const child = only.length === 1 ? only[0] : null;
  if (!isValidElement<{ className?: string; children?: ReactNode }>(child)) return null;
  if (!/\blanguage-mermaid\b/u.test(child.props.className ?? "")) return null;
  const text = Children.toArray(child.props.children)
    .map((part) => (typeof part === "string" || typeof part === "number" ? String(part) : ""))
    .join("");
  return text.length > 0 ? text : null;
}

/** Passages ([ctx-…]) and the records follow-ups cite ([nct-…], [fda-…], [db-…]), by id and by number. */
export interface CitationContext {
  evidenceById?: Map<string, CitedEvidence>;
  /** Resolves the model's short [E<n>] tags (n = evidence rank) before the backend remaps them. */
  evidenceByRank?: Map<number, CitedEvidence>;
  onHighlight?: (contextId: string | null) => void;
  onOpen?: (item: CitedEvidence) => void;
}

/** A chip's accessible name: a paper's "Molica 2025", a record's id. */
function citedName(item: CitedEvidence): string {
  if (isCitedRecord(item)) return item.reference.label;
  return paperChipLabel(item.docAuthors, item.docYear, "");
}

/** A numbered reference of a DR report, as the chip for `[n]` names it in its hover card. */
export interface ReportReference {
  refNum: number;
  /** "Kawabata 2010", an NCT id, a drug name: the source's name. */
  label: string;
  title: string;
}

/** What the numbered chips and the reference entries know about the report's sources. */
export interface ReportReferences {
  byNumber: Map<number, ReportReference>;
  /** Opens the source (cited passage, metadata, links) beside the report. */
  onOpen: (refNum: number) => void;
}

/**
 * Sources a DR run's notes name by id (a passage, a record, a paper). The report's number shows when
 * the report cites the source; otherwise the source's name, on a dashed chip.
 */
export interface NoteSources {
  resolve: (id: string) => { refNum: number | null; label: string; title: string } | undefined;
  onOpen: (id: string) => void;
}

const CHIP =
  "mx-0.5 inline-flex max-w-[14rem] -translate-y-px items-center truncate rounded border px-1 py-0 align-baseline font-sans text-[11px] font-medium leading-4 no-underline transition-colors";

function chipClass(known: boolean): string {
  return cn(
    CHIP,
    known
      ? "border-accent/20 bg-accent-soft text-accent-ink hover:border-accent/50"
      : "border-line bg-surface-2 text-faint",
  );
}

const UNCITED_CHIP_CLASS = cn(
  CHIP,
  "border-dashed border-line-strong text-muted hover:border-accent/50 hover:text-ink",
);

/** A bracketed id ("[ctx-…]", "[online-…]") or a bare canonical one; only ids the run knows become chips. */
const NOTE_SOURCE_TOKEN = new RegExp(`\\[([^\\[\\]\\s]+)\\]|(${CANONICAL_CITATION_ID_SOURCE})`, "gu");

function renderNoteSources(text: string, sources: NoteSources): ReactNode {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(NOTE_SOURCE_TOKEN)) {
    const id = match[1] ?? match[2] ?? "";
    const source = sources.resolve(id);
    if (source == null) continue;
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    parts.push(
      <button
        key={`${id}-${match.index}`}
        type="button"
        onClick={() => sources.onOpen(id)}
        className={source.refNum != null ? chipClass(true) : UNCITED_CHIP_CLASS}
        title={source.title}
        aria-label={source.refNum != null ? `${source.refNum} ${source.label}` : source.label}
      >
        {source.refNum != null ? <CitationNumber value={source.refNum} /> : source.label}
      </button>,
    );
    cursor = match.index + match[0].length;
  }
  if (parts.length === 0) return text;
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

const NUMBERED_CITATION = /\[(\d+)\]/gu;
const REFERENCE_ENTRY = /^\[(\d+)\]\s/u;

/**
 * Split a text run on numbered [n] citations and render each listed one as a chip showing the bare
 * number (the reference list is numbered); the source's name is in the hover card and a click opens
 * the source beside the report.
 */
function renderNumberedCitations(text: string, references: ReportReferences): ReactNode {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(NUMBERED_CITATION)) {
    const refNum = Number(match[1]);
    const item = references.byNumber.get(refNum);
    if (item == null) continue;
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    const detail = asRecord(item);
    const preview: CitationPreviewData = {
      refNum,
      name: item.label,
      title: item.title,
      journal: typeof detail.journal === "string" ? detail.journal : null,
      year: typeof detail.year === "number" ? detail.year : null,
      quartile: typeof detail.quartile === "string" ? detail.quartile : null,
      snippet:
        typeof detail.content === "string" && detail.content.trim().length > 0 ? detail.content.slice(0, 160) : null,
    };
    parts.push(
      <CitationChip
        key={`${refNum}-${match.index}`}
        label={String(refNum)}
        className={chipClass(true)}
        ariaLabel={`${refNum} ${item.label}`}
        preview={preview}
        onOpen={() => references.onOpen(refNum)}
      />,
    );
    cursor = match.index + match[0].length;
  }
  if (parts.length === 0) return text;
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

/**
 * Reference-list entries in a paragraph ("[12] Author…"), or null for any other paragraph. Reports
 * assembled before 2026-10-25 joined entries with single newlines, so one paragraph may hold them
 * all; Markdown keeps those newlines inside text runs, and the entries are split back apart there.
 */
function referenceEntries(children: ReactNode): Array<{ refNum: number; nodes: ReactNode[] }> | null {
  const nodes = Children.toArray(children);
  const first = nodes[0];
  if (typeof first !== "string" || !REFERENCE_ENTRY.test(first)) return null;
  const entries: Array<{ refNum: number; nodes: ReactNode[] }> = [];
  for (const node of nodes) {
    if (typeof node !== "string") {
      entries[entries.length - 1]?.nodes.push(node);
      continue;
    }
    node.split(/\n(?=\[\d+\]\s)/u).forEach((piece, index) => {
      const match = REFERENCE_ENTRY.exec(piece);
      if (match != null && (index > 0 || entries.length === 0))
        entries.push({ refNum: Number(match[1]), nodes: [piece] });
      else entries[entries.length - 1]?.nodes.push(piece);
    });
  }
  return entries;
}

/** Split a text run on [ctx-…]/[meta-…]/record markers and render each marker as a citation chip. */
function renderCitations(text: string, ctx: CitationContext, reportRefs?: ReportReferences): ReactNode {
  const parts = splitAnswerCitations(text);
  if (parts.length === 1 && parts[0]?.type === "text") return text;
  return parts.map((part, index) => {
    if (part.type === "text") return part.text;
    const item = part.rank != null ? ctx.evidenceByRank?.get(part.rank) : ctx.evidenceById?.get(part.contextId);
    const reportRef = item == null && part.rank != null ? reportRefs?.byNumber.get(part.rank) : undefined;
    // The chip shows the evidence number, as the DR report cites by number; the source's name is
    // in the hover card and the accessible name.
    const name = item != null ? citedName(item) : reportRef != null ? reportRef.label : "";
    const label = item != null ? String(item.rank) : reportRef != null ? String(reportRef.refNum) : "?";
    const found = item != null || reportRef != null;

    let preview: CitationPreviewData | null = null;
    if (item != null) {
      if (isCitedRecord(item)) {
        preview = {
          refNum: item.rank,
          name: item.reference.label,
          title: item.reference.title,
          journal: item.reference.journal,
          year: item.reference.year,
          quartile: item.reference.quartile,
          snippet: item.reference.content ? item.reference.content.slice(0, 160) : null,
        };
      } else {
        const contentSnippet = typeof item.content === "string" ? item.content.slice(0, 160) : null;
        preview = {
          refNum: item.rank,
          name: paperChipLabel(item.docAuthors, item.docYear, ""),
          title: item.docTitle ?? "",
          journal: item.docJournal ?? null,
          year: item.docYear ?? null,
          quartile: item.docQuartile ?? null,
          snippet: item.rationale?.explanation ?? item.rationale?.quote ?? contentSnippet,
        };
      }
    } else if (reportRef != null) {
      const detail = asRecord(reportRef);
      preview = {
        refNum: reportRef.refNum,
        name: reportRef.label,
        title: reportRef.title,
        journal: typeof detail.journal === "string" ? detail.journal : null,
        year: typeof detail.year === "number" ? detail.year : null,
        quartile: typeof detail.quartile === "string" ? detail.quartile : null,
        snippet:
          typeof detail.content === "string" && detail.content.trim().length > 0 ? detail.content.slice(0, 160) : null,
      };
    }

    return (
      <CitationChip
        key={`${part.label}-${index}`}
        label={label}
        className={chipClass(found)}
        ariaLabel={found ? `${label} ${name}`.trim() : part.label}
        preview={preview}
        onHighlight={(highlight) => ctx.onHighlight?.(highlight ? (item?.contextId ?? null) : null)}
        // A marker the run does not know opens nothing, so it is not a citation to step through.
        onOpen={
          found
            ? () => {
                if (item != null) ctx.onOpen?.(item);
                else if (reportRef != null && reportRefs != null) reportRefs.onOpen(reportRef.refNum);
              }
            : undefined
        }
      />
    );
  });
}

/** A chip's number, bracketed for selections and copies ("[41][61]", not "4161") and bare on screen. */
function CitationNumber({ value }: { value: string | number }) {
  return (
    <>
      <span className="sr-only">[</span>
      {value}
      <span className="sr-only">]</span>
    </>
  );
}

/** Plain text of a heading's children, for ids and tables of contents. */
export function headingText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") return String(child);
      if (isValidElement<{ children?: ReactNode; className?: string; encoding?: string }>(child)) {
        // KaTeX includes both MathML and visual HTML. Use its TeX source once, matching the outline slug.
        if (/\bkatex-html\b/u.test(child.props.className ?? "")) return "";
        if (child.type === "semantics") {
          const source = Children.toArray(child.props.children).find(
            (part) => isValidElement<{ encoding?: string }>(part) && part.props.encoding === "application/x-tex",
          );
          if (source != null) return headingText(source);
        }
        return headingText(child.props.children);
      }
      return "";
    })
    .join("");
}

/** Slug used as the DOM id of a rendered heading; must match `headingSlug` in Lib/Outline.ts. */
export function headingId(children: ReactNode): string {
  return headingSlug(headingText(children));
}

const SHORT_CELL_CHARS = 16;

/** Short table cells do not wrap: a number with its error bar reads as one token. */
function cellClass(children: ReactNode): string | undefined {
  return headingText(children).trim().length <= SHORT_CELL_CHARS ? "whitespace-nowrap" : undefined;
}

/** Table and figure captions are set a size below the body, as a paper sets them. */
const rehypeCaptions = () => (tree: Root) => {
  for (const caption of captionParagraphs(tree)) caption.properties.className = ["caption"];
};

/** Recursively walk rendered inline children, replacing citation markers in string runs with chips. */
function injectCitations(children: ReactNode, render: (text: string) => ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === "string") return render(child);
    if (isValidElement<{ children?: ReactNode; className?: string }>(child) && child.props.children != null) {
      // Formula indices and TeX annotations are not evidence citations; code stays literal too.
      if (child.type === "code" || /\bkatex(?:-display|-error)?\b/u.test(child.props.className ?? "")) return child;
      return cloneElement(child, {}, injectCitations(child.props.children, render));
    }
    return child;
  });
}

/**
 * Render LLM markdown (headings, lists, tables, math, bold, code) via react-markdown, styled by
 * the Tailwind typography `prose` plugin. With a CitationContext, inline [ctx-…] markers in
 * text-bearing blocks become clickable evidence chips; with a report's numbered references, `[n]`
 * becomes a chip named after its source that jumps to the entry, and the entries carry ids.
 */
export const Markdown = memo(function Markdown({
  content,
  citations,
  references,
  sources,
  headingAction,
  highlights,
  className = "",
  size = "sm",
}: {
  content: string;
  /** Stretches of `content` to mark, by offsets into it (a passage's labelled sentences). Pass a stable array. */
  highlights?: readonly TextHighlight[];
  citations?: CitationContext;
  references?: ReportReferences;
  /** A DR run's notes: the ids they name. Pass a stable object. */
  sources?: NoteSources;
  /** Controls placed in a section heading (a report's reference export), by the heading's text. Pass a stable function. */
  headingAction?: (text: string) => ReactNode;
  className?: string;
  /** `base` for long reports (16px), `sm` for answers and inspectors. */
  size?: "sm" | "base";
}) {
  // Memoised: react-markdown treats a new component function as a new element type and remounts
  // its subtree, which redrew every Mermaid figure (and jolted the page) whenever a drawer opened.
  const components = useMemo<Components>(() => {
    // A follow-up on a report cites both: passages as [ctx-…]/[E#] and the report's references as [n].
    // Each pass works on the text the passes before it left.
    const passes: Array<(text: string) => ReactNode> = [];
    if (citations != null) passes.push((text) => renderCitations(text, citations, references));
    if (references != null) passes.push((text) => renderNumberedCitations(text, references));
    if (sources != null) passes.push((text) => renderNoteSources(text, sources));
    const render =
      passes.length === 0
        ? null
        : (text: string) =>
            passes.reduce<ReactNode>(
              (node, pass) =>
                typeof node === "string"
                  ? pass(node)
                  : Children.map(node, (part) => (typeof part === "string" ? pass(part) : part)),
              text,
            );
    const inline = (children: ReactNode) => (render == null ? children : injectCitations(children, render));
    return {
      img: ({ node: _node, src, alt, ...props }) =>
        typeof src === "string" && src.length > 0 ? (
          <ImagePreview source={src} alt={alt}>
            <img {...props} src={src} alt={alt ?? ""} />
          </ImagePreview>
        ) : (
          <img {...props} src={src} alt={alt ?? ""} />
        ),
      // Headings carry stable ids so a table of contents (DR report) can scroll to them.
      h1: ({ children }) => <h1 id={headingId(children)}>{inline(children)}</h1>,
      h2: ({ children }) => {
        const action = headingAction?.(headingText(children));
        if (action == null) return <h2 id={headingId(children)}>{inline(children)}</h2>;
        // A row, so the controls centre on the heading's line: inline, they sat on its text line, lower
        // than its letters. Their box is a flex too (no text line of its own) and never shrinks.
        return (
          <h2 id={headingId(children)} className="flex items-center">
            <span className="min-w-0">{inline(children)}</span>
            <span className="flex shrink-0">{action}</span>
          </h2>
        );
      },
      h3: ({ children }) => <h3 id={headingId(children)}>{inline(children)}</h3>,
      // A ```mermaid fence becomes a rendered figure; every other code block stays a <pre>.
      pre: ({ children }) => {
        const source = mermaidSource(children);
        return source == null ? <pre>{children}</pre> : <MermaidFigure code={source} />;
      },
      blockquote: ({ node, children }) => renderCalloutBox(node, children) ?? <blockquote>{children}</blockquote>,
      ...(render == null
        ? {}
        : {
            p: ({ children, className }) => {
              const entries = references == null ? null : referenceEntries(children);
              if (references == null || entries == null) return <p className={className}>{inline(children)}</p>;
              return entries.map((entry) => (
                <ReferenceEntry key={entry.refNum} refNum={entry.refNum} onOpen={references.onOpen}>
                  {entry.nodes}
                </ReferenceEntry>
              ));
            },
            li: ({ children }) => <li>{inline(children)}</li>,
          }),
      // A wide table scrolls inside its own box instead of being clipped by the drawer or the page.
      table: ({ children }) => (
        <div className="overflow-x-auto">
          <table>{children}</table>
        </div>
      ),
      // Short cells ("5.9 ± 0.5", "2002–2007") stay on one line; prose cells wrap as usual.
      td: ({ children }) => <td className={cellClass(children)}>{inline(children)}</td>,
      th: ({ children }) => <th className={cellClass(children)}>{inline(children)}</th>,
    };
  }, [citations, references, sources, headingAction]);
  const remarkPlugins = useMemo(
    () =>
      highlights != null && highlights.length > 0
        ? [remarkGfm, remarkCjkFriendly, remarkMath, remarkTextHighlights(highlights)]
        : [remarkGfm, remarkCjkFriendly, remarkMath],
    [highlights],
  );
  return (
    <div
      className={cn("prose prose-doc max-w-none break-words", size === "base" ? "prose-base" : "prose-sm", className)}
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={[rehypeKatex, rehypeCaptions]}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
