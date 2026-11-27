import type { DemoSourceId } from "./Types";

export interface DemoSource {
  id: DemoSourceId;
  /** The evidence rank the answer cites it by. */
  rank: number;
  short: string;
  journal: string;
  title: string;
  section?: string;
  page?: number;
  passage: string;
  doi: string;
}

/**
 * The passages cited by the first sentence of a real Quick Search answer (24 Nov 2026), in the order
 * the sentence cites them. Each is an excerpt of the stored passage with reference callouts dropped;
 * the two papers that are not open access are quoted for a sentence or two only.
 */
export const demoSources: DemoSource[] = [
  {
    id: "schade",
    rank: 5,
    short: "Schade 2024",
    journal: "Journal of Medicinal Chemistry",
    title: "Structural and Physicochemical Features of Oral PROTACs",
    page: 1,
    passage:
      "Accordingly, reported PROTAC oral bioavailabilities are usually low in rodent models, with few exceptions that utilize high oral doses of 30 mg/kg or more to overcome low exposure at doses of 1 mg/kg. A seminal statistical analysis found rat oral bioavailabilities of ≥25% for only 15% of the 1806 PROTACs synthesized and studied at oral doses up to 30 mg/kg.",
    doi: "10.1021/acs.jmedchem.4c01017",
  },
  {
    id: "apprato",
    rank: 16,
    short: "Apprato 2024",
    journal: "Drug Discovery Today",
    title: "Exploring the chemical space of orally bioavailable PROTACs",
    section: "Overview of orally bioavailable PROTACs",
    passage:
      "A large proportion of the 55 PROTACs (N = 20) display a very low oral bioavailability in rodents (F ≤5%) and are not likely to allow oral administration to patients (Figure 1a). This bin comprises several CRBN PROTACs, all but two of the VHLs and the single XIAP PROTAC. However, other CRBN PROTACs show bioavailabilities ranging up to 89%, and a large number fall in the 20–40% bin, including one of the VHL PROTACs (ACBI2).",
    doi: "10.1016/j.drudis.2024.103917",
  },
  {
    id: "pike",
    rank: 11,
    short: "Pike 2020",
    journal: "Drug Discovery Today",
    title:
      "Optimising proteolysis-targeting chimeras (PROTACs) for oral drug delivery: a drug metabolism and pharmacokinetics perspective",
    section: "Absorption",
    passage:
      "Somewhat surprisingly, using thalidomide/pomalidomide/lenalidomide-derived cereblon E3 ligands, it was observed that high oral bioavailability (>30%) can regularly (approximately one third of PROTACs tested versus approximately two thirds of conventional small molecules) be achieved with PROTACs from multiple projects.",
    doi: "10.1016/j.drudis.2020.07.013",
  },
];
