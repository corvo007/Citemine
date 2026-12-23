import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { sqlite, DATA_DIR } from "@/DB/Client";
import { MIGRATIONS } from "@/DB/Migrations";
import { StartupError } from "@/Lib/Errors/StartupError";
import { log } from "@/Lib/Logger";

const versionSchema = z.number().int().nonnegative();

function schemaVersion(): number {
  return versionSchema.parse(sqlite.pragma("user_version", { simple: true }));
}

function isEmptyDatabase(): boolean {
  const row = sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").get();
  return z.object({ n: z.number() }).parse(row).n === 0;
}

/**
 * Bring the database to the latest schema version. A new database is built at the latest version
 * by `createSchema` (Schema.ts and the FTS tables); an existing one runs the migrations past its
 * version, after a backup, and then `createSchema`, whose statements only add what is missing.
 * A database from a newer CiteMine stops the start: its schema is unknown to this build.
 */
export function bringSchemaUpToDate(createSchema: () => void): void {
  const latest = MIGRATIONS.length;
  if (isEmptyDatabase()) {
    sqlite.transaction(() => {
      createSchema();
      sqlite.pragma(`user_version = ${latest}`);
    })();
    log.info({ module: "DB" }, `Created a new database at schema version ${latest}`);
    return;
  }

  const current = schemaVersion();
  if (current > latest) {
    // Shown as is in the desktop dialog and the container log, so it says what to do, not the version numbers.
    throw new StartupError(
      "DATA_NEWER_THAN_APP",
      "This data was saved by a newer version of CiteMine, and this version cannot open it. Open it with the " +
        "newer version, or restore a backup from before that update (it will not include changes made since)." +
        `\n\nData directory\n${DATA_DIR}\n\nBackups\n${join(DATA_DIR, "backups")}`,
      { cause: new Error(`app.db is at schema version ${current}; this build knows up to ${latest}`) },
    );
  }
  if (current < latest) runMigrations(current, latest);
  createSchema();
}

function runMigrations(from: number, to: number): void {
  const backupDir = join(DATA_DIR, "backups");
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = join(backupDir, `app-v${from}-before-migration-${stamp}.db`);
  sqlite.prepare("VACUUM INTO ?").run(backupPath);
  log.info({ module: "DB" }, `Migrating schema ${from} → ${to}; backup at ${backupPath}`);

  // Foreign keys cannot be switched inside a transaction; off, a step can rebuild a table
  // without cascading deletes, and foreign_key_check catches what the step broke.
  sqlite.pragma("foreign_keys = OFF");
  try {
    for (let version = from; version < to; version++) {
      const migration = MIGRATIONS[version];
      if (migration == null) throw new Error(`Missing migration ${version + 1}`);
      const applied = sqlite
        .transaction(() => {
          // Another process may have migrated since this one read the version.
          if (schemaVersion() !== version) return false;
          migration.up(sqlite);
          const violations = sqlite.pragma("foreign_key_check");
          if (Array.isArray(violations) && violations.length > 0) {
            throw new Error(`Migration ${version + 1} (${migration.name}) breaks ${violations.length} foreign keys`);
          }
          sqlite.pragma(`user_version = ${version + 1}`);
          return true;
        })
        .immediate();
      if (applied) log.info({ module: "DB" }, `Applied migration ${version + 1}: ${migration.name}`);
    }
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }
}
