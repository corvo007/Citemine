import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { projectRegions } from "@/Lib/ObjectProjection";

async function main() {
  const regions = await extractWithLocalDocling(
    "data/papers/17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf",
  );
  const tables = regions.filter((r) => r.type === "table");
  console.log(tables.length + " tables found\n");

  for (let i = 0; i < tables.length; i++) {
    const t = tables[i]!;
    console.log(`=== Table ${i + 1} (page ${t.pageNum + 1}, ${t.content.length} chars) ===`);
    console.log("Caption:", t.caption ?? "(none)");
    console.log("Content:");
    console.log(t.content.slice(0, 500));
    if (t.content.length > 500) console.log("...");
    console.log("");

    const projected = projectRegions([t], "ProteinDJ Paper");
    const obj = projected[0]!;
    console.log("Projected → " + obj.views.length + " views:");
    for (const v of obj.views) {
      console.log(`  [${v.viewType}] ${v.content.length}c: ${v.content.slice(0, 120)}`);
    }
    console.log("\n");
  }
  process.exit(0);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
