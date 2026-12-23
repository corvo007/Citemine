/**
 * Background sentence labelling. Works waiting in the database (works.discourse_status = 'pending') are
 * labelled one at a time, newest first, on the labelling thread; nothing waits for it. While a quick search
 * runs, labelling pauses between batches so the search keeps the CPU.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { sentenceRows, type SentenceRow } from "@/Lib/Discourse/ModelInput";
import { isEastAsianText } from "@/Lib/Query/LanguageDetect";
import { log } from "@/Lib/Logger";
import { resolveDataDir } from "@/Lib/Paths";
import { readDaemonExit } from "@/Lib/Server/DaemonExit";
import { discourseModel, type DiscourseModel } from "@/Providers/Discourse/DiscourseModel";
import {
  listProcessingWorkIds,
  nextPendingWork,
  requeueInterruptedWorks,
  saveLabels,
  setDiscourseStatus,
  textPassages,
  workForLabelling,
  type SentenceLabel,
} from "@/Services/Discourse/DiscourseRepository";
import { DiscourseUnavailableError, labelSentences, stopDiscourseThread } from "@/Providers/Discourse/DiscourseThread";
import { captureError, errorKind, track } from "@/Lib/Telemetry/Telemetry";
import { DISCOURSE_FUNCTIONS, passesThreshold } from "@/Types/Discourse";

/** Sentences per message to the thread: the pause for a quick search takes effect between two of them. */
const SENTENCES_PER_BATCH = 96;
const FOREGROUND_POLL_MS = 500;
/** Works failing in a row before labelling gives up until the next paper arrives or the daemon restarts. */
const MAX_CONSECUTIVE_FAILURES = 3;
/** Quarantine a work as `failed` after this many daemon crashes while it was `processing`. */
const MAX_CRASH_RETRIES = 2;
const MAX_TRACKED_CRASH_WORKS = 200;

const crashCountsSchema = z.object({
  lastCrashAt: z.string().nullable(),
  counts: z.record(z.string(), z.number().int().nonnegative()),
});
type CrashCountsState = z.infer<typeof crashCountsSchema>;

let draining = false;
let stopped = false;
let foregroundHolds = 0;
let unavailableRetries = 0;

function crashCountsPath(): string {
  return join(resolveDataDir(), "discourse-crash-counts.json");
}

function readCrashCounts(): CrashCountsState {
  const path = crashCountsPath();
  if (!existsSync(path)) return { lastCrashAt: null, counts: {} };
  try {
    return crashCountsSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch (err) {
    log.warn({ module: "Discourse", path, err }, "Unreadable discourse crash count state; resetting");
    return { lastCrashAt: null, counts: {} };
  }
}

function writeCrashCounts(state: CrashCountsState): void {
  const entries = Object.entries(state.counts).slice(-MAX_TRACKED_CRASH_WORKS);
  const capped = crashCountsSchema.parse({ lastCrashAt: state.lastCrashAt, counts: Object.fromEntries(entries) });
  const path = crashCountsPath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(capped, null, 2), "utf8");
}

function clearWorkCrashCount(workId: string): void {
  const state = readCrashCounts();
  if (!(workId in state.counts)) return;
  delete state.counts[workId];
  writeCrashCounts(state);
}

function quarantinePoisonWorks(): Set<string> {
  const processingIds = listProcessingWorkIds();
  const poisonIds = new Set<string>();
  if (processingIds.length === 0) return poisonIds;

  let lastExit = null;
  try {
    lastExit = readDaemonExit();
  } catch (err) {
    log.warn({ module: "Discourse", err }, "Could not read daemon exit metadata for crash quarantine");
  }
  if (lastExit == null) return poisonIds;

  const state = readCrashCounts();
  if (lastExit.exitedAt === state.lastCrashAt) return poisonIds;

  state.lastCrashAt = lastExit.exitedAt;
  for (const workId of processingIds) {
    const next = (state.counts[workId] ?? 0) + 1;
    state.counts[workId] = next;
    if (next >= MAX_CRASH_RETRIES) poisonIds.add(workId);
  }
  writeCrashCounts(state);
  if (poisonIds.size > 0) {
    log.warn(
      { module: "Discourse", quarantined: [...poisonIds] },
      `Quarantining ${poisonIds.size} work(s) after repeated daemon crashes during sentence labelling`,
    );
    track("discourse_work_quarantined", { quarantined_count: poisonIds.size, threshold: MAX_CRASH_RETRIES });
  }
  return poisonIds;
}

/** A quick search holds labelling off for as long as it runs. Call the returned function when it ends. */
export function holdDiscourseLabelling(): () => void {
  foregroundHolds++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    foregroundHolds--;
  };
}

/** A work's passages were written (first ingestion or again): label it when its turn comes. */
export function requestDiscourseLabelling(workId: string): void {
  setDiscourseStatus(workId, "pending");
  wake();
}

