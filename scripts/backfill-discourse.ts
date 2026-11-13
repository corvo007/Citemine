/**
 * scripts/backfill-discourse.ts — High-throughput, streaming data backfill for
 * CiteMine scientific discourse tagging across all works in SQLite.
 *
 * Features:
 * - Chunked streaming queue (never blows up SQLite variable limits or Node memory)
 * - Upfront cleanup of 0-passage/metadata-only works
 * - Prioritizes works cited in user queries (most recent first)
 * - Periodic context table synchronization on every batch
 * - Continuous progress, throughput (works/min), and ETA calculation
 * - Fully idempotent and resume-safe (Ctrl+C / restart resumes seamlessly)
 */

import { sqlite } from "@/DB/Client";
import { initializeDatabase } from "@/DB/Seed";
import { DiscourseQueueService } from "@/Services/Discourse/DiscourseQueueService";
import { DiscourseRepository } from "@/Services/Discourse/DiscourseRepository";

function formatDuration(sec: number): string {
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `${h}h ${remM}m`;
}

async function main() {
  await initializeDatabase();

  const arg = process.argv[2];
  const isAll = !arg || arg === "--all" || arg === "all";
  const limitArg = isAll ? 0 : parseInt(arg, 10);

  // 1. Reset any stale in-flight jobs from prior crashes
  DiscourseRepository.resetStaleProcessingJobs();

  // 2. Upfront cleanup: mark pending works without any retrieval views as 'skipped'
  const skippedEmpty = sqlite
    .prepare(
      `UPDATE works 
       SET discourse_status = 'skipped' 
       WHERE discourse_status = 'pending' 
         AND id NOT IN (SELECT DISTINCT work_id FROM retrieval_views WHERE work_id IS NOT NULL)`,
    )
    .run();

  if (skippedEmpty.changes > 0) {
    console.log(`[Discourse Backfill] Skipped ${skippedEmpty.changes} works without text passages.`);
  }

  // 3. Count remaining pending works
  const initialPending = (
    sqlite.prepare(`SELECT count(*) as count FROM works WHERE discourse_status = 'pending'`).get() as {
      count: number;
    }
  ).count;

  const totalToProcess = limitArg > 0 ? Math.min(limitArg, initialPending) : initialPending;

  console.log(`========================================================`);
  console.log(`  CiteMine Full-Scale Scientific Discourse Backfill`);
  console.log(`  Target works to process: ${totalToProcess} (Total pending: ${initialPending})`);
  console.log(`========================================================\n`);

  if (totalToProcess === 0) {
    console.log("No pending works to process. All works are already up to date!");
    process.exit(0);
  }

  const queue = DiscourseQueueService.getInstance();
  const startTime = Date.now();
  let processedTotal = 0;
  let totalContextsUpdated = 0;

  const BATCH_SIZE = 25;

  // Signal handler for graceful stop
  let isStopping = false;
  process.on("SIGINT", () => {
    console.log("\n[Discourse Backfill] Received interrupt signal. Draining current work...");
    isStopping = true;
  });

  const nextBatchStmt = sqlite.prepare(`
    WITH recent_cited AS (
      SELECT c.work_id, MAX(q.created_at) as latest_query
      FROM contexts c
      JOIN queries q ON q.id = c.query_id
      WHERE c.work_id IS NOT NULL
      GROUP BY c.work_id
    )
    SELECT w.id
    FROM works w
    LEFT JOIN recent_cited r ON r.work_id = w.id
    WHERE w.discourse_status = 'pending'
    ORDER BY r.latest_query DESC NULLS LAST, w.id ASC
    LIMIT ?
  `);

  const syncContextsStmt = sqlite.prepare(`
    UPDATE contexts
    SET discourse_mask = rv.discourse_mask,
        dominant_role = rv.dominant_role,
        macro_section = rv.macro_section
    FROM retrieval_views rv
    WHERE (contexts.id = rv.id OR contexts.id = rv.object_id OR contexts.id = 'ctx-' || rv.object_id)
      AND (contexts.discourse_mask IS NULL OR contexts.discourse_mask != rv.discourse_mask)
  `);

  while (!isStopping && processedTotal < totalToProcess) {
    const fetchLimit = Math.min(BATCH_SIZE, totalToProcess - processedTotal);
    const batchRows = nextBatchStmt.all(fetchLimit) as Array<{ id: string }>;

    if (batchRows.length === 0) {
      break;
    }

    const batchWorkIds = batchRows.map((r) => r.id);

    // Enqueue current batch
    for (const workId of batchWorkIds) {
      queue.enqueue(workId, "p1");
    }

    // Await completion of this batch
    await new Promise<void>((resolve) => {
      const checkInterval = setInterval(() => {
        // Count how many of this batch are still pending or processing
        const placeholders = batchWorkIds.map(() => "?").join(",");
        const pendingInBatch = (
          sqlite
            .prepare(
              `SELECT count(*) as count FROM works 
               WHERE id IN (${placeholders}) 
                 AND discourse_status IN ('pending', 'processing')`,
            )
            .get(...batchWorkIds) as { count: number }
        ).count;

        if (pendingInBatch === 0 || isStopping) {
          clearInterval(checkInterval);
          resolve();
        }
      }, 500);
    });

    processedTotal += batchWorkIds.length;

    // Periodic synchronization of contexts table
    const syncRes = syncContextsStmt.run();
    totalContextsUpdated += syncRes.changes;

    // Calculate throughput and ETA
    const elapsedSec = (Date.now() - startTime) / 1000;
    const speedWorksPerMin = (processedTotal / (elapsedSec / 60)).toFixed(1);
    const remainingWorks = totalToProcess - processedTotal;
    const etaSec = remainingWorks / Math.max(0.001, processedTotal / elapsedSec);
    const pct = ((processedTotal / totalToProcess) * 100).toFixed(1);

    const spansCount = (
      sqlite.prepare(`SELECT count(*) as count FROM paper_discourse_spans`).get() as { count: number }
    ).count;

    console.log(
      `[${new Date().toLocaleTimeString()}] Progress: ${processedTotal}/${totalToProcess} (${pct}%) | ` +
        `Speed: ${speedWorksPerMin} works/min | ` +
        `Spans in DB: ${spansCount.toLocaleString()} | ` +
        `Contexts synced: +${syncRes.changes} | ` +
        `ETA: ${formatDuration(etaSec)}`,
    );

    if (isStopping) break;
  }

  const totalDurationSec = (Date.now() - startTime) / 1000;
  console.log(`\n========================================================`);
  console.log(`  Discourse Backfill Complete!`);
  console.log(`  Processed works: ${processedTotal}/${totalToProcess}`);
  console.log(`  Elapsed time: ${formatDuration(totalDurationSec)}`);
  console.log(`========================================================\n`);

  // Final synchronization pass for contexts table
  const finalSync = syncContextsStmt.run();
  totalContextsUpdated += finalSync.changes;
  console.log(`Total context rows updated with discourse metadata: ${totalContextsUpdated}`);

  // Print summary statistics
  const spanStats = sqlite
    .prepare(
      `SELECT count(*) as totalSpans, count(DISTINCT work_id) as worksWithSpans 
       FROM paper_discourse_spans`,
    )
    .get() as { totalSpans: number; worksWithSpans: number };

  const roleStats = sqlite
    .prepare(
      `SELECT dominant_role, count(*) as count 
       FROM retrieval_views 
       WHERE dominant_role IS NOT NULL 
       GROUP BY dominant_role 
       ORDER BY count DESC`,
    )
    .all();

  console.log("\n--- Discourse Statistics ---");
  console.log(`Total spans in database: ${spanStats.totalSpans.toLocaleString()} across ${spanStats.worksWithSpans} works`);
  console.log("Dominant role breakdown across retrieval views:");
  console.table(roleStats);

  await queue.stop();
  process.exit(0);
}

main().catch((err) => {
  console.error("Backfill failed:", err);
  process.exit(1);
});
