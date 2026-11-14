/**
 * The sentence-function labels of the discourse classifier and their boundary rules
 * (docs/plans/2026-11-14-discourse-classifier-retrain.md §4.2). One source for the gold-set
 * annotation guide and the teacher prompt, so the two cannot drift apart.
 */
import { z } from "zod";

export const DISCOURSE_FUNCTIONS = [
  {
    id: "BACKGROUND",
    definition: "Established knowledge or what earlier work did or found, stated as known.",
    example: "GLP-1 receptor agonists delay gastric emptying and reduce appetite [12].",
  },
  {
    id: "GAP",
    definition:
      "Something the field does not know, has not done, disagrees about, or still needs — including shortcomings of earlier studies or existing methods.",
    example: "However, real-world evidence on its role in preventing Alzheimer's disease is lacking.",
  },
  {
    id: "OBJECTIVE",
    definition:
      "What this paper sets out to do: its aim, question, hypothesis, or a one-line statement of what it did.",
    example: "Here, we investigated whether LAT1 expression predicts BPA uptake in glioblastoma cells.",
  },
  {
    id: "METHOD",
    definition: "How this study was done: design, participants or materials, procedures, measurements, statistics.",
    example: "Cells were seeded in 96-well plates and incubated at 37 °C for 24 h.",
  },
  {
    id: "RESULT",
    definition: "What this study observed or measured, reported without explanation.",
    example: "The tumor-to-blood ratio reached 4.2 at 6 h post-injection (p < 0.01).",
  },
  {
    id: "INTERPRETATION",
    definition:
      "What the authors make of their results: explanation, mechanism, comparison with other studies, conclusion, implication.",
    example:
      "This difference may reflect the higher LAT1 expression in these cells, consistent with earlier reports [8].",
  },
  {
    id: "LIMITATION",
    definition: "A weakness of THIS study: its design, sample, methods, or how far its findings generalise.",
    example: "First, our meta-analysis relied on published study-level data rather than patient-level data.",
  },
  {
    id: "FUTURE",
    definition: "What the authors say should be done next: further studies, needed data, planned work.",
    example: "Future studies should evaluate long-term toxicity in larger animal models.",
  },
  {
    id: "OTHER",
    definition:
      "Not part of the scientific argument: acknowledgements, funding, ethics or conflict statements, pointers to figures or sections, reference entries, headings, fragments.",
    example: "This work was supported by the National Institutes of Health (R01 CA123456).",
  },
] as const;

export type DiscourseFunction = (typeof DISCOURSE_FUNCTIONS)[number]["id"];

const [firstId, ...restIds] = DISCOURSE_FUNCTIONS.map((f) => f.id);
export const discourseFunctionSchema = z.enum([firstId as DiscourseFunction, ...(restIds as DiscourseFunction[])]);

/**
 * Rules for the cases where two labels compete. Add a rule when annotation meets a new one.
 * Rules 11 onwards settle the cases the blind annotators reported as undecided: 11–16 after gold-d1, 17–21 after gold-d2 (11-14).
 */
