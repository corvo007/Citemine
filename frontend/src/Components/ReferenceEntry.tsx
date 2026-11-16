import { createContext, useContext, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Square, SquareCheck } from "lucide-react";
import { Badge, cn } from "./Ui";

/**
 * Picking a report's papers in its reference list, to export them or add them to a library. The
 * report provides it while picking; without it (null) an entry opens its source.
 */
export interface ReferencePicking {
  /** The paper a numbered reference cites, or null for a trial, label or database record. */
  paperOf: (refNum: number) => string | null;
  picked: ReadonlySet<string>;
  toggle: (paperId: string) => void;
}

/** A context, not a Markdown prop: picking must not rebuild the report's components (that remounts it). */
export const ReferencePickContext = createContext<ReferencePicking | null>(null);

/** The numbers of the references whose paper the question cites with @; their entries carry a badge. */
export const MentionedReferencesContext = createContext<ReadonlySet<number>>(new Set());

/**
 * One entry of a report's numbered reference list ("[12] Author…"). It opens its source like the chip
 * that cites it, Enter included; while picking it is a checkbox for its paper instead, and an entry
 * with no paper behind it says why it cannot be picked and still opens.
 */
export function ReferenceEntry({
  refNum,
  onOpen,
  children,
}: {
  refNum: number;
  onOpen: (refNum: number) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const picking = useContext(ReferencePickContext);
  const mentioned = useContext(MentionedReferencesContext).has(refNum);
  const paperId = picking?.paperOf(refNum) ?? null;
  const pickable = picking != null && paperId != null;
  const checked = pickable && picking.picked.has(paperId);
  const activate = () => {
    if (pickable) picking.toggle(paperId);
    else onOpen(refNum);
  };
  return (
    <p
      id={`ref-${refNum}`}
      className={cn("reference-entry", picking != null && "relative", checked && "bg-accent-soft/50")}
      role={pickable ? "checkbox" : "button"}
      aria-checked={pickable ? checked : undefined}
      tabIndex={0}
      onClick={activate}
      onKeyDown={(event) => {
        if (event.key === "Enter") activate();
        else if (event.key === " " && pickable) {
          event.preventDefault();
          activate();
        }
      }}
    >
      {picking != null && (
        // In the gutter left of the hanging indent; `indent-0` undoes the entry's negative text-indent.
        <span
          className="absolute -left-5 top-[0.45em] indent-0"
          title={paperId == null ? t("search.pickNoPaper") : undefined}
        >
          {paperId == null ? (
            <Square size={14} className="text-line-strong" aria-hidden="true" />
          ) : checked ? (
            <SquareCheck size={14} className="text-accent" aria-hidden="true" />
          ) : (
            <Square size={14} className="text-faint" aria-hidden="true" />
          )}
        </span>
      )}
      {children}
      {mentioned && (
        <Badge tone="accent" className="ml-1.5 indent-0 align-baseline">
          {t("search.mentioned")}
        </Badge>
      )}
    </p>
  );
}
