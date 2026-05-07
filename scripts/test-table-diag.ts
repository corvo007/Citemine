/**
 * Diagnostic: check if test papers actually have tables in their raw XML/HTML
 * Usage: npx tsx scripts/test-table-diag.ts
 */
import { http } from "@/Lib/HttpClient";

async function main() {
  // Springer
  console.log("--- Springer raw XML ---");
  const sUrl =
    "https://api.springernature.com/openaccess/jats?q=doi:10.1186/s13321-024-00807-2&api_key=974c18ba3f18481950932676e87e7043";
  const sResp = await http.fetch(sUrl, { timeout: 30000 });
  const sXml = await sResp.text();
  console.log("XML length:", sXml.length);
  console.log("table-wrap count:", (sXml.match(/<table-wrap/g) || []).length);
  console.log("table count:", (sXml.match(/<table[ >]/g) || []).length);

  // Elsevier
  console.log("\n--- Elsevier raw XML ---");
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
  console.log("XML length:", eXml.length);
  console.log("ce:table count:", (eXml.match(/<ce:table/g) || []).length);
  console.log("ce:entry count:", (eXml.match(/<ce:entry/g) || []).length);

  // If no tables, suggest papers with tables
  if ((sXml.match(/<table-wrap/g) || []).length === 0) {
    console.log("\nSpringer paper has no tables — need to pick a different DOI");
  }
  if ((eXml.match(/<ce:table/g) || []).length === 0) {
    console.log("Elsevier paper has no tables — need to pick a different DOI");
  }
}

main().catch(console.error);
