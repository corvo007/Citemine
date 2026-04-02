/**
 * Check table extraction quality using TATR mode on random PDFs.
 * Usage: npx tsx scripts/check-tables-tatr.ts [count]
 */
import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { readdirSync } from "fs";
import { join } from "node:path";

const PDF_DIR = "data/papers";
const count = parseInt(process.argv[2] ?? "100");

function assessQuality(markdown: string): "good" | "bad" | "empty" {
  if (!markdown.includes("|") || !markdown.includes("---")) return "empty";
  const rows = markdown.split("\n").filter((l) => l.trim().startsWith("|"));
  const dataRows = rows.filter((l) => !l.includes("---"));
  if (dataRows.length < 2) return "bad";
  const firstRow = dataRows[0] ?? "";
  if (firstRow.length > 300) return "bad";
  const cells = firstRow.split("|").filter((c) => c.trim().length > 0);
  if (cells.length < 2) return "bad";
  return "good";
}

async function main() {
  const allPdfs = readdirSync(PDF_DIR).filter((f) => f.endsWith(".pdf"));
  const shuffled = allPdfs.sort(() => Math.random() - 0.5).slice(0, count);

  let totalTables = 0;
  let goodTables = 0;
  let badTables = 0;
  let pdfsWithTables = 0;

  for (const file of shuffled) {
    const name = file.slice(0, 12);
    try {
      const regions = await extractWithLocalDocling(join(PDF_DIR, file), { tableRecognizer: "tatr" });
      const tables = regions.filter((r) => r.type === "table");
      if (tables.length === 0) continue;
      pdfsWithTables++;

      let fileGood = 0;
      for (const t of tables) {
        totalTables++;
        const q = assessQuality(t.content);
        if (q === "good") { goodTables++; fileGood++; }
        else badTables++;
      }
      console.log(`${name}: ${tables.length} tables (${fileGood} good)`);
    } catch {
      // scanned PDF or other error
    }
  }

  console.log(`\n=== Summary (TATR mode) ===`);
  console.log(`PDFs scanned: ${count}`);
  console.log(`PDFs with tables: ${pdfsWithTables}`);
  console.log(`Total tables: ${totalTables}`);
  console.log(`Good: ${goodTables} (${totalTables > 0 ? Math.round((goodTables / totalTables) * 100) : 0}%)`);
  console.log(`Bad/empty: ${badTables} (${totalTables > 0 ? Math.round((badTables / totalTables) * 100) : 0}%)`);
  process.exit(0);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
