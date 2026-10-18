import { z } from "zod";
import type { ContentRegion } from "@/Types/Retrieval";
import { isSubstantiveTextBody } from "@/Lib/ChunkFilter";

export const bodyAssessmentSchema = z.object({
  bodyPresent: z.boolean(),
  reason: z.string(),
  bodyChars: z.number(),
  abstract: z.string(),
  title: z.string(),
});
export type BodyAssessment = z.infer<typeof bodyAssessmentSchema>;

function headingKey(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/^[\d.]+\s*/, "")
    .replace(/[\s:：.\-–]/g, "");
}
const ABSTRACT = /^(?:abstract|summary|摘要|要旨)$/;
const NON_BODY =
  /^(?:graphicalabstract|highlights|keywords|articleinfo(?:rmation)?|references(?:\(\d+\))?|bibliography|acknowledg\w*|author\w*|affiliations?|funding|competinginterests|conflictsofinterest|correspondence|参考文献|关键词|致谢)$/;
const FRONT_MATTER =
  /^(?:[a-z\d*†‡]+\s+)?(?:department|faculty|school|institute|university|college|laboratory|hospital|correspondingauthor|e-mail|email|received|accepted|availableonline|copyright|citethis|downloadedvia|access(?:through|options)|purchase(?:pdf|this)|signinto|subscribe(?:to)?|getfull[- ]textaccess)\b/i;

/** A body-presence gate before projection; layout labels and headings describe excluded matter. */
export function assessBodyPresence(regions: readonly ContentRegion[], knownAbstract = ""): BodyAssessment {
  const title = regions.find((r) => r.layoutLabel === "Title")?.content.trim() ?? "";
  const abstractParts: string[] = [];
  const firstAbstract = regions.findIndex((r) => r.layoutLabel === "Abstract");
  const preview = regions.some((r) => headingKey(r.caption ?? r.content) === "sectionsnippets");
  let blocked = false;
  let bodyChars = 0;
  const seen = new Set<string>();
  for (const [index, region] of regions.entries()) {
    const text = region.content.trim();
    const caption = headingKey(region.caption ?? "");
    const label = region.layoutLabel.toLowerCase();
    if (/^(?:introduction|maintext|正文|引言)$/.test(caption)) blocked = false;
    if (/section[-_ ]?header/.test(label)) {
      const heading = headingKey(text);
      blocked = ABSTRACT.test(heading) || NON_BODY.test(heading) || heading === "sectionsnippets";
      continue;
    }
    if (label === "abstract" || ABSTRACT.test(caption)) {
      if (text.length > 50) abstractParts.push(text);
      // A labeled abstract region is complete; following unheaded prose may be body text.
      if (label === "abstract") blocked = false;
      continue;
    }
    if (region.type !== "text" || /title|header|footer|footnote|reference|caption|number/.test(label)) continue;
    if (blocked || NON_BODY.test(caption) || (firstAbstract >= 0 && index < firstAbstract)) continue;
    const compact = text.replace(/\s+/g, " ");
    if (FRONT_MATTER.test(compact) || /^(?:©|https?:\/\/|doi\s*:)/i.test(compact)) continue;
    if (knownAbstract && compact === knownAbstract.replace(/\s+/g, " ").trim()) continue;
    if (!/[.!?。！？]/u.test(text) || !isSubstantiveTextBody(text, title, region.caption)) continue;
    if (seen.has(compact)) continue;
    seen.add(compact);
    bodyChars += text.length;
  }
  return bodyAssessmentSchema.parse({
    bodyPresent: !preview && bodyChars >= 200,
    reason: preview ? "explicit-section-snippets" : bodyChars >= 200 ? "substantive-body" : "no-substantive-body",
    bodyChars,
    abstract: knownAbstract || abstractParts.join("\n\n"),
    title,
  });
}
