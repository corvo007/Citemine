import { useRef, type ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal } from "lucide-react";

export function historyMenuItemClass(danger = false): string {
  const base = "flex cursor-default select-none items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40";
  return base + (danger ? " text-danger data-[highlighted]:bg-danger-soft" : " data-[highlighted]:bg-surface-2");
}

/** The menu portal is created only when opened, outside the virtualized scroller. */
export function HistoryMenu({ label, children, onSelect }: {
  label: string;
  children: (choose: (action: () => void) => void) => ReactNode;
  onSelect: (trigger: HTMLButtonElement | null) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);
  const choose = (action: () => void) => {
    openingDialog.current = true;
    onSelect(trigger.current);
    action();
  };
  return <DropdownMenu.Root onOpenChange={(open) => { if (open) openingDialog.current = false; }}>
    <DropdownMenu.Trigger asChild>
      <button ref={trigger} type="button" aria-label={label} title={label}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted opacity-0 outline-none hover:bg-surface-2 hover:text-ink focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:bg-surface-2 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100">
        <MoreHorizontal size={16} />
      </button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="start" sideOffset={5} collisionPadding={8}
        onCloseAutoFocus={(event) => { if (openingDialog.current) event.preventDefault(); }}
        className="z-50 min-w-48 rounded-lg border border-line bg-surface p-1.5 font-sans text-ink shadow-float">
        {children(choose)}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
