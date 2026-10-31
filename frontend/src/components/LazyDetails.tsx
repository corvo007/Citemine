import { useContext, useMemo, useState, type ReactNode } from "react";
import { ExpansionContext, expansionPath, useExpansionState } from "@/lib/expansion-state";
import { useFindReveal } from "@/features/find/context";

export function ExpansionScope({ id, children }: { id: string; children: ReactNode }) {
  const parent = useContext(ExpansionContext);
  const [own] = useState(() => new Map<string, boolean>());
  const values = parent?.values ?? own;
  const path = `${parent?.path ?? ""}${expansionPath(id)}`;
  const scope = useMemo(() => ({ values, path }), [values, path]);
  return <ExpansionContext.Provider value={scope}>{children}</ExpansionContext.Provider>;
}

/**
 * The render callback also defers expensive JSON parsing / formatting until expansion. Page find opens
 * it when its current match is inside; the content carries the disclosure's key for that.
 */
export function LazyDetails({
  id,
  summary,
  children,
  className,
}: {
  id: string;
  summary: ReactNode;
  children: () => ReactNode;
  className?: string;
}) {
  const [open, setOpen, key] = useExpansionState(id);
  useFindReveal(
    (target) => target.key === key,
    () => setOpen(true),
  );
  return (
    <details className={className} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer">{summary}</summary>
      {open && <div data-find-key={key}>{children()}</div>}
    </details>
  );
}
