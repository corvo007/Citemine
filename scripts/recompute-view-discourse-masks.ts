/**
 * scripts/recompute-view-discourse-masks.ts — Fast recomputation of discourse_mask
 * and dominant_role across retrieval_views and contexts using DISCOURSE_CONFIDENCE_THRESHOLD.
 */

import Database from "better-sqlite3";
import {
  DISCOURSE_LABELS,
  DISCOURSE_BITMASK,
  DISCOURSE_CONFIDENCE_THRESHOLD,
  deriveMacroSection,
  labelIdToBadgeGroup,
  BADGE_META_MAP,
} from "../src/Types/Discourse";

const sqlite = new Database("data/app.db");
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("synchronous = NORMAL");

console.log(`[Recompute] Using DISCOURSE_CONFIDENCE_THRESHOLD = ${DISCOURSE_CONFIDENCE_THRESHOLD}`);

// Get all view_ids present in paper_discourse_spans
const viewRows = sqlite
  .prepare("SELECT DISTINCT view_id FROM paper_discourse_spans")
  .all() as Array<{ view_id: string }>;

console.log(`[Recompute] Found ${viewRows.length} distinct views in paper_discourse_spans.`);

const getSpansStmt = sqlite.prepare(
  "SELECT label_id, confidence, quintile FROM paper_discourse_spans WHERE view_id = ?",
);

const updateViewStmt = sqlite.prepare(
  "UPDATE retrieval_views SET discourse_mask = ?, dominant_role = ?, macro_section = ? WHERE id = ?",
);

const updateContextStmt = sqlite.prepare(`
  UPDATE contexts
  SET discourse_mask = ?,
      dominant_role = ?,
      macro_section = ?
  WHERE id = ? OR id = ? OR id = ?
`);

const getObjectInfoStmt = sqlite.prepare(
  "SELECT object_id FROM retrieval_views WHERE id = ?",
);

let updatedViews = 0;
let clearedViews = 0;

const tx = sqlite.transaction(() => {
  for (const { view_id } of viewRows) {
    const spans = getSpansStmt.all(view_id) as Array<{
      label_id: number;
      confidence: number;
      quintile: number;
    }>;

    let mask = 0;
    let dominantRole: string | null = null;
    let highestPriority = 999;
    let highestConf = 0;
    let sumQ = 0;

    for (const s of spans) {
      sumQ += s.quintile;
      if (s.confidence >= DISCOURSE_CONFIDENCE_THRESHOLD) {
        const labelName = DISCOURSE_LABELS[s.label_id];
        if (labelName) {
          mask |= DISCOURSE_BITMASK[labelName] ?? 0;
        }

        const badgeGroup = labelIdToBadgeGroup(s.label_id);
        if (badgeGroup !== "neutral") {
          const meta = BADGE_META_MAP[badgeGroup];
          const priority = meta.priority;
          if (priority < highestPriority || (priority === highestPriority && s.confidence > highestConf)) {
            highestPriority = priority;
            highestConf = s.confidence;
            dominantRole = labelName ?? dominantRole;
          }
        }
      }
    }

    const avgQuintile = spans.length > 0 ? Math.round(sumQ / spans.length) : 3;
    const dominantLabelId = dominantRole
      ? DISCOURSE_LABELS.indexOf(dominantRole as (typeof DISCOURSE_LABELS)[number])
      : -1;
    const macroSection = deriveMacroSection(dominantLabelId, avgQuintile);

    updateViewStmt.run(mask, dominantRole, macroSection, view_id);

    // Also sync contexts referencing this view or object_id
    const objRow = getObjectInfoStmt.get(view_id) as { object_id?: string } | undefined;
    const objectId = objRow?.object_id ?? view_id;
    updateContextStmt.run(
      mask,
      dominantRole,
      macroSection,
      view_id,
      objectId,
      `ctx-${objectId}`,
    );

    if (mask > 0) {
      updatedViews++;
    } else {
      clearedViews++;
    }
  }
});

console.time("Recomputation");
tx();
console.timeEnd("Recomputation");

console.log(
  `[Recompute] Completed: ${updatedViews} views retain confident badges, ${clearedViews} views cleared of low-confidence noise.`,
);
