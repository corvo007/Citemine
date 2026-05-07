/**
 * Debug: find table parent chain in XML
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

function findPathTo(tree: unknown[], target: string, path: string[] = []): string[][] {
  const results: string[][] = [];
  for (const node of tree) {
    if (node == null || typeof node !== "object") continue;
    const obj = node as PONode;
    for (const key of Object.keys(obj)) {
      if (key === ":@" || key === "#text") continue;
      const newPath = [...path, key];
      if (key === target) {
        results.push(newPath);
      }
      if (Array.isArray(obj[key])) {
        results.push(...findPathTo(obj[key] as unknown[], target, newPath));
      }
    }
  }
  return results;
}

function findAllTagsInSection(secChildren: unknown[]): string[] {
  const tags: string[] = [];
  for (const child of secChildren) {
    if (child == null || typeof child !== "object") continue;
    for (const key of Object.keys(child as PONode)) {
      if (key !== ":@" && key !== "#text") tags.push(key);
    }
  }
  return tags;
}

async function main() {
  // Springer: find path to table-wrap
  console.log("=== Springer: path to table-wrap ===");
  const sResp = await http.fetch(
    "https://api.springernature.com/openaccess/jats?q=doi:10.1186/s13321-024-00807-2&api_key=974c18ba3f18481950932676e87e7043",
    { timeout: 30000 },
  );
  let sXml = await sResp.text();
  sXml = sXml.replace(/<!DOCTYPE[\s\S]*?]>/, "");
  const sTree = orderParser.parse(sXml) as unknown[];
  const paths = findPathTo(sTree, "table-wrap");
  for (const p of paths) console.log("  " + p.join(" → "));

  // Also show all direct child tags of each sec that contains table-wrap
  console.log("\n=== Springer: sec children containing table-wrap ===");
  function findSecsWithTable(tree: unknown[]): void {
    for (const node of tree) {
      if (node == null || typeof node !== "object") continue;
      const obj = node as PONode;
      if ("sec" in obj) {
        const children = obj["sec"] as unknown[];
        const tags = findAllTagsInSection(children);
        if (tags.includes("table-wrap")) {
          console.log("  sec child tags:", tags.join(", "));
        }
        findSecsWithTable(children);
      }
      for (const [key, val] of Object.entries(obj)) {
        if (key !== ":@" && key !== "#text" && key !== "sec" && Array.isArray(val)) {
          findSecsWithTable(val);
        }
      }
    }
  }
  findSecsWithTable(sTree);

  // Elsevier: find path to ce:table
  console.log("\n=== Elsevier: path to ce:table ===");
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
  const ePaths = findPathTo(eTree, "ce:table");
  for (const p of ePaths) console.log("  " + p.join(" → "));
}

main().catch(console.error);
