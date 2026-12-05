import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Backdrop, DISPLAY, Statement, UI } from "../Kit/Type";
import { kf, OUT } from "../Kit/Motion";
import { T } from "../Tokens";

// Opening problem card. The numbers are from the real quick search the film shows (q-1796411379131-uymsrv,
// evidence [3], Schade et al. 2024, J Med Chem): the paper's 150-word abstract has neither "1806" nor
// "15%" (checked against works.abstract on 2026-12-05); both sit in the body text on page 1.

/** "The number you need is rarely in the abstract." Then the abstract itself, with the number missing. */
export function Hook() {
  const frame = useCurrentFrame();
  const abstractIn = kf(frame, [62, 84], [0, 1], OUT);
  const strike = kf(frame, [96, 118], [0, 1]);
  const lift = kf(frame, [52, 76], [0, -70], OUT);
  return (
    <AbsoluteFill>
      <Backdrop />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
        <div style={{ transform: `translateY(${lift}px)` }}>
          {/* Starts before frame 0 so the first words are already on screen: YouTube autoplays and the
              thumbnail is taken from the opening. */}
          <Statement text={"The number you need\nis rarely in the *abstract.*"} start={-21} size={96} enter={11} />
        </div>
        <div
          style={{
            position: "absolute",
            top: 640,
            width: 980,
            opacity: abstractIn,
            transform: `translateY(${(1 - abstractIn) * 24}px)`,
            fontFamily: UI,
          }}
        >
          <div style={{ fontSize: 17, letterSpacing: 2.5, fontWeight: 600, color: T.faint, textTransform: "uppercase" }}>
            Abstract · Schade et al. 2024, J Med Chem
          </div>
          <div style={{ marginTop: 14, fontFamily: DISPLAY, fontSize: 27, lineHeight: 1.5, color: T.ink2 }}>
            “…we report the in vivo pharmacokinetic properties in mouse, rat, and dog of four clinical oral PROTACs
            and compare with an internally derived data set…”
          </div>
          <div style={{ marginTop: 18, display: "flex", gap: 14, fontSize: 21, fontWeight: 600 }}>
            {["1806 PROTACs", "only 15% with rat F ≥ 25%"].map((t) => (
              <span
                key={t}
                style={{
                  position: "relative",
                  padding: "4px 12px",
                  borderRadius: 8,
                  color: T.danger,
                  background: "rgb(192 54 44 / 0.07)",
                }}
              >
                {t}
                <span
                  style={{
                    position: "absolute",
                    left: 8,
                    top: "52%",
                    height: 2.5,
                    width: `calc(${strike} * (100% - 16px))`,
                    background: T.danger,
                    borderRadius: 2,
                  }}
                />
              </span>
            ))}
            <span style={{ alignSelf: "center", color: T.faint, fontWeight: 500, opacity: strike }}>not in the abstract</span>
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
