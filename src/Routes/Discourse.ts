/**
 * src/Routes/Discourse.ts — API endpoint for sentence-level discourse spans.
 */

import { Hono } from "hono";
import { DiscourseRepository } from "@/Services/Discourse/DiscourseRepository";

const app = new Hono();

app.get("/spans/:id", (c) => {
  const id = c.req.param("id");
  const spans = DiscourseRepository.getSpansForViewOrContext(id);
  return c.json({ id, spans });
});

export default app;
