import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataDir = mkdtempSync(join(tmpdir(), "citemine-protocol-"));
process.env["CITEMINE_DATA_DIR"] = dataDir;
process.env["LOG_LEVEL"] = "silent";

test.after(async () => {
  try {
    const { sqlite } = await import("../../src/DB/Client.ts");
    sqlite.close();
  } catch {
    // DB module may not have been imported if the test failed very early.
  }
  rmSync(dataDir, { recursive: true, force: true });
});

test("database schema stores context work IDs for frontend evidence links", async () => {
  const { initializeDatabase } = await import("../../src/DB/Seed.ts");
  const { sqlite } = await import("../../src/DB/Client.ts");

  await initializeDatabase();

  const columns = sqlite.prepare("PRAGMA table_info(contexts)").all() as Array<{ name: string }>;
  assert.ok(
    columns.some((column) => column.name === "work_id"),
    "contexts table should include work_id so evidence can link to paper/pdf resources after replay",
  );
});

test("query replay repository returns frontend evidence resource links", async () => {
  const { initializeDatabase } = await import("../../src/DB/Seed.ts");
  const { db } = await import("../../src/DB/Client.ts");
  const { works, queries, contexts } = await import("../../src/DB/Schema.ts");
  const { getQueryWithContexts } = await import("../../src/Services/Query/QueryRepository.ts");

  await initializeDatabase();

  db.insert(works)
    .values({
      id: "paper_frontend_protocol",
      fileLocation: "data/papers/paper_frontend_protocol.pdf",
      title: "Frontend Protocol Paper",
      doi: "10.1000/frontend",
      authors: JSON.stringify(["Ada Lovelace"]),
      year: 2026,
      journal: "Protocol Journal",
      pdfUrl: "https://example.test/paper.pdf",
      landingPageUrl: "https://example.test/article",
      sourceMode: "local",
      embeddingStatus: "ready",
      fulltextSource: "pdf_ocr",
    })
    .run();
  db.insert(queries)
    .values({
      id: "query_frontend_protocol",
      question: "What links should replay include?",
      searchMode: "local",
      libraryId: "default",
      status: "done",
    })
    .run();
  db.insert(contexts)
    .values({
      queryId: "query_frontend_protocol",
      id: "ctx_frontend_protocol",
      workId: "paper_frontend_protocol",
      summary: "Evidence summary",
      score: 9000,
      docTitle: "Frontend Protocol Paper",
      docAuthors: JSON.stringify(["Ada Lovelace"]),
      docYear: 2026,
      docJournal: "Protocol Journal",
      docDoi: "10.1000/frontend",
      fullTextAvailable: 1,
      rank: 1,
    })
    .run();

  const result = getQueryWithContexts("query_frontend_protocol");
  assert.ok(result);
  assert.equal(result.contexts[0]?.paperId, "paper_frontend_protocol");
  assert.equal(result.contexts[0]?.pdfUrl, "/api/papers/paper_frontend_protocol/pdf");
  assert.equal(result.contexts[0]?.fulltextSource, "pdf_ocr");
  assert.equal(result.contexts[0]?.externalUrl, "https://example.test/article");
});

test("frontend evidence SSE schema requires stable rank", async () => {
  const { sseEvidenceEventSchema } = await import("../../src/Types/Query.ts");

  const evidence = {
    contextId: "ctx_ranked",
    rank: 3,
    summary: "Ranked evidence summary",
    score: 0.72,
    sourceText: "Ranked source text",
    docTitle: "Ranked Paper",
    docAuthors: ["Ada Lovelace"],
    docYear: 2026,
    fullTextAvailable: true,
    media: [],
  };

  assert.equal(sseEvidenceEventSchema.parse(evidence).rank, 3);
  assert.throws(() => sseEvidenceEventSchema.parse({ ...evidence, rank: undefined }));
});

test("paper read schema carries library context for frontend chunk readers", async () => {
  const { mcpReadPaperSchema } = await import("../../src/Types/MCP.ts");

  const parsed = mcpReadPaperSchema.parse({
    paperId: "paper_frontend_protocol",
    startChunk: 0,
    endChunk: 4,
    libraryId: "default",
  });

  assert.equal(parsed.libraryId, "default");
});

test("recent query rows expose their library for scoped frontend history", async () => {
  const { initializeDatabase } = await import("../../src/DB/Seed.ts");
  const { insertQuery, listQueries } = await import("../../src/Services/Query/QueryRepository.ts");

  await initializeDatabase();

  insertQuery("query_recent_scoped", "Which library owns this query?", "hybrid", "default");

  const recent = listQueries("default").find((query) => query.id === "query_recent_scoped");
  assert.ok(recent);
  assert.equal(recent.libraryId, "default");
});

test("LLM role assignments support a default model plus per-role overrides", async () => {
  const { llmRoleAssignmentsSchema, resolveAllRoles } = await import("../../src/Types/Settings.ts");

  const parsed = llmRoleAssignmentsSchema.parse({
    defaultModelId: "model_default",
    planner: "",
    answer: "model_answer",
    summarizer: "",
    deepResearch: {
      coordinator: "",
      researcher: "",
      evaluator: "",
      writer: "model_writer",
    },
  });

  assert.equal(parsed.defaultModelId, "model_default");
  assert.equal(parsed.answer, "model_answer");
  assert.equal(parsed.deepResearch.writer, "model_writer");

  const resolved = resolveAllRoles(parsed, [
    {
      id: "provider_1",
      name: "Test OpenAI",
      type: "openai",
      apiHost: "https://api.example.test/v1",
      apiKey: "test-key",
      enabled: true,
      models: [
        { id: "model_default", name: "Default", model: "default-model", maxTokens: 4096, temperature: 0.2 },
        { id: "model_answer", name: "Answer", model: "answer-model", maxTokens: 8192, temperature: 0.1 },
        { id: "model_writer", name: "Writer", model: "writer-model", maxTokens: 16384, temperature: 0.3 },
      ],
    },
  ]);
  assert.equal(resolved.planner.model, "default-model");
  assert.equal(resolved.summarizer.model, "default-model");
  assert.equal(resolved.answer.model, "answer-model");
  assert.equal(resolved.deepResearch.writer.model, "writer-model");
});
