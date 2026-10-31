import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { IconButton } from "@/components/ui";

/** The page-find box: the query, where the current match is among all of them, and its controls. */
export function FindBar({
  inputRef,
  query,
  onQueryChange,
  current,
  total,
  searching,
  onStep,
  onClose,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (query: string) => void;
  current: number;
  total: number;
  searching: boolean;
  onStep: (delta: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="search"
      data-find-skip
      className="absolute right-3 top-3 z-30 flex items-center gap-1 rounded-lg border border-line bg-surface py-1 pl-2.5 pr-1 shadow-float animate-rise"
    >
      <Search size={14} className="shrink-0 text-faint" aria-hidden="true" />
      <input
        ref={inputRef}
        autoFocus
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onStep(event.shiftKey ? -1 : 1);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
        placeholder={t("find.placeholder")}
        aria-label={t("find.label")}
        title={t("find.nativeHint")}
        className="w-44 min-w-0 border-0 bg-transparent py-1 text-sm text-ink outline-none placeholder:text-faint sm:w-56"
      />
      <span className="min-w-12 shrink-0 text-right font-mono text-[11px] text-faint" aria-live="polite">
        {searching ? (total === 0 ? t("find.none") : t("find.count", { current, total })) : ""}
      </span>
      <IconButton label={t("find.previous")} icon={ChevronUp} disabled={total === 0} onClick={() => onStep(-1)} />
      <IconButton label={t("find.next")} icon={ChevronDown} disabled={total === 0} onClick={() => onStep(1)} />
      <IconButton label={t("common.close")} icon={X} onClick={onClose} />
    </div>
  );
}
