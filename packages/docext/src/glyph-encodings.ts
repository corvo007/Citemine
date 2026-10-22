/**
 * Glyph identities that hold in any font of a kind: glyph names that identify a symbol, and font
 * families with a fixed encoding. Outlines whose names lie or mean nothing are in glyph-map.ts.
 */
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
  ["H11408", 0x002f], // / (Mathematical Pi One; PMC JATS)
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
  ["H11601", 0x223c], // ∼ (Mathematical Pi Five; PMC JATS)
  ["H14067", 0x2016], // ‖
  ["H17004", 0x25c6], // ◆
  ["H17009", 0x25b2], // ▲
  ["H17015", 0x00a9], // ©
  ["H17033", 0x25cf], // ●
  ["H17039", 0x25a0], // ■
  ["H17040", 0x25a1], // □
  ["H18528", 0x00b7], // · (a middle dot, "Bak·Mcl-1"; PMC JATS)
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
  ["H33355", 0x2264], // ≤ (drawn slanted, ⩽)
  ["H33356", 0x2265], // ≥ (drawn slanted, ⩾)
  ["H33370", 0x2229], // ∩
  ["H33528", 0x2208], // ∈
  // AFII registry (ISO/IEC 10036) Greek in MathPack fonts, where MuPDF knows no name: each read
  // against PMC JATS text; registry numbers not yet seen are left out rather than guessed.
  ["afii9825", 0x03b1], // α
  ["afii9826", 0x03b2], // β
  ["afii9828", 0x03b3], // γ
  ["afii9829", 0x03b4], // δ
  ["afii9837", 0x03ba], // κ
  ["afii9839", 0x03bc], // μ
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
  ["vextendsingle", 0x007c],
  ["vextenddouble", 0x2016],
];

/**
 * Glyph names whose meaning holds only inside some fonts; a name shows a code point or, for a
 * ligature, its letters. Elsevier/Advent math Pi fonts ("AdvP…", "AdvMacMthSy…") name their
 * operators after Latin-1 letters; the five below meant the same symbol in every such font checked
 * (167 papers for "onequarter"). Other names in these fonts differ between the math, Greek and
 * extension fonts, so they stay in the fingerprint table.
 */
export const SCOPED_GLYPH_NAMES: ReadonlyArray<{
  fonts: string;
  names: ReadonlyArray<readonly [string, number | string]>;
}> = [
  {
    fonts: "^Adv(P[0-9A-F]{3,}|MacMthSy)",
    names: [
      ["onequarter", 0x003d], // =
      ["onehalf", 0x005b], // [
      ["eth", 0x0028], // (
      ["Thorn", 0x0029], // )
      ["thorn", 0x002b], // +
    ],
  },
  // Advent OpenType text fonts put ligatures at the same private-use positions in every typeface
  // seen (roman, bold and italic, 14 papers in PMC JATS).
  {
    fonts: "^AdvOT",
    names: [
      ["uniE09D", "ft"],
      ["uniE103", "fi"],
      ["uniE104", "fl"],
    ],
  },
  // A font named "Ligature" in older Springer PDFs sets ligatures on capital letters.
  {
    fonts: "^Ligature$",
    names: [
      ["V", "ff"],
      ["W", "fi"],
      ["X", "fl"],
      ["Y", "ffi"],
    ],
  },
];

/**
 * Adobe Symbol encoding (character code → character), read from the Windows Symbol font's glyph names.
 * Without a ToUnicode map a Symbol-family font decodes through a Latin fallback, so "q" or "Î" reach
 * the text where the page shows θ or ∈; the native layer reads the raw code, not that claim.
 */
