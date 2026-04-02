import { extractWithLocalDocling } from "@/Providers/OCR/LocalExtractor";
import { readdirSync } from "fs";

const PDFS = [
  "17f6e499000b96ab874907e609b84dfdd57a8bd90ee1244289a97dca27c25d51.pdf", // protein_tbl (6 img, 5 tbl)
  "4884833e3a516032dc9cbc24a6746856cc8673293459862b5b3ee5b2a51b7467.pdf", // physics_math (5 img)
  "866fb1c41013227c468cd857265b6eaaf83df0d1832f663b702530ec676a28cd.pdf", // medical_img (2 img, 1 tbl)
];

async function main() {
  for (const file of PDFS) {
    const name = file.slice(0, 12);
    console.log(`\n${"=".repeat(50)}`);
    console.log(name);
    console.log("=".repeat(50));

    const regions = await extractWithLocalDocling(`data/papers/${file}`);

    // Show all images with their captions
    const images = regions.filter((r) => r.type === "image");
    console.log(`\nImages: ${images.length}`);
    for (const img of images) {
      console.log(`  p${img.pageNum + 1} [${img.layoutLabel}] caption=${img.caption ? `"${img.caption.slice(0, 80)}"` : "NULL"} content=${img.content.length}c imagePath=${img.imagePath ?? "NULL"}`);
    }

    // Show all tables with their captions
    const tables = regions.filter((r) => r.type === "table");
    console.log(`\nTables: ${tables.length}`);
    for (const tbl of tables) {
      console.log(`  p${tbl.pageNum + 1} [${tbl.layoutLabel}] caption=${tbl.caption ? `"${tbl.caption.slice(0, 80)}"` : "NULL"} content=${tbl.content.length}c`);
    }

    // Find text regions that look like captions (start with "Fig" / "Table" / "图" / "表")
    const captionLike = regions.filter((r) => {
      if (r.type !== "text") return false;
      const t = r.content.trim();
      return /^(Fig(ure|\.)?|Table|图|表)\s*\.?\s*\d/i.test(t);
    });

    console.log(`\nOrphaned caption-like text regions: ${captionLike.length}`);
    for (const c of captionLike) {
      console.log(`  p${c.pageNum + 1} "${c.content.slice(0, 100)}"`);
    }
  }

  process.exit(0);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
