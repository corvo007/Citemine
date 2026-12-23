import { Children, isValidElement, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import type { Element } from "hast";
import { cn } from "./Ui";

const FULL_BOLD_HEADER = /^\s*(专栏|Box)\s*(\d+|[Nn#])?\s*[.．:：]\s*(.+?)\s*$/u;
const PREFIX_ONLY_HEADER = /^\s*(专栏|Box)\s*(\d+|[Nn#])?\s*([.．:：])?\s*$/u;

function formatBoxBadge(rawPrefix: string, rawNum: string | undefined): string {
  const prefix = rawPrefix === "Box" ? "BOX" : "专栏";
  return rawNum != null && /^\d+$/u.test(rawNum) ? `${prefix} ${rawNum}` : prefix;
}

function plainText(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") return String(child);
      if (isValidElement<{ children?: ReactNode; className?: string }>(child)) {
        if (/\bkatex-html\b/u.test(child.props.className ?? "")) return "";
        return plainText(child.props.children);
      }
      return "";
    })
    .join("");
}

function stripLeadingBreak(nodes: ReactNode[]): ReactNode[] {
  const out = [...nodes];
  while (out.length > 0 && typeof out[0] === "string") {
    const cleaned = out[0].replace(/^[ \t]*\r?\n[ \t]*/u, "");
    if (cleaned.length === 0) out.shift();
    else {
      out[0] = cleaned;
      break;
    }
  }
  return out;
}

interface ParsedBox {
  badge: string;
  title: string;
  body: ReactNode[];
}

function parseCalloutBox(hastNode: Element | undefined, children: ReactNode): ParsedBox | null {
  const firstElement = hastNode?.children.find((child): child is Element => child.type === "element");
  if (firstElement != null && firstElement.tagName !== "p") return null;

  const blocks = Children.toArray(children).filter(
    (child) => !(typeof child === "string" && child.trim().length === 0),
  );
  const firstBlock = blocks[0];
  if (!isValidElement<{ children?: ReactNode }>(firstBlock)) return null;

  const inlineParts = Children.toArray(firstBlock.props.children).filter(
    (part, idx) => !(idx === 0 && typeof part === "string" && part.trim().length === 0),
  );
  const firstInline = inlineParts[0];
  if (!isValidElement<{ children?: ReactNode }>(firstInline) || firstInline.type !== "strong") return null;

  const strongText = plainText(firstInline.props.children);
  const fullMatch = FULL_BOLD_HEADER.exec(strongText);
  if (fullMatch != null) {
    const badge = formatBoxBadge(fullMatch[1] ?? "专栏", fullMatch[2]);
    const title = (fullMatch[3] ?? "").trim();
    const restInline = stripLeadingBreak(inlineParts.slice(1));
    const hasRest = plainText(restInline).trim().length > 0;
    const body = hasRest ? [<p key="callout-lead">{restInline}</p>, ...blocks.slice(1)] : blocks.slice(1);
    if (title.length === 0 || body.length === 0) return null;
    return { badge, title, body };
  }

  const prefixMatch = PREFIX_ONLY_HEADER.exec(strongText);
  const restText = plainText(inlineParts.slice(1));
  if (prefixMatch != null && !restText.includes("\n") && (prefixMatch[3] != null || /^\s*[.．:：]/u.test(restText))) {
    const badge = formatBoxBadge(prefixMatch[1] ?? "专栏", prefixMatch[2]);
    const title = restText.replace(/^\s*[.．:：]\s*/u, "").trim();
    const body = blocks.slice(1);
    if (title.length === 0 || body.length === 0) return null;
    return { badge, title, body };
  }

  return null;
}

export function CalloutBox({ badge, title, children }: { badge: string; title: string; children: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      data-callout-box=""
      className="my-5 overflow-hidden rounded-lg border border-line bg-surface shadow-[var(--shadow-card)]"
    >
      <summary className="flex cursor-pointer select-none list-none items-center gap-2.5 bg-surface-2/70 px-4 py-2.5 transition-colors hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <span className="shrink-0 rounded bg-struct-soft px-1.5 py-0.5 font-sans text-[11px] font-semibold tracking-wide text-struct">
          {badge}
        </span>
        <span className="min-w-0 flex-1 font-serif text-[0.95em] font-semibold leading-snug text-ink">{title}</span>
        <span className="flex shrink-0 items-center gap-1 font-sans text-xs text-muted">
          <span>{t(open ? "dr.collapseBox" : "dr.expandBox")}</span>
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-150", open && "rotate-180")} />
        </span>
      </summary>
      <div className="border-t border-line bg-surface-2/30 px-4 py-3 font-normal not-italic text-[0.92em] leading-relaxed text-ink-2 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
        {children}
      </div>
    </details>
  );
}

/** Render a Markdown blockquote as a collapsible CalloutBox when its first line matches the Box protocol. */
export function renderCalloutBox(hastNode: Element | undefined, children: ReactNode): ReactNode | null {
  const parsed = parseCalloutBox(hastNode, children);
  if (parsed == null) return null;
  return (
    <CalloutBox badge={parsed.badge} title={parsed.title}>
      {parsed.body}
    </CalloutBox>
  );
}
