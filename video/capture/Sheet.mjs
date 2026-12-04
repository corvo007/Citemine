// Contact sheet of a clip or render for review: one frame every <step> seconds, labelled, in a grid.
// Remotion's bundled ffmpeg has no tile/fps/drawtext filters, so frames are grabbed by seeking and
// laid out by rendering an HTML page in the browser.
// usage: node capture/Sheet.mjs <video.mp4> <out.png> [stepSeconds] [columns] [fromSeconds] [toSeconds]
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [, , input, out, stepArg = "2", colsArg = "4", fromArg = "0", toArg] = process.argv;
const step = Number(stepArg);
const cols = Number(colsArg);
const probe = execFileSync("npx", ["remotion", "ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", input])
  .toString()
  .trim();
const duration = Number(probe);
const dir = mkdtempSync(join(tmpdir(), "sheet-"));
const shots = [];
const end = toArg != null ? Math.min(Number(toArg), duration - 0.05) : duration - 0.05;
for (let t = Number(fromArg); t < end; t += step) {
  const file = join(dir, `${shots.length}.jpg`);
  execFileSync("npx", [
    "remotion", "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
    "-ss", t.toFixed(2), "-i", input, "-frames:v", "1", "-update", "1", "-vf", "scale=640:-2", "-q:v", "4", file,
  ]);
  shots.push({ t, data: readFileSync(file).toString("base64") });
}
const html = `<body style="margin:0;background:#222;font:14px system-ui;color:#fff">
<div style="display:grid;grid-template-columns:repeat(${cols},320px);gap:4px;padding:4px">
${shots.map((s) => `<div style="position:relative"><img src="data:image/jpeg;base64,${s.data}" style="width:320px;display:block"><span style="position:absolute;left:4px;top:2px;background:#000a;padding:0 4px">${s.t.toFixed(1)}s</span></div>`).join("")}
</div></body>`;
const browser = await chromium.launch({ executablePath: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", headless: true });
const page = await browser.newPage({ viewport: { width: cols * 324 + 4, height: 200 } });
await page.setContent(html);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
rmSync(dir, { recursive: true, force: true });
console.log(`${out}: ${shots.length} frames over ${duration.toFixed(1)} s`);
