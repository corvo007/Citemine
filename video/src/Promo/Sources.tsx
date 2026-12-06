import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Backdrop, DISPLAY, Eyebrow, UI } from "../Kit/Type";
import { kf, OUT } from "../Kit/Motion";
import { T } from "../Tokens";
import { SOURCES_FRAMES } from "./Subtitles";

// Dedicated 24-source matrix (verified against README.en.md "Built-in data sources (24)").
// Anti-dizzy spec: zero rapid flickering roll-call — all four columns settle cleanly within 0.8 s
// and hold completely still for > 5 s so viewers can scan every database comfortably.
// Bottom padding reserves 112 px for the fixed bottom-rail subtitle strip.

const GROUPS: Array<{ name: string; count: number; items: string[] }> = [
  {
    name: "Literature",
    count: 7,
    items: ["Semantic Scholar", "PubMed", "OpenAlex", "CrossRef", "arXiv", "bioRxiv", "CORE"],
  },
  {
    name: "Trial registries",
    count: 4,
    items: ["ClinicalTrials.gov", "EU CTIS", "EU CTR", "Japan jRCT"],
  },
  {
    name: "Drug regulation",
    count: 6,
    items: ["openFDA labels + FAERS", "Drugs@FDA", "EMA", "EU medicines register", "PMDA", "RxNorm"],
  },
  {
    name: "Molecules & omics",
    count: 7,
    items: ["UniProt", "Human Protein Atlas", "PubChem", "ChEMBL", "Reactome", "GEO", "Open Targets"],
  },
];

export function Sources() {
  const frame = useCurrentFrame();
  const headerIn = kf(frame, [0, 14], [0, 1], OUT);
  const fadeOut = kf(frame, [SOURCES_FRAMES - 10, SOURCES_FRAMES], [1, 0]);

  return (
    <AbsoluteFill style={{ opacity: fadeOut }}>
      <Backdrop />
      <AbsoluteFill
        style={{
          alignItems: "center",
          justifyContent: "center",
          paddingBottom: 112,
          paddingTop: 40,
          flexDirection: "column",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            opacity: headerIn,
            transform: `translateY(${(1 - headerIn) * 14}px)`,
          }}
        >
          <Eyebrow opacity={1}>Cross-source evidence</Eyebrow>
          <div
            style={{
              marginTop: 12,
              fontFamily: DISPLAY,
              fontSize: 64,
              fontWeight: 500,
              letterSpacing: -1.4,
              color: T.ink,
            }}
          >
            24 built-in academic &amp; clinical sources.
          </div>
        </div>

        <div
          style={{
            marginTop: 54,
            display: "grid",
            gridTemplateColumns: "repeat(4, 390px)",
            gap: 28,
          }}
        >
          {GROUPS.map((g, gi) => {
            const p = kf(frame, [8 + gi * 4, 24 + gi * 4], [0, 1], OUT);
            return (
              <div
                key={g.name}
                style={{
                  opacity: p,
                  transform: `translateY(${(1 - p) * 20}px)`,
                  background: "rgb(255 255 255 / 0.88)",
                  border: `1px solid ${T.line}`,
                  borderRadius: 18,
                  padding: "26px 28px",
                  boxShadow: "0 14px 36px rgb(24 24 23 / 0.04)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                  <div
                    style={{
                      fontFamily: UI,
                      fontSize: 16,
                      fontWeight: 680,
                      letterSpacing: 1.8,
                      textTransform: "uppercase",
                      color: T.accentInk,
                    }}
                  >
                    {g.name}
                  </div>
                  <div style={{ fontFamily: UI, fontSize: 15, fontWeight: 600, color: T.faint }}>{g.count}</div>
                </div>
                <div style={{ height: 2, background: T.accent, opacity: 0.3, margin: "12px 0 18px", width: 48 }} />
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {g.items.map((item) => (
                    <div
                      key={item}
                      style={{
                        fontFamily: DISPLAY,
                        fontSize: 27,
                        lineHeight: 1.32,
                        color: T.ink,
                        letterSpacing: -0.2,
                      }}
                    >
                      {item}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
