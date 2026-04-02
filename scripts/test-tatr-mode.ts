import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";

function assessQuality(md: string): "good" | "bad" {
  if (!md.includes("|") || !md.includes("---")) return "bad";
  const rows = md.split("\n").filter((l) => l.trim().startsWith("|"));
  const dataRows = rows.filter((l) => !l.includes("---"));
  if (dataRows.length < 2) return "bad";
  if ((dataRows[0]?.length ?? 0) > 300) return "bad";
  const cols = (dataRows[0] ?? "").split("|").filter((c) => c.trim().length > 0).length;
  if (cols < 2) return "bad";
  return "good";
}

const tests = [
  { name: "335e (rotated)", file: "data/papers/335ef9432271f76b651f13ce0eb0320328eeeaa46a42d987ba805779edcdf308.pdf" },
  { name: "1b64 (1-col collapse)", file: "data/papers/1b6405a782356b5b00ffc715f771b045cc978a48e67c3c5caeab3b9185f6e40d.pdf" },
  { name: "faf7 (Key Resources)", file: "data/papers/faf7b6601e164a78935cfdf473a214345e3f4c5850594e3344fe8ac169cae121.pdf" },
];

for (const t of tests) {
  console.log("\n" + "=".repeat(50));
  console.log(t.name + " — TATR mode");

  try {
    const regions = await extractWithLocalDocling(t.file, { tableRecognizer: "tatr" });
    const tables = regions.filter((r) => r.type === "table");
    let good = 0;
    for (const tbl of tables) {
      const q = assessQuality(tbl.content);
      if (q === "good") good++;
      const rows = tbl.content.split("\n").filter((l) => l.startsWith("|") && !l.includes("---"));
      const cols = (rows[0] ?? "").split("|").filter((c) => c.trim().length > 0).length;
      console.log(`  p${tbl.pageNum + 1}: ${q} (${rows.length}r x ${cols}c, ${tbl.content.length}ch)`);
    }
    console.log(`  → ${good}/${tables.length} good`);
  } catch (err) {
    console.error(`  ERROR: ${(err as Error).message.slice(0, 100)}`);
  }
}

process.exit(0);
