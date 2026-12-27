import { Hono } from "hono";
import { discourseModel } from "@/Providers/Discourse/DiscourseModel";
import { labelsOfPassage } from "@/Services/Discourse/DiscourseRepository";
import { DISCOURSE_FUNCTIONS, passesThreshold, type DiscourseSpansResponse } from "@/Types/Discourse";

export const discourseRoute = new Hono();

/** The labelled sentences of an evidence passage, by its context id. A passage without labels answers an empty list. */
discourseRoute.get("/spans/:contextId", (c) => {
  const model = discourseModel();
  const passage = model == null ? null : labelsOfPassage(c.req.param("contextId"));
  const response: DiscourseSpansResponse = {
    textLength: passage?.textLength ?? 0,
    highlightByDefault: model?.manifest.highlightByDefault ?? [],
    spans:
      model == null || passage == null
        ? []
        : passage.labels.flatMap((row) => {
            const label = DISCOURSE_FUNCTIONS[row.labelId];
            return label == null
              ? []
              : [
                  {
                    start: row.charStart,
                    end: row.charEnd,
                    label,
                    confident: passesThreshold(model.manifest, label, row.confidence),
                  },
                ];
          }),
  };
  return c.json(response);
});
