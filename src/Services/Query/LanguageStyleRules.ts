/**
 * Shared scientific prose & non-English terminology rules reused across Quick Search,
 * Follow-Up, Evidence Rationale, and Deep Research prompts (single source of truth).
 */

/** Three-tier terminology rule for non-English scientific output (does not apply to English). */
export const NON_ENGLISH_TERMINOLOGY_RULE =
  'For non-English output (in both headings and prose), use established local translations for scientific concepts and ordinary words directly (never bare English words such as wins, frustration, or readout), introduce unsettled technical terms once as "local term (English)", and keep only standard acronyms and gene/protein/drug/chemical symbols in English.';

/** Native scientific register, literal domain diction & anti-calque rule for non-English output. */
export const NON_ENGLISH_ANTI_CALQUE_RULE =
  "For non-English output, state mechanisms and facts directly in idiomatic scientific prose using standard terminology of the target discipline; do NOT use rhetorical metaphors, analogies, or figurative extensions of terms (standard fixed terms of the discipline excepted, without extending them figuratively), and avoid courtroom/audit jargon or literal English calques (in Chinese, never 记账, 付账, 花掉额度, 审计, 证明标准, 归属信息, 读出 for readout, 救回 for rescue, 阴性面板 for inhibitor panel, 轮廓 for profile, 赤字 for deficit, 接线 for wiring, 门卫层 for gatekeeper, or 签名 for signature).";

/** Compact combined rule for Quick Search, Follow-Up, Evidence Cards, and Callout Boxes. */
export const NON_ENGLISH_SCIENTIFIC_STYLE_RULE = `${NON_ENGLISH_ANTI_CALQUE_RULE} ${NON_ENGLISH_TERMINOLOGY_RULE}`;

/** Single-source em-dash prohibition (contains no literal em-dash character to avoid priming). */
export const EM_DASH_STYLE_RULE =
  "Do not use em-dashes (neither English em-dash nor full-width Chinese double em-dash) in prose. Use commas, relative clauses, appositives, colons, semicolons, or separate sentences instead.";

/** Single-source English hollow AI-telltale words and replacement list. */
export const ENGLISH_HOLLOW_WORDS_RULE =
  'Replace hollow AI-telltale words with plain verbs/nouns: leverage -> use, delve -> investigate, elucidate -> explain, pivotal -> important, unveil -> present, intricate -> complex, endeavor -> attempt, underscore -> show, substantiate -> support, ameliorate -> improve, scrutinize -> examine, depict -> show, bolster -> support, culminate -> lead to, transcend -> exceed, nurture -> develop, foster -> encourage, hone -> refine, profound -> large/specific wording, pristine -> controlled. Ban hollow ornaments: tapestry, testament, showcase, quintessential, vibrant, reimagine, galvanize, crown, non-literal "provenance" (unless used as exact technical terms), and empty significance inflation ("paradigm shift", "marks a turning point").';

/** Single-source Chinese AI clichés and inflated connectors list. */
export const CHINESE_CLICHES_RULE =
  "Avoid Chinese AI clichés (毋庸置疑, 不可磨灭, 颠覆性, 令人惊叹, 令人瞩目, 范式转移, 深刻(的影响/启示), 切中要害, 至关重要, 不言而喻, 意义深远, 应运而生, 蓬勃发展, 日新月异, 方兴未艾) and inflated connectors (值得注意的是, 不容忽视的是, 更为重要的是, 综上所述).";

/** Combined punctuation & cliché rule for Quick Search, Follow-Up, and Review. */
export const SHARED_PROSE_STYLE_RULES = `${EM_DASH_STYLE_RULE} ${ENGLISH_HOLLOW_WORDS_RULE} ${CHINESE_CLICHES_RULE}`;
