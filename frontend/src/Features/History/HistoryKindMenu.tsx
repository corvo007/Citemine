import { useTranslation } from "react-i18next";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, FlaskConical, Layers, ListFilter, Search, type LucideIcon } from "lucide-react";
import { cn } from "@/Components/Ui";
import type { HistoryKind } from "./useHistoryKind";
import { historyMenuItemClass } from "./HistoryMenu";

/** A quiet icon in the sidebar header; it takes the accent colour while a type is chosen. */
export function HistoryKindMenu({ value, onChange }: { value: HistoryKind; onChange: (next: HistoryKind) => void }) {
  const { t } = useTranslation();
  const options: Array<{ value: HistoryKind; label: string; icon: LucideIcon }> = [
    { value: "all", label: t("history.kindAll"), icon: Layers },
    { value: "quick", label: t("nav.search"), icon: Search },
    { value: "deep_research", label: t("nav.deepResearch"), icon: FlaskConical },
  ];
  const chosen = options.find((option) => option.value === value);
  const label = value === "all" || chosen == null
    ? t("history.kindFilter")
    : t("history.kindFiltered", { name: chosen.label });
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <button type="button" aria-label={label} title={label}
        className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent",
          value === "all"
            ? "text-muted hover:bg-surface-2 hover:text-ink data-[state=open]:bg-surface-2 data-[state=open]:text-ink"
            : "bg-accent-soft text-accent-ink")}>
        <ListFilter size={16} />
      </button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="start" sideOffset={5} collisionPadding={8}
        className="z-50 min-w-48 rounded-lg border border-line bg-surface p-1.5 font-sans text-ink shadow-float">
        <DropdownMenu.Label className="px-2.5 pb-1 pt-0.5 text-[11px] text-faint">{t("history.kindFilter")}</DropdownMenu.Label>
        <DropdownMenu.RadioGroup value={value} onValueChange={(next) => {
          const option = options.find((item) => item.value === next);
          if (option != null) onChange(option.value);
        }}>
          {options.map((option) => {
            const selected = option.value === value;
            return <DropdownMenu.RadioItem key={option.value} value={option.value} className={historyMenuItemClass()}>
              <option.icon size={15} className="shrink-0 text-muted" />
              <span className={cn("flex-1", selected && "font-medium text-accent-ink")}>{option.label}</span>
              {selected && <Check size={14} className="shrink-0 text-accent" />}
            </DropdownMenu.RadioItem>;
          })}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
