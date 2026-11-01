/** The MCP server's three workflow prompts: literature search, evidence check, citation exploration. */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export function registerPrompts(server: McpServer): void {
  server.prompt(
    "literature_search",
    "Search academic databases for papers on a topic, acquire full text, and retrieve evidence.",
    async () => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              "Search academic databases for papers on a topic, acquire full text, and retrieve evidence.",
              "",
              "Workflow:",
              "1. search_online — discover relevant papers (use multiple query variants: English + Chinese, synonyms, MeSH terms)",
              "2. Review candidates — decide which to ingest based on relevance, journal quality, and citation count",
              "3. ingest_papers — acquire full text for selected papers (max 3 per call)",
              "4. search_library — retrieve specific evidence passages from ingested papers",
              "5. read_paper — read surrounding context for key evidence chunks",
              "",
              "Tips:",
              "- Use get_corpus_overview first to see what's already in the library",
              "- Ingest high-quality papers first (Q1/Q2 journals, high citations)",
              "- search_library returns ranked evidence — start from the top",
              "- Use get_paper_details to verify source quality before citing",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.prompt("evidence_check", "Verify a specific claim against the paper library.", async () => ({
    messages: [
      {
        role: "user" as const,
        content: {
          type: "text" as const,
          text: [
            "Verify a specific claim against the paper library.",
            "",
            "Workflow:",
            "1. search_library — search for evidence related to the claim",
            "2. read_paper — read the full context around matching evidence",
            "3. get_paper_details — verify source metadata (journal quality, year, citations)",
            "",
            "Tips:",
            "- Use precise, specific queries — not broad topic searches",
            "- Check multiple evidence passages — a single match may be out of context",
            "- Verify the source: high IF journal + recent year + many citations = stronger evidence",
          ].join("\n"),
        },
      },
    ],
  }));

  server.prompt(
    "citation_exploration",
    "Explore the citation network around a known paper to discover related work.",
    async () => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              "Explore the citation network around a known paper to discover related work.",
              "",
              "Workflow:",
              "1. get_paper_details — confirm the seed paper is in the library",
              "2. get_references — find papers this paper cites (backward)",
              "3. find_similar — find semantically similar papers (lateral)",
              "4. Review candidates — identify the most relevant discoveries",
              "5. ingest_papers — acquire full text for selected papers",
              "6. search_library — retrieve specific evidence from newly ingested papers",
              "",
              "Tips:",
              "- Backward references reveal foundational work",
              "- Forward citations (direction: 'citations') reveal follow-up work",
              "- find_similar captures papers that cite different sources but study the same topic",
            ].join("\n"),
          },
        },
      ],
    }),
  );
}
