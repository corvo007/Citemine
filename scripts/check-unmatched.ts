import { db } from "@/DB/Client";
import { works, libraryWorks } from "@/DB/Schema";
import { eq, inArray } from "drizzle-orm";
import { writeFileSync } from "fs";

const libId = "dr-dr-test-1777369116511";
const all = db
  .select({ id: works.id, title: works.title, authors: works.authors, year: works.year })
  .from(works)
  .where(inArray(works.id, db.select({ workId: libraryWorks.workId }).from(libraryWorks).where(eq(libraryWorks.libraryId, libId))))
  .all();

const lines: string[] = [`TOTAL papers in ${libId}: ${all.length}`];

for (const name of ["Jozic", "Vaidya", "Cao", "Yang", "Baek"]) {
  const hits = all.filter(
    (r) => (r.authors ?? "").includes(name) || (r.title ?? "").includes(name),
  );
  lines.push(`\n${name}: ${hits.length} matches`);
  for (const r of hits) {
    const a = typeof r.authors === "string" ? JSON.parse(r.authors).slice(0, 3).join(", ") : "";
    lines.push(`  ${r.year ?? "?"} | ${a} | ${(r.title ?? "").slice(0, 90)}`);
  }
}

writeFileSync("data/unmatched-check.txt", lines.join("\n"), "utf-8");
console.log("Written to data/unmatched-check.txt");
