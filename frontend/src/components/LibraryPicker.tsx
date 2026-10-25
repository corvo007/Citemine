import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { groupLibraries, libraryShortName } from "@/lib/libraries";
import type { LibrarySummary } from "@/types/api";
import { cn } from "./ui";

const ALL = "__all__";

/**
 * Chooses a library where one is needed: the scope of a search, the target of an upload, the
 * filter of the paper list. The user's libraries come first; Deep Research runs are grouped after.
 */
export function LibraryPicker({
  libraries,
  value,
  onChange,
  allowAll = false,
  disabled = false,
  ariaLabel,
  className,
}: {
  libraries: readonly LibrarySummary[];
  /** A library id, or null for every library (only when allowAll). */
  value: string | null;
  onChange: (id: string | null) => void;
  allowAll?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const groups = useMemo(() => groupLibraries(libraries), [libraries]);
  const option = (library: LibrarySummary) => (
    <option key={library.id} value={library.id}>
      {libraryShortName(library)} · {library.paperCount}
    </option>
  );
  return (
    <select
      value={value ?? ALL}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.target.value === ALL ? null : event.target.value)}
      className={cn(
        "h-7 max-w-[16rem] truncate rounded-md border border-line bg-surface px-2 text-xs text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
    >
      {allowAll && <option value={ALL}>{t("shell.allLibraries")}</option>}
      {groups.user.length > 0 && <optgroup label={t("shell.libraryGroupUser")}>{groups.user.map(option)}</optgroup>}
      {groups.deepResearch.length > 0 && (
        <optgroup label={t("shell.libraryGroupDr")}>{groups.deepResearch.map(option)}</optgroup>
      )}
    </select>
  );
}
