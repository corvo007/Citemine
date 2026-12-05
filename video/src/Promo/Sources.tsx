import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Backdrop, DISPLAY, Eyebrow, UI } from "../Kit/Type";
import { kf, OUT } from "../Kit/Motion";
import { T } from "../Tokens";

// The 24 built-in sources, grouped as README.en.md ("Built-in data sources (24)") lists them.
const GROUPS: Array<{ name: string; items: string[] }> = [
  { name: "Literature", items: ["Semantic Scholar", "PubMed", "OpenAlex", "CrossRef", "arXiv", "bioRxiv", "CORE"] },
  { name: "Trial registries", items: ["ClinicalTrials.gov", "EU CTIS", "EU CTR", "Japan jRCT"] },
  {
    name: "Drug regulation",
    items: ["openFDA labels + FAERS", "Drugs@FDA", "EMA", "EU medicines register", "PMDA", "RxNorm"],
  },
  {
    name: "Molecules & omics",
    items: ["UniProt", "Human Protein Atlas", "PubChem", "ChEMBL", "Reactome", "GEO", "Open Targets"],
  },
];

/**
 * The roll call: one name per beat, large, then all 24 settle into their four groups. Six names at a
 * quarter note, not sixteen at an eighth: the 12-05 teardown measured the films it compares against at
 * 5.6 to 12.8 s a shot, so a 7-frame flicker here was the one stretch out of step with this film.
 * One name per group, in the order the groups appear below.
 */
const ROLL = ["PubMed", "Semantic Scholar", "ClinicalTrials.gov", "FDA labels", "PubChem", "ChEMBL"];

export function Sources({ beat, frames }: { beat: number; frames: number }) {
  const frame = useCurrentFrame();
  const rollEnd = ROLL.length * beat;
  const gridIn = kf(frame, [rollEnd - 4, rollEnd + 14], [0, 1], OUT);
  const fade = kf(frame, [frames - 8, frames], [1, 0]);
  const current = Math.min(ROLL.length - 1, Math.floor(frame / beat));
  const local = frame - current * beat;
  const wordIn = kf(local, [0, 8], [0, 1], OUT);
  return (
    <AbsoluteFill style={{ opacity: fade }}>
      <Backdrop />
      <AbsoluteFill style={{ alignItems: "center", paddingTop: 150 }}>
        <Eyebrow opacity={kf(frame, [0, 10], [0, 1])}>Cross-checks 24 sources</Eyebrow>
      </AbsoluteFill>
      {frame < rollEnd + 6 && (
        <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: 1 - gridIn }}>
          <div
            style={{
              fontFamily: DISPLAY,
              fontSize: 150,
              fontWeight: 500,
              letterSpacing: -3,
              color: T.ink,
              opacity: wordIn,
              filter: `blur(${(1 - wordIn) * 8}px)`,
              transform: `translateY(${(1 - wordIn) * 18}px)`,
            }}
          >
            {ROLL[current]}
          </div>
        </AbsoluteFill>
      )}
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: gridIn }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 380px)", gap: 34, marginTop: 70 }}>
          {GROUPS.map((g, gi) => (
            <div key={g.name} style={{ transform: `translateY(${(1 - kf(frame, [rollEnd + gi * 3, rollEnd + 18 + gi * 3], [0, 1], OUT)) * 26}px)` }}>
              <div style={{ fontFamily: UI, fontSize: 19, fontWeight: 650, letterSpacing: 2, textTransform: "uppercase", color: T.accentInk }}>
                {g.name}
              </div>
              <div style={{ height: 2, background: T.accent, opacity: 0.35, margin: "12px 0 16px", width: 64 }} />
              {g.items.map((item) => (
                <div key={item} style={{ fontFamily: DISPLAY, fontSize: 33, lineHeight: 1.5, color: T.ink }}>
                  {item}
                </div>
              ))}
            </div>
          ))}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
