import { describe, expect, it } from "vitest";
import { hasUnsavedEdits, takeSavedSection } from "@/Features/Settings/Drafts";
import type { StoredSettings } from "@/Lib/Api/Types";

// Only the parts these tests read; the sections compare and take back whole parts by reference.
const saved = {
  contactEmail: "lab@example.com",
  llmProviders: [
    {
      id: "prov_a",
      name: "A",
      type: "openai",
      apiHost: "https://a.example/v1",
      apiKey: "",
      enabled: true,
      models: [{ id: "m1", name: "m1", model: "m1", maxTokens: 4096, temperature: 0.3 }],
    },
  ],
  retrieval: { ftsWeight: 1, annWeight: 1.2, rrfK: 60, maxCandidates: 50, skipImages: true, minRerankScore: 0.05, minArticleWords: 1000 },
} as StoredSettings;

describe("settings drafts", () => {
  it("counts a section as unsaved only while what its Save writes differs from the saved settings", () => {
    const edited = { ...saved, retrieval: { ...saved.retrieval, rrfK: 77 } };
    expect(hasUnsavedEdits("retrieval", edited, saved)).toBe(true);
    // Local recall and ingestion share the stored retrieval object but save different parts of it.
    expect(hasUnsavedEdits("ingestion", edited, saved)).toBe(false);
    // Typing the saved value back is no edit.
    expect(hasUnsavedEdits("retrieval", { ...edited, retrieval: { ...edited.retrieval, rrfK: 60 } }, saved)).toBe(false);
    // An optional field set to undefined is the same as one never set.
    const model = { ...saved.llmProviders[0].models[0], baseModel: undefined };
    const providers = [{ ...saved.llmProviders[0], models: [model] }];
    expect(hasUnsavedEdits("providers", { ...saved, llmProviders: providers }, saved)).toBe(false);
    expect(hasUnsavedEdits("providers", { ...saved, llmProviders: [] }, saved)).toBe(true);
    // Presets and the health check have nothing to save.
    expect(hasUnsavedEdits("presets", edited, saved)).toBe(false);
  });

  it("takes one section back and keeps the other sections' edits, even within a shared object", () => {
    const edited = {
      ...saved,
      contactEmail: "me@example.com",
      retrieval: { ...saved.retrieval, rrfK: 77, minArticleWords: 500 },
    };
    const recall = takeSavedSection(edited, "retrieval", saved);
    expect(recall.retrieval).toEqual({ ...saved.retrieval, minArticleWords: 500 });
    expect(recall.contactEmail).toBe("me@example.com");
    const ingestion = takeSavedSection(edited, "ingestion", saved);
    expect(ingestion.retrieval).toEqual({ ...saved.retrieval, rrfK: 77 });
    expect(takeSavedSection(edited, "health", saved)).toBe(edited);
  });
});
