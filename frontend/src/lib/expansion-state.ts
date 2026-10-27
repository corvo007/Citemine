import { createContext, useContext, useState } from "react";

export const ExpansionContext = createContext<{ values: Map<string, boolean>; path: string } | null>(null);

/** Keep disclosure choices in the owning list while virtual rows unmount. */
export function useExpansionState(id: string) {
  const scope = useContext(ExpansionContext);
  const key = `${scope?.path ?? ""}/${id}`;
  const [open, setOpen] = useState(() => scope?.values.get(key) ?? false);
  const update = (value: boolean | ((current: boolean) => boolean)) => {
    const next = typeof value === "function" ? value(open) : value;
    scope?.values.set(key, next);
    setOpen(next);
  };
  return [open, update] as const;
}
