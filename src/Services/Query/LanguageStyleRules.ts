/**
 * Shared scientific prose & non-English terminology rules reused across Quick Search,
 * Follow-Up, Evidence Rationale, and Deep Research prompts (single source of truth).
 */

/** Three-tier terminology rule for non-English scientific output (does not apply to English). */
export const NON_ENGLISH_TERMINOLOGY_RULE =
  'For non-English output (in both headings and prose), use established local translations for scientific concepts and ordinary words directly (never bare English words such as wins, frustration, or readout), introduce unsettled technical terms once as "local term (English)", and keep only standard acronyms and gene/protein/drug/chemical symbols in English.';

/** Native scientific register & anti-calque rule for non-English output. */
export const NON_ENGLISH_ANTI_CALQUE_RULE =
  "For non-English output, compose natively in idiomatic scientific prose rather than translating English sources word for word; avoid literal calques or courtroom/audit jargon (in Chinese, never 读出 for readout, 救回 for rescue, 阴性面板 for inhibitor panel, 轮廓 for profile, 赤字 for deficit, 接线 for wiring, 门卫层 for gatekeeper, or 审计/证明标准/归属信息).";

/** Compact combined rule for Quick Search, Follow-Up, Evidence Cards, and Callout Boxes. */
export const NON_ENGLISH_SCIENTIFIC_STYLE_RULE = `${NON_ENGLISH_ANTI_CALQUE_RULE} ${NON_ENGLISH_TERMINOLOGY_RULE}`;
