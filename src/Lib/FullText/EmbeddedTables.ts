import { parseHTML } from "linkedom";
import { z } from "zod";
import { log } from "@/Lib/Logger";

/**
 * Taylor & Francis article pages (tandfonline.com) show each table as its caption and a
 * "Display Table" button. The table itself, with its notes, is HTML inside the JSON that an inline
 * script assigns to `tandf.tfviewerdata`, and scripts are removed before extraction. This puts each
 * table back in place of its buttons, so it is extracted with the article like any inline table.
 * The data is part of the page: no extra requests.
 */

const VIEWER_DATA = "tandf.tfviewerdata=";

const viewerDataSchema = z.object({
  "table-index-map": z.record(z.string(), z.number().int().nonnegative()),
  tables: z.array(z.object({ content: z.string() })),
});

/** Inline the tables of a page's embedded table viewer data; pages without it are returned as is. */
export function inlineEmbeddedTables(html: string, pageUrl: string): string {
  if (!html.includes(VIEWER_DATA)) return html;
  const { document } = parseHTML(html);
  const script = [...document.querySelectorAll("script")].find((s) =>
    (s.textContent ?? "").trimStart().startsWith(VIEWER_DATA),
  );
  if (script == null) return html;
  const json = (script.textContent ?? "").trim().slice(VIEWER_DATA.length).replace(/;$/, "");
  let data: z.infer<typeof viewerDataSchema>;
  try {
    data = viewerDataSchema.parse(JSON.parse(json));
  } catch (err) {
    log.warn(
      { module: "EmbeddedTables" },
      `Unreadable table data on ${pageUrl} (${err instanceof Error ? err.message : err}); keeping table captions only`,
    );
    return html;
  }
  let inlined = 0;
  for (const [id, index] of Object.entries(data["table-index-map"])) {
    const content = data.tables[index]?.content;
    // The download/display buttons sit in "<id>-table-wrapper", right after the caption.
    const holder = /^[\w-]+$/.test(id) ? document.querySelector(`[id="${id}-table-wrapper"]`) : null;
    if (content == null || holder == null) continue;
    holder.insertAdjacentHTML("afterend", content);
    holder.remove();
    inlined++;
  }
  return inlined > 0 ? document.toString() : html;
}
