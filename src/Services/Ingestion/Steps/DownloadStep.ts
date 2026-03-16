import { BaseStep } from "@/Lib/BaseStep";
import type { StepContext } from "@/Lib/BaseStep";
import { downloadPdf } from "@/Services/Ingestion/DownloadDispatch";
import { getSettings } from "@/Services/Settings";
import { randomUUID } from "node:crypto";
import type { NormalizedPaper } from "@/Types/Retrieval";

export interface DownloadInput {
  paper: NormalizedPaper;
  pdfUrl: string;
  outDir: string;
}

export interface DownloadOutput {
  paper: NormalizedPaper;
  workId: string;
  filePath: string;
}

/** Download a PDF to local storage */
class DownloadStepImpl extends BaseStep<DownloadInput, DownloadOutput | null> {
  name = "download";

  protected async execute(input: DownloadInput, _ctx: StepContext): Promise<DownloadOutput | null> {
    const { paper, pdfUrl, outDir } = input;
    const workId = randomUUID();
    const filePath = `${outDir}/${workId}.pdf`;

    const { onlineSearch } = getSettings();
    await downloadPdf(pdfUrl, filePath, onlineSearch.downloadProviders);

    return { paper, workId, filePath };
  }

  protected override getFallback(_input: DownloadInput, _error: Error): DownloadOutput | null {
    return null;
  }
}

export const downloadStep = new DownloadStepImpl();
