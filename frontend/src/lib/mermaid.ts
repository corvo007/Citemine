import type { Mermaid, MermaidConfig } from "mermaid";

let mermaidModule: Promise<Mermaid> | null = null;
let renderQueue: Promise<void> = Promise.resolve();

/** Mermaid is loaded on first use: only Deep Research reports carry figures. */
function loadMermaid(): Promise<Mermaid> {
  mermaidModule ??= import("mermaid").then((module) => module.default);
  return mermaidModule;
}

/** Keep each render beside its configuration: screen and PNG exports share Mermaid's globals. */
export function renderMermaid(id: string, code: string, config: MermaidConfig) {
  const result = renderQueue.then(async () => {
    const mermaid = await loadMermaid();
    mermaid.initialize(config);
    return mermaid.render(id, code.trim());
  });
  // The caller receives the rejection; a failed diagram must not stop later renders.
  renderQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
