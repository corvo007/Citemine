/**
 * Background sentence labelling. Works waiting in the database (works.discourse_status = 'pending') are
 * labelled one at a time, newest first, on the labelling thread; nothing waits for it. While a quick search
 * runs, labelling pauses between batches so the search keeps the CPU.
 */

import { sentenceRows, type SentenceRow } from "@/Lib/Discourse/ModelInput";
import { isEastAsianText } from "@/Lib/Query/LanguageDetect";
import { log } from "@/Lib/Logger";
import { discourseModel, type DiscourseModel } from "@/Providers/Discourse/DiscourseModel";
import {
  nextPendingWork,
  requeueInterruptedWorks,
  saveLabels,
  setDiscourseStatus,
  textPassages,
  workForLabelling,
  type SentenceLabel,
} from "@/Services/Discourse/DiscourseRepository";
import { DiscourseUnavailableError, labelSentences, stopDiscourseThread } from "@/Providers/Discourse/DiscourseThread";
import { DISCOURSE_FUNCTIONS, passesThreshold } from "@/Types/Discourse";

/** Sentences per message to the thread: the pause for a quick search takes effect between two of them. */
const SENTENCES_PER_BATCH = 96;
const FOREGROUND_POLL_MS = 500;
/** Works failing in a row before labelling gives up until the next paper arrives or the daemon restarts. */
const MAX_CONSECUTIVE_FAILURES = 3;

let draining = false;
let stopped = false;
let foregroundHolds = 0;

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
  const interrupted = requeueInterruptedWorks();
  if (interrupted > 0) log.info({ module: "Discourse", interrupted }, "Requeued works left half-labelled");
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
    } catch (err) {
      if (stopped) {
        setDiscourseStatus(workId, "pending");
        return;
      }
      if (err instanceof DiscourseUnavailableError) {
        // The model or its thread, not this paper: leave the paper waiting and stop until something changes.
        setDiscourseStatus(workId, "pending");
        log.error({ module: "Discourse", err }, "Sentence labelling is unavailable; waiting works stay queued");
        return;
      }
      setDiscourseStatus(workId, "failed");
      failures++;
      log.error({ module: "Discourse", workId, err }, "Labelling a work's sentences failed");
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
  log.info(
    { module: "Discourse", workId, sentences: labels.length, ms: Math.round(performance.now() - started) },
    "Sentences labelled",
  );
}
