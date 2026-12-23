import type Database from "better-sqlite3";

/**
 * One step that brings a database from the version before it to its own version. It runs inside
 * a transaction with foreign keys off, so a step may rebuild a table (create new, copy, drop old,
 * rename) as SQLite's ALTER TABLE procedure needs; foreign keys are checked before commit.
 */
export interface Migration {
  /** What the step changes, for the log. */
  readonly name: string;
  readonly up: (sqlite: InstanceType<typeof Database>) => void;
}

/**
 * Ordered migrations; the database's version (`PRAGMA user_version`) is how many of them it has.
 * Append only, never edit or reorder a step that has shipped. A new database is created at the
 * latest version straight from Schema.ts, so every step must also be reflected in Schema.ts.
 *
 * Empty until release (docs/plans/2026-10-31-schema-single-source.md §6): before then a schema
 * change reaches the one existing database by `yarn db:push`, and no step is written.
 */
export const MIGRATIONS: readonly Migration[] = [];
