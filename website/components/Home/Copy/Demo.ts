import type { DemoSourceId } from "./Types";

export interface DemoSource {
  id: DemoSourceId;
  /** The evidence rank the answer cites it by. */
  rank: number;
  short: string;
  journal: string;
  quartile: string;
  title: string;
  section?: string;
  page?: number;
  passage: string;
  doi: string;
}

/**
 * Passages cited by the opening synthesis of a real Quick Search answer (3 Dec 2026:
 * "GLP-1 受体激动剂的心血管结局"), in the order the summary cites them.
 */
export const demoSources: DemoSource[] = [
  {
    id: "sattar",
    rank: 1,
    short: "Sattar 2021",
    journal: "The Lancet Diabetes & Endocrinology",
    quartile: "Q1",
    title:
      "Cardiovascular, mortality, and kidney outcomes with GLP-1 receptor agonists in patients with type 2 diabetes: a systematic review and meta-analysis of randomised trials",
    section: "Discussion",
    passage:
      "The present comprehensive and updated meta-analysis of trials of GLP-1 receptor agonists in patients with type 2 diabetes, including the AMPLITUDE-O trial, the fifth to report superiority for MACE outcomes from the eight done using agents in this class, reinforces a 14% relative risk reduction in MACE (HR 0.86, 95% CI 0.80–0.93) across 60,080 patients, with an NNT of 65 over 3.0 years.",
    doi: "10.1016/S2213-8587(21)00203-5",
  },
  {
    id: "badve",
    rank: 5,
    short: "Badve 2024",
    journal: "The Lancet Diabetes & Endocrinology",
    quartile: "Q1",
    title:
      "Effects of GLP-1 receptor agonists on kidney and cardiovascular disease outcomes: a meta-analysis of randomised controlled trials",
    section: "Results",
    passage:
      "Treatment with GLP-1 receptor agonists significantly reduced the risk of kidney failure by 16% (HR 0.84 [95% CI 0.72–0.99] for participants with type 2 diabetes; HR 0.84 [0.72–0.98] for participants with or without diabetes; moderate-certainty evidence; figure 1B) and the worsening of kidney function (HR 0.79 [95% CI 0.72–0.87]), alongside a 14% reduction in MACE (HR 0.86).",
    doi: "10.1016/s2213-8587(24)00271-7",
  },
  {
    id: "holman",
    rank: 41,
    short: "Holman 2017",
    journal: "New England Journal of Medicine",
    quartile: "Q1",
    title: "Effects of Once-Weekly Exenatide on Cardiovascular Outcomes in Type 2 Diabetes",
    section: "Conclusions",
    passage:
      "Among patients with type 2 diabetes with or without previous cardiovascular disease, the incidence of major adverse cardiovascular events did not differ significantly between patients who received exenatide and those who received placebo. (Funded by Amylin Pharmaceuticals; EXSCEL ClinicalTrials.gov number, NCT01144338.)",
    doi: "10.1056/nejmoa1612917",
  },
];
