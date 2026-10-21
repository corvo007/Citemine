/**
 * Verified glyph outline fingerprint → character table.
 *
 * Some typesetting fonts store symbols at ASCII positions under ASCII glyph names and ship
 * no ToUnicode map, so the text layer reads "$" where the page shows "≥". Only the outline
 * identifies such a glyph. Every entry was checked against its rendered glyph; extend the
 * table with the app's `scripts/glyph-inventory.ts`.
 */
export interface GlyphMapEntry {
  fingerprint: string;
  codePoint: number;
  /** Font the glyph was verified in and the character its text layer claimed. */
  source: string;
}

export const GLYPH_MAP: readonly GlyphMapEntry[] = [];
