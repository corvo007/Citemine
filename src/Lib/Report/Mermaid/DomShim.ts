import { JSDOM } from "jsdom";

/**
 * Mermaid binds DOMPurify to `window` while its module graph is evaluated, and parsing fails
 * without it ("DOMPurify.addHook is not a function"). Parsing itself needs no DOM afterwards.
 * This module installs a jsdom window for the duration of that import and `uninstallDomShim`
 * removes it again, so the globals exist only during the synchronous evaluation of the Mermaid
 * module graph and never while other code runs (verified 2026-10-25 with mermaid 12.2.0, see
 * docs/research/2026-10-25-dr-figures-mermaid-evaluation.md §3.2).
 */
const dom = new JSDOM("<!doctype html><html><body></body></html>");
const installed: Array<"window" | "document"> = [];
for (const name of ["window", "document"] as const) {
  if (name in globalThis) continue;
  Object.defineProperty(globalThis, name, {
    value: name === "window" ? dom.window : dom.window.document,
    configurable: true,
    writable: true,
  });
  installed.push(name);
}

export function uninstallDomShim(): void {
  for (const name of installed) Reflect.deleteProperty(globalThis, name);
  installed.length = 0;
}
