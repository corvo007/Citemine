// T1: real Chinese prose through the current 1000-word body gate (pure function, no I/O beyond reading docs).
import { readFileSync } from "node:fs";
import { assessBodyPresence } from "@/Lib/BodyPresence";
import type { ContentRegion } from "@/Types/Retrieval";

for (const path of process.argv.slice(2)) {
  const paras = readFileSync(path, "utf8")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !p.startsWith("#") && !p.startsWith("|") && !p.startsWith("```"));
  const regions = paras.map((content, i) => ({
    type: "text", layoutLabel: "text", content, caption: null, pageNum: 1 + Math.floor(i / 8),
    bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, lines: [], imagePath: null,
  })) as unknown as ContentRegion[];
  const a = assessBodyPresence(regions);
  const cjk = paras.join("").match(/[一-鿿]/g)?.length ?? 0;
  const latinWords = paras.join(" ").match(/[A-Za-z]+/g)?.length ?? 0;
  console.log(`${path.split("/").pop()}: chars=${a.bodyChars} cjkChars=${cjk} latinWords=${latinWords} -> gateWords=${a.bodyWords} bodyPresent=${a.bodyPresent}`);
}
