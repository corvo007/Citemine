import { markdownToRegions } from "@/Lib/MarkdownToRegions";

const md = `## Results

Some text paragraph here with enough content.

<table><tr><th>Drug</th><th>IC50</th></tr><tr><td>Aspirin</td><td>4.2nM</td></tr></table>

More text after the table.

<div style='text-align: center;'><img src='https://example.com/fig1.png' alt='Figure 1'/></div>

Final paragraph with <div style='color:red'>styled text inside the div element here</div> mixed content that should be long enough to survive the 20 char filter that removes short noise regions.
`;

const imageMap = new Map([["https://example.com/fig1.png", "/local/fig1.png"]]);
const regions = markdownToRegions(md, imageMap);

for (const r of regions) {
  console.log(`[${r.type}] caption="${r.caption ?? ""}" img=${r.imagePath ?? "null"}`);
  console.log(`  content: ${r.content.slice(0, 100)}`);
}
console.log(`\nTotal: ${regions.length} regions`);
process.exit(0);
