import { describe, expect, it } from "vitest";
import { resolveRoleModelId } from "@/stores/settingsStore";
import type { LlmRoleAssignments } from "@/types/api";

const assignments: LlmRoleAssignments = {
  defaultModelId: "model-default",
  planner: "",
  answer: "model-answer",
  summarizer: "",
  deepResearch: {
    coordinator: "",
    researcher: "model-researcher",
    evaluator: "",
    writer: "",
  },
};

describe("settings role resolution", () => {
  it("uses default model for empty roles and keeps overrides", () => {
    expect(resolveRoleModelId(assignments, "planner")).toBe("model-default");
    expect(resolveRoleModelId(assignments, "answer")).toBe("model-answer");
    expect(resolveRoleModelId(assignments, "deepResearch.coordinator")).toBe("model-default");
    expect(resolveRoleModelId(assignments, "deepResearch.researcher")).toBe("model-researcher");
  });
});
