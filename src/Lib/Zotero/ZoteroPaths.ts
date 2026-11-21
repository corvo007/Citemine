import { posix } from "node:path";
import type { ZoteroConfig } from "@/Types/Settings";

/** Both sides may use different OS path syntax; match complete roots, longest first. */
export function mapZoteroFilePath(
  path: string,
  mappings: ZoteroConfig["pathMappings"],
  direction: "toCitemine" | "toZotero",
): string {
  const from = direction === "toCitemine" ? "zoteroPath" : "citeminePath";
  const to = direction === "toCitemine" ? "citeminePath" : "zoteroPath";
  const normalize = (value: string) => posix.normalize(value.replace(/\\/g, "/")).replace(/\/$/, "");
  const value = normalize(path);
  const ordered = mappings.toSorted((a, b) => normalize(b[from]).length - normalize(a[from]).length);
  for (const entry of ordered) {
    const root = normalize(entry[from]);
    const insensitive = /^[A-Za-z]:/.test(root);
    const candidate = insensitive ? value.toLowerCase() : value;
    const prefix = insensitive ? root.toLowerCase() : root;
    if (candidate === prefix || candidate.startsWith(`${prefix}/`)) {
      return normalize(entry[to]) + value.slice(root.length);
    }
  }
  return path;
}