export const SYMBOL_ENCODING: ReadonlyArray<readonly [number, number]> = [
  [0x20, 0x0020], // 0x20 →
  [0x21, 0x0021], // ! → !
  [0x22, 0x2200], // " → ∀
  [0x23, 0x0023], // # → #
  [0x24, 0x2203], // $ → ∃
  [0x25, 0x0025], // % → %
  [0x26, 0x0026], // & → &
  [0x27, 0x220b], // ' → ∋
  [0x28, 0x0028], // ( → (
  [0x29, 0x0029], // ) → )
  [0x2a, 0x2217], // * → ∗
  [0x2b, 0x002b], // + → +
  [0x2c, 0x002c], // , → ,
  [0x2d, 0x2212], // - → −
  [0x2e, 0x002e], // . → .
  [0x2f, 0x002f], // / → /
  [0x30, 0x0030], // 0 → 0
  [0x31, 0x0031], // 1 → 1
  [0x32, 0x0032], // 2 → 2
  [0x33, 0x0033], // 3 → 3
  [0x34, 0x0034], // 4 → 4
  [0x35, 0x0035], // 5 → 5
  [0x36, 0x0036], // 6 → 6
  [0x37, 0x0037], // 7 → 7
  [0x38, 0x0038], // 8 → 8
  [0x39, 0x0039], // 9 → 9
  [0x3a, 0x003a], // : → :
  [0x3b, 0x003b], // ; → ;
  [0x3c, 0x003c], // < → <
  [0x3d, 0x003d], // = → =
  [0x3e, 0x003e], // > → >
  [0x3f, 0x003f], // ? → ?
  [0x40, 0x2245], // @ → ≅
  [0x41, 0x0391], // A → Α
  [0x42, 0x0392], // B → Β
  [0x43, 0x03a7], // C → Χ
  [0x44, 0x0394], // D → Δ
  [0x45, 0x0395], // E → Ε
  [0x46, 0x03a6], // F → Φ
  [0x47, 0x0393], // G → Γ
  [0x48, 0x0397], // H → Η
  [0x49, 0x0399], // I → Ι
  [0x4a, 0x03d1], // J → ϑ
  [0x4b, 0x039a], // K → Κ
  [0x4c, 0x039b], // L → Λ
  [0x4d, 0x039c], // M → Μ
  [0x4e, 0x039d], // N → Ν
  [0x4f, 0x039f], // O → Ο
  [0x50, 0x03a0], // P → Π
  [0x51, 0x0398], // Q → Θ
  [0x52, 0x03a1], // R → Ρ
  [0x53, 0x03a3], // S → Σ
  [0x54, 0x03a4], // T → Τ
  [0x55, 0x03a5], // U → Υ
  [0x56, 0x03c2], // V → ς
  [0x57, 0x03a9], // W → Ω
  [0x58, 0x039e], // X → Ξ
  [0x59, 0x03a8], // Y → Ψ
  [0x5a, 0x0396], // Z → Ζ
  [0x5b, 0x005b], // [ → [
  [0x5c, 0x2234], // \ → ∴
  [0x5d, 0x005d], // ] → ]
  [0x5e, 0x22a5], // ^ → ⊥
  [0x5f, 0x005f], // _ → _
  [0x61, 0x03b1], // a → α
  [0x62, 0x03b2], // b → β
  [0x63, 0x03c7], // c → χ
  [0x64, 0x03b4], // d → δ
  [0x65, 0x03b5], // e → ε
  [0x66, 0x03c6], // f → φ
  [0x67, 0x03b3], // g → γ
  [0x68, 0x03b7], // h → η
  [0x69, 0x03b9], // i → ι
  [0x6a, 0x03d5], // j → ϕ
  [0x6b, 0x03ba], // k → κ
  [0x6c, 0x03bb], // l → λ
  [0x6d, 0x03bc], // m → μ
  [0x6e, 0x03bd], // n → ν
  [0x6f, 0x03bf], // o → ο
  [0x70, 0x03c0], // p → π
  [0x71, 0x03b8], // q → θ
  [0x72, 0x03c1], // r → ρ
  [0x73, 0x03c3], // s → σ
  [0x74, 0x03c4], // t → τ
  [0x75, 0x03c5], // u → υ
  [0x76, 0x03d6], // v → ϖ
  [0x77, 0x03c9], // w → ω
  [0x78, 0x03be], // x → ξ
  [0x79, 0x03c8], // y → ψ
  [0x7a, 0x03b6], // z → ζ
  [0x7b, 0x007b], // { → {
  [0x7c, 0x007c], // | → |
  [0x7d, 0x007d], // } → }
  [0x7e, 0x223c], // ~ → ∼
  [0xa1, 0x03d2], // 0xa1 → ϒ
  [0xa2, 0x2032], // 0xa2 → ′
  [0xa3, 0x2264], // 0xa3 → ≤
  [0xa4, 0x2044], // 0xa4 → ⁄
  [0xa5, 0x221e], // 0xa5 → ∞
  [0xa6, 0x0192], // 0xa6 → ƒ
  [0xa7, 0x2663], // 0xa7 → ♣
  [0xa8, 0x2666], // 0xa8 → ♦
  [0xa9, 0x2665], // 0xa9 → ♥
  [0xaa, 0x2660], // 0xaa → ♠
  [0xab, 0x2194], // 0xab → ↔
  [0xac, 0x2190], // 0xac → ←
  [0xad, 0x2191], // 0xad → ↑
  [0xae, 0x2192], // 0xae → →
  [0xaf, 0x2193], // 0xaf → ↓
  [0xb0, 0x00b0], // 0xb0 → °
  [0xb1, 0x00b1], // 0xb1 → ±
  [0xb2, 0x2033], // 0xb2 → ″
  [0xb3, 0x2265], // 0xb3 → ≥
  [0xb4, 0x00d7], // 0xb4 → ×
  [0xb5, 0x221d], // 0xb5 → ∝
  [0xb6, 0x2202], // 0xb6 → ∂
  [0xb7, 0x2022], // 0xb7 → •
  [0xb8, 0x00f7], // 0xb8 → ÷
  [0xb9, 0x2260], // 0xb9 → ≠
  [0xba, 0x2261], // 0xba → ≡
  [0xbb, 0x2248], // 0xbb → ≈
  [0xbc, 0x2026], // 0xbc → …
  [0xbd, 0x23d0], // 0xbd → ⏐
  [0xbe, 0x23af], // 0xbe → ⎯
  [0xbf, 0x21b5], // 0xbf → ↵
  [0xc0, 0x2135], // 0xc0 → ℵ
  [0xc1, 0x2111], // 0xc1 → ℑ
  [0xc2, 0x211c], // 0xc2 → ℜ
  [0xc3, 0x2118], // 0xc3 → ℘
  [0xc4, 0x2297], // 0xc4 → ⊗
  [0xc5, 0x2295], // 0xc5 → ⊕
  [0xc6, 0x2205], // 0xc6 → ∅
  [0xc7, 0x2229], // 0xc7 → ∩
  [0xc8, 0x222a], // 0xc8 → ∪
  [0xc9, 0x2283], // 0xc9 → ⊃
  [0xca, 0x2287], // 0xca → ⊇
  [0xcb, 0x2284], // 0xcb → ⊄
  [0xcc, 0x2282], // 0xcc → ⊂
  [0xcd, 0x2286], // 0xcd → ⊆
  [0xce, 0x2208], // 0xce → ∈
  [0xcf, 0x2209], // 0xcf → ∉
  [0xd0, 0x2220], // 0xd0 → ∠
  [0xd1, 0x2207], // 0xd1 → ∇
  [0xd2, 0x00ae], // 0xd2 → ®
  [0xd3, 0x00a9], // 0xd3 → ©
  [0xd4, 0x2122], // 0xd4 → ™
  [0xd5, 0x220f], // 0xd5 → ∏
  [0xd6, 0x221a], // 0xd6 → √
  [0xd7, 0x22c5], // 0xd7 → ⋅
  [0xd8, 0x00ac], // 0xd8 → ¬
  [0xd9, 0x2227], // 0xd9 → ∧
  [0xda, 0x2228], // 0xda → ∨
  [0xdb, 0x21d4], // 0xdb → ⇔
  [0xdc, 0x21d0], // 0xdc → ⇐
  [0xdd, 0x21d1], // 0xdd → ⇑
  [0xde, 0x21d2], // 0xde → ⇒
  [0xdf, 0x21d3], // 0xdf → ⇓
  [0xe0, 0x25ca], // 0xe0 → ◊
  [0xe1, 0x27e8], // 0xe1 → ⟨
  [0xe2, 0x00ae], // 0xe2 → ®
  [0xe3, 0x00a9], // 0xe3 → ©
  [0xe4, 0x2122], // 0xe4 → ™
  [0xe5, 0x2211], // 0xe5 → ∑
  [0xe6, 0x239b], // 0xe6 → ⎛
  [0xe7, 0x239c], // 0xe7 → ⎜
  [0xe8, 0x239d], // 0xe8 → ⎝
  [0xe9, 0x23a1], // 0xe9 → ⎡
  [0xea, 0x23a2], // 0xea → ⎢
  [0xeb, 0x23a3], // 0xeb → ⎣
  [0xec, 0x23a7], // 0xec → ⎧
  [0xed, 0x23a8], // 0xed → ⎨
  [0xee, 0x23a9], // 0xee → ⎩
  [0xef, 0x23aa], // 0xef → ⎪
  [0xf1, 0x27e9], // 0xf1 → ⟩
  [0xf2, 0x222b], // 0xf2 → ∫
  [0xf3, 0x2320], // 0xf3 → ⌠
  [0xf4, 0x23ae], // 0xf4 → ⎮
  [0xf5, 0x2321], // 0xf5 → ⌡
  [0xf6, 0x239e], // 0xf6 → ⎞
  [0xf7, 0x239f], // 0xf7 → ⎟
  [0xf8, 0x23a0], // 0xf8 → ⎠
  [0xf9, 0x23a4], // 0xf9 → ⎤
  [0xfa, 0x23a5], // 0xfa → ⎥
  [0xfb, 0x23a6], // 0xfb → ⎦
  [0xfc, 0x23ab], // 0xfc → ⎫
  [0xfd, 0x23ac], // 0xfd → ⎬
  [0xfe, 0x23ad], // 0xfe → ⎭
];

/** Font name prefixes (after the subset tag) whose glyphs follow a fixed encoding. */
export const FONT_ENCODINGS: ReadonlyArray<{ prefix: string; encoding: ReadonlyArray<readonly [number, number]> }> = [
  { prefix: "Symbol", encoding: SYMBOL_ENCODING },
  // URW's Symbol clone (StandardSymL, StandardSymbolsPS), from Ghostscript-made PDFs.
  { prefix: "StandardSym", encoding: SYMBOL_ENCODING },
];

/**
 * Symbol and Pi fonts whose glyphs sit at letter and digit positions (Advent 3B2 Pi, symbol and
 * entity fonts; Linotype Mathematical Pi and Universal Pi; MathTime; Mathematica). A glyph from one
 * that none of the tables knows, read as a digit, an operator or a Latin-1 letter ("¼" for "="), is
 * reported as suspect.
 */
export const SUSPECT_FONTS =
  "^(Adv(P[0-9A-F]{3,}|PS[0-9A-F]{3,}|PS_S|Pi[0-9]|PSSym|PSMP|GreekM|MacMthSy|MT_S|Els-ent|CORRESAST)" +
  "|MathematicalPi|Universal-(Greek|News)with|MT2SY|MTSY|Mathematica[0-9])";
