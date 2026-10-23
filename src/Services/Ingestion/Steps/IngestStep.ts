import { BaseStep } from "@/Lib/Pipeline/BaseStep";
import type { StepContext } from "@/Lib/Pipeline/BaseStep";
import { ingestPaperCore, type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import type { SourceMode, IngestionMetadata } from "@/Types/Retrieval";

export interface IngestInput {
  workId: string;
  filePath: string;
  sourceMode: SourceMode;
  metadata?: IngestionMetadata;
}

export interface IngestOutput {
  workId: string;
  contentHash: string;
  pendingEmbeddings: PendingEmbedding[];
  isDuplicate: boolean;
  abstractOnly?: boolean;
  /** Number of evidence objects (chunks-as-objects) created — comparable across PDF and fulltext paths. */
  objectCount: number;
  timings?: Record<string, number>;
  title?: string;
}

/** OCR + projection + SQLite write for a single paper */
class IngestStepImpl extends BaseStep<IngestInput, IngestOutput> {
  name = "ingest";

  protected async execute(input: IngestInput, ctx: StepContext): Promise<IngestOutput> {
    const { workId, filePath, sourceMode, metadata } = input;
    const result = await ingestPaperCore(
      { workId, pdfPath: filePath, sourceMode, metadata },
      undefined,
      ctx.libraryId,
      ctx.signal,
      ctx.tracer != null ? { tracer: ctx.tracer, tid: ctx.tracerTid } : undefined,
    );

    return {
      workId: result.workId,
      contentHash: result.contentHash,
      pendingEmbeddings: result.pendingEmbeddings,
      isDuplicate: result.isDuplicate,
      abstractOnly: result.abstractOnly,
      objectCount: result.objectCount,
      timings: result.timings,
      title: result.title,
    };
  }
}

export const ingestStep = new IngestStepImpl();
