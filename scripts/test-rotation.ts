import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";

const tests = [
  { name: "335e (4 rotated tables)", file: "data/papers/335ef9432271f76b651f13ce0eb0320328eeeaa46a42d987ba805779edcdf308.pdf" },
  { name: "0f51 (rotated PROTAC table)", file: "data/papers/0f51d0f7e1d75788283b40e0c10770b2e146f90b94e81caa647a28eb9baef001.pdf" },
  { name: "e2e8 (rotated clinical table)", file: "data/papers/e2e885a582b586997d6ce32a89bc6633cdc5d2838e56816065f37655e53f3fd5.pdf" },
];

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

for (const t of tests) {
  console.log("\n" + "=".repeat(60));
  console.log(t.name);
  console.log("=".repeat(60));

  try {
    const regions = await extractWithLocalDocling(t.file);
    const tables = regions.filter((r) => r.type === "table");

    console.log(tables.length + " tables found");
    for (let i = 0; i < tables.length; i++) {
      const tbl = tables[i]!;
      const quality = assessQuality(tbl.content);
      const rows = tbl.content.split("\n").filter((l) => l.startsWith("|") && !l.includes("---"));
      const cols = (rows[0] ?? "").split("|").filter((c) => c.trim().length > 0).length;
      console.log(`  Table ${i + 1}: p${tbl.pageNum + 1} ${quality} (${rows.length}rows x ${cols}cols, ${tbl.content.length}chars)`);
      console.log(`  Preview: ${tbl.content.slice(0, 200).replace(/\n/g, "  ")}`);
      console.log();
    }
  } catch (err) {
    console.error(`  ERROR: ${(err as Error).message.slice(0, 100)}`);
  }
}

process.exit(0);
