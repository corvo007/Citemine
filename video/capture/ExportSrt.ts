import fs from "node:fs";
import path from "node:path";
import { FPS, PROMO_SUBTITLES } from "../src/Promo/Subtitles";

function fmtSrtTime(frame: number): string {
  const totalMs = Math.round((frame / FPS) * 1000);
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

const srt = PROMO_SUBTITLES.map(
  (cue, idx) => `${idx + 1}\n${fmtSrtTime(cue.from)} --> ${fmtSrtTime(cue.to)}\n${cue.text}\n`,
).join("\n");

const outPath = path.resolve("out/promo.en.srt");
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, srt, "utf8");
console.log(`Wrote ${PROMO_SUBTITLES.length} cues to ${outPath}`);
