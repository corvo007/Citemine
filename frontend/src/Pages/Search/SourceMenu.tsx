import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";
import { cn } from "@/Components/Ui";
import { groupLibraries, libraryLabel, libraryShortName } from "@/Lib/Libraries";
import type { LibrarySummary } from "@/Lib/Api/Types";
import type { QuickSearchMode } from "./ComposerOptions";

const ALL = "__all__";
const NAME_CHARS = 40;

const ITEM =
  "flex cursor-pointer select-none items-start gap-2.5 rounded-lg px-2.5 py-2 text-xs outline-none transition-colors data-[highlighted]:bg-surface-2";

/**
 * Where a quick search looks, as one choice: the mode (this library, online, or both), the libraries
 * searched locally, and the library new papers go into. One chip names the mode and the scope; the
 * menu holds the three, the last only while a search over every library fetches papers.
 */
export function SourceMenu({
  modeOptions,
  searchMode,
  onSearchModeChange,
  libraries,
  scopeLibraryId,
  onScopeChange,
  ingestLibraryId,
  onIngestChange,
  needsIngestTarget,
}: {
  modeOptions: Array<{ value: QuickSearchMode; label: string; icon: LucideIcon; title: string }>;
  searchMode: QuickSearchMode;
  onSearchModeChange: (mode: QuickSearchMode) => void;
  libraries: readonly LibrarySummary[];
  scopeLibraryId: string | null;
  onScopeChange: (id: string | null) => void;
  ingestLibraryId: string | null;
  onIngestChange: (id: string) => void;
  needsIngestTarget: boolean;
}) {
  const { t } = useTranslation();
  const groups = useMemo(() => groupLibraries(libraries), [libraries]);
  const mode = modeOptions.find((option) => option.value === searchMode) ?? modeOptions[0];
  const ModeIcon = mode?.icon;
  const scopeName = libraryLabel(libraries, scopeLibraryId, t("shell.allLibraries"));
  const ingestName = ingestLibraryId != null ? libraryLabel(libraries, ingestLibraryId, ingestLibraryId) : null;
  // A Deep Research run's library is offered only while it is the scope (chosen from its tag on a paper).
  const selectedRun = groups.deepResearch.find((library) => library.id === scopeLibraryId);
  const name = (library: LibrarySummary) => {
    const short = libraryShortName(library);
    return short.length > NAME_CHARS ? `${short.slice(0, NAME_CHARS)}…` : short;
  };
  const summary = [
    `${t("search.mode")}: ${mode?.label ?? ""}`,
    `${t("search.scope")}: ${scopeName}`,
    ...(needsIngestTarget && ingestName != null ? [`${t("search.ingestTo")}: ${ingestName}`] : []),
  ].join("; ");

  return (
    <div className="relative inline-flex min-w-0 items-center">
      {/* The mode as plain radios too, for assistive technology and tests, as the other chips do. */}
      <div role="radiogroup" aria-label={t("search.mode")} className="sr-only">
        {modeOptions.map((option) => (
          <input
            key={option.value}
            type="radio"
            role="radio"
            name={t("search.mode")}
            aria-label={option.label}
            value={option.value}
            checked={option.value === searchMode}
            onChange={() => onSearchModeChange(option.value)}
          />
        ))}
      </div>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={t("search.source")}
            title={summary}
            className="inline-flex h-8 min-w-0 max-w-[15rem] items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {ModeIcon != null && <ModeIcon size={13} className="shrink-0 text-accent" />}
            <span className="shrink-0">{mode?.label}</span>
            <span className="shrink-0 text-faint">·</span>
            <span className="min-w-0 truncate">{scopeName}</span>
            <ChevronDown size={11} className="ml-0.5 shrink-0 text-faint" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={5}
            className="z-50 w-72 rounded-xl border border-line bg-surface p-1 font-sans text-ink shadow-float animate-in fade-in-0 zoom-in-95"
          >
            <DropdownMenu.Label className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-faint">
              {t("search.mode")}
            </DropdownMenu.Label>
            <DropdownMenu.RadioGroup
              value={searchMode}
              onValueChange={(value) => {
                const next = modeOptions.find((option) => option.value === value);
                if (next != null) onSearchModeChange(next.value);
              }}
            >
              {modeOptions.map((option) => {
                const OptionIcon = option.icon;
                const selected = option.value === searchMode;
                return (
                  <DropdownMenu.RadioItem key={option.value} value={option.value} className={ITEM}>
                    <OptionIcon size={14} className="mt-0.5 shrink-0 text-muted" />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className={cn("font-medium", selected ? "text-accent-ink" : "text-ink")}>
                        {option.label}
                      </span>
                      <span className="text-[11px] leading-tight text-faint">{option.title}</span>
                    </span>
                    {selected && <Check size={13} className="ml-2 mt-0.5 shrink-0 text-accent" />}
                  </DropdownMenu.RadioItem>
                );
              })}
            </DropdownMenu.RadioGroup>
            <DropdownMenu.Separator className="my-1 h-px bg-line" />
            <LibrarySub
              label={t("search.scope")}
              valueName={scopeName}
              value={scopeLibraryId ?? ALL}
              onChange={(value) => onScopeChange(value === ALL ? null : value)}
              options={[
                { value: ALL, name: t("shell.allLibraries") },
                ...groups.user.map((library) => ({
                  value: library.id,
                  name: name(library),
                  count: library.paperCount,
                })),
                ...(selectedRun != null
                  ? [{ value: selectedRun.id, name: name(selectedRun), count: selectedRun.paperCount }]
                  : []),
              ]}
            />
            {needsIngestTarget && (
              <LibrarySub
                label={t("search.ingestTo")}
                valueName={ingestName ?? "—"}
                value={ingestLibraryId ?? ""}
                onChange={onIngestChange}
                options={groups.user.map((library) => ({
                  value: library.id,
                  name: name(library),
                  count: library.paperCount,
                }))}
              />
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

/** A library choice opened from the menu: its label and current value, then the libraries to pick. */
function LibrarySub({
  label,
  valueName,
  value,
  onChange,
  options,
}: {
  label: string;
  valueName: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; name: string; count?: number }>;
}) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={cn(ITEM, "items-center data-[state=open]:bg-surface-2")}>
        <span className="shrink-0 text-faint">{label}</span>
        <span className="min-w-0 flex-1 truncate text-right font-medium text-ink">{valueName}</span>
        <ChevronRight size={12} className="shrink-0 text-faint" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent
          sideOffset={6}
          className="z-50 max-h-80 w-64 overflow-y-auto rounded-xl border border-line bg-surface p-1 font-sans text-ink shadow-float"
        >
          <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
            {options.map((option) => (
              <DropdownMenu.RadioItem key={option.value} value={option.value} className={cn(ITEM, "items-center")}>
                <span
                  className={cn("min-w-0 flex-1 truncate", option.value === value ? "text-accent-ink" : "text-ink")}
                >
                  {option.name}
                </span>
                {option.count != null && <span className="shrink-0 text-[11px] text-faint">{option.count}</span>}
                {option.value === value && <Check size={13} className="shrink-0 text-accent" />}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}
