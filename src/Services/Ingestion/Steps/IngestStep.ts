import { BaseStep } from "@/Lib/BaseStep";
import type { StepContext } from "@/Lib/BaseStep";
import { ingestPaperCore, type PendingEmbedding } from "@/Services/Ingestion/Ingestion";
import type { NormalizedPaper } from "@/Types/Retrieval";

export interface IngestInput {
  paper: NormalizedPaper;
  workId: string;
  filePath: string;
}

export interface IngestOutput {
  workId: string;
  pendingEmbeddings: PendingEmbedding[];
  isDuplicate: boolean;
}

/** OCR + projection + SQLite write for a single paper */
class IngestStepImpl extends BaseStep<IngestInput, IngestOutput> {
  name = "ingest";

  protected async execute(input: IngestInput, ctx: StepContext): Promise<IngestOutput> {
    const { paper, workId, filePath } = input;
    const result = await ingestPaperCore(
      {
        workId,
        pdfPath: filePath,
        sourceMode: "online",
        metadata: {
          title: paper.title,
          doi: paper.doi ?? undefined,
          authors: paper.authors,
          year: paper.year ?? undefined,
          journal: paper.journal ?? undefined,
          pdfUrl: paper.pdfUrl ?? undefined,
        },
      },
      undefined,
      ctx.libraryId,
    );

    return {
      workId: result.workId,
      pendingEmbeddings: result.pendingEmbeddings,
      isDuplicate: result.isDuplicate,
    };
  }
}

export const ingestStep = new IngestStepImpl();
