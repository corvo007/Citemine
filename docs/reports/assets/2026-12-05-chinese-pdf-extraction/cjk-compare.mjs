// The one library PDF whose GB1 font MuPDF substitutes: text and layout boxes with the current docext
// (Source Han Serif) and with the TOFU_CJK_LANG build (Droid Sans Fallback Full), from two SEA node_modules.
import { createRequire } from "node:module";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const [oldModules, newModules, pdf, modelDir] = process.argv.slice(2);

if (process.argv[6] === "--child") {
  const docext = await import(join(process.argv[7], "@citemine", "docext", "dist", "index.js"));
  await docext.init({ modelDir, forceCpu: true });
  const pages = docext.getPageCount(pdf);
  const out = { pages: [], text: [] };
  for (let p = 0; p < pages; p++) {
    const page = docext.extractPage(pdf, p, 2);
    out.text.push(page.textLines.map((l) => l.text).join("\n"));
    const dets = await docext.detectLayout(page.rgbBuffer, page.width, page.height, 0.25);
    out.pages.push({ lines: page.textLines.length, dets: dets.map((d) => [d.label, ...d.box.map((v) => Math.round(v))]) });
  }
  docext.dispose();
  writeFileSync(process.argv[8], JSON.stringify(out));
  process.exit(0);
}

const run = (modules) => {
  const file = join(tmpdir(), `cjk-compare-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
  execFileSync(process.execPath, [new URL(import.meta.url).pathname, oldModules, newModules, pdf, modelDir, "--child", modules, file], { stdio: "ignore" });
  const result = JSON.parse(readFileSync(file, "utf8"));
  rmSync(file);
  return result;
};
const a = run(oldModules);
const b = run(newModules);
const sameText = a.text.every((t, i) => t === b.text[i]);
const pageDiffs = a.pages.map((p, i) => {
  const q = b.pages[i];
  const key = (d) => d.join(",");
  const sa = new Set(p.dets.map(key));
  const sb = new Set(q.dets.map(key));
  return { page: i + 1, dets: [p.dets.length, q.dets.length], onlyOld: [...sa].filter((x) => !sb.has(x)).length, onlyNew: [...sb].filter((x) => !sa.has(x)).length };
});
console.log(JSON.stringify({ pages: a.pages.length, sameText, layoutChangedPages: pageDiffs.filter((d) => d.onlyOld + d.onlyNew > 0) }, null, 1));
// Pair each changed box with the nearest box of the other run: label kept, and how far its edges moved (page px at zoom 2).
for (const d of pageDiffs.filter((x) => x.onlyOld + x.onlyNew > 0)) {
  const oldDets = a.pages[d.page - 1].dets;
  const newDets = b.pages[d.page - 1].dets;
  const newKeys = new Set(newDets.map((x) => x.join(",")));
  for (const o of oldDets.filter((x) => !newKeys.has(x.join(",")))) {
    const best = newDets
      .map((n) => ({ n, dist: Math.max(...[1, 2, 3, 4].map((k) => Math.abs(n[k] - o[k]))) }))
      .sort((x, y) => x.dist - y.dist)[0];
    console.log(`page ${d.page}: ${o[0]} [${o.slice(1)}] → ${best.n[0]} [${best.n.slice(1)}], edges moved ≤ ${best.dist} px`);
  }
}
