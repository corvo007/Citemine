/**
 * Debug: check morerows attribute in PO format
 */
import { XMLParser } from "fast-xml-parser";
import { http } from "@/Lib/HttpClient";

const orderParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false,
  processEntities: false,
});

type PONode = Record<string, unknown>;

function findNestedPO(tree: unknown[], tag: string): unknown[] | null {
  for (const node of tree) {
    if (node == null || typeof node !== "object") continue;
    const obj = node as PONode;
    if (tag in obj) return obj[tag] as unknown[];
    for (const [key, val] of Object.entries(obj)) {
      if (key === ":@" || key === "#text") continue;
      if (Array.isArray(val)) {
        const found = findNestedPO(val, tag);
        if (found != null) return found;
      }
    }
  }
  return null;
}

function findAllChildrenPO(children: unknown[], tag: string): unknown[][] {
  const results: unknown[][] = [];
  for (const child of children) {
    if (child != null && typeof child === "object" && tag in (child as PONode))
      results.push((child as PONode)[tag] as unknown[]);
  }
  return results;
}

async function main() {
  const resp = await http.fetch("https://api.elsevier.com/content/article/doi/10.1016/j.jconrel.2023.12.054", {
    timeout: 30000,
    headers: {
      "X-ELS-APIKey": "91b0b2cde5b5102e9a1c6e5b67905940",
      "X-ELS-Insttoken": "7f756c062dc8f01c5d637d37f9d6076a",
      Accept: "text/xml",
    },
  });
  const xml = await resp.text();
  const tree = orderParser.parse(xml) as unknown[];

  // Find first ce:table in ce:floats
  const floats = findNestedPO(tree, "ce:floats");
  if (!floats) { console.log("no floats"); return; }

  // Get second table (Table 2, which has the clinical trials)
  let tableCount = 0;
  for (const child of floats) {
    if (child == null || typeof child !== "object") continue;
    if (!("ce:table" in (child as PONode))) continue;
    tableCount++;
    if (tableCount !== 2) continue; // Skip to Table 2

    const tableChildren = (child as PONode)["ce:table"] as unknown[];
    const tgroup = findNestedPO(tableChildren, "tgroup") ?? findNestedPO(tableChildren, "ce:tgroup");
    if (!tgroup) { console.log("no tgroup"); return; }

    const tbody = findNestedPO(tgroup, "tbody") ?? findNestedPO(tgroup, "ce:tbody");
    if (!tbody) { console.log("no tbody"); return; }

    const rows = findAllChildrenPO(tbody, "row").length > 0
      ? findAllChildrenPO(tbody, "row")
      : findAllChildrenPO(tbody, "ce:row");
    console.log("Table 2 body rows:", rows.length);

    // Show first 3 rows with their entry attributes
    for (let r = 0; r < Math.min(3, rows.length); r++) {
      const rowChildren = rows[r]!;
      console.log(`\nRow ${r}:`);
      for (const entryNode of rowChildren) {
        if (entryNode == null || typeof entryNode !== "object") continue;
        const obj = entryNode as PONode;
        const tag = Object.keys(obj).find(k => k !== ":@");
        if (tag !== "entry" && tag !== "ce:entry") continue;
        const attrs = obj[":@"] as PONode | undefined;
        const text = JSON.stringify(obj[tag]).slice(0, 80);
        console.log(`  ${tag}: attrs=${JSON.stringify(attrs)} text=${text}`);
      }
    }
  }
}

main().catch(console.error);
