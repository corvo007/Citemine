import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly";
import { splitAnswerCitations } from "@/features/search/citations";
import type { EvidenceEvent } from "@/stores/queryStore";

export interface CitationContext {
  evidenceById?: Map<string, EvidenceEvent>;
  onHighlight?: (contextId: string | null) => void;
  onOpen?: (item: EvidenceEvent) => void;
}

/** Split a text run on [ctx-…]/[meta-…] markers and render each marker as a citation chip. */
function renderCitations(text: string, ctx: CitationContext): ReactNode {
  const parts = splitAnswerCitations(text);
  if (parts.length === 1 && parts[0]?.type === "text") return text;
  return parts.map((part, index) => {
    if (part.type === "text") return part.text;
    const item = ctx.evidenceById?.get(part.contextId);
    return (
      <button
        key={`${part.contextId}-${index}`}
        type="button"
        onMouseEnter={() => ctx.onHighlight?.(part.contextId)}
        onMouseLeave={() => ctx.onHighlight?.(null)}
        onClick={() => {
          if (item != null) ctx.onOpen?.(item);
        }}
        className={`mx-0.5 rounded px-1 py-0.5 align-super text-[10px] font-semibold no-underline ${
          item == null ? "bg-blue-50 text-blue-600" : "bg-blue-100 text-blue-700 hover:bg-blue-200"
        }`}
        title={item?.docTitle ?? part.label}
        aria-label={item != null ? `E${item.rank}` : part.label}
      >
        {item?.rank ?? part.label}
      </button>
    );
  });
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
}: {
  content: string;
  citations?: CitationContext;
  className?: string;
}) {
  const components: Components | undefined =
    citations == null
      ? undefined
      : {
          p: ({ children }) => <p>{injectCitations(children, citations)}</p>,
          li: ({ children }) => <li>{injectCitations(children, citations)}</li>,
          td: ({ children }) => <td>{injectCitations(children, citations)}</td>,
          th: ({ children }) => <th>{injectCitations(children, citations)}</th>,
          h2: ({ children }) => <h2>{injectCitations(children, citations)}</h2>,
          h3: ({ children }) => <h3>{injectCitations(children, citations)}</h3>,
        };
  return (
    <div className={`prose prose-sm prose-slate max-w-none break-words ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkCjkFriendly]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
