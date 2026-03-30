import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";

async function main() {
  const regions = await extractWithLocalDocling(
    "data/papers/17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf",
  );
  console.log("Total regions:", regions.length);

  const ti = regions.filter((r) => r.type === "table" || r.type === "image");
  console.log("\nTables + Images:", ti.length);
  for (const r of ti) {
    const cap = r.caption ? `"${r.caption.slice(0, 100)}"` : "null";
    console.log(`  p${r.pageNum} [${r.type}] caption=${cap}`);
  }

  const headings = regions.filter((r) => r.caption != null && r.type === "text").slice(0, 8);
  console.log("\nSection headings:", headings.length);
  for (const r of headings) {
    console.log(`  p${r.pageNum}: "${r.caption!.slice(0, 80)}"`);
  }
}

main().catch(console.error);
