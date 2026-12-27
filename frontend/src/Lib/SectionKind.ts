import type { SectionKind } from "@/Types/Retrieval";

/** The name of each standard part of a paper, shown before the passage's own section heading. */
export const SECTION_KIND_KEY = {
  abstract: "source.sectionKind.abstract",
  intro: "source.sectionKind.intro",
  methods: "source.sectionKind.methods",
  results: "source.sectionKind.results",
  disc: "source.sectionKind.disc",
  back: "source.sectionKind.back",
} as const satisfies Record<SectionKind, string>;
