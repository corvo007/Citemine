import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { groupLibraries, libraryShortName } from "@/lib/libraries";
import type { LibrarySummary } from "@/types/api";
import { cn } from "./ui";

const ALL = "__all__";
const OPTION_CHARS = 48;

/**
 * Chooses a library where one is needed: the scope of a search, the target of an upload, the
 * filter of the paper list. The user's libraries come first; Deep Research runs are grouped after.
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
  className?: string;
}) {
  const { t } = useTranslation();
  const groups = useMemo(() => groupLibraries(libraries), [libraries]);
  const selected = value == null ? null : libraries.find((library) => library.id === value);
  const selectedName = value == null ? t("shell.allLibraries") : selected != null ? libraryShortName(selected) : value;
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
        "relative inline-flex h-8 max-w-[14rem] min-w-0 items-center gap-1.5 rounded-md border border-line bg-surface pl-2 pr-6 text-xs text-ink transition-colors hover:border-line-strong focus-within:border-accent",
        disabled && "cursor-not-allowed opacity-60",
        className,
      )}
    >
      {Icon != null && <Icon size={13} className="shrink-0 text-muted" />}
      <select
        value={value ?? ALL}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.value === ALL ? null : event.target.value)}
        className="min-w-0 flex-1 cursor-pointer appearance-none truncate bg-transparent text-xs text-ink outline-none disabled:cursor-not-allowed"
      >
        {allowAll && <option value={ALL}>{t("shell.allLibraries")}</option>}
        {groups.user.length > 0 && <optgroup label={t("shell.libraryGroupUser")}>{groups.user.map(option)}</optgroup>}
        {groups.deepResearch.length > 0 && (
          <optgroup label={t("shell.libraryGroupDr")}>{groups.deepResearch.map(option)}</optgroup>
        )}
      </select>
      <ChevronDown size={12} className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-faint" />
    </label>
  );
}
