import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { i18n } from "@/Lib/I18n";
import type { EvidenceEvent } from "@/Stores/QueryStore";
import { EvidenceCard } from "./EvidenceCard";

afterEach(cleanup);

const card = (mentioned: boolean): EvidenceEvent => ({
  contextId: "ctx-1",
  rank: 1,
  paperId: "paper-1",
  summary: "Summary",
  score: 1,
  rrfScore: 1,
  rerankScore: null,
  strategy: "local",
  sourceText: "Source",
  objectType: "chunk",
  pageNum: null,
  docTitle: "Paper",
  docAuthors: [],
  docYear: null,
  docJournal: null,
  docDoi: null,
  docQuartile: null,
  sectionKind: null,
  sourceQuality: null,
  citationCount: null,
  fullTextAvailable: true,
  pdfUrl: null,
  fulltextSource: null,
  externalUrl: null,
  media: [],
  ...(mentioned ? { mentioned: true } : {}),
});

it("marks a passage of a paper the question cites with @, and no other", () => {
  const page = render(<EvidenceCard item={card(true)} highlighted={false} onOpen={() => undefined} />);
  expect(screen.getByText(i18n.t("search.mentioned"))).toBeInTheDocument();
  page.rerender(<EvidenceCard item={card(false)} highlighted={false} onOpen={() => undefined} />);
  expect(screen.queryByText(i18n.t("search.mentioned"))).toBeNull();
});
