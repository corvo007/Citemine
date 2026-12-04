// Records the real CiteMine UI for the promo: CDP screencast frames at 2x plus a log of the pointer.
// Playwright's recordVideo is capped at about 1 Mbps VP8, too soft for UI text, so frames are taken
// from the screencast and encoded by Encode.mjs. Headless Chromium draws no pointer; the video draws
// one from cursor.json.
//
// usage: node capture/Record.mjs <scenario> <outDir>
// Scenarios live in capture/Scenarios.mjs. The daemon must be running on 127.0.0.1:3000.
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scenarios } from "./Scenarios.mjs";

const EDGE = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
export const VIEW = { width: 1280, height: 800 };

const [, , name, outDir] = process.argv;
const scenario = scenarios[name];
if (scenario == null || outDir == null) {
  console.error(`usage: node capture/Record.mjs <${Object.keys(scenarios).join("|")}> <outDir>`);
  process.exit(1);
}
mkdirSync(join(outDir, "frames"), { recursive: true });

// A context deviceScaleFactor does not reach the screencast (frames come out at 1x, minus scrollbars);
// forcing the scale on the browser does. Headless windows lose 8 x 84 px to chrome, hence the window size.
const browser = await chromium.launch({
  executablePath: EDGE,
  headless: true,
  args: ["--force-device-scale-factor=2", `--window-size=${VIEW.width + 8},${VIEW.height + 84}`],
});
const context = await browser.newContext({ viewport: null, colorScheme: "light" });
await context.addInitScript(() => {
  localStorage.setItem("citemine.lang", "en");
  localStorage.setItem("citemine.theme", "light");
  // The screencast sends a frame only when the page repaints, so the end of an animation can be lost.
  // A 1 px dot in the corner, flipping between two near-identical shades every frame, keeps frames coming.
  window.addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;z-index:2147483647;pointer-events:none";
    document.documentElement.appendChild(dot);
    let flip = false;
    const tick = () => {
      flip = !flip;
      dot.style.background = flip ? "#f6f5f1" : "#f6f5f0";
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
});
const page = await context.newPage();

const frames = [];
const cursor = [];
const marks = [];
const measures = {};
let recording = false;
const cdp = await context.newCDPSession(page);
cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
  if (!recording) return;
  cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  const file = `f${String(frames.length).padStart(5, "0")}.jpg`;
  writeFileSync(join(outDir, "frames", file), Buffer.from(data, "base64"));
  frames.push({ file, t: metadata.timestamp });
});

const now = () => Date.now() / 1000;
let pointer = { x: VIEW.width / 2, y: VIEW.height + 40 };

const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);

/** The recording API a scenario drives. Every pointer move is logged so the video can draw it. */
const rec = {
  page,
  async start() {
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 92,
      maxWidth: VIEW.width * 2,
      maxHeight: VIEW.height * 2,
      everyNthFrame: 1,
    });
    recording = true;
    rec.mark("start");
  },
  async stop() {
    rec.mark("stop");
    recording = false;
    await cdp.send("Page.stopScreencast");
  },
  mark(label) {
    marks.push({ label, t: now() });
  },
  /** Page rects (CSS px) of every on-screen occurrence of each text, one rect per line, keyed by label. */
  async measure(label, texts) {
    const found = await page.evaluate((wanted) => {
      const out = {};
      for (const text of wanted) {
        out[text] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node != null; node = walker.nextNode()) {
          let at = node.data.indexOf(text);
          while (at >= 0) {
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + text.length);
            const rects = [...range.getClientRects()]
              .filter((r) => r.width > 0 && r.bottom > 0 && r.top < innerHeight)
              .map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height }));
            if (rects.length > 0) out[text].push(rects);
            at = node.data.indexOf(text, at + 1);
          }
        }
      }
      return out;
    }, texts);
    measures[label] = found;
  },
  wait: (ms) => page.waitForTimeout(ms),
  async move(x, y, ms = 700) {
    const from = { ...pointer };
    const steps = Math.max(1, Math.round(ms / 16));
    for (let i = 1; i <= steps; i++) {
      const p = ease(i / steps);
      pointer = { x: from.x + (x - from.x) * p, y: from.y + (y - from.y) * p };
      await page.mouse.move(pointer.x, pointer.y);
      cursor.push({ t: now(), x: pointer.x, y: pointer.y, down: false });
      await page.waitForTimeout(16);
    }
  },
  async moveTo(locator, ms = 700, dx = 0, dy = 0) {
    const box = await locator.boundingBox();
    if (box == null) throw new Error("target not visible");
    await rec.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, ms);
  },
  /** Smooth wheel scroll under the pointer: small steps so the page moves rather than jumps. */
  async scroll(dy, ms = 900) {
    const steps = Math.max(1, Math.round(ms / 16));
    let done = 0;
    for (let i = 1; i <= steps; i++) {
      const target = Math.round(dy * ease(i / steps));
      await page.mouse.wheel(0, target - done);
      done = target;
      cursor.push({ t: now(), x: pointer.x, y: pointer.y, down: false });
      await page.waitForTimeout(16);
    }
  },
  async click() {
    cursor.push({ t: now(), x: pointer.x, y: pointer.y, down: true });
    await page.mouse.down();
    await page.waitForTimeout(90);
    await page.mouse.up();
    cursor.push({ t: now(), x: pointer.x, y: pointer.y, down: false });
  },
  async type(text, perChar = 38) {
    for (const ch of text) {
      await page.keyboard.type(ch);
      await page.waitForTimeout(perChar + Math.round(Math.random() * 18));
    }
  },
};

try {
  await scenario(rec);
} catch (error) {
  await page.screenshot({ path: join(outDir, "failed.png") });
  throw error;
} finally {
  if (recording) await rec.stop();
  writeFileSync(
    join(outDir, "capture.json"),
    JSON.stringify({ scenario: name, view: VIEW, scale: 2, frames, cursor, marks, measures }, null, 1),
  );
  await browser.close();
}
console.log(`${name}: ${frames.length} frames, ${marks.map((m) => m.label).join(", ")}`);
