import { BaseStep } from "@/Lib/BaseStep";
import type { StepContext } from "@/Lib/BaseStep";
import { resolvePdfUrl } from "@/Services/Online/PdfSourceDispatch";
import { getSettings } from "@/Services/Settings";
import type { NormalizedPaper } from "@/Types/Retrieval";

/** Resolve a paper's DOI/pdfUrl to a downloadable PDF URL */
class ResolveUrlStepImpl extends BaseStep<NormalizedPaper, string | null> {
  name = "resolve_url";

  protected override async execute(paper: NormalizedPaper, _ctx: StepContext): Promise<string | null> {
    const { onlineSearch } = getSettings();
    return resolvePdfUrl(paper, onlineSearch.pdfSourceProviders);
  }

  protected override getFallback(_input: NormalizedPaper, _error: Error): string | null {
    return null;
  }
}

export const resolveUrlStep = new ResolveUrlStepImpl();
