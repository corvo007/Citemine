import { useState } from "react";
import { useTranslation } from "react-i18next";

/** Names shown while a long list is collapsed. */
const COLLAPSED_COUNT = 6;
/** Lists up to this long show in full: a toggle that hides one or two names is not worth the click. */
const COLLAPSE_ABOVE = 8;

/**
 * A paper's author list, collapsed after the first few names when it is long (consortium papers list
 * a hundred). Some records name a person twice — the writing group, then the same people among the
 * investigators — so each name appears once.
 */
export function AuthorList({
  authors,
  unknown,
  className,
}: {
  authors: readonly string[];
  /** Shown when the paper has no authors on record. */
  unknown: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const names = [...new Set(authors.map((name) => name.trim()).filter((name) => name.length > 0))];
  if (names.length === 0) return <div className={className}>{unknown}</div>;
  const collapsible = names.length > COLLAPSE_ABOVE;
  const shown = collapsible && !expanded ? names.slice(0, COLLAPSED_COUNT) : names;
  return (
    <div className={className}>
      {shown.join(", ")}
      {collapsible && (
        <>
          {expanded ? " " : ", … "}
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            className="whitespace-nowrap font-medium text-accent-ink hover:underline"
          >
            {expanded ? t("source.fewerAuthors") : t("source.allAuthors", { count: names.length })}
          </button>
        </>
      )}
    </div>
  );
}
