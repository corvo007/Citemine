import { useContext, useMemo, useState, type ReactNode } from "react";
import { ExpansionContext, useExpansionState } from "@/lib/expansion-state";

export function ExpansionScope({ id, children }: { id: string; children: ReactNode }) {
  const parent = useContext(ExpansionContext);
  const [own] = useState(() => new Map<string, boolean>());
  const values = parent?.values ?? own;
  const path = `${parent?.path ?? ""}/${id}`;
  const scope = useMemo(() => ({ values, path }), [values, path]);
  return <ExpansionContext.Provider value={scope}>{children}</ExpansionContext.Provider>;
}

/** The render callback also defers expensive JSON parsing / formatting until expansion. */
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
  const [open, setOpen] = useExpansionState(id);
  return (
    <details className={className} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer">{summary}</summary>
      {open && children()}
    </details>
  );
}
