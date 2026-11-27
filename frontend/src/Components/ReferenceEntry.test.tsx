import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { Markdown } from "./Markdown";
import { ReferencePickContext, type ReferencePicking } from "./ReferenceEntry";

afterEach(cleanup);

const REPORT = [
  "## References",
  "",
  "[1] Coderre JA. Boron neutron capture therapy for glioblastoma. J Neurooncol, 1997.",
  "",
  "[2] NCT01234567. A trial of ExampleDrug. ClinicalTrials.gov.",
  "",
  "[3] Xiong Y. Small-molecule boron carriers. J Med Chem, 2026.",
].join("\n");

const references = {
  byNumber: new Map([
    [1, { refNum: 1, label: "Coderre 1997", title: "Boron neutron capture therapy" }],
    [2, { refNum: 2, label: "NCT01234567", title: "A trial" }],
    [3, { refNum: 3, label: "Xiong 2026", title: "Boron carriers" }],
  ]),
  onOpen: vi.fn(),
};
// Reference 2 is a trial: no paper behind it.
const papers = new Map([
  [1, "p-coderre"],
  [3, "p-xiong"],
]);

function Report({ picking }: { picking: boolean }) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const value: ReferencePicking | null = picking
    ? {
        paperOf: (refNum) => papers.get(refNum) ?? null,
        picked,
        toggle: (paperId) =>
          setPicked((current) => {
            const next = new Set(current);
            if (next.has(paperId)) next.delete(paperId);
            else next.add(paperId);
            return next;
          }),
      }
    : null;
  return (
    <ReferencePickContext.Provider value={value}>
      <Markdown content={REPORT} references={references} />
    </ReferencePickContext.Provider>
  );
}

it("opens a reference from its entry, and while picking toggles its paper instead", () => {
  const page = render(<Report picking={false} />);
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByText(/Coderre JA/u));
  expect(references.onOpen).toHaveBeenCalledWith(1);

  page.rerender(<Report picking />);
  const coderre = screen.getByRole("checkbox", { name: /Coderre JA/u });
  fireEvent.click(coderre);
  fireEvent.keyDown(screen.getByRole("checkbox", { name: /Xiong Y/u }), { key: " " });
  expect(coderre).toHaveAttribute("aria-checked", "true");
  expect(screen.getByRole("checkbox", { name: /Xiong Y/u })).toHaveAttribute("aria-checked", "true");
  expect(references.onOpen).toHaveBeenCalledTimes(1);
  // A trial has no paper to pick: it says so and still opens.
  const trial = screen.getByRole("button", { name: /NCT01234567/u });
  expect(trial.querySelector("[title]")).toHaveAttribute("title", "非本地库论文，无法导出或加入论文库");
  fireEvent.click(trial);
  expect(references.onOpen).toHaveBeenLastCalledWith(2);
  expect(document.getElementById("ref-3")).toHaveAttribute("role", "checkbox");
});
