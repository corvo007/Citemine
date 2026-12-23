// Import order matters: the shim must be evaluated before Mermaid and removed right after.
import { uninstallDomShim } from "./DomShim";
import mermaid from "mermaid";

uninstallDomShim();
mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });

export type MermaidSyntaxResult = { ok: true; diagramType: string } | { ok: false; error: string };

/** Mermaid's own parser, as the browser will run it. Syntax only: a diagram that parses can still be wrong. */
export async function validateMermaidSyntax(code: string): Promise<MermaidSyntaxResult> {
  try {
    const result = await mermaid.parse(code);
    return { ok: true, diagramType: result.diagramType };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message.split("\n").slice(0, 3).join(" ").trim() };
  }
}
