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

/** Rules for the cases where two labels compete. Add a rule when annotation meets a new one. */
export const BOUNDARY_RULES = [
  'A contrast word (however, despite, lack, remains) does not make a GAP. If the sentence states a known fact, it is BACKGROUND: "Lack of ARRB1 in β cells enhances insulin secretion."',
  "Criticism of the field's methods or of earlier studies is GAP, also in a review. LIMITATION is only for a weakness of the paper's own study.",
  '"This study has limitation X, so further research is needed": primary LIMITATION, secondary FUTURE.',
  '"X remains unclear; here we aimed to …": primary OBJECTIVE, secondary GAP.',
  "A preview of this paper's findings in the abstract or at the end of the introduction is RESULT.",
  "In the discussion, a plain restatement of this paper's finding is RESULT; once it explains, compares or concludes, it is INTERPRETATION.",
  'A sentence that only announces limitations ("This study has several limitations.") is LIMITATION.',
  "A recommendation for practice or policy drawn from the findings is INTERPRETATION; a call for more research is FUTURE.",
  "In a review, a summary of what the reviewed studies found is BACKGROUND; the review's own synthesis or verdict is INTERPRETATION.",
  "If a sentence is cut off, is a heading, a caption, a table row or a reference entry, it is OTHER whatever words it contains.",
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
