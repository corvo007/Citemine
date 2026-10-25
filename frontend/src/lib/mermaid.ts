import type { Mermaid } from "mermaid";

let mermaidModule: Promise<Mermaid> | null = null;

/** Mermaid is loaded on first use: only Deep Research reports carry figures. */
export function loadMermaid(): Promise<Mermaid> {
  mermaidModule ??= import("mermaid").then((module) => module.default);
  return mermaidModule;
}
