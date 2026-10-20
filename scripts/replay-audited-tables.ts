/** Integration replay against the independently retrieved audit sources. No database access. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { XMLParser } from "fast-xml-parser";
import { parsePmcXml, elsevierTableToMarkdownPO } from "../src/Providers/FullText/ApiExtractor";

const root = process.argv[2];
if (!root) throw new Error("Usage: tsx scripts/replay-audited-tables.ts AUDIT_ROOT");
const out = join(root, "work/code-fix/table-replay");
mkdirSync(out, { recursive: true });
const fixtures = [
  {
    id: "PMC13341386",
    file: "work/code-fix/table-sources/PMC13341386.xml",
    expected: /\| Zhou.*\| 2018.*\| Semaglutide \|.*−1\.69/,
  },
  {
    id: "PMC11704045",
    file: "work/code-fix/table-sources/PMC11704045.xml",
    expected: /\| Humanities \| First-tier colleges \| 0\.84 \| 0\.39 \| 1\.02 \| 1\.21 \|/,
  },
  {
    id: "PMC13176177",
    file: "work/source-cache/32a54516b1b4186f65489df0aa2a11b8a3e3fa7600649088d773475734c3f5af.body",
    expected: /\| Liraglutide \(Saxenda®\) \| Completed suicide \| 14\/6 \| 5441\/42,130 \| 18\.11 \| 6\.96–47\.15 \|/,
  },
  {
    id: "PMC10582798",
    file: "work/source-cache/635a369f78b1810b256fd2f21ee2c72de606193d2d70dda606d7ff2edb59d971.body",
    expected: /\| Issue \| Category \|/,
  },
];
const report = [];
for (const fixture of fixtures) {
  const xml = readFileSync(join(root, fixture.file), "utf8");
  const result = parsePmcXml(xml, fixture.id);
  assert.ok(result.success, `${fixture.id}: ${result.success ? "" : result.error}`);
  const markdown = result.content.markdown;
  writeFileSync(join(out, `${fixture.id}.md`), markdown);
  assert.match(markdown, fixture.expected, fixture.id);
  let headerWidth = 0,
    tableCount = 0,
    rowCount = 0;
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("|")) {
      headerWidth = 0;
      continue;
    }
    const count = line.split(/(?<!\\)\|/).length - 2;
    if (!headerWidth) {
      headerWidth = count;
      tableCount++;
    }
    assert.equal(count, headerWidth, `${fixture.id}: misaligned ${line}`);
    rowCount++;
  }
  if (fixture.id === "PMC10582798")
    assert.match(markdown, /\| Individual differences in illusory response \| Phenomenal \|/);
  report.push({ id: fixture.id, source: fixture.file, tableCount, rowCount, expectedMatched: true });
}
// CALS-shaped copy of the audited Issue/Category table: a schema regression fixture,
// not a claim that the original Elsevier response was recovered.
const xml = `<ce:table><ce:tgroup><ce:thead><ce:row><ce:entry>Issue</ce:entry><ce:entry>Category</ce:entry></ce:row></ce:thead><ce:tbody><ce:row><ce:entry>Individual differences in illusory response</ce:entry><ce:entry>Phenomenal</ce:entry></ce:row></ce:tbody></ce:tgroup></ce:table>`;
const po = new XMLParser({ preserveOrder: true, ignoreAttributes: false, parseTagValue: false }).parse(xml);
const cals = elsevierTableToMarkdownPO(po[0]["ce:table"]);
assert.match(cals, /\| Issue \| Category \|/);
assert.match(cals, /\| Individual differences in illusory response \| Phenomenal \|/);
writeFileSync(join(out, "cals-unnamed-column-fixture.md"), cals);
// Explicit structural fixture: two CALS groups, independently scoped column names and spans.
const multipleGroupsXml = `<ce:table><ce:label>Table 9</ce:label><ce:caption>Two groups</ce:caption>
<tgroup><colspec colname="a"/><colspec colname="b"/><thead><row><entry colname="a">Issue</entry><entry colname="b">Category</entry></row></thead><tbody><row><entry colname="a">First group issue</entry><entry colname="b">First group category</entry></row></tbody></tgroup>
<ce:tgroup><ce:colspec colname="a"/><ce:colspec colname="b"/><ce:colspec colname="c"/><ce:thead><ce:row><ce:entry colname="a" morerows="1">Group</ce:entry><ce:entry namest="b" nameend="c">Outcomes</ce:entry></ce:row><ce:row><ce:entry colname="b">Low</ce:entry><ce:entry colname="c">High</ce:entry></ce:row></ce:thead><ce:tbody><ce:row><ce:entry colname="a" morerows="1">Second group</ce:entry><ce:entry colname="b">10</ce:entry><ce:entry colname="c">20</ce:entry></ce:row><ce:row><ce:entry colname="b">30</ce:entry><ce:entry colname="c">40</ce:entry></ce:row></ce:tbody></ce:tgroup>
<ce:table-footnote>Single shared footnote.</ce:table-footnote><ce:legend>Single shared legend.</ce:legend></ce:table>`;
const multipleGroupsPO = new XMLParser({ preserveOrder: true, ignoreAttributes: false, parseTagValue: false }).parse(
  multipleGroupsXml,
);
const multipleGroups = elsevierTableToMarkdownPO(multipleGroupsPO[0]["ce:table"]);
assert.match(multipleGroups, /\| First group issue \| First group category \|/);
assert.match(multipleGroups, /\| Group \| Outcomes \/ Low \| Outcomes \/ High \|/);
assert.match(multipleGroups, /\| Second group \| 30 \| 40 \|/);
assert.ok(multipleGroups.indexOf("First group issue") < multipleGroups.indexOf("Second group"));
assert.equal(multipleGroups.split("Table 9: Two groups").length - 1, 1);
assert.equal(multipleGroups.split("Single shared footnote.").length - 1, 1);
assert.equal(multipleGroups.split("Single shared legend.").length - 1, 1);
assert.equal(multipleGroups.split(/\n\n/).filter((block) => block.startsWith("|")).length, 2);
writeFileSync(join(out, "cals-multiple-groups-fixture.xml"), multipleGroupsXml);
writeFileSync(join(out, "cals-multiple-groups-fixture.md"), multipleGroups);
writeFileSync(
  join(out, "report.json"),
  JSON.stringify(
    {
      realSources: report,
      calsFixture: "passed; structural fixture only",
      calsMultipleGroupsFixture:
        "passed; structural fixture only: mixed prefixes, source order, independent columns/spans, single caption/footnotes",
    },
    null,
    2,
  ),
);
console.log(JSON.stringify(report, null, 2));
