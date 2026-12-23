import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { groupLibraries, libraryLabel, libraryShortName } from "@/Lib/Libraries";
import type { LibrarySummary } from "@/Lib/Api/Types";
import { cn } from "./Ui";

const ALL = "__all__";
const OPTION_CHARS = 48;

/**
 * Chooses a library where one is needed: the scope of a search, the target of an upload, the
 * filter of the paper list. Only the user's libraries are offered; a Deep Research run is listed
 * only while it is the value (chosen from its tag on a paper), so the choice stays visible.
 * Styled as a compact chip the height of the other toolbar controls, not a form field.
 */
export function LibraryPicker({
  libraries,
  value,
  onChange,
  allowAll = false,
  disabled = false,
  ariaLabel,
  icon: Icon,
  prefix,
  className,
}: {
  libraries: readonly LibrarySummary[];
  /** A library id, or null for every library (only when allowAll). */
  value: string | null;
  onChange: (id: string | null) => void;
  allowAll?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  /** Says what the choice is for (scope, target, filter) without a text label. */
  icon?: LucideIcon;
  /** Optional prefix text displayed before the select (e.g. "入库至: "). */
  prefix?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const groups = useMemo(() => groupLibraries(libraries), [libraries]);
  const selectedRun = groups.deepResearch.find((library) => library.id === value);
  const selectedName = libraryLabel(libraries, value, t("shell.allLibraries"));
  const option = (library: LibrarySummary) => {
    const name = libraryShortName(library);
    return (
      <option key={library.id} value={library.id}>
        {name.length > OPTION_CHARS ? `${name.slice(0, OPTION_CHARS)}…` : name} · {library.paperCount}
      </option>
    );
  };
  return (
    <label
      title={`${ariaLabel}: ${selectedName}`}
      className={cn(
        "relative inline-flex h-8 max-w-[13rem] min-w-0 items-center gap-1.5 rounded-md border border-line bg-surface pl-2.5 pr-6 text-xs font-medium text-ink-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-ink focus-within:border-accent",
        disabled && "cursor-not-allowed opacity-60",
        className,
      )}
    >
      {Icon != null && <Icon size={13} className="shrink-0 text-muted" />}
      {prefix != null && <span className="shrink-0 text-[11px] text-faint">{prefix}</span>}
      <span aria-hidden="true" className="min-w-0 flex-1 truncate text-xs font-medium text-ink">
        {selectedName}
      </span>
      <select
        value={value ?? ALL}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.value === ALL ? null : event.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 outline-none disabled:cursor-not-allowed"
      >
        {allowAll && <option value={ALL}>{t("shell.allLibraries")}</option>}
        {groups.user.length > 0 && <optgroup label={t("shell.libraryGroupUser")}>{groups.user.map(option)}</optgroup>}
        {selectedRun != null && <optgroup label={t("shell.libraryGroupDr")}>{option(selectedRun)}</optgroup>}
      </select>
      <ChevronDown size={11} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-faint" />
    </label>
  );
}
