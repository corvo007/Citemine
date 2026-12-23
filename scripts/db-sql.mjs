/**
 * scripts/db-sql.mjs — the tables and indexes of src/DB/Schema.ts as the SQL the daemon runs at
 * startup (src/DB/SchemaSql.ts). Schema.ts is the only place tables are defined; run this after
 * changing it, then bring an existing database along with `yarn db:push`.
 *
 *   node scripts/db-sql.mjs           write src/DB/SchemaSql.ts
 *   node scripts/db-sql.mjs --check   fail when src/DB/SchemaSql.ts is out of date
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const target = join(root, "src", "DB", "SchemaSql.ts");

const exported = execFileSync(join(root, "node_modules", ".bin", "drizzle-kit"), ["export", "--sql"], {
  cwd: root,
  encoding: "utf8",
});
// Each statement is made safe to run on a database that already has it.
const statements = exported
  .split(/;\s*\n/)
  .map((statement) => statement.trim().replace(/;$/, ""))
  .filter((statement) => statement.length > 0)
  .map((statement) =>
    statement
      .replace(/^CREATE TABLE /, "CREATE TABLE IF NOT EXISTS ")
      .replace(/^CREATE (UNIQUE )?INDEX /, (_, unique) => `CREATE ${unique ?? ""}INDEX IF NOT EXISTS `),
  );
if (statements.some((statement) => !/^CREATE (TABLE|(UNIQUE )?INDEX) IF NOT EXISTS /.test(statement))) {
  throw new Error(`drizzle-kit export produced a statement this script does not know:\n${exported}`);
}

const source = `// Generated from src/DB/Schema.ts by \`yarn db:sql\` (scripts/db-sql.mjs); do not edit.

/** Every table and index of Schema.ts, each statement safe to run on a database that already has it. */
export const SCHEMA_STATEMENTS: readonly string[] = [
${statements.map((statement) => `  ${JSON.stringify(statement)},`).join("\n")}
];
`;

if (process.argv.includes("--check")) {
  const current = existsSync(target) ? readFileSync(target, "utf8") : "";
  if (current !== source) {
    console.error("src/DB/SchemaSql.ts is out of date with src/DB/Schema.ts: run yarn db:sql");
    process.exit(1);
  }
} else {
  writeFileSync(target, source);
  console.log(`src/DB/SchemaSql.ts: ${statements.length} statements`);
}
