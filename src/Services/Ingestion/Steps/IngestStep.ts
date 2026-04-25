import { BaseStep } from "@/Lib/Pipeline/BaseStep";
import type { StepContext } from "@/Lib/Pipeline/BaseStep";
import { ingestPaperCore, type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import type { NormalizedPaper, SourceMode } from "@/Types/Retrieval";

export interface IngestInput {
  paper: NormalizedPaper;
  workId: string;
  filePath: string;
  sourceMode: SourceMode;
}

export interface IngestOutput {
  workId: string;
  contentHash: string;
  pendingEmbeddings: PendingEmbedding[];
  isDuplicate: boolean;
  /** Number of evidence objects (chunks-as-objects) created — comparable across PDF and fulltext paths. */
  objectCount: number;
  timings?: Record<string, number>;
}

/** OCR + projection + SQLite write for a single paper */
class IngestStepImpl extends BaseStep<IngestInput, IngestOutput> {
  name = "ingest";

  protected async execute(input: IngestInput, ctx: StepContext): Promise<IngestOutput> {
    const { paper, workId, filePath, sourceMode } = input;
    const result = await ingestPaperCore(
      {
        workId,
        pdfPath: filePath,
        sourceMode,
        metadata: {
          title: paper.title,
          doi: paper.doi ?? undefined,
          authors: paper.authors,
          year: paper.year ?? undefined,
          journal: paper.journal ?? undefined,
          pdfUrl: paper.pdfUrl ?? undefined,
          sources: paper.sources,
        },
      },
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
      objectCount: result.objectCount,
      timings: result.timings,
    };
  }
}

export const ingestStep = new IngestStepImpl();
