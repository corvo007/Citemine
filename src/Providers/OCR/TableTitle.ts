import type { NativeTextLine } from "@citemine/docext";

/**
 * A printed table title opens with the word and its number: "Table 2.", "TABLE 1 |", "Tab. IV", "Table S3", and in
 * Chinese papers "表1", "表 2-3", "续表1" (a continued table's header) (12-05: 11 of 114 tables in 40 CNKI papers
 * had their 表 title split into every header cell).
 */
export const TABLE_TITLE = /^\s*(?:(?:table|tab\.)\s*S?(?:\d+|[ivxlc]+)\b|续?表\s*S?\d)/i;

const size = (line: NativeTextLine) => line.font?.size ?? line.h;
const centerY = (line: NativeTextLine) => line.y + line.h / 2;
const sameBand = (a: NativeTextLine, b: NativeTextLine) => Math.abs(centerY(a) - centerY(b)) < Math.min(a.h, b.h) / 2;

/**
 * The table's own title when the layout model drew the table box around it: the topmost line opening with a
 * table number, the runs that continue it on the same height, and the lines that continue it as one paragraph.
 * A continuation stands alone at its height (a header row has several cells), in the previous line's font family
 * and size, at most half a line below it and not outdented. Nothing else on the title's height may lie left of it.
 */
export function tableTitleLines(lines: NativeTextLine[]): NativeTextLine[] {
  const horizontal = lines
    .filter((line) => line.text.trim().length > 0 && Math.abs(line.direction.x) >= Math.abs(line.direction.y))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const first = horizontal[0];
  if (first == null) return [];
  const top = horizontal.filter((line) => sameBand(line, first)).sort((a, b) => a.x - b.x);
  const start = top[0];
  if (start == null || !TABLE_TITLE.test(start.text)) return [];
  const title = [start];
  for (const next of top.slice(1)) {
    const previous = title.at(-1) ?? start;
    if (next.x - (previous.x + previous.w) > 2 * size(start)) break;
    title.push(next);
  }
  if (title.length < top.length) return [];
  const left = Math.min(...title.map((line) => line.x));
  let bottom = Math.max(...title.map((line) => line.y + line.h));
  for (const next of horizontal.filter((line) => !top.includes(line)).slice(0, 8)) {
    const band = horizontal.filter((line) => sameBand(line, next));
    if (band.length !== 1) break;
    // Header labels can sit alone at their height right under the title, set a point larger in the table's face.
    const previous = title.at(-1) ?? start;
    if (Math.abs(size(next) - size(previous)) > 0.5 || next.font?.family !== previous.font?.family) break;
    if (next.y - bottom > 0.5 * size(start) || next.x < left - size(start)) break;
    title.push(next);
    bottom = next.y + next.h;
  }
  return title;
}
