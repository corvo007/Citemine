import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "citemine-pdf-dedup-"));
process.env.CITEMINE_DATA_DIR = dir;
const parsePdf = mock.fn(async () => {
  throw new Error("OCR must run for new or metadata-only content");
});
mock.module("../src/Services/Ingestion/OCR.ts", { namedExports: { parsePdf } });
const { initializeDatabase } = await import("../src/DB/Seed");
await initializeDatabase();
const { sqlite } = await import("../src/DB/Client");
const { ingestPaperCore } = await import("../src/Services/Ingestion/Ingestion");
sqlite.prepare("INSERT INTO libraries(id,display_name) VALUES('target','Target')").run();

test("browser PDF of an indexed HTML DOI reuses evidence without overwriting it", async () => {
  sqlite
    .prepare(
      "INSERT INTO works(id,file_location,title,doi,source_mode,embedding_status,fulltext_source,content_hash) VALUES(?,?,?,?,?,?,?,?)",
    )
    .run(
      "existing",
      "https://publisher.example/article",
      "Existing title",
      "10.1234/existing",
      "online",
      "ready",
      "html_api",
      "original-html-hash",
    );
  sqlite.prepare("INSERT INTO library_works(library_id,work_id) VALUES('default','existing')").run();
  const path = join(dir, "downloaded.pdf");
  writeFileSync(path, "%PDF-a distinct downloaded file");
  const result = await ingestPaperCore(
    {
      workId: "new-browser-id",
      pdfPath: path,
      sourceMode: "online",
      metadata: { doi: "10.1234/existing", title: "Incoming title" },
    },
    undefined,
    "target",
  );
  assert.equal(result.workId, "existing");
  assert.equal(result.isDuplicate, true);
  assert.equal(result.contentHash, "original-html-hash");
  assert.equal(parsePdf.mock.callCount(), 0);
  assert.deepEqual(
    sqlite.prepare("SELECT title,content_hash,fulltext_source,embedding_status FROM works WHERE id='existing'").get(),
    {
      title: "Existing title",
      content_hash: "original-html-hash",
      fulltext_source: "html_api",
      embedding_status: "ready",
    },
  );
  assert.equal(
    (sqlite.prepare("SELECT count(*) n FROM library_works WHERE work_id='existing'").get() as { n: number }).n,
    2,
  );
});

test("metadata-only DOI is still sent through OCR for an upgrade", async () => {
  sqlite
    .prepare("INSERT INTO works(id,file_location,doi,source_mode,embedding_status,fulltext_source) VALUES(?,?,?,?,?,?)")
    .run(
      "metadata-only",
      "https://publisher.example/abstract",
      "10.1234/abstract",
      "online",
      "not_required",
      "abstract_only",
    );
  sqlite.prepare("INSERT INTO library_works(library_id,work_id) VALUES('default','metadata-only')").run();
  const path = join(dir, "upgrade.pdf");
  writeFileSync(path, "%PDF-new body");
  await assert.rejects(
    ingestPaperCore(
      { workId: "upgrade", pdfPath: path, sourceMode: "online", metadata: { doi: "10.1234/abstract" } },
      undefined,
      "target",
    ),
    /OCR must run/,
  );
});
