/**
 * Debug Elsevier float table extraction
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

async function main() {
  const eResp = await http.fetch("https://api.elsevier.com/content/article/doi/10.1016/j.jconrel.2023.12.054", {
    timeout: 30000,
    headers: {
      "X-ELS-APIKey": "91b0b2cde5b5102e9a1c6e5b67905940",
      "X-ELS-Insttoken": "7f756c062dc8f01c5d637d37f9d6076a",
      Accept: "text/xml",
    },
  });
  const eXml = await eResp.text();
  const eTree = orderParser.parse(eXml) as unknown[];

  // Check ce:floats
  const floats = findNestedPO(eTree, "ce:floats");
  console.log("ce:floats found:", floats != null);
  if (floats) {
    console.log("ce:floats children count:", floats.length);
    for (const child of floats.slice(0, 10)) {
      if (child == null || typeof child !== "object") continue;
      const keys = Object.keys(child as PONode).filter((k) => k !== ":@");
      console.log("  child tag:", keys.join(", "));
    }
  }

  // Check what tag name tables actually have
  const ceTable = findNestedPO(eTree, "ce:table");
  console.log("\nfindNestedPO('ce:table'):", ceTable != null);

  // Try without namespace prefix
  const table = findNestedPO(eTree, "table");
  console.log("findNestedPO('table'):", table != null);

  // Check what's inside ce:floats more carefully
  if (floats) {
    for (const child of floats) {
      if (child == null || typeof child !== "object") continue;
      const obj = child as PONode;
      for (const key of Object.keys(obj)) {
        if (key === ":@") {
          console.log("\n  attrs:", JSON.stringify(obj[key]).slice(0, 200));
        } else if (key !== "#text") {
          console.log("  tag:", key, "children:", Array.isArray(obj[key]) ? (obj[key] as unknown[]).length : "not-array");
          // Show first child tags
          if (Array.isArray(obj[key])) {
            for (const grandchild of (obj[key] as unknown[]).slice(0, 5)) {
              if (grandchild == null || typeof grandchild !== "object") continue;
              const gKeys = Object.keys(grandchild as PONode).filter((k) => k !== ":@");
              console.log("    grandchild tag:", gKeys.join(", "));
            }
          }
        }
      }
    }
  }
}

main().catch(console.error);
