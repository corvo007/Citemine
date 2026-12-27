import { afterEach, expect, it } from "vitest";
import { i18n, setLanguage } from "@/Lib/I18n";
import { citedRecord } from "@/Lib/References";
import { trialRecord } from "@/Test/Records";
import { referenceDrawerTitle } from "./ReferenceInspector";

afterEach(() => setLanguage("zh"));

it("titles an FDA label's drawer in the interface language and keeps other records' own titles", () => {
  const label = citedRecord({
    contextId: "fda-label-set-1",
    rank: 4,
    reference: { kind: "fda_label", refNum: 4, brandNames: ["WEGOVY"], setId: "set-1", snapshot: {} },
  });
  const trial = citedRecord(trialRecord(3));
  if (label == null || trial == null) throw new Error("unreadable record");
  const t = i18n.t.bind(i18n);
  expect(referenceDrawerTitle(label.reference, t)).toBe("WEGOVY · FDA 说明书");
  // The stored title stays the English one exports cite.
  expect(label.reference.title).toBe("WEGOVY · FDA label");
  expect(referenceDrawerTitle(trial.reference, t)).toBe("Randomized trial of ExampleDrug");
  setLanguage("en");
  expect(referenceDrawerTitle(label.reference, t)).toBe("WEGOVY · FDA label");
});
