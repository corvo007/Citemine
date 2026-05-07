/**
 * Debug: trace the orderParser path to find where tables are lost
 * Usage: npx tsx scripts/test-table-debug.ts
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

function collectTags(children: unknown[], depth = 0): void {
  for (const child of children) {
    if (child == null || typeof child !== "object") continue;
    const obj = child as PONode;
    for (const key of Object.keys(obj)) {
      if (key === ":@" || key === "#text") continue;
      console.log("  ".repeat(depth) + key);
      if (depth < 4 && Array.isArray(obj[key])) {
        collectTags(obj[key] as unknown[], depth + 1);
      }
    }
  }
}

async function main() {
  // Test Springer
  console.log("=== Springer JATS ===");
  const sUrl =
    "https://api.springernature.com/openaccess/jats?q=doi:10.1186/s13321-024-00807-2&api_key=974c18ba3f18481950932676e87e7043";
  const sResp = await http.fetch(sUrl, { timeout: 30000 });
  let sXml = await sResp.text();
  // Strip DOCTYPE like the parser does
  sXml = sXml.replace(/<!DOCTYPE[\s\S]*?]>/, "");

  const sTree = orderParser.parse(sXml) as unknown[];
  console.log("Root tags:");
  collectTags(sTree, 0);

  const body = findNestedPO(sTree, "body");
  console.log("\nfindNestedPO('body'):", body != null ? `found (${(body as unknown[]).length} children)` : "NOT FOUND");

  if (body) {
    // Count sec and table-wrap at any depth
    const secChildren = (body as unknown[]).filter(
      (c) => c != null && typeof c === "object" && "sec" in (c as object),
    );
    console.log("Direct sec children:", secChildren.length);

    // Look for table-wrap anywhere in body
    const tw = findNestedPO(body as unknown[], "table-wrap");
    console.log("findNestedPO('table-wrap'):", tw != null ? "found" : "NOT FOUND");

    // Show first 2 levels of first sec
    if (secChildren.length > 0) {
      console.log("\nFirst sec structure (2 levels):");
      const firstSec = (secChildren[0] as PONode)["sec"] as unknown[];
      for (const child of firstSec.slice(0, 10)) {
        if (child == null || typeof child !== "object") continue;
        const tag = Object.keys(child as object).find((k) => k !== ":@");
        console.log("  " + tag);
      }
    }
  }

  // Test Elsevier
  console.log("\n=== Elsevier ===");
  const eUrl = "https://api.elsevier.com/content/article/doi/10.1016/j.jconrel.2023.12.054";
  const eResp = await http.fetch(eUrl, {
    timeout: 30000,
    headers: {
      "X-ELS-APIKey": "91b0b2cde5b5102e9a1c6e5b67905940",
      "X-ELS-Insttoken": "7f756c062dc8f01c5d637d37f9d6076a",
      Accept: "text/xml",
    },
  });
  const eXml = await eResp.text();
  const eTree = orderParser.parse(eXml) as unknown[];

  const ceSections = findNestedPO(eTree, "ce:sections");
  console.log(
    "findNestedPO('ce:sections'):",
    ceSections != null ? `found (${(ceSections as unknown[]).length} children)` : "NOT FOUND",
  );

  if (ceSections) {
    const ceSecChildren = (ceSections as unknown[]).filter(
      (c) => c != null && typeof c === "object" && "ce:section" in (c as object),
    );
    console.log("Direct ce:section children:", ceSecChildren.length);

    const ceTable = findNestedPO(ceSections as unknown[], "ce:table");
    console.log("findNestedPO('ce:table'):", ceTable != null ? "found" : "NOT FOUND");

    // Show tags in first section
    if (ceSecChildren.length > 0) {
      console.log("\nFirst ce:section child tags:");
      const firstCeSec = (ceSecChildren[0] as PONode)["ce:section"] as unknown[];
      for (const child of firstCeSec.slice(0, 10)) {
        if (child == null || typeof child !== "object") continue;
        const tag = Object.keys(child as object).find((k) => k !== ":@");
        console.log("  " + tag);
      }
    }
  }
}

main().catch(console.error);
