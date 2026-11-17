import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { i18n } from "@/Lib/I18n";
import type { EvidenceEvent } from "@/Stores/QueryStore";
import { EvidenceCard, Stepper } from "./Components";

afterEach(cleanup);

it("orders a hybrid search's steps as the backend runs them: local, then online, the judge last", () => {
  const step = (labelKey: string) => screen.getByText(i18n.t(labelKey)).closest("span");
  const page = render(<Stepper mode="hybrid" statusStep="retrieval" done={false} />);
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(
    ["planning", "local", "online", "reranking", "evidence", "answering", "explaining"].map((key) =>
      i18n.t(`searchStep.${key}`),
    ),
  );
  // Searching the library: online has not started.
  expect(step("searchStep.local")).toHaveAttribute("aria-current", "step");
  expect(step("searchStep.online")).not.toHaveAttribute("aria-current");
  expect(step("searchStep.online")?.querySelector("svg")).toBeNull();
  // Online, including the retrieval of the papers it ingested: the local step stays done.
  page.rerender(<Stepper mode="hybrid" statusStep="online_search" done={false} />);
  expect(step("searchStep.online")).toHaveAttribute("aria-current", "step");
  expect(step("searchStep.local")?.querySelector("svg")).not.toBeNull();
});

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
