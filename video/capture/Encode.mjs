// Turns a recording (capture.json + frames/) into a constant-frame-rate H.264 clip: each output frame
// shows the latest screencast frame at that time, so idle stretches hold the last frame as on screen.
// Also writes cursor.json, the pointer sampled per output frame, for the video to draw.
//
// usage: node capture/Encode.mjs <recordingDir> <public/clips/name> [fps]
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";

const [, , dir, outBase, fpsArg = "30"] = process.argv;
const fps = Number(fpsArg);
const cap = JSON.parse(readFileSync(join(dir, "capture.json"), "utf8"));
const start = cap.marks.find((m) => m.label === "start").t;
const stop = cap.marks.find((m) => m.label === "stop").t;
const total = Math.floor((stop - start) * fps);

const seq = join(dir, "seq");
rmSync(seq, { recursive: true, force: true });
mkdirSync(seq);
let fi = 0;
for (let i = 0; i < total; i++) {
  const t = start + i / fps;
  while (fi + 1 < cap.frames.length && cap.frames[fi + 1].t <= t) fi++;
  copyFileSync(join(dir, "frames", cap.frames[fi].file), join(seq, `s${String(i).padStart(5, "0")}.jpg`));
}

mkdirSync(dirname(outBase), { recursive: true });
execFileSync(
  "npx",
  [
    "remotion", "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
    "-framerate", String(fps), "-i", join(seq, "s%05d.jpg"),
    "-c:v", "libx264", "-preset", "slow", "-crf", "14", "-pix_fmt", "yuv420p",
    "-x264-params", "keyint=15", `${outBase}.mp4`,
  ],
  { stdio: "inherit" },
);

// Pointer per output frame, in CSS pixels of the 1280 x 800 page.
const cursor = [];
let ci = 0;
let down = false;
for (let i = 0; i < total; i++) {
  const t = start + i / fps;
  let pressed = false;
  while (ci + 1 < cap.cursor.length && cap.cursor[ci + 1].t <= t) {
    ci++;
    if (cap.cursor[ci].down) pressed = true;
  }
  const c = cap.cursor[ci] ?? { x: -100, y: -100 };
  down = pressed;
  cursor.push([Math.round(c.x * 10) / 10, Math.round(c.y * 10) / 10, down ? 1 : 0]);
}
const marks = Object.fromEntries(cap.marks.map((m) => [m.label, Math.round((m.t - start) * fps)]));
writeFileSync(
  `${outBase}.json`,
  JSON.stringify({ fps, frames: total, view: cap.view, marks, measures: cap.measures ?? {}, cursor }),
);
rmSync(seq, { recursive: true, force: true });
console.log(`${outBase}.mp4: ${total} frames, marks ${JSON.stringify(marks)}`);