/** At daemon start: works a previous process left half-done wait again, and labelling resumes. */
export function startDiscourseLabelling(): void {
  stopped = false;
  unavailableRetries = 0;
  const poisonIds = quarantinePoisonWorks();
  const { requeued, quarantined } = requeueInterruptedWorks(poisonIds);
  if (requeued > 0 || quarantined > 0) {
    log.info(
      { module: "Discourse", interrupted: requeued, quarantined },
      "Reconciled works left processing from previous daemon session",
    );
  }
  wake();
}

export async function stopDiscourseLabelling(): Promise<void> {
  stopped = true;
  await stopDiscourseThread();
}

function wake(): void {
  if (draining || stopped) return;
  const model = discourseModel();
  if (model == null) return;
  draining = true;
  drain(model)
    .catch((err: unknown) => log.error({ module: "Discourse", err }, "Sentence labelling stopped on an error"))
    .finally(() => {
      draining = false;
    });
}

async function drain(model: DiscourseModel): Promise<void> {
  let failures = 0;
  while (!stopped) {
    await foregroundIdle();
    if (stopped) return;
    const workId = nextPendingWork();
    if (workId == null) return;
    try {
      await labelWork(workId, model);
      failures = 0;
      unavailableRetries = 0;
    } catch (err) {
      if (stopped) {
        setDiscourseStatus(workId, "pending");
        return;
      }
      if (err instanceof DiscourseUnavailableError) {
        // The model or its thread, not this paper: leave the paper waiting and stop until something changes.
        failures++;
        setDiscourseStatus(workId, "pending");
        log.error({ module: "Discourse", err }, "Sentence labelling is unavailable; waiting works stay queued");
        track("discourse_labelling_failed", {
          reason: "unavailable",
          error_kind: errorKind(err),
          consecutive_failures: failures,
        });
        if (!stopped && !err.message.includes("could not be loaded") && unavailableRetries < 1) {
          unavailableRetries++;
          setTimeout(() => {
            if (!stopped) wake();
          }, 30_000).unref();
        }
        return;
      }
      setDiscourseStatus(workId, "failed");
      failures++;
      log.error({ module: "Discourse", workId, err }, "Labelling a work's sentences failed");
      captureError(err, {
        area: "discourse:label_work",
        tags: { work_id: workId },
        contexts: { discourse: { consecutiveFailures: failures } },
      });
      track("discourse_labelling_failed", {
        reason: "work_error",
        error_kind: errorKind(err),
        consecutive_failures: failures,
      });
      if (failures >= MAX_CONSECUTIVE_FAILURES) {
        log.error({ module: "Discourse", failures }, "Sentence labelling paused after repeated failures");
        return;
      }
    }
  }
}

async function foregroundIdle(): Promise<void> {
  while (foregroundHolds > 0 && !stopped) {
    await new Promise((resolve) => setTimeout(resolve, FOREGROUND_POLL_MS).unref());
  }
}

/** The classifier is trained on English text; a paper in another language is left unlabelled. */
function isEnglishOrUnknown(language: string | null): boolean {
  return language == null || language.trim().length === 0 || /^en(?:[-_]|$)/iu.test(language.trim());
}

async function labelWork(workId: string, model: DiscourseModel): Promise<void> {
  const started = performance.now();
  setDiscourseStatus(workId, "processing");
  const work = workForLabelling(workId);
  // The metadata language can be wrong, and an English paper can carry a translated abstract: a passage in
  // an East Asian script is left out whatever the paper's language says.
  const rows =
    work != null && isEnglishOrUnknown(work.language)
      ? sentenceRows(
          textPassages(workId).filter((passage) => !isEastAsianText(passage.body)),
          work.title,
        )
      : [];
  if (rows.length === 0) {
    setDiscourseStatus(workId, "skipped");
    clearWorkCrashCount(workId);
    return;
  }

  const labels: SentenceLabel[] = [];
  const maskByView = new Map<string, number>();
  for (let start = 0; start < rows.length; start += SENTENCES_PER_BATCH) {
    await foregroundIdle();
    if (stopped) throw new DiscourseUnavailableError("Sentence labelling was stopped");
    const batch = rows.slice(start, start + SENTENCES_PER_BATCH);
    const answer = await labelSentences(
      model,
      batch.map(({ text, heading, prev, next }) => ({ text, heading, prev, next })),
    );
    batch.forEach((row: SentenceRow, i) => {
      const labelId = answer.labelIds[i];
      const confidence = answer.confidences[i];
      const label = labelId == null ? undefined : DISCOURSE_FUNCTIONS[labelId];
      if (labelId == null || confidence == null || label == null) {
        throw new Error(`The discourse thread answered ${answer.labelIds.length} labels for ${batch.length} sentences`);
      }
      labels.push({
        viewId: row.viewId,
        sentenceIdx: row.sentenceIdx,
        labelId,
        confidence,
        charStart: row.charStart,
        charEnd: row.charEnd,
      });
      if (passesThreshold(model.manifest, label, confidence)) {
        maskByView.set(row.viewId, (maskByView.get(row.viewId) ?? 0) | (1 << labelId));
      }
    });
  }

  saveLabels(workId, labels, maskByView);
  clearWorkCrashCount(workId);
  log.info(
    { module: "Discourse", workId, sentences: labels.length, ms: Math.round(performance.now() - started) },
    "Sentences labelled",
  );
}
