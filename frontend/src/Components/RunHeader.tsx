import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, type LucideIcon } from "lucide-react";
import { cn } from "./Ui";

/**
 * The question of a loaded run, read-only. Folded it is one line beside a short summary: the run's
 * title once it has one (whole on hover, as in the recent list), else the question; only opening
 * it shows the whole question, with the run's details. A new question starts from the page's blank
 * route (one of the actions), never by editing this one.
 */
export function RunHeader({
  icon: Icon,
  question,
  title,
  placeholder,
  summary,
  details,
  actions,
}: {
  icon: LucideIcon;
  question: string;
  /** The run's generated name; null until it arrives, or when naming failed. */
  title?: string | null;
  /** Stands in until a replayed run's question has loaded. */
  placeholder: string;
  /** One line of facts beside the folded question. */
  summary?: ReactNode;
  /** The run's facts in full, under the opened question. */
  details?: ReactNode;
  /** Status and buttons, shown folded and open. */
  actions: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const hasQuestion = question.trim().length > 0;
  const text = hasQuestion ? question : placeholder;
  const name = title != null && title.trim().length > 0 ? title : null;
  const toggleClass =
    "flex shrink-0 items-center gap-0.5 rounded border border-line px-1.5 py-px text-[11px] text-muted transition-colors";

  if (!open) {
    return (
      <div className="flex min-h-8 w-full min-w-0 items-center gap-3">
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setOpen(true)}
          title={name ?? (hasQuestion ? question : undefined)}
          className="group -ml-2 flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1 text-left transition-colors hover:bg-surface-2"
        >
          <Icon size={16} className="shrink-0 text-faint" />
          <span className={cn("min-w-0 truncate text-sm font-medium", hasQuestion || name != null ? "text-ink" : "text-faint")}>
            {name ?? text}
          </span>
          <span className={cn(toggleClass, "group-hover:border-line-strong group-hover:text-ink")}>
            <ChevronDown size={12} />
            {/* On a phone the arrow alone, so the question keeps the room. */}
            <span className="max-sm:sr-only">{t("common.expand")}</span>
          </span>
        </button>
        {/* The question keeps priority on the row; a long summary (a library name) truncates instead. */}
        {summary != null && (
          <div className="hidden max-w-[38%] shrink truncate text-[11px] text-faint xl:block">{summary}</div>
        )}
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 py-1">
      <div className="flex min-w-0 items-start gap-3">
        <Icon size={16} className="mt-1 shrink-0 text-faint" />
        <p
          className={cn(
            "max-h-48 min-w-0 flex-1 overflow-y-auto whitespace-pre-line text-sm leading-6",
            hasQuestion ? "text-ink" : "text-faint",
          )}
        >
          {text}
        </p>
        <button
          type="button"
          aria-expanded
          onClick={() => setOpen(false)}
          className={cn(toggleClass, "mt-0.5 hover:border-line-strong hover:text-ink")}
        >
          <ChevronUp size={12} />
          {t("common.collapse")}
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 pl-7">
        {details}
        <div className="ml-auto flex items-center gap-2">{actions}</div>
      </div>
    </div>
  );
}
