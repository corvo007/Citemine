import type { DemoSourceId } from "./Types";

/** What the page cites, in the order `[^n]` markers number them. */
export const references: { text: string; doi: string }[] = [
  {
    text: "Lin J. Is searching full text more effective than searching abstracts? BMC Bioinformatics. 2009;10:46.",
    doi: "10.1186/1471-2105-10-46",
  },
  {
    text: "Schade M, Scott JS, Hayhow TG, et al. Structural and Physicochemical Features of Oral PROTACs. J Med Chem. 2024;67(15):13106–13116.",
    doi: "10.1021/acs.jmedchem.4c01017",
  },
  {
    text: "Apprato G, Poongavanam V, García Jiménez D, et al. Exploring the chemical space of orally bioavailable PROTACs. Drug Discov Today. 2024;29(4):103917.",
    doi: "10.1016/j.drudis.2024.103917",
  },
  {
    text: "Pike A, Williamson B, Harlfinger S, Martin SW, McGinnity DF. Optimising proteolysis-targeting chimeras (PROTACs) for oral drug delivery: a drug metabolism and pharmacokinetics perspective. Drug Discov Today. 2020;25(10):1793–1800.",
    doi: "10.1016/j.drudis.2020.07.013",
  },
];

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

/** One CC BY paper shown twice: its abstract, and the body paragraph the demo answer cites. */
export const abstractVersusBody: { abstract: string; section: string; body: (string | { data: string })[] } = {
  abstract:
    "A principal challenge in the discovery of proteolysis targeting chimeras (PROTACs) as oral medications is their bioavailability. To facilitate drug design, it is therefore essential to identify the chemical space where orally bioavailable PROTACs are more likely to be situated. To this aim, we extracted structure-bioavailability insights from published data using traditional 2D descriptors, thereby shedding light on their potential and limitations as drug design tools. Subsequently, we describe cutting-edge experimental, computational and hybrid design strategies based on 3D descriptors, which show promise for enhancing the probability of discovering PROTACs with high oral bioavailability.",
  section: "Overview of orally bioavailable PROTACs",
  body: [
    "A large proportion of the ",
    { data: "55 PROTACs (N = 20)" },
    " display a very low oral bioavailability in rodents (",
    { data: "F ≤5%" },
    ") and are not likely to allow oral administration to patients (Figure 1a). This bin comprises several CRBN PROTACs, all but two of the VHLs and the single XIAP PROTAC. However, other CRBN PROTACs show bioavailabilities ranging ",
    { data: "up to 89%" },
    ", and a large number fall in the ",
    { data: "20–40% bin" },
    ", including one of the VHL PROTACs (ACBI2).",
  ],
};
