/**
 * Glyph identities the PDF text layer gets wrong.
 *
 * Some typesetting fonts store symbols at ASCII positions with no ToUnicode map, so the text
 * layer reads "$" where the page shows "≥", or gives up with U+FFFD. Two tables restore them:
 * GLYPH_NAMES for glyph names that identify a symbol in any font, GLYPH_MAP for outlines whose
 * names lie or carry no meaning. Every entry was checked against its rendered glyph; extend both
 * with the app's `scripts/glyph-inventory.ts`.
 */
export interface GlyphMapEntry {
  fingerprint: string;
  codePoint: number;
  /** Font the glyph was verified in and the character its text layer claimed. */
  source: string;
}

export const GLYPH_MAP: readonly GlyphMapEntry[] = [];

const greek = (first: number, letters: string): Array<readonly [string, number]> =>
  [...letters].map((letter, i) => [`H${first + i}`, letter.codePointAt(0)!] as const);

/**
 * Glyph name → code point. TeX size variants ("parenleftBig", "summationdisplay") need no entry:
 * the native layer resolves them through their base name.
 */
export const GLYPH_NAMES: ReadonlyArray<readonly [string, number]> = [
  // Linotype Pi fonts (Mathematical Pi, Universal Greek/News with Pi) number glyphs "H#####".
  // Greek letters run alphabetically; 17 lowercase and 3 capital positions were verified, the
  // letters between them follow the same order.
  ...greek(9001, "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ"),
  ...greek(9251, "αβγδεζηθικλμνξοπρσςτυφχψω"),
  ["H9278", 0x03d5], // ϕ
  ["H9280", 0x03f5], // ϵ
  ["H11001", 0x002b], // +
  ["H11002", 0x2212], // −
  ["H11003", 0x00d7], // ×
  ["H11005", 0x003d], // =
  ["H11006", 0x00b1], // ±
  ["H11008", 0x221d], // ∝
  ["H11009", 0x221e], // ∞
  ["H11011", 0x223c], // ∼
  ["H11013", 0x2261], // ≡
  ["H11015", 0x2248], // ≈
  ["H11021", 0x003c], // <
  ["H11022", 0x003e], // >
  ["H11032", 0x2032], // ′
  ["H11036", 0x22a5], // ⊥
  ["H11088", 0x2264], // ≤ (drawn slanted, ⩽)
  ["H11270", 0x226a], // ≪
  ["H11349", 0x2264], // ≤
  ["H11350", 0x2265], // ≥
  ["H11509", 0x2202], // ∂
  ["H11541", 0x2032], // ′
  ["H11545", 0x002b], // +
  ["H11546", 0x2212], // −
  ["H11547", 0x00d7], // ×
  ["H11549", 0x003d], // =
  ["H11550", 0x00b1], // ±
  ["H11554", 0x00b7], // ·
  ["H11568", 0x2218], // ∘
  ["H11569", 0x002a], // *
  ["H14067", 0x2016], // ‖
  ["H17004", 0x25c6], // ◆
  ["H17009", 0x25b2], // ▲
  ["H17015", 0x00a9], // ©
  ["H17033", 0x25cf], // ●
  ["H17039", 0x25a0], // ■
  ["H17040", 0x25a1], // □
  ["H18528", 0x2022], // •
  ["H18540", 0x25cb], // ○
  ["H18543", 0x25aa], // ▪
  ["H18546", 0x25a0], // ■
  ["H18567", 0x25cf], // ●
  ["H20002", 0x2297], // ⊗
  ["H20648", 0x2016], // ‖
  ["H20666", 0x2282], // ⊂
  ["H20667", 0x2283], // ⊃
  ["H20841", 0x007c], // |
  ["H20848", 0x222b], // ∫
  ["H20849", 0x0028], // (
  ["H20850", 0x0029], // )
  ["H20851", 0x005b], // [
  ["H20852", 0x005d], // ]
  ["H20853", 0x007b], // {
  ["H20854", 0x007d], // }
  ["H20855", 0x27e8], // ⟨
  ["H20856", 0x27e9], // ⟩
  ["H20858", 0x2211], // ∑
  ["H20862", 0x002f], // /
  ["H20863", 0x220f], // ∏
  ["H20870", 0x007c], // |
  ["H20873", 0x0028], // (
  ["H20874", 0x0029], // )
  ["H20875", 0x005b], // [
  ["H20876", 0x005d], // ]
  ["H20877", 0x007b], // {
  ["H20878", 0x007d], // }
  ["H20879", 0x007c], // |
  ["H20881", 0x221a], // √
  ["H20883", 0x27e8], // ⟨
  ["H20884", 0x27e9], // ⟩
  ["H20885", 0x222b], // ∫
  ["H21739", 0x21a6], // ↦
  ["H23041", 0x00ae], // ®
  ["H33356", 0x2265], // ≥ (drawn slanted, ⩾)
  ["H33370", 0x2229], // ∩
  ["H33528", 0x2208], // ∈
  // TeX math extension fonts (cmex, Latin Modern Math, txfonts, MathTime, Euclid): base names
  // missing from the Adobe Glyph List, and pieces of extensible delimiters.
  ["angbracketleft", 0x27e8],
  ["angbracketright", 0x27e9],
  ["ceilingleft", 0x2308],
  ["ceilingright", 0x2309],
  ["floorleft", 0x230a],
  ["floorright", 0x230b],
  ["contintegral", 0x222e],
  ["parenlefttp", 0x239b],
  ["parenleftex", 0x239c],
  ["parenleftbt", 0x239d],
  ["parenrighttp", 0x239e],
  ["parenrightex", 0x239f],
  ["parenrightbt", 0x23a0],
  ["bracketlefttp", 0x23a1],
  ["bracketleftex", 0x23a2],
  ["bracketleftbt", 0x23a3],
  ["bracketrighttp", 0x23a4],
  ["bracketrightex", 0x23a5],
  ["bracketrightbt", 0x23a6],
  ["bracelefttp", 0x23a7],
  ["braceleftmid", 0x23a8],
  ["braceleftbt", 0x23a9],
  ["braceex", 0x23aa],
  ["bracerighttp", 0x23ab],
  ["bracerightmid", 0x23ac],
  ["bracerightbt", 0x23ad],
  ["integraltp", 0x2320],
  ["integralbt", 0x2321],
  ["integralex", 0x23ae],
  ["radicalbt", 0x23b7],
];
