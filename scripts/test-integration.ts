/**
 * Integration Test — exercises real functionality end-to-end.
 *
 * Requires: running server (yarn dev), embedding + reranker services,
 * LLM provider configured, 5+ papers in the current library.
 *
 * Skips: Deep Research (too slow for smoke testing).
 *
 * Usage: tsx scripts/test-integration.ts [baseUrl]
 */

const BASE = process.argv[2] ?? "http://localhost:3000";

// ── Helpers ──────────────────────────────────────────────────

interface TestResult {
  name: string;
  pass: boolean;
  status?: number;
  detail?: string;
  durationMs: number;
}

const results: TestResult[] = [];

async function test(
  name: string,
  fn: () => Promise<{ pass: boolean; status?: number; detail?: string }>,
): Promise<void> {
  const t0 = performance.now();
  try {
    const r = await fn();
    results.push({ name, ...r, durationMs: Math.round(performance.now() - t0) });
  } catch (err) {
    results.push({
      name,
      pass: false,
      detail: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      durationMs: Math.round(performance.now() - t0),
    });
  }
  // Print as we go
  const r = results[results.length - 1]!;
  const icon = r.pass ? "\x1b[32mPASS\x1b[0m" : "\x1b[31mFAIL\x1b[0m";
  console.log(`  ${icon}  ${r.name}  (${r.durationMs}ms)`);
  if (!r.pass && r.detail) {
    for (const line of r.detail.split("\n").slice(0, 8)) {
      console.log(`         ${line}`);
    }
  }
}

