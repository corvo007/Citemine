/**
 * src/Services/Discourse/DiscourseQueueService.ts — Non-blocking asynchronous priority queue
 * for background discourse tagging. Supports P0 (interactive) vs P1 (batch) priority
 * and yields CPU/GPU resources during active search queries.
 */

import { log } from "@/Lib/Logger";
import { DiscourseRepository, type PassageUpdate } from "./DiscourseRepository";
import { DiscourseWorkerThread, type SentenceInput } from "./DiscourseWorkerThread";
import { splitSentencesWithOffsets } from "./DiscourseSentenceSplitter";
import {
  DISCOURSE_LABELS,
  DISCOURSE_BITMASK,
  DISCOURSE_CONFIDENCE_THRESHOLD,
  deriveMacroSection,
  labelIdToBadgeGroup,
  BADGE_META_MAP,
} from "@/Types/Discourse";

interface QueueItem {
  workId: string;
  priority: "p0" | "p1";
}

let queueInstance: DiscourseQueueService | null = null;

export class DiscourseQueueService {
  private queue: QueueItem[] = [];
  private inFlightWorkId: string | null = null;
  private isProcessing = false;
  private isYielding = false;
  private yieldTimeout: NodeJS.Timeout | null = null;

  public static getInstance(): DiscourseQueueService {
    if (!queueInstance) {
      queueInstance = new DiscourseQueueService();
    }
    return queueInstance;
  }

  public enqueue(workId: string, priority: "p0" | "p1" = "p1"): void {
    // If already in flight, do not re-enqueue
    if (this.inFlightWorkId === workId) return;

    // Remove any existing entry in queue to adjust priority
    this.queue = this.queue.filter((item) => item.workId !== workId);

    if (priority === "p0") {
      this.queue.unshift({ workId, priority: "p0" });
      log.info({ module: "Discourse", workId }, "P0 priority queue jump for discourse tagging");
    } else {
      this.queue.push({ workId, priority: "p1" });
    }

    this.pump();
  }

  /**
   * Called by QueryExecutor when an active user query begins:
   * yields background processing for a brief duration (e.g. 500ms) so
   * retrieval and LLM token generation keep dedicated CPU/GPU resources.
   */
  public yieldExecution(durationMs = 500): void {
    this.isYielding = true;
    if (this.yieldTimeout) clearTimeout(this.yieldTimeout);
    this.yieldTimeout = setTimeout(() => {
      this.isYielding = false;
      this.pump();
    }, durationMs);
    this.yieldTimeout.unref?.();
  }

  /** Start pump to drain pending works from DB on system startup */
  public startupBackfill(): void {
    DiscourseRepository.resetStaleProcessingJobs();
    const pending = DiscourseRepository.getPendingWorks(20);
    for (const workId of pending) {
      this.enqueue(workId, "p1");
    }
  }

  public async stop(): Promise<void> {
    if (this.yieldTimeout) {
      clearTimeout(this.yieldTimeout);
      this.yieldTimeout = null;
    }
    this.queue = [];
    await DiscourseWorkerThread.getInstance().terminate();
  }

  private async pump(): Promise<void> {
    if (this.isProcessing || this.isYielding || this.queue.length === 0) {
      return;
    }

    const item = this.queue.shift();
    if (!item) return;

    this.isProcessing = true;
    this.inFlightWorkId = item.workId;

    try {
      await this.processWork(item.workId);
    } catch (err) {
      log.error({ module: "Discourse", workId: item.workId, err }, "Discourse tagging failed");
      DiscourseRepository.markWorkStatus(item.workId, "failed");
    } finally {
      this.inFlightWorkId = null;
      this.isProcessing = false;
      // Continue next item in next tick
      setImmediate(() => this.pump());
    }
  }

