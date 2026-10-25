import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly";
import { splitAnswerCitations } from "@/features/search/citations";
import { paperChipLabel } from "@/lib/paperLabel";
import type { EvidenceEvent } from "@/stores/queryStore";
import { headingSlug } from "@/lib/outline";
import { cn } from "./ui";
import { MermaidFigure } from "./MermaidFigure";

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

export interface CitationContext {
  evidenceById?: Map<string, EvidenceEvent>;
  /** Resolves the model's short [E<n>] tags (n = evidence rank) before the backend remaps them. */
  evidenceByRank?: Map<number, EvidenceEvent>;
  onHighlight?: (contextId: string | null) => void;
  onOpen?: (item: EvidenceEvent) => void;
}

/** Split a text run on [ctx-…]/[meta-…] markers and render each marker as a citation chip. */
function renderCitations(text: string, ctx: CitationContext): ReactNode {
  const parts = splitAnswerCitations(text);
  if (parts.length === 1 && parts[0]?.type === "text") return text;
  return parts.map((part, index) => {
    if (part.type === "text") return part.text;
    const item = part.rank != null ? ctx.evidenceByRank?.get(part.rank) : ctx.evidenceById?.get(part.contextId);
    // "Molica 2025" reads like a manuscript citation; the rank is kept in the tooltip and aria label.
    const label = item != null ? paperChipLabel(item.docAuthors, item.docYear, `#${item.rank}`) : "?";
    return (
      <button
        key={`${part.label}-${index}`}
        type="button"
        onMouseEnter={() => ctx.onHighlight?.(item?.contextId ?? null)}
        onMouseLeave={() => ctx.onHighlight?.(null)}
        onClick={() => {
          if (item != null) ctx.onOpen?.(item);
        }}
        className={cn(
          "mx-0.5 inline-flex max-w-[14rem] -translate-y-px items-center truncate rounded border px-1 py-0 align-baseline font-sans text-[11px] font-medium leading-4 no-underline transition-colors",
          item == null
            ? "border-line bg-surface-2 text-faint"
            : "border-accent/20 bg-accent-soft text-accent-ink hover:border-accent/50",
        )}
        title={item != null ? `#${item.rank} · ${item.docTitle ?? ""}` : part.label}
        aria-label={item != null ? `${label} (#${item.rank})` : part.label}
      >
        {label}
      </button>
    );
  });
}

/** Plain text of a heading's children, for ids and tables of contents. */
export function headingText(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") return String(child);
      if (isValidElement<{ children?: ReactNode }>(child)) return headingText(child.props.children);
      return "";
    })
    .join("");
}

/** Slug used as the DOM id of a rendered heading; must match `headingSlug` in lib/outline.ts. */
export function headingId(children: ReactNode): string {
  return headingSlug(headingText(children));
}

/** Recursively walk rendered inline children, replacing citation markers in string runs with chips. */
function injectCitations(children: ReactNode, ctx: CitationContext): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === "string") return renderCitations(child, ctx);
    if (isValidElement<{ children?: ReactNode }>(child) && child.props.children != null) {
      return cloneElement(child, {}, injectCitations(child.props.children, ctx));
    }
    return child;
  });
}

/**
 * Render LLM markdown (headings, lists, tables, bold, code) via react-markdown + GFM, styled by
 * the Tailwind typography `prose` plugin. When a CitationContext is given, inline [ctx-…] markers
 * in text-bearing blocks become clickable evidence chips.
 */
export function Markdown({
  content,
  citations,
  className = "",
  size = "sm",
}: {
  content: string;
  citations?: CitationContext;
  className?: string;
  /** `base` for long reports (16px), `sm` for answers and inspectors. */
  size?: "sm" | "base";
}) {
  const inline = (children: ReactNode) => (citations == null ? children : injectCitations(children, citations));
  // Headings carry stable ids so a table of contents (DR report) can scroll to them.
  const components: Components = {
    h1: ({ children }) => <h1 id={headingId(children)}>{inline(children)}</h1>,
    h2: ({ children }) => <h2 id={headingId(children)}>{inline(children)}</h2>,
    h3: ({ children }) => <h3 id={headingId(children)}>{inline(children)}</h3>,
    // A ```mermaid fence becomes a rendered figure; every other code block stays a <pre>.
    pre: ({ children }) => {
      const source = mermaidSource(children);
      return source == null ? <pre>{children}</pre> : <MermaidFigure code={source} />;
    },
    ...(citations == null
      ? {}
      : {
          p: ({ children }) => <p>{injectCitations(children, citations)}</p>,
          li: ({ children }) => <li>{injectCitations(children, citations)}</li>,
          td: ({ children }) => <td>{injectCitations(children, citations)}</td>,
          th: ({ children }) => <th>{injectCitations(children, citations)}</th>,
        }),
  };
  return (
    <div
      className={cn("prose prose-doc max-w-none break-words", size === "base" ? "prose-base" : "prose-sm", className)}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkCjkFriendly]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
