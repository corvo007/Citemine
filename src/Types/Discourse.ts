/**
 * src/Types/Discourse.ts — Scientific discourse classification types, label mappings,
 * bitmasks, macro-section derivations, and UI badge groupings.
 *
 * Backed by local ONNX model: citemine_discourse_turbo_int8.onnx (105.2 MB)
 */

export const DISCOURSE_LABELS = [
  "ABS_BACKGROUND", // 0: Abstract background / broad context
  "ABS_CONCLUSION", // 1: Abstract conclusion / takeaways
  "ABS_RESULTS", // 2: Abstract main empirical findings
  "DISC_FUTURE", // 3: Discussion future directions / outlook
  "DISC_LIMITATION", // 4: Discussion limitations / caveats / weaknesses
  "DISC_SYNTHESIS", // 5: Discussion literature synthesis / mechanisms
  "INTRO_BACKGROUND", // 6: Introduction broad or domain background
  "INTRO_GAP", // 7: Introduction unmet needs / research gaps (Swales Move 2)
  "INTRO_OBJECTIVE", // 8: Introduction study objective / hypothesis (Swales Move 3)
  "METHODS_ANALYSIS", // 9: Methods statistical analysis / computation
  "METHODS_DESIGN", // 10: Methods cohort / model / study design
  "METHODS_PROTOCOL", // 11: Methods assay protocol / reagents / doses
  "OTHER_META", // 12: Acknowledgements, funding, ethics, metadata
  "RESULTS_DATA", // 13: Results quantitative readout / metrics / statistics
  "RESULTS_FINDING", // 14: Results qualitative observations / phenotyping
] as const;

export type DiscourseLabel = (typeof DISCOURSE_LABELS)[number];

/**
 * Minimum confidence required to display discourse badges, borders, or highlights.
 * Predictions below this threshold are treated as uncertain/neutral to avoid false positive noise.
 */
export const DISCOURSE_CONFIDENCE_THRESHOLD = 0.65;

export const DISCOURSE_BITMASK: Record<DiscourseLabel, number> = {
  ABS_BACKGROUND: 1 << 0,
  ABS_CONCLUSION: 1 << 1,
  ABS_RESULTS: 1 << 2,
  DISC_FUTURE: 1 << 3,
  DISC_LIMITATION: 1 << 4,
  DISC_SYNTHESIS: 1 << 5,
  INTRO_BACKGROUND: 1 << 6,
  INTRO_GAP: 1 << 7,
  INTRO_OBJECTIVE: 1 << 8,
  METHODS_ANALYSIS: 1 << 9,
  METHODS_DESIGN: 1 << 10,
  METHODS_PROTOCOL: 1 << 11,
  OTHER_META: 1 << 12,
  RESULTS_DATA: 1 << 13,
  RESULTS_FINDING: 1 << 14,
};

export const MACRO_SECTIONS = ["introduction", "methods", "results", "discussion", "conclusion", "other"] as const;

export type MacroSection = (typeof MACRO_SECTIONS)[number];

/** 5 consolidated functional badges for researcher cognitive scanning */
export const DISCOURSE_BADGE_GROUPS = [
  "gap", // [🔍 未解空白]
  "limitation", // [⚠️ 科学局限]
  "data", // [🎯 实验数据]
  "protocol", // [🧪 实验协议]
  "future", // [🚀 未来展望]
  "neutral", // Regular prose, no badge
] as const;

export type DiscourseBadgeGroup = (typeof DISCOURSE_BADGE_GROUPS)[number];

export interface DiscourseBadgeMeta {
  kind: DiscourseBadgeGroup;
  labelZh: string;
  labelEn: string;
  icon: string;
  tone: "warn" | "danger" | "ok" | "struct" | "accent" | "neutral";
  priority: number; // 1 is highest priority for dominant badge selection
}