export const BOUNDARY_RULES = [
  'A contrast word (however, despite, lack, remains) does not make a GAP. If the sentence states a known fact, it is BACKGROUND: "Lack of ARRB1 in β cells enhances insulin secretion."',
  "Criticism of the field's methods or of earlier studies is GAP, also in a review. LIMITATION is only for a weakness of the paper's own study, including a weakness of a method the study itself used.",
  '"This study has limitation X, so further research is needed": primary LIMITATION, secondary FUTURE.',
  '"X remains unclear; here we aimed to …": primary OBJECTIVE, secondary GAP.',
  "A preview of this paper's findings in the abstract or at the end of the introduction is RESULT.",
  'A sentence that reports this paper\'s finding is RESULT, in any section. If it also explains or compares ("X rose, probably because of Y"): primary RESULT, secondary INTERPRETATION. A sentence that only explains, compares or concludes is INTERPRETATION.',
  'A sentence that only announces limitations ("This study has several limitations.") is LIMITATION. A statement of the study\'s strengths is INTERPRETATION.',
  "A recommendation for practice or policy drawn from the findings is INTERPRETATION. A call for more research, or for doing research differently, is FUTURE.",
  "In a review, a summary of what the reviewed studies found or recommend is BACKGROUND; the review's own synthesis or verdict is INTERPRETATION; the pooled numbers of a meta-analysis are RESULT.",
  "A heading, a figure or table caption, a table row, a reference entry and an author or affiliation line are OTHER whatever words they contain. A sentence cut off by extraction keeps the label of what it visibly does (a truncated procedure is still METHOD); it is OTHER only when its function cannot be told.",
  'A shortcoming of an existing method, material or treatment is GAP when the sentence presents it as an unsolved problem or unmet need ("…is important, yet it remains a challenge"); it is BACKGROUND when it is a neutral property.',
  'A sentence that only points somewhere is OTHER: a roadmap ("In the following sections we describe…"), a pointer to a table or figure ("Table 2 reports the estimates."), "Our key findings are as follows.", a note on terminology. If the pointer also states the finding, it is RESULT. A statement of what the whole paper does ("This review summarises…") is OBJECTIVE.',
  'In an introduction or background section of a research paper, what earlier work shows or implies is BACKGROUND, also when worded as the authors\' reading of it ("These findings suggest…").',
  "An open question about the field is GAP wherever it stands; it is FUTURE when the sentence, or the future agenda it is listed in, presents it as something to be done. A need stated up front to motivate the study is GAP.",
  "A prediction or hypothesis offered for later testing is FUTURE; a hypothesis this paper tests is OBJECTIVE.",
  "A description of a tool, dataset or system is BACKGROUND when it says what the thing is in general, METHOD when it says how this study used it. A choice made during the analysis, also one justified by a result, is METHOD; so are parameter values and settings reported in a methods section.",
  'Function wins over form in a list of limitations: a method fact or a number stated in order to name a weakness of this study ("First, conduct problems were assessed by parental report"; "The number of events was small") is LIMITATION.',
  "In a review, a weakness of the evidence base is LIMITATION when the review states it as a limit on its own conclusions (typically in its limitations section), GAP when it describes the state of the field.",
  'In an outlook or conclusion, a sentence that only predicts or asserts value without saying what should be done ("These advances may establish X as a pivotal tool") is INTERPRETATION; so is an untested explanation the authors offer for their own result with no call to test it.',
  'What the paper covers or leaves out as a whole ("We will not consider the literature on M1") is OBJECTIVE. An announcement with no content ("The contributions of this study are threefold.") and a guideline\'s disclaimer are OTHER.',
  "In a systematic or methodological review, what the review extracted or counted from the studies it reviewed is RESULT. A claim about the advantages or generality of the paper's own method is INTERPRETATION.",
] as const;

export const sentenceLabelSchema = z.object({
  sid: z.string(),
  label: discourseFunctionSchema,
  secondary: discourseFunctionSchema.nullish(),
  unsure: z.boolean().optional(),
});
export type SentenceLabel = z.infer<typeof sentenceLabelSchema>;

export function renderGuide(): string {
  const labels = DISCOURSE_FUNCTIONS.map((f) => `- ${f.id}: ${f.definition}\n  e.g. "${f.example}"`).join("\n");
  const rules = BOUNDARY_RULES.map((r, i) => `${i + 1}. ${r}`).join("\n");
  return [
    "Label each numbered sentence with the function it serves in its paper. Judge by what the sentence does, using the surrounding sentences and the section heading as context; do not judge by position or by trigger words.",
    "",
    "Labels:",
    labels,
    "",
    "When two labels compete:",
    rules,
    "",
    "Give one primary label per sentence. Add a secondary label only when the sentence clearly does two things.",
  ].join("\n");
}
