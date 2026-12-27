/**
 * The plan checkpoint: the user confirms or changes the split before research starts. Its English
 * header, question and options are what the CLI shows and what an answer names; the page words them
 * in its own language from the `dr_ask_user` event's `checkpoint` and `subQuestions`.
 */
export const RESEARCH_PLAN_CHECKPOINT = "research_plan";
export const RESEARCH_PLAN_OPTIONS = { proceed: "Proceed as planned", modify: "I'll modify the plan" } as const;
