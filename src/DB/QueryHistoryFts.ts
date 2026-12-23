import { sqlite } from "@/DB/Client";

/** Substring index for titles, questions and answers, including text without word boundaries. */
export function createQueryHistoryFts(): void {
  sqlite.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS query_history_fts USING fts5(
      title, question, answer, tokenize='trigram', content='queries', content_rowid='rowid'
    );
    CREATE TRIGGER IF NOT EXISTS query_history_fts_insert AFTER INSERT ON queries BEGIN
      INSERT INTO query_history_fts(rowid, title, question, answer)
      VALUES (new.rowid, new.title, new.question, new.answer);
    END;
    CREATE TRIGGER IF NOT EXISTS query_history_fts_delete AFTER DELETE ON queries BEGIN
      INSERT INTO query_history_fts(query_history_fts, rowid, title, question, answer)
      VALUES ('delete', old.rowid, old.title, old.question, old.answer);
    END;
    CREATE TRIGGER IF NOT EXISTS query_history_fts_update AFTER UPDATE OF title, question, answer ON queries
    WHEN old.title IS NOT new.title OR old.question IS NOT new.question OR old.answer IS NOT new.answer BEGIN
      INSERT INTO query_history_fts(query_history_fts, rowid, title, question, answer)
      VALUES ('delete', old.rowid, old.title, old.question, old.answer);
      INSERT INTO query_history_fts(rowid, title, question, answer)
      VALUES (new.rowid, new.title, new.question, new.answer);
    END;
  `);
}
