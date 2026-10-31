import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import { resources } from "@/Lib/I18n/Resources";

type ResourceNode = string | { [key: string]: ResourceNode };
function flatten(node: ResourceNode, prefix = ""): Array<[string, string]> {
  if (typeof node === "string") return [[prefix, node]];
  return Object.entries(node).flatMap(([key, value]) => flatten(value, prefix ? `${prefix}.${key}` : key));
}
const zh = new Map(flatten(resources.zh.translation));
const en = new Map(flatten(resources.en.translation));

it("provides matching Chinese and English keys and interpolation fields", () => {
  expect([...zh.keys()].sort()).toEqual([...en.keys()].sort());
  const fields = (text: string) => [...text.matchAll(/{{\s*([^}]+?)\s*}}/g)].map((match) => match[1]).sort();
  for (const [key, text] of zh) {
    expect(text.trim(), key).not.toBe("");
    expect(fields(text), key).toEqual(fields(en.get(key) ?? ""));
  }
});

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(path) && !/\.test\./.test(path) ? [path] : [];
  });
}

it("resolves literal translation keys used by the frontend in both languages", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const namespaces = new Set(Object.keys(resources.zh.translation));
  const missing: string[] = [];
  for (const path of sources(root)) {
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteral(node) && namespaces.has(node.text.split(".")[0] ?? "")) {
        if (node.text.includes(".") && (!zh.has(node.text) || !en.has(node.text))) missing.push(`${path}: ${node.text}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  expect(missing).toEqual([]);
});
