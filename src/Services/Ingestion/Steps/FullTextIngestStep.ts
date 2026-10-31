import { BaseStep } from "@/Lib/Pipeline/BaseStep";
import type { StepContext } from "@/Lib/Pipeline/BaseStep";
import { ingestFromFullText, type IngestCoreResult } from "@/Services/Ingestion/Ingestion";
import type { ExtractedFullText } from "@/Providers/FullText/Types";
import type { SourceMode, IngestionMetadata } from "@/Types/Retrieval";

export interface FullTextIngestInput {
  workId: string;
  fullText: ExtractedFullText;
  sourceMode: SourceMode;
  metadata?: IngestionMetadata & { sourceUrl?: string };
}

/**
 * Ingest from pre-extracted full text (no OCR needed).
 * No semaphore — fulltext ingestion is CPU-light (just projection + SQLite write).
 */
class FullTextIngestStepImpl extends BaseStep<FullTextIngestInput, IngestCoreResult> {
  name = "fulltext_ingest";

  /** No semaphore needed — fulltext ingest is I/O-light */
  protected override getSemaphore(): null {
    return null;
  }

  protected async execute(input: FullTextIngestInput, ctx: StepContext): Promise<IngestCoreResult> {
    return ingestFromFullText(
      {
        workId: input.workId,
        content: input.fullText,
        sourceMode: input.sourceMode,
        metadata: input.metadata,
      },
      ctx.libraryId,
      ctx.tracer != null ? { tracer: ctx.tracer, tid: ctx.tracerTid } : undefined,
    );
  }
}

export const fullTextIngestStep = new FullTextIngestStepImpl();