  private async processWork(workId: string): Promise<void> {
    DiscourseRepository.markWorkStatus(workId, "processing");

    const passages = DiscourseRepository.getPassagesForWork(workId);
    if (passages.length === 0) {
      DiscourseRepository.markWorkStatus(workId, "skipped");
      return;
    }

    // 1. Pass 1: Extract all raw sentence segments across all passages to measure total count
    interface PassageSentences {
      viewId: string;
      rawSpans: Array<{ text: string; charStart: number; charEnd: number }>;
    }

    const passageSegments: PassageSentences[] = [];
    let totalSentences = 0;

    for (const p of passages) {
      // Split passage content
      const spans = splitSentencesWithOffsets(p.content);
      passageSegments.push({
        viewId: p.id,
        rawSpans: spans.map((s) => ({ text: s.text, charStart: s.charStart, charEnd: s.charEnd })),
      });
      totalSentences += spans.length;
    }

    if (totalSentences === 0) {
      DiscourseRepository.markWorkStatus(workId, "skipped");
      return;
    }

    // 2. Pass 2: Calculate global position (relPos) and quintile for each sentence
    const formattedSentences: SentenceInput[] = [];
    let sentenceCounter = 0;

    for (const ps of passageSegments) {
      for (const s of ps.rawSpans) {
        const relPos = sentenceCounter / Math.max(1, totalSentences - 1);
        const quintile = Math.min(5, Math.max(1, Math.floor(relPos * 5) + 1));
        const binIdx = Math.min(95, Math.max(0, Math.round(relPos * 20) * 5));
        const posToken = `[POS_${binIdx.toString().padStart(2, "0")}]`;
        const qToken = `[Q${quintile}]`;

        formattedSentences.push({
          viewId: ps.viewId,
          sentenceIdx: sentenceCounter,
          quintile,
          charStart: s.charStart,
          charEnd: s.charEnd,
          formattedText: `${posToken} ${qToken} ${s.text.trim()}`,
        });
        sentenceCounter++;
      }
    }

    // 3. Offload batched classification to dedicated worker thread
    const workerThread = DiscourseWorkerThread.getInstance();
    const results = await workerThread.classifySentences(workId, formattedSentences);

    // 4. Group results per passage (viewId) to compute bitmask, dominantRole, and macroSection
    const resultsByView = new Map<string, typeof results>();
    for (const r of results) {
      let list = resultsByView.get(r.viewId);
      if (!list) {
        list = [];
        resultsByView.set(r.viewId, list);
      }
      list.push(r);
    }

    const passageUpdates: PassageUpdate[] = [];

    for (const p of passages) {
      const viewResults = resultsByView.get(p.id) ?? [];
      let mask = 0;
      let dominantRole: string | null = null;
      let highestPriority = 999;
      let highestConf = 0;
      let avgQuintile = 3;

      if (viewResults.length > 0) {
        let sumQ = 0;
        for (const res of viewResults) {
          sumQ += res.quintile;

          // Only predictions reaching or exceeding confidence threshold are treated
          // as reliable functional discourse signals.
          if (res.confidence >= DISCOURSE_CONFIDENCE_THRESHOLD) {
            const labelName = DISCOURSE_LABELS[res.labelId];
            if (labelName) {
              mask |= DISCOURSE_BITMASK[labelName] ?? 0;
            }

            // Pick dominant role by badge priority (gap > limitation > data > protocol > future)
            const badgeGroup = labelIdToBadgeGroup(res.labelId);
            if (badgeGroup !== "neutral") {
              const meta = BADGE_META_MAP[badgeGroup];
              const priority = meta.priority;

              if (priority < highestPriority || (priority === highestPriority && res.confidence > highestConf)) {
                highestPriority = priority;
                highestConf = res.confidence;
                dominantRole = labelName ?? dominantRole;
              }
            }
          }
        }
        avgQuintile = Math.round(sumQ / viewResults.length);
      }

      const dominantLabelId = dominantRole
        ? DISCOURSE_LABELS.indexOf(dominantRole as (typeof DISCOURSE_LABELS)[number])
        : -1;
      const macroSection = deriveMacroSection(dominantLabelId, avgQuintile);

      passageUpdates.push({
        viewId: p.id,
        discourseMask: mask,
        dominantRole,
        macroSection,
      });
    }

    // 5. Atomic persistence into SQLite
    DiscourseRepository.saveDiscourseAnnotations(workId, results, passageUpdates);
    log.info(
      { module: "Discourse", workId, sentences: results.length, passages: passageUpdates.length },
      "Discourse annotations committed to DB",
    );
  }
}
