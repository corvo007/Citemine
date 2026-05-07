/**
 * Debug: find exactly where tables live in the XML tree
 * Usage: npx tsx scripts/test-table-debug2.ts
 */
import { http } from "@/Lib/HttpClient";

async function main() {
  // Elsevier: find ce:table in raw XML context
  console.log("=== Elsevier: ce:table context in raw XML ===");
  const eResp = await http.fetch("https://api.elsevier.com/content/article/doi/10.1016/j.jconrel.2023.12.054", {
    timeout: 30000,
    headers: {
      "X-ELS-APIKey": "91b0b2cde5b5102e9a1c6e5b67905940",
      "X-ELS-Insttoken": "7f756c062dc8f01c5d637d37f9d6076a",
      Accept: "text/xml",
    },
  });
  const eXml = await eResp.text();

  // Show 200 chars before each <ce:table to see parent context
  const re = /<ce:table/g;
  let match;
  let i = 0;
  while ((match = re.exec(eXml)) !== null) {
    i++;
    const start = Math.max(0, match.index - 200);
    const context = eXml.slice(start, match.index + 50).replace(/\n/g, " ");
    console.log(`\n#${i} at offset ${match.index}:`);
    console.log(`  ...${context.slice(-150)}`);
  }

  // Springer: find table-wrap context
  console.log("\n\n=== Springer: table-wrap context in raw XML ===");
  const sResp = await http.fetch(
    "https://api.springernature.com/openaccess/jats?q=doi:10.1186/s13321-024-00807-2&api_key=974c18ba3f18481950932676e87e7043",
    { timeout: 30000 },
  );
  const sXml = await sResp.text();

  const re2 = /<table-wrap/g;
  let match2;
  let j = 0;
  while ((match2 = re2.exec(sXml)) !== null) {
    j++;
    const start = Math.max(0, match2.index - 200);
    const context = sXml.slice(start, match2.index + 50).replace(/\n/g, " ");
    console.log(`\n#${j} at offset ${match2.index}:`);
    // Show parent tags in the context
    const parents = context.match(/<(\/?)([a-z:]+[-a-z]*)/gi) || [];
    console.log(`  Parent tags: ${parents.slice(-8).join(" → ")}`);
  }
}

main().catch(console.error);