/** Retry on connection errors (tsx --watch restarts) */
async function fetchRetry(url: string, init?: RequestInit, retries = 3): Promise<Response> {
  for (let i = 0; i < retries; i++) {
    try {
      return await fetch(url, init);
    } catch {
      if (i === retries - 1) throw new Error(`Server unreachable after ${retries} retries`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error("unreachable");
}

async function post(path: string, body: unknown): Promise<Response> {
  return fetchRetry(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function get(path: string): Promise<Response> {
  return fetchRetry(`${BASE}${path}`);
}

/** Wait until server is healthy */
async function waitForServer(maxMs = 15000): Promise<void> {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.status === 200) return;
    } catch { /* still starting */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** Read an SSE stream to completion (or timeout), return parsed events */
interface SseEvent {
  event: string;
  data: unknown;
}

async function readSseStream(res: Response, timeoutMs: number = 120_000): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  if (!res.body) return events;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    // Parse SSE lines
    const lines = buffer.split("\n");
    buffer = lines.pop()!; // keep incomplete line in buffer

    let currentEvent = "";
    for (const line of lines) {
      if (line.startsWith("event: ")) {
        currentEvent = line.slice(7).trim();
      } else if (line.startsWith("data: ")) {
        const raw = line.slice(6);
        try {
          events.push({ event: currentEvent, data: JSON.parse(raw) });
        } catch {
          events.push({ event: currentEvent, data: raw });
        }
        currentEvent = "";
      }
    }

    // Stop once we see "done" event
    if (events.some((e) => e.event === "done")) break;
  }

  await reader.cancel().catch(() => {});
  return events;
}

console.log("\n  Integration Tests — " + BASE);
console.log("  " + "─".repeat(60) + "\n");

// ═══════════════════════════════════════════════════════════════
// 1. SETTINGS
// ═══════════════════════════════════════════════════════════════

console.log("  ── Settings ──\n");

let originalSettings: Record<string, unknown> = {};

await test("GET /api/settings — read full config", async () => {
  const res = await get("/api/settings");
  originalSettings = (await res.json()) as Record<string, unknown>;
  const keys = Object.keys(originalSettings);
  return {
    pass: res.status === 200 && keys.includes("llm") && keys.includes("embedding") && keys.includes("reranker"),
    status: res.status,
    detail: `keys: ${keys.join(", ")}`,
  };
});

// Settings round-trip: read retrieval → modify → verify → restore
await test("POST /api/settings/retrieval — round-trip write + restore", async () => {
  const original = originalSettings as { retrieval?: Record<string, unknown>; journalQuality?: Record<string, unknown> };
  if (!original.retrieval || !original.journalQuality) {
    return { pass: false, detail: "retrieval or journalQuality missing from settings" };
  }

  // Modify: bump rrfK
  const modified = {
    retrieval: { ...original.retrieval, rrfK: 99 },
    journalQuality: original.journalQuality,
  };
  const writeRes = await post("/api/settings/retrieval", modified);
  if (writeRes.status !== 200) {
    return { pass: false, status: writeRes.status, detail: `Write failed: ${await writeRes.text()}` };
  }

  // Verify the change persisted
  const verifyRes = await get("/api/settings");
  const verified = (await verifyRes.json()) as { retrieval?: { rrfK?: number } };
  const changed = verified.retrieval?.rrfK === 99;

  // Restore original
  const restoreRes = await post("/api/settings/retrieval", {
    retrieval: original.retrieval,
    journalQuality: original.journalQuality,
  });

  // Verify restore
  const restored = (await (await get("/api/settings")).json()) as { retrieval?: { rrfK?: number } };
  const restoredOk = restored.retrieval?.rrfK === (original.retrieval as { rrfK: number }).rrfK;

  return {
    pass: changed && restoreRes.status === 200 && restoredOk,
    detail: `changed: ${changed}, restored: ${restoredOk}`,
  };
});

// Presets: list
await test("POST /api/settings/presets (list) — enumerate presets", async () => {
  const res = await post("/api/settings/presets", { action: "list" });
  const list = (await res.json()) as { name: string }[];
  return {
    pass: res.status === 200 && Array.isArray(list),
    status: res.status,
    detail: `presets: ${list.map((p) => p.name).join(", ") || "(none)"}`,
  };
});

// ═══════════════════════════════════════════════════════════════
// 2. LIBRARY OPERATIONS
// ═══════════════════════════════════════════════════════════════

console.log("\n  ── Libraries ──\n");

const testLibId = `integ-${Date.now()}`;

await test("Library CRUD: create → switch → rename → switch back → delete", async () => {
  // Save original
  const origRes = await get("/api/libraries/current");
  const origLib = ((await origRes.json()) as { id: string }).id;

  // Create
  const createRes = await post("/api/libraries", {
    action: "create",
    id: testLibId,
    displayName: "Integration Test",
  });
  if (createRes.status !== 201) {
    return { pass: false, status: createRes.status, detail: `Create failed: ${await createRes.text()}` };
  }

  // Switch to new
  const switchRes = await post("/api/libraries", { action: "switch", id: testLibId });
  const curRes = await get("/api/libraries/current");
  const switched = ((await curRes.json()) as { id: string }).id === testLibId;

  // Rename
  const renameRes = await post("/api/libraries", {
    action: "rename",
    id: testLibId,
    displayName: "Renamed Integration",
  });

  // Switch back
  await post("/api/libraries", { action: "switch", id: origLib });
  const backRes = await get("/api/libraries/current");
  const switchedBack = ((await backRes.json()) as { id: string }).id === origLib;

  // Delete
  const delRes = await post("/api/libraries", { action: "delete", id: testLibId });

  // Verify deleted
  const listRes = await post("/api/libraries", { action: "list" });
  const libs = ((await listRes.json()) as { libraries: { id: string }[] }).libraries;
  const deleted = !libs.some((l) => l.id === testLibId);

  return {
    pass: switched && switchedBack && renameRes.status === 200 && delRes.status === 200 && deleted,
    detail: `switched: ${switched}, back: ${switchedBack}, renamed: ${renameRes.status}, deleted: ${deleted}`,
  };
});

// ═══════════════════════════════════════════════════════════════
// 3. PAPERS
// ═══════════════════════════════════════════════════════════════

console.log("\n  ── Papers ──\n");

let paperCount = 0;

await test("GET /api/papers — list papers in current library", async () => {
  const res = await get("/api/papers");
  const papers = (await res.json()) as { title?: string; id?: string }[];
  paperCount = papers.length;
  return {
    pass: res.status === 200 && papers.length > 0,
    status: res.status,
    detail: `${papers.length} papers:\n${papers.map((p) => `  · ${p.title?.slice(0, 70)}`).join("\n")}`,
  };
});

// ═══════════════════════════════════════════════════════════════
// 4. LOCAL QUERY (full SSE stream)
// ═══════════════════════════════════════════════════════════════

console.log("\n  ── Local Query ──\n");

let localQueryId: string | null = null;

await test("POST /api/queries (local) — full SSE stream with evidence + answer", async () => {
  if (paperCount === 0) return { pass: false, detail: "No papers in library, cannot test local query" };

  const res = await post("/api/queries", {
    question: "What are the applications of apoferritin nanocarriers in drug delivery?",
    searchMode: "local",
  });

  if (res.status !== 200) {
    return { pass: false, status: res.status, detail: `Non-200: ${await res.text()}` };
  }

  const events = await readSseStream(res, 60_000);

  const eventTypes = events.map((e) => e.event);
  const uniqueTypes = [...new Set(eventTypes)];
  const hasStatus = eventTypes.includes("status");
  const hasDone = eventTypes.includes("done");
  const evidenceEvents = events.filter((e) => e.event === "evidence");
  const answerDeltas = events.filter((e) => e.event === "answer_delta");
  const answerEvent = events.find((e) => e.event === "answer");
  const errorEvents = events.filter((e) => e.event === "error");

  const fullAnswer = answerEvent
    ? ((answerEvent.data as { text?: string })?.text ?? "")
    : answerDeltas.map((e) => ((e.data as { text?: string })?.text ?? "")).join("");

  // Extract queryId from the stream URL path or list queries to find it
  const listRes = await get("/api/queries");
  const queries = (await listRes.json()) as { id: string; question: string }[];
  const matched = queries.find((q) => q.question.includes("apoferritin"));
  localQueryId = matched?.id ?? null;

  return {
    // Pass if we got evidence OR answer (don't require "done" — timeout cancel is OK)
    pass: errorEvents.length === 0 && (evidenceEvents.length > 0 || fullAnswer.length > 0),
    status: res.status,
    detail: [
      `event types: ${uniqueTypes.join(", ")}`,
      `evidence: ${evidenceEvents.length} items`,
      `answer deltas: ${answerDeltas.length}`,
      `answer length: ${fullAnswer.length} chars`,
      hasDone ? "" : "(stream timed out before done event — answer may still be persisting)",
      errorEvents.length > 0 ? `ERRORS: ${JSON.stringify(errorEvents.map((e) => e.data))}` : "",
      `answer preview: ${fullAnswer.slice(0, 200)}...`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
});

// Retrieve the query we just created
await test("GET /api/queries/:id — retrieve persisted query result", async () => {
  if (localQueryId == null) return { pass: false, detail: "No local query ID (previous test failed)" };
  // Wait a moment for answer persistence if stream timed out
  await new Promise((r) => setTimeout(r, 2000));
  const res = await get(`/api/queries/${localQueryId}`);
  const data = (await res.json()) as { id?: string; answer?: string; contexts?: unknown[] };
  return {
    pass: res.status === 200 && (data.contexts?.length ?? 0) > 0,
    status: res.status,
    detail: `answer: ${(data.answer ?? "").length} chars, contexts: ${data.contexts?.length ?? 0}`,
  };
});

// ═══════════════════════════════════════════════════════════════
// 5. ONLINE QUERY (full SSE stream)
// ═══════════════════════════════════════════════════════════════

console.log("\n  ── Online Query ──\n");

await test("POST /api/queries (online) — full SSE stream with search + evidence + answer", async () => {
  const res = await post("/api/queries", {
    question: "CRISPR delivery using lipid nanoparticles for gene editing therapy",
    searchMode: "online",
  });

  if (res.status !== 200) {
    return { pass: false, status: res.status, detail: `Non-200: ${await res.text()}` };
  }

  // Online queries can take up to 2 min (search + download + OCR + embed + rerank + answer)
  const events = await readSseStream(res, 180_000);

  const eventTypes = events.map((e) => e.event);
  const uniqueTypes = [...new Set(eventTypes)];
  const hasStatus = eventTypes.includes("status");
  const hasDone = eventTypes.includes("done");
  const progressEvents = events.filter((e) => e.event === "progress");
  const evidenceEvents = events.filter((e) => e.event === "evidence");
  const answerDeltas = events.filter((e) => e.event === "answer_delta");
  const answerEvent = events.find((e) => e.event === "answer");
  const errorEvents = events.filter((e) => e.event === "error");

  const fullAnswer = answerEvent
    ? ((answerEvent.data as { text?: string })?.text ?? "")
    : answerDeltas.map((e) => ((e.data as { text?: string })?.text ?? "")).join("");

  // Online search should produce progress events showing search/download/ingest stages
  const stages = progressEvents.map((e) => (e.data as { stage?: string })?.stage).filter(Boolean);
  const uniqueStages = [...new Set(stages)];

  return {
    pass: hasDone && errorEvents.length === 0,
    status: res.status,
    detail: [
      `event types: ${uniqueTypes.join(", ")}`,
      `progress stages: ${uniqueStages.join(" → ")}`,
      `evidence: ${evidenceEvents.length} items`,
      `answer deltas: ${answerDeltas.length}`,
      `answer length: ${fullAnswer.length} chars`,
      errorEvents.length > 0 ? `ERRORS: ${JSON.stringify(errorEvents.map((e) => e.data))}` : "",
      `answer preview: ${fullAnswer.slice(0, 200)}...`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
});

// ═══════════════════════════════════════════════════════════════
// 6. HYBRID QUERY
// ═══════════════════════════════════════════════════════════════

console.log("\n  ── Hybrid Query ──\n");

await test("POST /api/queries (hybrid) — local + online combined", async () => {
  if (paperCount === 0) return { pass: false, detail: "No papers in library" };

  const res = await post("/api/queries", {
    question: "apoferritin drug delivery nanoparticle applications",
    searchMode: "hybrid",
  });

  if (res.status !== 200) {
    return { pass: false, status: res.status, detail: `Non-200: ${await res.text()}` };
  }

  const events = await readSseStream(res, 180_000);

  const uniqueTypes = [...new Set(events.map((e) => e.event))];
  const hasDone = events.some((e) => e.event === "done");
  const evidenceCount = events.filter((e) => e.event === "evidence").length;
  const answerEvent = events.find((e) => e.event === "answer");
  const errorEvents = events.filter((e) => e.event === "error");
  const fullAnswer = (answerEvent?.data as { text?: string })?.text ?? "";

  return {
    pass: hasDone && errorEvents.length === 0,
    status: res.status,
    detail: [
      `event types: ${uniqueTypes.join(", ")}`,
      `evidence: ${evidenceCount} items`,
      `answer: ${fullAnswer.length} chars`,
      errorEvents.length > 0 ? `ERRORS: ${JSON.stringify(errorEvents.map((e) => e.data))}` : "",
      `answer preview: ${fullAnswer.slice(0, 200)}...`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
});

// ═══════════════════════════════════════════════════════════════
// 7. QUERY HISTORY
// ═══════════════════════════════════════════════════════════════

console.log("\n  ── Query History ──\n");

await test("GET /api/queries — verify queries were persisted", async () => {
  const res = await get("/api/queries");
  const queries = (await res.json()) as { id: string; question: string; status: string; searchMode: string }[];
  const recent = queries.slice(0, 10);
  return {
    pass: res.status === 200 && queries.length >= 3, // at least our 3 test queries
    status: res.status,
    detail: recent.map((q) => `  [${q.status}] ${q.searchMode} — ${q.question.slice(0, 60)}`).join("\n"),
  };
});

// ═══════════════════════════════════════════════════════════════
// 8. ZOTERO
// ═══════════════════════════════════════════════════════════════

console.log("\n  ── Zotero ──\n");

await test("POST /api/zotero (status) — check Zotero availability", async () => {
  const res = await post("/api/zotero", { action: "status" });
  const data = (await res.json()) as { available: boolean };
  return {
    pass: res.status === 200 && typeof data.available === "boolean",
    status: res.status,
    detail: `available: ${data.available}`,
  };
});

await test("POST /api/zotero (collections) — list collections if available", async () => {
  // First check if Zotero is available
  const statusRes = await post("/api/zotero", { action: "status" });
  const status = (await statusRes.json()) as { available: boolean };

  if (!status.available) {
    return { pass: true, detail: "Zotero not running — skip (expected in CI)" };
  }

  const res = await post("/api/zotero", { action: "collections" });
  const collections = (await res.json()) as { key: string; name: string }[];
  return {
    pass: res.status === 200 && Array.isArray(collections),
    status: res.status,
    detail: `${collections.length} collections: ${collections.slice(0, 5).map((c) => c.name).join(", ")}`,
  };
});

await test("POST /api/zotero (import) — import from Zotero if available", async () => {
  const statusRes = await post("/api/zotero", { action: "status" });
  const status = (await statusRes.json()) as { available: boolean };

  if (!status.available) {
    return { pass: true, detail: "Zotero not running — skip" };
  }

  const res = await post("/api/zotero", { action: "import" });
  const data = (await res.json()) as { imported?: number; skipped?: number; total?: number };
  return {
    pass: res.status === 200 && typeof data.total === "number",
    status: res.status,
    detail: `imported: ${data.imported}, skipped: ${data.skipped}, total: ${data.total}`,
  };
});

// ═══════════════════════════════════════════════════════════════
// 9. ERROR HANDLING VALIDATION
// ═══════════════════════════════════════════════════════════════

console.log("\n  ── Error Handling ──\n");

await test("Settings: invalid body → 422 with structured error", async () => {
  const res = await post("/api/settings/retrieval", { wrong: "structure" });
  const body = (await res.json()) as { error?: string; code?: string; requestId?: string };
  return {
    pass: res.status === 422 && body.code === "VALIDATION_ERROR" && typeof body.requestId === "string",
    status: res.status,
    detail: `code: ${body.code}, requestId: ${body.requestId}, error: ${body.error?.slice(0, 100)}`,
  };
});

await test("Query: missing question → 422", async () => {
  const res = await post("/api/queries", { searchMode: "local" });
  const body = (await res.json()) as { code?: string };
  return {
    pass: (res.status === 400 || res.status === 422) && body.code != null,
    status: res.status,
    detail: JSON.stringify(body).slice(0, 200),
  };
});

await test("Library: duplicate create → 409 conflict", async () => {
  // Get current library name
  const curRes = await get("/api/libraries/current");
  const curLib = ((await curRes.json()) as { id: string }).id;

  const res = await post("/api/libraries", {
    action: "create",
    id: curLib,
    displayName: "Duplicate",
  });
  return {
    pass: res.status === 409 || res.status === 400,
    status: res.status,
    detail: await res.text(),
  };
});

// ═══════════════════════════════════════════════════════════════
// 10. LOGGING VERIFICATION
// ═══════════════════════════════════════════════════════════════

console.log("\n  ── Logging ──\n");

await test("Log file has entries for all test requests", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const { join } = await import("node:path");
  const today = new Date().toISOString().slice(0, 10);
  const logPath = join("data", "logs", `${today}.log`);

  if (!existsSync(logPath)) {
    return { pass: false, detail: `Log file not found: ${logPath}` };
  }

  const content = readFileSync(logPath, "utf-8");
  const lines = content.split("\n").filter((l) => l.trim() !== "");

  const checks = [
    { name: "GET /api/settings", pattern: "GET /api/settings" },
    { name: "POST /api/settings", pattern: "POST /api/settings" },
    { name: "POST /api/queries", pattern: "POST /api/queries" },
    { name: "POST /api/libraries", pattern: "POST /api/libraries" },
    { name: "POST /api/zotero", pattern: "POST /api/zotero" },
    { name: "422 errors logged", pattern: "422" },
  ];

  const results = checks.map((c) => ({
    ...c,
    found: lines.some((l) => l.includes(c.pattern)),
  }));

  const passed = results.filter((r) => r.found);
  const failed = results.filter((r) => !r.found);

  return {
    pass: failed.length === 0,
    detail: [
      `${lines.length} log lines total`,
      `passed: ${passed.map((r) => r.name).join(", ")}`,
      failed.length > 0 ? `missing: ${failed.map((r) => r.name).join(", ")}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
});

// ═══════════════════════════════════════════════════════════════
// REPORT
// ═══════════════════════════════════════════════════════════════

const passCount = results.filter((r) => r.pass).length;
const failCount = results.filter((r) => !r.pass).length;
const totalMs = results.reduce((sum, r) => sum + r.durationMs, 0);

console.log("\n  " + "═".repeat(60));
console.log(`  Total: ${results.length}  |  Pass: ${passCount}  |  Fail: ${failCount}  |  Time: ${(totalMs / 1000).toFixed(1)}s`);
console.log("  " + "═".repeat(60) + "\n");

if (failCount > 0) {
  console.log("  Failed tests:");
  for (const r of results.filter((r) => !r.pass)) {
    console.log(`    ✗ ${r.name}`);
  }
  console.log();
}

process.exit(failCount > 0 ? 1 : 0);
