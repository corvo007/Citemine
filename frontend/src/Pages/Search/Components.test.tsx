import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { i18n } from "@/Lib/I18n";
import { Stepper } from "./Components";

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