export const BADGE_META_MAP: Record<DiscourseBadgeGroup, DiscourseBadgeMeta> = {
  gap: {
    kind: "gap",
    labelZh: "未解空白",
    labelEn: "Research Gap",
    icon: "🔍",
    tone: "warn",
    priority: 1,
  },
  limitation: {
    kind: "limitation",
    labelZh: "科学局限",
    labelEn: "Limitations",
    icon: "⚠️",
    tone: "danger",
    priority: 2,
  },
  data: {
    kind: "data",
    labelZh: "实验数据",
    labelEn: "Data & Findings",
    icon: "🎯",
    tone: "ok",
    priority: 3,
  },
  protocol: {
    kind: "protocol",
    labelZh: "实验协议",
    labelEn: "Protocol & Methods",
    icon: "🧪",
    tone: "struct",
    priority: 4,
  },
  future: {
    kind: "future",
    labelZh: "未来展望",
    labelEn: "Outlook & Future",
    icon: "🚀",
    tone: "accent",
    priority: 5,
  },
  neutral: {
    kind: "neutral",
    labelZh: "背景常识",
    labelEn: "Background",
    icon: "📄",
    tone: "neutral",
    priority: 99,
  },
};

/** Map fine-grained 15 labelId to one of 5 badge groups */
export function labelIdToBadgeGroup(labelId: number): DiscourseBadgeGroup {
  switch (labelId) {
    case 7: // INTRO_GAP
    case 8: // INTRO_OBJECTIVE
      return "gap";
    case 4: // DISC_LIMITATION
      return "limitation";
    case 2: // ABS_RESULTS
    case 13: // RESULTS_DATA
    case 14: // RESULTS_FINDING
      return "data";
    case 9: // METHODS_ANALYSIS
    case 10: // METHODS_DESIGN
    case 11: // METHODS_PROTOCOL
      return "protocol";
    case 1: // ABS_CONCLUSION
    case 3: // DISC_FUTURE
    case 5: // DISC_SYNTHESIS
      return "future";
    default:
      return "neutral";
  }
}

export const BADGE_GROUP_LABELS: Record<DiscourseBadgeGroup, readonly DiscourseLabel[]> = {
  gap: ["INTRO_GAP", "INTRO_OBJECTIVE"],
  limitation: ["DISC_LIMITATION"],
  data: ["RESULTS_DATA", "RESULTS_FINDING", "ABS_RESULTS"],
  protocol: ["METHODS_PROTOCOL", "METHODS_DESIGN", "METHODS_ANALYSIS"],
  future: ["DISC_FUTURE", "ABS_CONCLUSION", "DISC_SYNTHESIS"],
  neutral: ["INTRO_BACKGROUND", "ABS_BACKGROUND", "OTHER_META"],
};

/** Given a passage discourse bitmask, returns all matching badge groups in priority order */
export function maskToBadgeGroups(mask: number): DiscourseBadgeGroup[] {
  const groups: DiscourseBadgeGroup[] = [];
  const priorityOrder: DiscourseBadgeGroup[] = ["gap", "limitation", "data", "protocol", "future"];

  for (const group of priorityOrder) {
    const labels = BADGE_GROUP_LABELS[group];
    let hit = false;
    for (const l of labels) {
      if ((mask & (DISCOURSE_BITMASK[l] ?? 0)) !== 0) {
        hit = true;
        break;
      }
    }
    if (hit) {
      groups.push(group);
    }
  }
  return groups;
}

/** Determine macro section for a paragraph from dominant label and quintile */
export function deriveMacroSection(dominantLabelId: number, quintile: number): MacroSection {
  switch (dominantLabelId) {
    case 0: // ABS_BACKGROUND
    case 6: // INTRO_BACKGROUND
    case 7: // INTRO_GAP
    case 8: // INTRO_OBJECTIVE
      return "introduction";
    case 9: // METHODS_ANALYSIS
    case 10: // METHODS_DESIGN
    case 11: // METHODS_PROTOCOL
      return "methods";
    case 2: // ABS_RESULTS
    case 13: // RESULTS_DATA
    case 14: // RESULTS_FINDING
      return "results";
    case 4: // DISC_LIMITATION
    case 5: // DISC_SYNTHESIS
      return "discussion";
    case 1: // ABS_CONCLUSION
    case 3: // DISC_FUTURE
      return quintile >= 4 ? "conclusion" : "discussion";
    default:
      if (quintile <= 1) return "introduction";
      if (quintile >= 5) return "conclusion";
      return "other";
  }
}
