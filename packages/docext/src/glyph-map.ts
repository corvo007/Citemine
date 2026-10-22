/**
 * Glyph outlines the PDF text layer gets wrong, by fingerprint.
 *
 * Some typesetting fonts store symbols at ASCII positions with no ToUnicode map, so the text layer
 * reads "$" where the page shows "≥", or gives up with U+FFFD. Where neither the glyph name nor the
 * font's encoding tells the truth (glyph-encodings.ts), only the outline identifies the glyph. Every
 * entry was checked against its rendered glyph; find candidates with the app's
 * `scripts/glyph-inventory.ts` and `scripts/glyph-reference-match.ts`.
 */
/** A glyph's replacement: one character, or `text` for a ligature with no single code point ("ti"). */
export type GlyphMapEntry = {
  fingerprint: string;
  /** Font the glyph was verified in and the character its text layer claimed. */
  source: string;
} & ({ codePoint: number } | { text: string });

export const GLYPH_MAP: readonly GlyphMapEntry[] = [
  { fingerprint: "7ae0ceb8ba677b1a", codePoint: 0x03b2, source: "AdvBM13 b (JATS)" }, // β
  { fingerprint: "9d78d448c3d7d554", codePoint: 0x03bc, source: "AdvBM13 m (JATS)" }, // μ
  { fingerprint: "e20759e470b60a29", codePoint: 0x2014, source: "AdvBMa1 * (JATS)" }, // —
  { fingerprint: "2b142979ae1cad4e", codePoint: 0x002b, source: "AdvBMa1 U+FFFD" }, // +
  { fingerprint: "ec7801e9bb7d7248", codePoint: 0x2212, source: "AdvBMa1 U+FFFD" }, // −
  { fingerprint: "7dee5bbbac2d63a6", codePoint: 0x003d, source: "AdvBMa1 U+FFFD (JATS)" }, // =
  { fingerprint: "22ad45c00f8a465e", codePoint: 0x2212, source: "AdvBMa1 U+FFFD (JATS)" }, // −
  { fingerprint: "9262561f1d97a73a", codePoint: 0x00d7, source: "AdvBMa1 U+FFFD (JATS)" }, // ×
  { fingerprint: "0b35272dcf86448e", codePoint: 0x002a, source: "AdvCORRESAST ⇑" }, // *
  { fingerprint: "006aa5e30940f082", codePoint: 0x2014, source: "AdvChemBats ; (JATS)" }, // —
  { fingerprint: "0d02869001e0799e", codePoint: 0x003d, source: "AdvChemBats d (JATS)" }, // =
  { fingerprint: "9d1d09d4ef2eba00", codePoint: 0x2264, source: "AdvDM5 5 (JATS)" }, // ≤
  { fingerprint: "b1e1f73227346d0f", codePoint: 0x00b1, source: "AdvDM5 9 (JATS)" }, // ±
  { fingerprint: "474340481c3a2561", codePoint: 0x003c, source: "AdvDM5 B (JATS)" }, // <
  { fingerprint: "f9c25f9f827d8f97", codePoint: 0x003e, source: "AdvDM5 U+FFFD (JATS)" }, // >
  { fingerprint: "1db770d9728abab6", codePoint: 0x2265, source: "AdvDM5 ] (JATS)" }, // ≥
  { fingerprint: "990d18cc4157c2b3", codePoint: 0x20ac, source: "AdvEURO e" }, // €
  { fingerprint: "2b01a9df8b51c508", codePoint: 0x2192, source: "AdvEls-Ent1 -" }, // →
  { fingerprint: "b67efa994f8a1d5c", codePoint: 0x00a9, source: "AdvEls-ent3 r" }, // ©
  { fingerprint: "a9defe36893ef1bd", codePoint: 0x00ae, source: "AdvEls-ent3 s (JATS)" }, // ®
  { fingerprint: "2cddfe154169a384", codePoint: 0x003c, source: "AdvEls-ent4 o" }, // <
  { fingerprint: "8d11902b4384773d", codePoint: 0x2264, source: "AdvEls-ent4 r" }, // ≤
  { fingerprint: "23dae24c2b53fe14", codePoint: 0x00b0, source: "AdvEls-ent5 1" }, // °
  { fingerprint: "0efafbbdbf9c514e", codePoint: 0x2265, source: "AdvEls-ent5 Z" }, // ≥
  { fingerprint: "6546749f8801be12", codePoint: 0x003d, source: "AdvEls-ent6 Q" }, // =
  { fingerprint: "424028890ee74428", codePoint: 0x223c, source: "AdvEls-ent7 B" }, // ∼
  { fingerprint: "929a4db30dc4239a", codePoint: 0x00b1, source: "AdvEls-ent8 7 (JATS)" }, // ±
  { fingerprint: "97aaee227dcb6266", codePoint: 0x03b7, source: "AdvGRTI h (JATS)" }, // η
  { fingerprint: "78e711dd7a4bb573", codePoint: 0x03ba, source: "AdvGreek-BI j (JATS)" }, // κ
  { fingerprint: "52cf43e4fc1ec925", codePoint: 0x03bc, source: "AdvGreek-BI l (JATS)" }, // μ
  { fingerprint: "268560b4fa69b870", codePoint: 0x03b5, source: "AdvGreekM 1 (JATS)" }, // ε
  { fingerprint: "3b190359ab6d0c79", codePoint: 0x03d5, source: "AdvGreekM f (JATS)" }, // ϕ
  { fingerprint: "dcfed8dc5c2af4a2", codePoint: 0x03bc, source: "AdvGreekM m" }, // μ
  { fingerprint: "8b3c262b56e7885a", codePoint: 0x03c1, source: "AdvGreekM r (JATS)" }, // ρ
  { fingerprint: "7d7599328ed91b32", codePoint: 0x03c3, source: "AdvGreekM s (JATS)" }, // σ
  { fingerprint: "706a1017554ec498", codePoint: 0x03c4, source: "AdvGreekM t (JATS)" }, // τ
  { fingerprint: "47dde1b5ef74f3e8", codePoint: 0x03c6, source: "AdvGreekM w (JATS)" }, // φ
  { fingerprint: "6e584c1c9eaafaf3", codePoint: 0x03b2, source: "AdvMPI4IT b (JATS)" }, // β
  { fingerprint: "6ea6243b6c8b5bd2", codePoint: 0x002c, source: "AdvMT_MI ; (JATS)" }, // ,
  { fingerprint: "48dfa86a733dbf2f", codePoint: 0x03b1, source: "AdvMT_MI U+FFFD (JATS)" }, // α
  { fingerprint: "ea0abcf9dcf2aeb4", codePoint: 0x03bb, source: "AdvMT_MI U+FFFD (JATS)" }, // λ
  { fingerprint: "bcfb7a916fd4ed1a", codePoint: 0x03c3, source: "AdvMT_MI U+FFFD (JATS)" }, // σ
  { fingerprint: "5d76b88cccd2c17e", codePoint: 0x03c0, source: "AdvMT_MI U+FFFD (JATS)" }, // π
  { fingerprint: "376ebc4a157d33ed", codePoint: 0x03b3, source: "AdvMT_MI U+FFFD (JATS)" }, // γ
  { fingerprint: "3eb4271e561f40ba", codePoint: 0x03bc, source: "AdvMT_MI U+FFFD (JATS)" }, // μ
  { fingerprint: "c68aa53e60cfa713", codePoint: 0x03b4, source: "AdvMT_MI U+FFFD (JATS)" }, // δ
  { fingerprint: "e5e62d285de0386a", codePoint: 0x03c1, source: "AdvMT_MI U+FFFD (JATS)" }, // ρ
  { fingerprint: "8b480d6253e9de11", codePoint: 0x03d5, source: "AdvMT_MI ’ (JATS)" }, // ϕ
  { fingerprint: "ddec8a3dec5b666a", codePoint: 0x03a6, source: "AdvMT_RM U+FFFD (JATS)" }, // Φ
  { fingerprint: "7513fa0649a9223e", codePoint: 0x03a3, source: "AdvMT_RM U+FFFD (JATS)" }, // Σ
  { fingerprint: "d119d049721b9805", codePoint: 0x00d7, source: "AdvMT_SY U+FFFD" }, // ×
  { fingerprint: "dc8ba49641a6ebc9", codePoint: 0x2264, source: "AdvMT_SY U+FFFD (JATS)" }, // ≤
  { fingerprint: "97f083c288841b9e", codePoint: 0x00b7, source: "AdvMT_SY U+FFFD (JATS)" }, // ·
  { fingerprint: "2ac026233b41f54a", codePoint: 0x00a7, source: "AdvMT_SY x (JATS)" }, // §
  { fingerprint: "166a84225c41bb3d", codePoint: 0x002b, source: "AdvMT_SY þ (JATS)" }, // +
  { fingerprint: "99379fa255e2907f", codePoint: 0x00a9, source: "AdvMYR4 U+FFFD" }, // ©
  { fingerprint: "9a0840511b587126", codePoint: 0x00f6, source: "AdvMYR4 ç (JATS)" }, // ö
  { fingerprint: "a6bd6b7010ba9ee0", codePoint: 0x2192, source: "AdvMacMthSyN !" }, // →
  { fingerprint: "b0e4c6000d134a7f", codePoint: 0x221e, source: "AdvMacMthSyN 1" }, // ∞
  { fingerprint: "da008e35849d0c7e", codePoint: 0x2208, source: "AdvMacMthSyN 2" }, // ∈
  { fingerprint: "9c581c03fbf9dbdf", codePoint: 0x2212, source: "AdvMacMthSyN U+FFFD" }, // −
  { fingerprint: "85e5687ff83c23a9", codePoint: 0x2297, source: "AdvMacMthSyN U+FFFD" }, // ⊗
  { fingerprint: "49f847d1e0b627fa", codePoint: 0x003d, source: "AdvMacMthSyN ¼" }, // =
  { fingerprint: "8d91496a5aa5c07a", codePoint: 0x0029, source: "AdvMacMthSyN Þ" }, // )
  { fingerprint: "558bf271216610b2", codePoint: 0x0028, source: "AdvMacMthSyN ð" }, // (
  { fingerprint: "5f2a1f1020bff3a5", codePoint: 0x223c, source: "AdvMathPi5 z (JATS)" }, // ∼
  { fingerprint: "e5a183318e4071a0", codePoint: 0x003d, source: "AdvMathSymb ¼ (JATS)" }, // =
  { fingerprint: "90168304fbf35187", codePoint: 0x002b, source: "AdvMathSymb þ (JATS)" }, // +
  { fingerprint: "12a0073d354a67d4", codePoint: 0x03b1, source: "AdvOT3f84ef53 a (JATS)" }, // α
  { fingerprint: "2f1a346f6b9c339a", codePoint: 0x03b2, source: "AdvOT3f84ef53 b (JATS)" }, // β
  { fingerprint: "1ce6c12a86753f7e", codePoint: 0x03b4, source: "AdvOT3f84ef53 d (JATS)" }, // δ
  { fingerprint: "c9c9598cbb4a26f1", codePoint: 0x03b3, source: "AdvOT3f84ef53 g (JATS)" }, // γ
  { fingerprint: "6581a78b5bf1dac0", codePoint: 0x03bc, source: "AdvOT3f84ef53 m (JATS)" }, // μ
  { fingerprint: "a69901415444e9cb", codePoint: 0x03b1, source: "AdvOT463cc31e a (JATS)" }, // α
  { fingerprint: "8d7f521ce1b54150", codePoint: 0x03b2, source: "AdvOT463cc31e b (JATS)" }, // β
  { fingerprint: "71632a35e3153563", codePoint: 0x03b3, source: "AdvOT463cc31e g (JATS)" }, // γ
  { fingerprint: "2240506ba83f78cc", codePoint: 0x03ba, source: "AdvOT463cc31e k (JATS)" }, // κ
  { fingerprint: "2736246cf0429963", codePoint: 0x2022, source: "AdvOT53816ac6 c (JATS)" }, // •
  { fingerprint: "fc05633da82d957f", codePoint: 0x03b2, source: "AdvOT8817665d b (JATS)" }, // β
  { fingerprint: "c43bae30858d6170", codePoint: 0x03bc, source: "AdvOT8817665d m (JATS)" }, // μ
  { fingerprint: "51dc050ec16832f2", codePoint: 0x03c1, source: "AdvOT8817665d r (JATS)" }, // ρ
  { fingerprint: "579b1e036085b25c", codePoint: 0x0028, source: "AdvOTa62778a7+01 Ĳ (JATS)" }, // (
  { fingerprint: "996e56e347a74f06", codePoint: 0x0028, source: "AdvOTb0c9bf5d ( (JATS)" }, // (
  { fingerprint: "bad6f28d8d62b550", codePoint: 0x2212, source: "AdvP0003 j (JATS)" }, // −
  { fingerprint: "4d753024d7621429", codePoint: 0x00b0, source: "AdvP0004 - (JATS)" }, // °
  { fingerprint: "8603f0cb14fdfa92", codePoint: 0x00b7, source: "AdvP0004 I (JATS)" }, // ·
  { fingerprint: "e76636c20a9a8da2", codePoint: 0x00b1, source: "AdvP0004 T (JATS)" }, // ±
  { fingerprint: "cae9f28ab6956a70", codePoint: 0x221e, source: "AdvP3E1114 ¥ (JATS)" }, // ∞
  { fingerprint: "9776b6c31af8c834", codePoint: 0x03b1, source: "AdvP3E2F88 a (JATS)" }, // α
  { fingerprint: "f80f386e2908e39d", codePoint: 0x03b2, source: "AdvP3E2F88 b (JATS)" }, // β
  { fingerprint: "8e061958d44cb792", codePoint: 0x03b4, source: "AdvP3E2F88 d (JATS)" }, // δ
  { fingerprint: "e86449ca988eb9c5", codePoint: 0x03d5, source: "AdvP3E2F88 f (JATS)" }, // ϕ
  { fingerprint: "f6c3d18bdd270052", codePoint: 0x03b3, source: "AdvP3E2F88 g (JATS)" }, // γ
  { fingerprint: "020c75953086f6bd", codePoint: 0x03b7, source: "AdvP3E2F88 h (JATS)" }, // η
  { fingerprint: "681d7c87566f83e7", codePoint: 0x03ba, source: "AdvP3E2F88 k (JATS)" }, // κ
  { fingerprint: "de6851c4c06a7529", codePoint: 0x03bb, source: "AdvP3E2F88 l (JATS)" }, // λ
  { fingerprint: "98e5df4d53c0dcda", codePoint: 0x03c0, source: "AdvP3E2F88 p (JATS)" }, // π
  { fingerprint: "7c2f14b00c46196c", codePoint: 0x03c3, source: "AdvP3E2F88 s (JATS)" }, // σ
  { fingerprint: "3c130306967d72ab", codePoint: 0x03b6, source: "AdvP3E2F88 z (JATS)" }, // ζ
  { fingerprint: "9fc29f8275978d86", codePoint: 0x03b2, source: "AdvP3E9D57 b (JATS)" }, // β
  { fingerprint: "afbd3724030b4a79", codePoint: 0x0394, source: "AdvP3EAA99 D (JATS)" }, // Δ
  { fingerprint: "d6ef8dac09637322", codePoint: 0x03b1, source: "AdvP3EAA99 a (JATS)" }, // α
  { fingerprint: "b0a9cb59639a26b1", codePoint: 0x03b2, source: "AdvP3EAA99 b (JATS)" }, // β
  { fingerprint: "41c8969ed6b3b4b8", codePoint: 0x03b3, source: "AdvP3EAA99 c (JATS)" }, // γ
  { fingerprint: "a583cb5ff0beee91", codePoint: 0x03b4, source: "AdvP3EAA99 d (JATS)" }, // δ
  { fingerprint: "df1070013aa9f082", codePoint: 0x03ba, source: "AdvP3EAA99 k (JATS)" }, // κ
  { fingerprint: "101ee718d4e1b251", codePoint: 0x03bb, source: "AdvP3EAA99 l (JATS)" }, // λ
  { fingerprint: "440b21be017d82bd", codePoint: 0x03bc, source: "AdvP3EAA99 m (JATS)" }, // μ
  { fingerprint: "7ff7e7d35c70cb5d", codePoint: 0x03c3, source: "AdvP3EAA99 s (JATS)" }, // σ
  { fingerprint: "2b704d1bf2cfb1ff", codePoint: 0x03c8, source: "AdvP3EAA99 y (JATS)" }, // ψ
  { fingerprint: "ac4712c6c09fd7d5", codePoint: 0x2032, source: "AdvP40271B 0" }, // ′
  { fingerprint: "d6f0455a34075136", codePoint: 0x2208, source: "AdvP40271B 2" }, // ∈
  { fingerprint: "c9992dba023a6303", codePoint: 0x005d, source: "AdvP40271B U+FFFD" }, // ]
  { fingerprint: "fb132c147b74edc9", codePoint: 0x2261, source: "AdvP40271B U+FFFD" }, // ≡
  { fingerprint: "988379f08ed7bb65", codePoint: 0x2297, source: "AdvP40271B U+FFFD" }, // ⊗
  { fingerprint: "6cfe58fd01dd5977", codePoint: 0x007b, source: "AdvP40271B f" }, // {
  { fingerprint: "62e79f4bbbbe973c", codePoint: 0x007d, source: "AdvP40271B g" }, // }
  { fingerprint: "f32964215fe532b4", codePoint: 0x27e9, source: "AdvP40271B i" }, // ⟩
  { fingerprint: "9668b659fc20da04", codePoint: 0x007c, source: "AdvP40271B j" }, // |
  { fingerprint: "7d39f93191503c7c", codePoint: 0x2020, source: "AdvP40271B y" }, // †
  { fingerprint: "1a57a7041b4aad4c", codePoint: 0x00b0, source: "AdvP4072C 6 (JATS)" }, // °
  { fingerprint: "58b2a526696246b4", codePoint: 0x00b1, source: "AdvP40798 ¡ (JATS)" }, // ±
  { fingerprint: "f17526786b696340", codePoint: 0x00a9, source: "AdvP42A1B7 !" }, // ©
  { fingerprint: "0bad2a71870df95f", codePoint: 0x03b1, source: "AdvP43A417 a (JATS)" }, // α
  { fingerprint: "87e878778c1e32dc", codePoint: 0x03b2, source: "AdvP43A417 b (JATS)" }, // β
  { fingerprint: "7f7ababf8f335583", codePoint: 0x0394, source: "AdvP43B38B D (JATS)" }, // Δ
  { fingerprint: "e2bdd2453f558d32", codePoint: 0x03b1, source: "AdvP43B38B a (JATS)" }, // α
  { fingerprint: "791a4cc8c142ef78", codePoint: 0x03b2, source: "AdvP43B38B b (JATS)" }, // β
  { fingerprint: "4fe4026270d456ea", codePoint: 0x03b6, source: "AdvP43B38B f (JATS)" }, // ζ
  { fingerprint: "6ea7a84e0b8fd4e6", codePoint: 0x00b0, source: "AdvP44E6F4 u (JATS)" }, // °
  { fingerprint: "6c41cc1cc9076842", codePoint: 0x2265, source: "AdvP4980C § (JATS)" }, // ≥
  { fingerprint: "0cb0f48411fbe196", codePoint: 0x03b2, source: "AdvP4A5FDB b" }, // β
  { fingerprint: "284298f52623b4c3", codePoint: 0x25cb, source: "AdvP4A6582 # (JATS)" }, // ○
  { fingerprint: "deb9e71225874e68", codePoint: 0x25a1, source: "AdvP4A6582 % (JATS)" }, // □
  { fingerprint: "8fafd2a000bbf074", codePoint: 0x03bc, source: "AdvP4BCB5F m (JATS)" }, // μ
  { fingerprint: "6dbafa20ba6796e5", codePoint: 0x2211, source: "AdvP4C4E46 P" }, // ∑
  { fingerprint: "580430a5abd13085", codePoint: 0x220f, source: "AdvP4C4E46 Q" }, // ∏
  { fingerprint: "4eb6a476fd6b0011", codePoint: 0x0028, source: "AdvP4C4E46 U+FFFD" }, // (
  { fingerprint: "b592296d27cf77b7", codePoint: 0x0028, source: "AdvP4C4E46 U+FFFD" }, // (
  { fingerprint: "73ae75ad688c5381", codePoint: 0x0029, source: "AdvP4C4E46 U+FFFD" }, // )
  { fingerprint: "fd0fc5c55d8440db", codePoint: 0x0029, source: "AdvP4C4E46 U+FFFD" }, // )
  { fingerprint: "ea6fd7616cdadc45", codePoint: 0x2211, source: "AdvP4C4E46 X" }, // ∑
  { fingerprint: "a9d08da16251530e", codePoint: 0x220f, source: "AdvP4C4E46 Y" }, // ∏
  { fingerprint: "f6c69f94da4f07f2", codePoint: 0x002e, source: "AdvP4C4E51 :" }, // .
  { fingerprint: "fee2ae91fd93fb4b", codePoint: 0x002c, source: "AdvP4C4E51 ;" }, // ,
  { fingerprint: "9c3446687df02303", codePoint: 0x002f, source: "AdvP4C4E51 =" }, // /
  { fingerprint: "2bc5ffd14cae3e4f", codePoint: 0x2202, source: "AdvP4C4E51 @ (JATS)" }, // ∂
  { fingerprint: "52b51507c30cf111", codePoint: 0x03bd, source: "AdvP4C4E51 U+FFFD (JATS)" }, // ν
  { fingerprint: "d7e0350de8bdaf1a", codePoint: 0x03bc, source: "AdvP4C4E51 U+FFFD (JATS)" }, // μ
  { fingerprint: "7410714a0fbe9630", codePoint: 0x03f5, source: "AdvP4C4E51 U+FFFD (JATS)" }, // ϵ
  { fingerprint: "319b1b02a87c87ce", codePoint: 0x03be, source: "AdvP4C4E51 U+FFFD (JATS)" }, // ξ
  { fingerprint: "90e4be5d7a1be8be", codePoint: 0x03a6, source: "AdvP4C4E59 U+FFFD (JATS)" }, // Φ
  { fingerprint: "af5ce29b8ebd56f9", codePoint: 0x00a8, source: "AdvP4C4E59 €" }, // ¨
  { fingerprint: "155848554966269e", codePoint: 0x2032, source: "AdvP4C4E74 0" }, // ′
  { fingerprint: "3b908e5a0f13f4d0", codePoint: 0x221e, source: "AdvP4C4E74 1" }, // ∞
  { fingerprint: "da1472ce97e4fcf9", codePoint: 0x2208, source: "AdvP4C4E74 2" }, // ∈
  { fingerprint: "6af3367c00223b52", codePoint: 0x00b0, source: "AdvP4C4E74 U+FFFD" }, // °
  { fingerprint: "52d8b9bcf60264c5", codePoint: 0x00b1, source: "AdvP4C4E74 U+FFFD" }, // ±
  { fingerprint: "c10c9dd9c5d99ab4", codePoint: 0x00d7, source: "AdvP4C4E74 U+FFFD" }, // ×
  { fingerprint: "a2bfe5d78e4041ec", codePoint: 0x2022, source: "AdvP4C4E74 U+FFFD" }, // •
  { fingerprint: "88a16425228ec18b", codePoint: 0x2212, source: "AdvP4C4E74 U+FFFD" }, // −
  { fingerprint: "c9fdb0141e9cbc6a", codePoint: 0x223c, source: "AdvP4C4E74 U+FFFD" }, // ∼
  { fingerprint: "259f80bc964a429b", codePoint: 0x2248, source: "AdvP4C4E74 U+FFFD" }, // ≈
  { fingerprint: "62fcbd8e6e4358c8", codePoint: 0x2261, source: "AdvP4C4E74 U+FFFD" }, // ≡
  { fingerprint: "6facffcb042eabfc", codePoint: 0x2264, source: "AdvP4C4E74 U+FFFD" }, // ≤
  { fingerprint: "744f382e2aae5f1f", codePoint: 0x2265, source: "AdvP4C4E74 U+FFFD" }, // ≥
  { fingerprint: "aa35ff11804afc13", codePoint: 0x226a, source: "AdvP4C4E74 U+FFFD" }, // ≪
  { fingerprint: "4c5ed60d41074b0d", codePoint: 0x005d, source: "AdvP4C4E74 U+FFFD (JATS)" }, // ]
  { fingerprint: "d7e3c8ec441421e0", codePoint: 0x007b, source: "AdvP4C4E74 f (JATS)" }, // {
  { fingerprint: "4ff5b184670bd86e", codePoint: 0x007d, source: "AdvP4C4E74 g (JATS)" }, // }
  { fingerprint: "c31739fdcbad548a", codePoint: 0x27e8, source: "AdvP4C4E74 h" }, // ⟨
  { fingerprint: "960fb163dbe23f59", codePoint: 0x007c, source: "AdvP4C4E74 j (JATS)" }, // |
  { fingerprint: "4c1464f3b30f9a41", codePoint: 0x2016, source: "AdvP4C4E74 k" }, // ‖
  { fingerprint: "8fb41a1e78df3639", codePoint: 0x2207, source: "AdvP4C4E74 r (JATS)" }, // ∇
  { fingerprint: "1730228b3112fc6d", codePoint: 0x00a7, source: "AdvP4C4E74 x (JATS)" }, // §
  { fingerprint: "699a7d375634d5f5", codePoint: 0x2020, source: "AdvP4C4E74 y" }, // †
  { fingerprint: "6b5a8f817b2c6b85", codePoint: 0x003d, source: "AdvP4C4E74 ¼" }, // =
  { fingerprint: "dc557d15207c9a44", codePoint: 0x0029, source: "AdvP4C4E74 Þ" }, // )
  { fingerprint: "859df98e2d409375", codePoint: 0x0028, source: "AdvP4C4E74 ð" }, // (
  { fingerprint: "93c2d8d28cd313b4", codePoint: 0x002b, source: "AdvP4C4E74 þ" }, // +
  { fingerprint: "2f4abf51142d6e11", codePoint: 0x2265, source: "AdvP4C9543 U+FFFD" }, // ≥
  { fingerprint: "fbfd6dd84d97044e", codePoint: 0x03b1, source: "AdvP697C a (JATS)" }, // α
  { fingerprint: "31794162e20b4695", codePoint: 0x03b2, source: "AdvP697C b (JATS)" }, // β
  { fingerprint: "7a52c582b9d7c278", codePoint: 0x03b5, source: "AdvP697C e (JATS)" }, // ε
  { fingerprint: "67d2e33ddcc933f8", codePoint: 0x03b3, source: "AdvP697C g (JATS)" }, // γ
  { fingerprint: "54862213aa3d7241", codePoint: 0x03ba, source: "AdvP697C k" }, // κ
  { fingerprint: "9b16cf864ed8cb21", codePoint: 0x03bb, source: "AdvP697C l (JATS)" }, // λ
  { fingerprint: "724db68ca87e16ab", codePoint: 0x03bc, source: "AdvP697C m (JATS)" }, // μ
  { fingerprint: "6c991fcb5c881373", codePoint: 0x03c3, source: "AdvP697C s (JATS)" }, // σ
  { fingerprint: "7905aede45769c70", codePoint: 0x03c4, source: "AdvP697C t (JATS)" }, // τ
  { fingerprint: "67625b942a0c7e90", codePoint: 0x2194, source: "AdvP697C « (JATS)" }, // ↔
  { fingerprint: "9c92d12d65b59e29", codePoint: 0x00ae, source: "AdvP7CAC H (JATS)" }, // ®
  { fingerprint: "97be09cf52ad6a32", codePoint: 0x2033, source: "AdvP7DA6 0 (JATS)" }, // ″
  { fingerprint: "e6a47a52e17685b7", codePoint: 0x00b7, source: "AdvP7DA6 ? (JATS)" }, // ·
  { fingerprint: "68d2424707243c84", codePoint: 0x0394, source: "AdvP7DA6 D" }, // Δ
  { fingerprint: "77801304ec5f806b", codePoint: 0x03b1, source: "AdvP7DA6 a (JATS)" }, // α
  { fingerprint: "9a1b4267c725e4c9", codePoint: 0x03b3, source: "AdvP7DA6 g (JATS)" }, // γ
  { fingerprint: "a97b0db4b9f81324", codePoint: 0x03b7, source: "AdvP7DA6 h" }, // η
  { fingerprint: "8e0a647dc882488c", codePoint: 0x03ba, source: "AdvP7DA6 k" }, // κ
  { fingerprint: "f9275544990578a2", codePoint: 0x03bb, source: "AdvP7DA6 l" }, // λ
  { fingerprint: "7fe1561763ab6666", codePoint: 0x03c7, source: "AdvP7DA6 x (JATS)" }, // χ
  { fingerprint: "55e265c24a512499", codePoint: 0x223c, source: "AdvP7DB7 ," }, // ∼
  { fingerprint: "cce1971074dd3af3", codePoint: 0x002b, source: "AdvP7DED 1 (JATS)" }, // +
  { fingerprint: "3e2bc824253137f1", codePoint: 0x00d7, source: "AdvP7DED 3" }, // ×
  { fingerprint: "1a8d3ed9ea881fb1", codePoint: 0x03b2, source: "AdvP7DED b" }, // β
  { fingerprint: "168bdde58edde31f", codePoint: 0x25cb, source: "AdvP80516 V" }, // ○
  { fingerprint: "1a6c0931c8a52bf6", codePoint: 0x002b, source: "AdvP80675 1 (JATS)" }, // +
  { fingerprint: "73518066565df86e", codePoint: 0x003d, source: "AdvP80675 5 (JATS)" }, // =
  { fingerprint: "8bf4e4e7e1f8518a", codePoint: 0x2606, source: "AdvPS.MH6 q" }, // ☆
  { fingerprint: "2325e8787457bd7c", codePoint: 0x03b3, source: "AdvPS3D56D5 g (JATS)" }, // γ
  { fingerprint: "f1dcbb6238cc418c", codePoint: 0x03b5, source: "AdvPS3F4C13 3 (JATS)" }, // ε
  { fingerprint: "41b27c584d7a4339", codePoint: 0x0394, source: "AdvPS3F4C13 D" }, // Δ
  { fingerprint: "b77b0e853a0dc1a1", codePoint: 0x03a8, source: "AdvPS3F4C13 J" }, // Ψ
  { fingerprint: "1a48bff61d89c113", codePoint: 0x03a9, source: "AdvPS3F4C13 U (JATS)" }, // Ω
  { fingerprint: "f146b37aab034f1c", codePoint: 0x03b1, source: "AdvPS3F4C13 a (JATS)" }, // α
  { fingerprint: "ae35bb00aa51132f", codePoint: 0x03b2, source: "AdvPS3F4C13 b" }, // β
  { fingerprint: "a84dc698af6a1372", codePoint: 0x03b4, source: "AdvPS3F4C13 d" }, // δ
  { fingerprint: "f8d1e6c98bcf437c", codePoint: 0x03b3, source: "AdvPS3F4C13 g" }, // γ
  { fingerprint: "e66148ca509f400d", codePoint: 0x03ba, source: "AdvPS3F4C13 k" }, // κ
  { fingerprint: "6e27200735a0bc43", codePoint: 0x03bb, source: "AdvPS3F4C13 l" }, // λ
  { fingerprint: "29f3f3e642834872", codePoint: 0x03bc, source: "AdvPS3F4C13 m" }, // μ
  { fingerprint: "df18353152d89830", codePoint: 0x03c0, source: "AdvPS3F4C13 p (JATS)" }, // π
  { fingerprint: "eaf6caf36c355ab1", codePoint: 0x03c3, source: "AdvPS3F4C13 s (JATS)" }, // σ
  { fingerprint: "404787d2baec3285", codePoint: 0x03c9, source: "AdvPS3F4C13 u" }, // ω
  { fingerprint: "80f804f476942daf", codePoint: 0x03b6, source: "AdvPS3F4C13 z" }, // ζ
  { fingerprint: "04d1e53bf2a94dd8", codePoint: 0x2026, source: "AdvPS3FDD77 ." }, // …
  { fingerprint: "8a303e46763a1bb4", codePoint: 0x003d, source: "AdvPS3FDD77 Z (JATS)" }, // =
  { fingerprint: "82a503c45fb38e4e", codePoint: 0x223c, source: "AdvPS3FDD77 w" }, // ∼
  { fingerprint: "9d8e2f64f12743d0", codePoint: 0x2248, source: "AdvPS3FDD77 z (JATS)" }, // ≈
  { fingerprint: "113611193bb9911d", codePoint: 0x2190, source: "AdvPS40C6FB ) (JATS)" }, // ←
  { fingerprint: "9aa10dd58e8b7100", codePoint: 0x2192, source: "AdvPS40C6FB /" }, // →
  { fingerprint: "05006611e6a37bb1", codePoint: 0x2194, source: "AdvPS40C6FB 4 (JATS)" }, // ↔
  { fingerprint: "8996457f0c774843", codePoint: 0x2193, source: "AdvPS40C6FB Y (JATS)" }, // ↓
  { fingerprint: "491c3c0f019d6ca2", codePoint: 0x00b7, source: "AdvPS44A44B $" }, // ·
  { fingerprint: "8ebcaac130f7a261", codePoint: 0x00b1, source: "AdvPS44A44B G" }, // ±
  { fingerprint: "91f16fa91b6d20fc", codePoint: 0x2014, source: "AdvPS44A44B d (JATS)" }, // —
  { fingerprint: "c903c1fe6553a145", codePoint: 0x2013, source: "AdvPS44A44B e (JATS)" }, // –
  { fingerprint: "90255c0f38478e05", codePoint: 0x03b5, source: "AdvPS4721B4 3 (JATS)" }, // ε
  { fingerprint: "cf4bcd13c2ab5da3", codePoint: 0x03a6, source: "AdvPS4721B4 F (JATS)" }, // Φ
  { fingerprint: "81a7d9305e4e5892", codePoint: 0x03b1, source: "AdvPS4721B4 a (JATS)" }, // α
  { fingerprint: "fa90bc72004953d4", codePoint: 0x03b2, source: "AdvPS4721B4 b" }, // β
  { fingerprint: "b747e1dc10eaef5d", codePoint: 0x03c7, source: "AdvPS4721B4 c (JATS)" }, // χ
  { fingerprint: "085d193416cf86da", codePoint: 0x03b4, source: "AdvPS4721B4 d (JATS)" }, // δ
  { fingerprint: "a67d52cffd407621", codePoint: 0x03b3, source: "AdvPS4721B4 g" }, // γ
  { fingerprint: "35f5a13370e66504", codePoint: 0x03b7, source: "AdvPS4721B4 h (JATS)" }, // η
  { fingerprint: "47055463f825aa3d", codePoint: 0x03bb, source: "AdvPS4721B4 l (JATS)" }, // λ
  { fingerprint: "0f3908a33f95f942", codePoint: 0x03bc, source: "AdvPS4721B4 m (JATS)" }, // μ
  { fingerprint: "8f7b8585ed1161d6", codePoint: 0x03bd, source: "AdvPS4721B4 n (JATS)" }, // ν
  { fingerprint: "9ae463ed527017e4", codePoint: 0x03b8, source: "AdvPS4721B4 q (JATS)" }, // θ
  { fingerprint: "a8f6b517c08a64d0", codePoint: 0x03c3, source: "AdvPS4721B4 s (JATS)" }, // σ
  { fingerprint: "bec6c293e7609a00", codePoint: 0x03c9, source: "AdvPS4721B4 u (JATS)" }, // ω
  { fingerprint: "87284810bbec3419", codePoint: 0x03b6, source: "AdvPS4721B4 z (JATS)" }, // ζ
  { fingerprint: "2a094832fae49ca2", codePoint: 0x2264, source: "AdvPS4731B1 %" }, // ≤
  { fingerprint: "a0dc62c9fe3d91ad", codePoint: 0x2265, source: "AdvPS4731B1 R" }, // ≥
  { fingerprint: "c700b0d76ad0e0eb", codePoint: 0x2605, source: "AdvPS480274 +" }, // ★
  { fingerprint: "c5e52ae790aa397d", codePoint: 0x25cb, source: "AdvPS480274 B" }, // ○
  { fingerprint: "13286902a86a453c", codePoint: 0x25cf, source: "AdvPS480274 C (JATS)" }, // ●
  { fingerprint: "bbb264a94bc0488b", codePoint: 0x03b2, source: "AdvPS4BD310 b" }, // β
  { fingerprint: "51ffb09b4ac27730", codePoint: 0x03b3, source: "AdvPS4BD310 g" }, // γ
  { fingerprint: "dc8a2b9a6a1c3008", codePoint: 0x003d, source: "AdvPS4C9543 = (JATS)" }, // =
  { fingerprint: "81c19962fc916e18", codePoint: 0x223c, source: "AdvPS4C9543 ≏ (JATS)" }, // ∼
  { fingerprint: "ed847fb98d40f50e", codePoint: 0x2212, source: "AdvPS586B 2" }, // −
  { fingerprint: "08e2621bde18d12f", codePoint: 0x00d7, source: "AdvPS586B 3" }, // ×
  { fingerprint: "0f06f09f4304df44", codePoint: 0x00b1, source: "AdvPS586B 6" }, // ±
  { fingerprint: "657a8793a0209ebd", codePoint: 0x00b0, source: "AdvPS586B 8" }, // °
  { fingerprint: "f82261b9c559fc7d", codePoint: 0x223c, source: "AdvPS586B ;" }, // ∼
  { fingerprint: "8dd9b8966a1f83da", codePoint: 0x00a9, source: "AdvPS586D q" }, // ©
  { fingerprint: "dbb316f4a6fae100", codePoint: 0x2264, source: "AdvPS7DA6 #" }, // ≤
  { fingerprint: "eaa514f68235f3f2", codePoint: 0x2265, source: "AdvPS7DA6 $" }, // ≥
  { fingerprint: "4b7f33e88f380f33", codePoint: 0x003c, source: "AdvPS7DA6 ," }, // <
  { fingerprint: "f693711e5cd6b90d", codePoint: 0x003e, source: "AdvPS7DA6 ." }, // >
  { fingerprint: "a4f0542db9f6cf9c", codePoint: 0x2032, source: "AdvPS7DA6 9" }, // ′
  { fingerprint: "16e44a9224908717", codePoint: 0x0398, source: "AdvPS7DA6 Q (JATS)" }, // Θ
  { fingerprint: "1669718a77e3aa59", codePoint: 0x03b2, source: "AdvPS7DA6 b" }, // β
  { fingerprint: "986a3e795b6e941b", codePoint: 0x03b4, source: "AdvPS7DA6 d" }, // δ
  { fingerprint: "6babdb45fbd7e58a", codePoint: 0x03c0, source: "AdvPS7DA6 p (JATS)" }, // π
  { fingerprint: "354676589776d2fe", codePoint: 0x002a, source: "AdvPS7DC6 p (JATS)" }, // *
  { fingerprint: "6fe486e6a9c3f819", codePoint: 0x2212, source: "AdvPS7DED 2 (JATS)" }, // −
  { fingerprint: "95fead5ffb2bdaba", codePoint: 0x003d, source: "AdvPS7DED 5 (JATS)" }, // =
  { fingerprint: "2a445f9c2204392c", codePoint: 0x00b1, source: "AdvPS7DED 6 (JATS)" }, // ±
  { fingerprint: "ed7837021fd9d57b", codePoint: 0x03b1, source: "AdvPS7DED a (JATS)" }, // α
  { fingerprint: "6c58397a8044aa58", codePoint: 0x03b3, source: "AdvPS7DED g (JATS)" }, // γ
  { fingerprint: "861edbd9937b8e2c", codePoint: 0x03ba, source: "AdvPS7DED k (JATS)" }, // κ
  { fingerprint: "5953ea99c0ce17a8", codePoint: 0x2018, source: "AdvPSMP1 U+FFFD (JATS)" }, // ‘
  { fingerprint: "83ff93443ba73cda", codePoint: 0x03d5, source: "AdvPSMP10 / (JATS)" }, // ϕ
  { fingerprint: "7a7886f6de90bcba", codePoint: 0x0394, source: "AdvPSMP10 D (JATS)" }, // Δ
  { fingerprint: "0e2fd0e3ee117ba7", codePoint: 0x03b1, source: "AdvPSMP10 a (JATS)" }, // α
  { fingerprint: "26b4b53eb9ec9117", codePoint: 0x03b2, source: "AdvPSMP10 b" }, // β
  { fingerprint: "c61296bf991f500e", codePoint: 0x03b3, source: "AdvPSMP10 c" }, // γ
  { fingerprint: "acbc451b022c0598", codePoint: 0x03b4, source: "AdvPSMP10 d (JATS)" }, // δ
  { fingerprint: "1ef11286a41c336d", codePoint: 0x03b8, source: "AdvPSMP10 h" }, // θ
  { fingerprint: "89d42cec49568fb1", codePoint: 0x03ba, source: "AdvPSMP10 j (JATS)" }, // κ
  { fingerprint: "6ca77584187dd8b6", codePoint: 0x03bb, source: "AdvPSMP10 k" }, // λ
  { fingerprint: "ef6bd2466cf20648", codePoint: 0x03bc, source: "AdvPSMP10 l" }, // μ
  { fingerprint: "60e4fab08b2c3755", codePoint: 0x03bd, source: "AdvPSMP10 m (JATS)" }, // ν
  { fingerprint: "7e81d0de04b74ce3", codePoint: 0x03c0, source: "AdvPSMP10 p (JATS)" }, // π
  { fingerprint: "f95d82d9467a3872", codePoint: 0x03c1, source: "AdvPSMP10 q (JATS)" }, // ρ
  { fingerprint: "a16cce00c6a6621f", codePoint: 0x03c3, source: "AdvPSMP10 r (JATS)" }, // σ
  { fingerprint: "f7a68b859772a3cf", codePoint: 0x03c4, source: "AdvPSMP10 s (JATS)" }, // τ
  { fingerprint: "8e8285988fb17025", codePoint: 0x03c7, source: "AdvPSMP10 v" }, // χ
  { fingerprint: "ea2e79daa4b46f57", codePoint: 0x03b2, source: "AdvPSMP11 b (JATS)" }, // β
  { fingerprint: "fc99d4e571069e38", codePoint: 0x03b3, source: "AdvPSMP12 c (JATS)" }, // γ
  { fingerprint: "9fcba03f480ad576", codePoint: 0x0394, source: "AdvPSMP13 D" }, // Δ
  { fingerprint: "fb302bcf2759829f", codePoint: 0x03a9, source: "AdvPSMP13 X (JATS)" }, // Ω
  { fingerprint: "70cac2947aa7ccd7", codePoint: 0x03b1, source: "AdvPSMP13 a (JATS)" }, // α
  { fingerprint: "340570eac21109f7", codePoint: 0x03b2, source: "AdvPSMP13 b" }, // β
  { fingerprint: "9ec64de7e1a5330d", codePoint: 0x03b3, source: "AdvPSMP13 c" }, // γ
  { fingerprint: "3bb0f7f8c638f25c", codePoint: 0x03b4, source: "AdvPSMP13 d (JATS)" }, // δ
  { fingerprint: "18c2c25318c5373c", codePoint: 0x03b5, source: "AdvPSMP13 e (JATS)" }, // ε
  { fingerprint: "5f276ab5cc62aa8d", codePoint: 0x03b8, source: "AdvPSMP13 h (JATS)" }, // θ
  { fingerprint: "d88568e8e7b4e0ec", codePoint: 0x03ba, source: "AdvPSMP13 j" }, // κ
  { fingerprint: "c33791606631c3bf", codePoint: 0x03bb, source: "AdvPSMP13 k (JATS)" }, // λ
  { fingerprint: "8f00488c1cba6047", codePoint: 0x03bc, source: "AdvPSMP13 l" }, // μ
  { fingerprint: "e6c1dffef215a653", codePoint: 0x03c0, source: "AdvPSMP13 p" }, // π
  { fingerprint: "4c7e77fd9eafe7d1", codePoint: 0x03c1, source: "AdvPSMP13 q (JATS)" }, // ρ
  { fingerprint: "1a0e277624d8dc94", codePoint: 0x03c6, source: "AdvPSMP13 u (JATS)" }, // φ
  { fingerprint: "5f834e9eab58cd8b", codePoint: 0x03c7, source: "AdvPSMP13 v (JATS)" }, // χ
  { fingerprint: "9277e661a797564a", codePoint: 0x03c9, source: "AdvPSMP13 x (JATS)" }, // ω
  { fingerprint: "c87da1eced521d7c", codePoint: 0x25cf, source: "AdvPSMPi6 d" }, // ●
  { fingerprint: "f9156953f436c76d", codePoint: 0x25a1, source: "AdvPSMPi6 h (JATS)" }, // □
  { fingerprint: "4541443d5e0a78a1", codePoint: 0x2212, source: "AdvPSSPS-AS ) (JATS)" }, // −
  { fingerprint: "e20b035b8a9f5176", codePoint: 0x00a9, source: "AdvPSSym U+FFFD" }, // ©
  { fingerprint: "4570e271ea969e44", codePoint: 0x00ae, source: "AdvPSSym U+FFFD" }, // ®
  { fingerprint: "4a8b07f313f0564a", codePoint: 0x00ae, source: "AdvPSSym U+FFFD" }, // ®
  { fingerprint: "acb1fc513b5b78ce", codePoint: 0x00b0, source: "AdvPSSym U+FFFD" }, // °
  { fingerprint: "05955367e7544969", codePoint: 0x2122, source: "AdvPSSym U+FFFD" }, // ™
  { fingerprint: "fdddb9de7ee97d69", codePoint: 0x2122, source: "AdvPSSym U+FFFD" }, // ™
  { fingerprint: "a9e133193713a7bc", codePoint: 0x2032, source: "AdvPSSym ¢" }, // ′
  { fingerprint: "a5e062baa47cd3fe", codePoint: 0x00a9, source: "AdvPSSym ª" }, // ©
  { fingerprint: "ef57da273d293913", codePoint: 0x00d7, source: "AdvPSSym ·" }, // ×
  { fingerprint: "3fe46f993ffc849b", codePoint: 0x00b1, source: "AdvPSSym –" }, // ±
  { fingerprint: "487cf807f7d8c8a2", codePoint: 0x25a0, source: "AdvPSUnvNCp n" }, // ■
  { fingerprint: "7bf713bfda63820d", codePoint: 0x03bc, source: "AdvPS_GRTU m" }, // μ
  { fingerprint: "107109ff8bc7b2d2", codePoint: 0x2248, source: "AdvPi1 & (JATS)" }, // ≈
  { fingerprint: "1da9a446d5305bee", codePoint: 0x223c, source: "AdvPi1 *" }, // ∼
  { fingerprint: "2c03ba121ac40d85", codePoint: 0x00b1, source: "AdvPi1 +" }, // ±
  { fingerprint: "f6a909534b90790c", codePoint: 0x2022, source: "AdvPi1 ." }, // •
  { fingerprint: "62ede6d3187bd13c", codePoint: 0x003e, source: "AdvPi1 4" }, // >
  { fingerprint: "f6bdc4a6fa10573b", codePoint: 0x003c, source: "AdvPi1 5 (JATS)" }, // <
  { fingerprint: "be0d886ab26da696", codePoint: 0x00d7, source: "AdvPi1 6 (JATS)" }, // ×
  { fingerprint: "7206aac6d79bca05", codePoint: 0x00b0, source: "AdvPi1 8" }, // °
  { fingerprint: "5a6e720155ce918b", codePoint: 0x0394, source: "AdvPi1 D" }, // Δ
  { fingerprint: "201d0f55bedf12ae", codePoint: 0x03b1, source: "AdvPi1 a (JATS)" }, // α
  { fingerprint: "f1fb451c57c1f8ef", codePoint: 0x03b2, source: "AdvPi1 b" }, // β
  { fingerprint: "f11d1b1455bb3606", codePoint: 0x03b4, source: "AdvPi1 d" }, // δ
  { fingerprint: "208e30c3f6536514", codePoint: 0x03b5, source: "AdvPi1 e (JATS)" }, // ε
  { fingerprint: "b0d1d78a93b2e68e", codePoint: 0x03b3, source: "AdvPi1 g" }, // γ
  { fingerprint: "505b1183d322c331", codePoint: 0x03c6, source: "AdvPi1 j (JATS)" }, // φ
  { fingerprint: "db9504a056c7fe2c", codePoint: 0x03ba, source: "AdvPi1 k" }, // κ
  { fingerprint: "e010cb9b030ef61d", codePoint: 0x03bc, source: "AdvPi1 m" }, // μ
  { fingerprint: "4a565b5d6d51411c", codePoint: 0x03c0, source: "AdvPi1 p" }, // π
  { fingerprint: "6a0c5c6c98f3f276", codePoint: 0x2202, source: "AdvPi1 q (JATS)" }, // ∂
  { fingerprint: "fdc295cd5236ad07", codePoint: 0x2020, source: "AdvPi1 {" }, // †
  { fingerprint: "6bc67689e00226e3", codePoint: 0x2030, source: "AdvPi2 % (JATS)" }, // ‰
  { fingerprint: "387993a26880d9d9", codePoint: 0x2191, source: "AdvPi2 : (JATS)" }, // ↑
  { fingerprint: "a47073e106ad7122", codePoint: 0x2193, source: "AdvPi2 ; (JATS)" }, // ↓
  { fingerprint: "d74a219f5bd9e9e7", codePoint: 0x2192, source: "AdvPi2 ? (JATS)" }, // →
  { fingerprint: "66dffc8b3d936cf6", codePoint: 0x03b1, source: "AdvPi2 a (JATS)" }, // α
  { fingerprint: "703e96dbd12495a2", codePoint: 0x03b2, source: "AdvPi2 b (JATS)" }, // β
  { fingerprint: "5419b297fc9ec76b", codePoint: 0x03bc, source: "AdvPi2 m (JATS)" }, // μ
  { fingerprint: "ad854d640ac35b2b", codePoint: 0x03c7, source: "AdvPi2 w (JATS)" }, // χ
  { fingerprint: "cda20abeeaf97a4e", codePoint: 0x00a9, source: "AdvPi3 #" }, // ©
  { fingerprint: "5c43804c506536d5", codePoint: 0x25a0, source: "AdvPi3 &" }, // ■
  { fingerprint: "4a0288488d3ab1d3", codePoint: 0x25cf, source: "AdvPi3 *" }, // ●
  { fingerprint: "cfdda1edf44972ec", codePoint: 0x00ae, source: "AdvPi3 1" }, // ®
  { fingerprint: "ac3d9017f471d6bf", codePoint: 0x00a9, source: "AdvSCAS U+FFFD" }, // ©
  { fingerprint: "c4dec00393e83090", codePoint: 0x00a9, source: "AdvT001 U+FFFD" }, // ©
  { fingerprint: "d768290b71b524a2", codePoint: 0x00ae, source: "AdvT001 U+FFFD" }, // ®
  { fingerprint: "2539dfa94a043712", codePoint: 0x2212, source: "AdvT030 ” (JATS)" }, // −
  { fingerprint: "80d445b8e349681d", codePoint: 0x00a9, source: "AdvT042 U+FFFD" }, // ©
  { fingerprint: "43c30f7f72329f97", codePoint: 0x00a9, source: "AdvTA42 &" }, // ©
  { fingerprint: "fa47c8d3c6e2be0c", codePoint: 0x00ae, source: "AdvTT32a07b98 R" }, // ®
  { fingerprint: "0abefc1f7112ef01", codePoint: 0x03b1, source: "AdvTT3f84ef53 a (JATS)" }, // α
  { fingerprint: "7c4da601041bcedf", codePoint: 0x03b2, source: "AdvTT3f84ef53 b (JATS)" }, // β
  { fingerprint: "e65b9fc664185863", codePoint: 0x0028, source: "AdvTT779969bf+01 Ĳ (JATS)" }, // (
  { fingerprint: "5d134d6cd2b0b2bf", codePoint: 0x03b1, source: "AdvTTab7e17fd a (JATS)" }, // α
  { fingerprint: "23c8642589141ec4", codePoint: 0x03b2, source: "AdvTTab7e17fd b (JATS)" }, // β
  { fingerprint: "72ed2d9857224ba8", codePoint: 0x03b4, source: "AdvTTab7e17fd d (JATS)" }, // δ
  { fingerprint: "12eb99ac6f5316c1", codePoint: 0x03ba, source: "AdvTTab7e17fd k (JATS)" }, // κ
  { fingerprint: "2c58d685bd0e9f53", codePoint: 0x0394, source: "AdvTTcd7bcd39 D" }, // Δ
  { fingerprint: "89bcca32e8e91a7a", codePoint: 0x03a6, source: "AdvTTcd7bcd39 F (JATS)" }, // Φ
  { fingerprint: "81680a66c9e5c1c3", codePoint: 0x03a8, source: "AdvTTcd7bcd39 Y (JATS)" }, // Ψ
  { fingerprint: "8f5832266c2b4f40", codePoint: 0x03b1, source: "AdvTTcd7bcd39 a (JATS)" }, // α
  { fingerprint: "71dbe7f01228c37f", codePoint: 0x03b2, source: "AdvTTcd7bcd39 b" }, // β
  { fingerprint: "b4740c7c59fc453e", codePoint: 0x03b4, source: "AdvTTcd7bcd39 d (JATS)" }, // δ
  { fingerprint: "9b20cb10e0321574", codePoint: 0x03b3, source: "AdvTTcd7bcd39 g" }, // γ
  { fingerprint: "566ace7de629fcac", codePoint: 0x03b7, source: "AdvTTcd7bcd39 h (JATS)" }, // η
  { fingerprint: "ad980b7bc6f077ea", codePoint: 0x03bb, source: "AdvTTcd7bcd39 l (JATS)" }, // λ
  { fingerprint: "3bb933ce78cda1b5", codePoint: 0x03bc, source: "AdvTTcd7bcd39 m" }, // μ
  { fingerprint: "20650d27d9d4f11b", codePoint: 0x03b8, source: "AdvTTcd7bcd39 q (JATS)" }, // θ
  { fingerprint: "c7640cf5eb05d9c9", codePoint: 0x03c1, source: "AdvTTcd7bcd39 r (JATS)" }, // ρ
  { fingerprint: "fb15f79f11302611", codePoint: 0x03c3, source: "AdvTTcd7bcd39 s (JATS)" }, // σ
  { fingerprint: "a7a1eab3c6c03a7b", codePoint: 0x03c8, source: "AdvTTcd7bcd39 y (JATS)" }, // ψ
  { fingerprint: "6f765b99eeda618c", codePoint: 0x002e, source: "AdvTTd0b5fdba.I : (JATS)" }, // .
  { fingerprint: "14df80ddcc59fd61", codePoint: 0x002c, source: "AdvTTd0b5fdba.I ; (JATS)" }, // ,
  { fingerprint: "65b62e36ece30942", codePoint: 0x0031, source: "AdvTimes-b U+FFFD" }, // 1
  { fingerprint: "9752345934f1c748", codePoint: 0x0032, source: "AdvTimes-b U+FFFD" }, // 2
  { fingerprint: "a5f4eedfd8f36e6c", codePoint: 0x0034, source: "AdvTimes-b U+FFFD" }, // 4
  { fingerprint: "60b092dd4023c05c", codePoint: 0x0035, source: "AdvTimes-b U+FFFD" }, // 5
  { fingerprint: "204c7b0d91823bf3", codePoint: 0x004f, source: "AdvTimes-bi U+FFFD" }, // O
  { fingerprint: "9155880350ca7ea9", codePoint: 0x2192, source: "AdvZAPFD U+FFFD" }, // →
  { fingerprint: "f8dae4099400befc", text: "ff", source: "Aptos U+FFFD" }, // ff
  { fingerprint: "59e5caf73b7ead48", codePoint: 0x0025, source: "ArialMT U+FFFD" }, // %
  { fingerprint: "7fd0102aa18d1f80", codePoint: 0x002b, source: "ArialMT U+FFFD" }, // +
  { fingerprint: "902893a393675d6c", codePoint: 0x0047, source: "ArialMT U+FFFD" }, // G
  { fingerprint: "73fa93b995125fed", codePoint: 0x0055, source: "ArialMT U+FFFD" }, // U
  { fingerprint: "bae2d610755cd4e8", codePoint: 0x0141, source: "ArialMT ł" }, // Ł
  { fingerprint: "f9a9331c805f75e2", codePoint: 0x0055, source: "ArialUnicodeMS ." }, // U
  { fingerprint: "dfc72d1922575de5", codePoint: 0x2026, source: "ArialUnicodeMS <" }, // …
  { fingerprint: "6a30a5b89c6aa3de", codePoint: 0xff0c, source: "B11+HGBX_CNKI U+FFFD" }, // ，
  { fingerprint: "395b28dfc5e67b75", codePoint: 0x03b1, source: "B11+cajcd fnta7 A" }, // α
  { fingerprint: "cce5034c28e41e7e", codePoint: 0x03b2, source: "B11+cajcd fnta7 B" }, // β
  { fingerprint: "bf327a0c47429548", codePoint: 0x307f, source: "B15+cajcd fnta4 _" }, // み
  { fingerprint: "f67ee0676dbc6d18", codePoint: 0xff0c, source: "B4+HGBZ_CNKI U+FFFD" }, // ，
  { fingerprint: "5d798ce4e3920c53", codePoint: 0x00b7, source: "B7+cajcd fnta1 #" }, // ·
  { fingerprint: "9d8e47251164cf0a", codePoint: 0x300a, source: "B7+cajcd fnta1 5" }, // 《
  { fingerprint: "abd1c7b43dc06c33", codePoint: 0x300b, source: "B7+cajcd fnta1 6" }, // 》
  { fingerprint: "580030a0a4a2d60b", codePoint: 0x00b1, source: "B7+cajcd fnta1 ?" }, // ±
  { fingerprint: "2bbdb5d85ed38952", codePoint: 0xff0c, source: "B8+HGHX_CNKI U+FFFD" }, // ，
  { fingerprint: "a2f04c71eef778b1", text: "fi", source: "BookAntiqua U+F001 (JATS)" }, // fi
  { fingerprint: "ae264c960e1139d2", codePoint: 0x03b3, source: "CGGreekTimesUp c (JATS)" }, // γ
  { fingerprint: "7470c33a191f5002", text: "ft", source: "Calibri U+FFFD" }, // ft
  { fingerprint: "4eb0d0bf49d2a052", text: "ti", source: "Calibri U+FFFD" }, // ti
  { fingerprint: "6d7810dd8622978e", text: "ti", source: "Calibri U+FFFD" }, // ti
  { fingerprint: "ebde482ea997e12a", text: "ti", source: "Calibri-Bold U+FFFD" }, // ti
  { fingerprint: "13c9b732ef236212", text: "ft", source: "Calibri-BoldItalic U+FFFD" }, // ft
  { fingerprint: "768e6b9edfc9366e", text: "ti", source: "Calibri-BoldItalic U+FFFD" }, // ti
  { fingerprint: "4f64236e5fbedfab", text: "ti", source: "Calibri-Italic U+FFFD" }, // ti
  { fingerprint: "5a321b4b32af1a82", codePoint: 0x0044, source: "Cambria U+FFFD" }, // D
  { fingerprint: "58eaea1131d1a8d4", codePoint: 0x0047, source: "Cambria U+FFFD" }, // G
  { fingerprint: "bf480bb24c868b38", codePoint: 0x0066, source: "Cambria U+FFFD" }, // f
  { fingerprint: "6aa508f69d178acd", codePoint: 0x006e, source: "Cambria U+FFFD" }, // n
  { fingerprint: "df787408ed19a623", codePoint: 0x0031, source: "CambriaMath !" }, // 1
  { fingerprint: "010058a886cc4bd3", codePoint: 0x0032, source: "CambriaMath !" }, // 2
  { fingerprint: "0277c2acfdd5a128", codePoint: 0x0064, source: "CambriaMath !" }, // d
  { fingerprint: "198ae8b40a8dc615", codePoint: 0x006b, source: "CambriaMath !" }, // k
  { fingerprint: "7eecc5645a46738c", codePoint: 0x006d, source: "CambriaMath !" }, // m
  { fingerprint: "ac3f14ead4bfea64", codePoint: 0x0070, source: "CambriaMath !" }, // p
  { fingerprint: "cd2e63dec41a9a5d", codePoint: 0x0070, source: "CambriaMath !" }, // p
  { fingerprint: "70d02eb28a3a6ad4", codePoint: 0x0078, source: "CambriaMath !" }, // x
  { fingerprint: "fca698415b9ae444", codePoint: 0x2212, source: "CambriaMath !" }, // −
  { fingerprint: "6871b3e18fd7b707", codePoint: 0x0063, source: "CambriaMath #" }, // c
  { fingerprint: "75b089e1fd0066ff", codePoint: 0x006f, source: "CambriaMath $" }, // o
  { fingerprint: "bcbbc700e31d4a84", codePoint: 0x0054, source: "CambriaMath %" }, // T
  { fingerprint: "23e1635d0299aa08", codePoint: 0x0061, source: "CambriaMath %" }, // a
  { fingerprint: "934579b71df34bbb", codePoint: 0x2212, source: "CambriaMath %" }, // −
  { fingerprint: "31f50d5c9a6fb8c4", codePoint: 0x0043, source: "CambriaMath &" }, // C
  { fingerprint: "85afb61b94369d6c", codePoint: 0x0053, source: "CambriaMath '" }, // S
  { fingerprint: "eac218ac41c0ad8f", codePoint: 0x0073, source: "CambriaMath )" }, // s
  { fingerprint: "e95e3a4e683b7d12", codePoint: 0x0047, source: "CambriaMath *" }, // G
  { fingerprint: "3122f925c9efda88", codePoint: 0x0074, source: "CambriaMath ," }, // t
  { fingerprint: "35a9f27c349aba2a", codePoint: 0x0068, source: "CambriaMath -" }, // h
  { fingerprint: "7b1dedc2b35a244f", codePoint: 0x2211, source: "CambriaMath 0" }, // ∑
  { fingerprint: "0805f1735f1e6d71", codePoint: 0x0028, source: "CambriaMath 2" }, // (
  { fingerprint: "edb49ba0cebca480", codePoint: 0x003d, source: "CambriaMath 2" }, // =
  { fingerprint: "4d88fb396d7cd51c", codePoint: 0x0030, source: "CambriaMath 3" }, // 0
  { fingerprint: "2548546d2aa22e61", codePoint: 0x004d, source: "CambriaMath 3" }, // M
  { fingerprint: "56b47051f2392d67", codePoint: 0x0076, source: "CambriaMath 4" }, // v
  { fingerprint: "b2d220971b2682ef", codePoint: 0x0029, source: "CambriaMath 5" }, // )
  { fingerprint: "d70f9d7dc09a37b1", codePoint: 0x0062, source: "CambriaMath 7" }, // b
  { fingerprint: "16a17fe5fb2cd6f7", codePoint: 0x006a, source: "CambriaMath 7" }, // j
  { fingerprint: "c0d364eca786fbb2", codePoint: 0x004e, source: "CambriaMath :" }, // N
  { fingerprint: "542daf7be762a4f4", codePoint: 0x0048, source: "CambriaMath <" }, // H
  { fingerprint: "6cbeb1a5f336a535", codePoint: 0x221a, source: "CambriaMath =" }, // √
  { fingerprint: "8a30813f103e5b42", codePoint: 0x0041, source: "CambriaMath >" }, // A
  { fingerprint: "a0b19b6962a48db5", codePoint: 0x004c, source: "CambriaMath >" }, // L
  { fingerprint: "025096a120bf61d4", codePoint: 0x0034, source: "CambriaMath U+FFFD" }, // 4
  { fingerprint: "3409e959f51e2484", codePoint: 0x0041, source: "CambriaMath U+FFFD" }, // A
  { fingerprint: "df81c78d2c54b7a8", codePoint: 0x0041, source: "CambriaMath U+FFFD" }, // A
  { fingerprint: "fe0ddf731ea524b0", codePoint: 0x0041, source: "CambriaMath U+FFFD" }, // A
  { fingerprint: "37b2faaaa8c36bdf", codePoint: 0x0042, source: "CambriaMath U+FFFD" }, // B
  { fingerprint: "56662050ac672437", codePoint: 0x0044, source: "CambriaMath U+FFFD" }, // D
  { fingerprint: "8a782fd33efd06b5", codePoint: 0x0044, source: "CambriaMath U+FFFD" }, // D
  { fingerprint: "f6cec807228598bc", codePoint: 0x0044, source: "CambriaMath U+FFFD" }, // D
  { fingerprint: "52a4de6c7386b543", codePoint: 0x0048, source: "CambriaMath U+FFFD" }, // H
  { fingerprint: "e75f95479179424a", codePoint: 0x0048, source: "CambriaMath U+FFFD" }, // H
  { fingerprint: "f96874e1bfbdbb2c", codePoint: 0x0049, source: "CambriaMath U+FFFD" }, // I
  { fingerprint: "105427e9faa37b91", codePoint: 0x004b, source: "CambriaMath U+FFFD" }, // K
  { fingerprint: "3d2bf3bb85456069", codePoint: 0x004b, source: "CambriaMath U+FFFD" }, // K
  { fingerprint: "7f61b5d07b1c0ba1", codePoint: 0x004b, source: "CambriaMath U+FFFD" }, // K
  { fingerprint: "7ff8a7837511a1ea", codePoint: 0x004b, source: "CambriaMath U+FFFD" }, // K
  { fingerprint: "936da374bdf4b66c", codePoint: 0x004b, source: "CambriaMath U+FFFD" }, // K
  { fingerprint: "2a80feb8fc90223a", codePoint: 0x004c, source: "CambriaMath U+FFFD" }, // L
  { fingerprint: "63aae956eb3b1161", codePoint: 0x004d, source: "CambriaMath U+FFFD" }, // M
  { fingerprint: "a9383d44833dd806", codePoint: 0x004d, source: "CambriaMath U+FFFD" }, // M
  { fingerprint: "c0237941ef9c950e", codePoint: 0x004d, source: "CambriaMath U+FFFD" }, // M
  { fingerprint: "8fcdb89941bff622", codePoint: 0x004e, source: "CambriaMath U+FFFD" }, // N
  { fingerprint: "22ca7e59d8043e31", codePoint: 0x004f, source: "CambriaMath U+FFFD" }, // O
  { fingerprint: "23e4da93e7572f8e", codePoint: 0x0050, source: "CambriaMath U+FFFD" }, // P
  { fingerprint: "3b98130d8949d348", codePoint: 0x0051, source: "CambriaMath U+FFFD" }, // Q
  { fingerprint: "a7196f4e5f9b6ede", codePoint: 0x0051, source: "CambriaMath U+FFFD" }, // Q
  { fingerprint: "bae386d43ea719a7", codePoint: 0x0051, source: "CambriaMath U+FFFD" }, // Q
  { fingerprint: "df07fbe12985f44d", codePoint: 0x0051, source: "CambriaMath U+FFFD" }, // Q
  { fingerprint: "60ae5061bcf547a5", codePoint: 0x0052, source: "CambriaMath U+FFFD" }, // R
  { fingerprint: "bd19d9d0cd220b04", codePoint: 0x0052, source: "CambriaMath U+FFFD" }, // R
  { fingerprint: "78cf576e3a7363ae", codePoint: 0x0053, source: "CambriaMath U+FFFD" }, // S
  { fingerprint: "725be42da01903f3", codePoint: 0x0054, source: "CambriaMath U+FFFD" }, // T
  { fingerprint: "d0af82bce0c599f0", codePoint: 0x0054, source: "CambriaMath U+FFFD" }, // T
  { fingerprint: "36ae6ee1041c0929", codePoint: 0x0055, source: "CambriaMath U+FFFD" }, // U
  { fingerprint: "5f4b1873977cecaf", codePoint: 0x0057, source: "CambriaMath U+FFFD" }, // W
  { fingerprint: "6ed5fbc6d1d67240", codePoint: 0x0057, source: "CambriaMath U+FFFD" }, // W
  { fingerprint: "10c9cdf6572d9c9f", codePoint: 0x0058, source: "CambriaMath U+FFFD" }, // X
  { fingerprint: "bfdd5ddce3b69c5b", codePoint: 0x0058, source: "CambriaMath U+FFFD" }, // X
  { fingerprint: "81b8523a83c2d01d", codePoint: 0x0059, source: "CambriaMath U+FFFD" }, // Y
  { fingerprint: "348c29078d61095d", codePoint: 0x005a, source: "CambriaMath U+FFFD" }, // Z
  { fingerprint: "d411652a77efe85e", codePoint: 0x005a, source: "CambriaMath U+FFFD" }, // Z
  { fingerprint: "c04810a26e89394d", codePoint: 0x005b, source: "CambriaMath U+FFFD" }, // [
  { fingerprint: "bfa7d93eabe7c32a", codePoint: 0x005d, source: "CambriaMath U+FFFD" }, // ]
  { fingerprint: "58b9ebd3c42a55ec", codePoint: 0x0061, source: "CambriaMath U+FFFD" }, // a
  { fingerprint: "c2deee1ccc89e052", codePoint: 0x0061, source: "CambriaMath U+FFFD" }, // a
  { fingerprint: "0c1483091febede4", codePoint: 0x0062, source: "CambriaMath U+FFFD" }, // b
  { fingerprint: "0f6d41c2d789d8b9", codePoint: 0x0062, source: "CambriaMath U+FFFD" }, // b
  { fingerprint: "87e59c6ccef27f5e", codePoint: 0x0063, source: "CambriaMath U+FFFD" }, // c
  { fingerprint: "6440419f38ec074c", codePoint: 0x0064, source: "CambriaMath U+FFFD" }, // d
  { fingerprint: "6a0f73c7204afa01", codePoint: 0x0064, source: "CambriaMath U+FFFD" }, // d
  { fingerprint: "b02b7015dbc5cbc1", codePoint: 0x0064, source: "CambriaMath U+FFFD" }, // d
  { fingerprint: "335572028d543288", codePoint: 0x0065, source: "CambriaMath U+FFFD" }, // e
  { fingerprint: "7cf056836d9439bd", codePoint: 0x0065, source: "CambriaMath U+FFFD" }, // e
  { fingerprint: "91d06a43a6f3bb00", codePoint: 0x0065, source: "CambriaMath U+FFFD" }, // e
  { fingerprint: "c71a882c9905b62d", codePoint: 0x0065, source: "CambriaMath U+FFFD" }, // e
  { fingerprint: "a07d2450bbe51d3f", codePoint: 0x0066, source: "CambriaMath U+FFFD" }, // f
  { fingerprint: "342edb579807dc9f", codePoint: 0x0067, source: "CambriaMath U+FFFD" }, // g
  { fingerprint: "af76c8b80b1d01c1", codePoint: 0x0067, source: "CambriaMath U+FFFD" }, // g
  { fingerprint: "e6bf1a0e8c4911f4", codePoint: 0x0067, source: "CambriaMath U+FFFD" }, // g
  { fingerprint: "36ee04b9d6553835", codePoint: 0x0068, source: "CambriaMath U+FFFD" }, // h
  { fingerprint: "52375c7a1f1aeab6", codePoint: 0x0069, source: "CambriaMath U+FFFD" }, // i
  { fingerprint: "73e1eeaa754e54c2", codePoint: 0x0069, source: "CambriaMath U+FFFD" }, // i
  { fingerprint: "6cde8842576a0306", codePoint: 0x006a, source: "CambriaMath U+FFFD" }, // j
  { fingerprint: "695b3da888686ef9", codePoint: 0x006b, source: "CambriaMath U+FFFD" }, // k
  { fingerprint: "7a3221e196767495", codePoint: 0x006b, source: "CambriaMath U+FFFD" }, // k
  { fingerprint: "e111324582ab4edf", codePoint: 0x006b, source: "CambriaMath U+FFFD" }, // k
  { fingerprint: "5d272ab7e8975662", codePoint: 0x006c, source: "CambriaMath U+FFFD" }, // l
  { fingerprint: "c66c7986c94d0caf", codePoint: 0x006c, source: "CambriaMath U+FFFD" }, // l
  { fingerprint: "5a0d728b1b0f51ed", codePoint: 0x006d, source: "CambriaMath U+FFFD" }, // m
  { fingerprint: "e4540213ab0080bc", codePoint: 0x006d, source: "CambriaMath U+FFFD" }, // m
  { fingerprint: "d3a8c520e87cf27a", codePoint: 0x006e, source: "CambriaMath U+FFFD" }, // n
  { fingerprint: "1b66d47391818a67", codePoint: 0x006f, source: "CambriaMath U+FFFD" }, // o
  { fingerprint: "5875f3642a9f8bd2", codePoint: 0x006f, source: "CambriaMath U+FFFD" }, // o
  { fingerprint: "55f0cbee5cb7a710", codePoint: 0x0070, source: "CambriaMath U+FFFD" }, // p
  { fingerprint: "0b171d2bdf09c03b", codePoint: 0x0071, source: "CambriaMath U+FFFD" }, // q
  { fingerprint: "4427c01a2fa25dcf", codePoint: 0x0072, source: "CambriaMath U+FFFD" }, // r
  { fingerprint: "82a0cb7a13abff9b", codePoint: 0x0072, source: "CambriaMath U+FFFD" }, // r
  { fingerprint: "07bb0f22811dc8e0", codePoint: 0x0073, source: "CambriaMath U+FFFD" }, // s
  { fingerprint: "b7f396e89dc0b25e", codePoint: 0x0074, source: "CambriaMath U+FFFD" }, // t
  { fingerprint: "27b67cdcadeef531", codePoint: 0x0076, source: "CambriaMath U+FFFD" }, // v
  { fingerprint: "b638046cc4e5f550", codePoint: 0x0076, source: "CambriaMath U+FFFD" }, // v
  { fingerprint: "419653ed6d00cbfc", codePoint: 0x0078, source: "CambriaMath U+FFFD" }, // x
  { fingerprint: "800eecf508777c3c", codePoint: 0x0078, source: "CambriaMath U+FFFD" }, // x
  { fingerprint: "814074c70c021312", codePoint: 0x0079, source: "CambriaMath U+FFFD" }, // y
  { fingerprint: "34e2d83fbae522ce", codePoint: 0x007a, source: "CambriaMath U+FFFD" }, // z
  { fingerprint: "c5dc854dab26d051", codePoint: 0x03b1, source: "CambriaMath U+FFFD" }, // α
  { fingerprint: "de64519196295635", codePoint: 0x03b1, source: "CambriaMath U+FFFD" }, // α
  { fingerprint: "e1878c48fb3876d7", codePoint: 0x03b2, source: "CambriaMath U+FFFD" }, // β
  { fingerprint: "47f9745f3972e249", codePoint: 0x03b3, source: "CambriaMath U+FFFD" }, // γ
  { fingerprint: "2bdf74e69966c80a", codePoint: 0x03b4, source: "CambriaMath U+FFFD" }, // δ
  { fingerprint: "3033b4f20ba3355c", codePoint: 0x03b5, source: "CambriaMath U+FFFD" }, // ε
  { fingerprint: "94711c1da83fbded", codePoint: 0x03b5, source: "CambriaMath U+FFFD" }, // ε
  { fingerprint: "20e5ad689416c451", codePoint: 0x03b8, source: "CambriaMath U+FFFD" }, // θ
  { fingerprint: "6604d102b9903450", codePoint: 0x03b8, source: "CambriaMath U+FFFD" }, // θ
  { fingerprint: "3c17d84561051096", codePoint: 0x03c0, source: "CambriaMath U+FFFD" }, // π
  { fingerprint: "f399a57ab4d43174", codePoint: 0x03c1, source: "CambriaMath U+FFFD" }, // ρ
  { fingerprint: "eea528554b0983d2", codePoint: 0x03c3, source: "CambriaMath U+FFFD" }, // σ
  { fingerprint: "44d0a8759b6db449", codePoint: 0x03c4, source: "CambriaMath U+FFFD" }, // τ
  { fingerprint: "02503975c6b7a6e1", codePoint: 0x03c6, source: "CambriaMath U+FFFD" }, // φ
  { fingerprint: "3ba335f6e7112a53", codePoint: 0x03c6, source: "CambriaMath U+FFFD" }, // φ
  { fingerprint: "bcf585e52b3405b9", codePoint: 0x03c6, source: "CambriaMath U+FFFD" }, // φ
  { fingerprint: "12941a34bcbb21e5", codePoint: 0x03c8, source: "CambriaMath U+FFFD" }, // ψ
  { fingerprint: "422ff40a4a9545b8", codePoint: 0x03c9, source: "CambriaMath U+FFFD" }, // ω
  { fingerprint: "8907033cfe8e8418", codePoint: 0x2032, source: "CambriaMath U+FFFD" }, // ′
  { fingerprint: "367da30e89b6aacf", codePoint: 0x2211, source: "CambriaMath U+FFFD" }, // ∑
  { fingerprint: "71227ea1a7e68332", codePoint: 0x2212, source: "CambriaMath U+FFFD" }, // −
  { fingerprint: "1886ede29b68cbfa", codePoint: 0x2217, source: "CambriaMath U+FFFD" }, // ∗
  { fingerprint: "03ae8e53572a646d", codePoint: 0x221a, source: "CambriaMath U+FFFD" }, // √
  { fingerprint: "dbd98825ed6af5b9", codePoint: 0x2264, source: "CambriaMath U+FFFD" }, // ≤
  { fingerprint: "420e60a9ac4c72ce", codePoint: 0x23a9, source: "CambriaMath {" }, // ⎩
  { fingerprint: "57f6a314a1c516eb", codePoint: 0x0046, source: "CambriaMath 𝐹" }, // F
  { fingerprint: "74b22d0525a6b410", codePoint: 0x00b1, source: "ChemBats2 (" }, // ±
  { fingerprint: "8e6cb7a68b68f287", codePoint: 0x0052, source: "DY6+ZJSIhS-6 *" }, // R
  { fingerprint: "f1fa072c3fadaa23", codePoint: 0x0041, source: "DY6+ZJSIhS-6 ," }, // A
  { fingerprint: "6a041788eaf9383d", codePoint: 0x0048, source: "DY8+ZJSIhS-8 (" }, // H
  { fingerprint: "996f35ac595674ff", codePoint: 0x25a0, source: "ESSTIX-Two -" }, // ■
  { fingerprint: "d85f653c1d649bb1", codePoint: 0x2265, source: "EdiF-wyNXepGJj9b9Pb-007 U+FFFD (JATS)" }, // ≥
  { fingerprint: "3fceedfe4ae16ebd", codePoint: 0x2022, source: "GfvbnbAdvP0005 &" }, // •
  { fingerprint: "7bb13681ab108911", codePoint: 0x0035, source: "Helvetica U+FFFD" }, // 5
  { fingerprint: "c30c90413611b6e9", codePoint: 0x2212, source: "Helvetica U+FFFD" }, // −
  { fingerprint: "b7c949f8ec250a20", codePoint: 0x0065, source: "Helvetica-Bold U+FFFD" }, // e
  { fingerprint: "6e1dca0cec3ae106", codePoint: 0x006f, source: "Helvetica-Bold U+FFFD" }, // o
  { fingerprint: "14c572646a4f4ff4", codePoint: 0x2709, source: "KlrnvdAdvPSSPS-AS &" }, // ✉
  { fingerprint: "995df3a1f1d5cc6d", codePoint: 0x223c, source: "LucidaNewMath-Symbol ∼ (JATS)" }, // ∼
  { fingerprint: "c6be8778f40cf97e", codePoint: 0x03bc, source: "MT-Symbol-Italic m (JATS)" }, // μ
  { fingerprint: "5ae5aaf42dbc08b2", codePoint: 0x00d7, source: "MT2SYT U+FFFD" }, // ×
  { fingerprint: "cedfeca3522399cb", codePoint: 0x0393, source: "MTMI U+FFFD" }, // Γ
  { fingerprint: "8d706c9f496bcba5", codePoint: 0x25e6, source: "MTSY ◦ (JATS)" }, // ◦
  { fingerprint: "71499dd95568e3c3", codePoint: 0x00d7, source: "MTSYN × (JATS)" }, // ×
  { fingerprint: "3b89a362e342aa19", codePoint: 0x2032, source: "MTSYN ′ (JATS)" }, // ′
  { fingerprint: "237d801c1a5aa7d9", codePoint: 0x2212, source: "Mathematica1 U+FFFD" }, // −
  { fingerprint: "1ce7fb93030e1d8e", codePoint: 0x005a, source: "Mathematica5 U+FFFD" }, // Z
  { fingerprint: "cc002199cb994c12", codePoint: 0x007a, source: "Mathematica5 U+FFFD" }, // z
  { fingerprint: "a394db4efc71935b", codePoint: 0x03b3, source: "MathematicalPi-Four U+E067 (JATS)" }, // γ
  { fingerprint: "ed8ee04bb1d1b680", codePoint: 0x03b3, source: "MathematicalPi-One U+E067 (JATS)" }, // γ
  { fingerprint: "9dde60d6099914f7", codePoint: 0x03b1, source: "MathematicalPi-OneSl a (JATS)" }, // α
  { fingerprint: "437df6c676214277", codePoint: 0x03b2, source: "MathematicalPi-OneSl b (JATS)" }, // β
  { fingerprint: "6f5813f8c5608eec", codePoint: 0x002f, source: "MathematicalPi-Three y (JATS)" }, // /
  { fingerprint: "7afadc905b883ca3", codePoint: 0x03b1, source: "MathematicalPiLTStd α (JATS)" }, // α
  { fingerprint: "98eb7ff3e3268d25", codePoint: 0x25cb, source: "MathematicalPiLTStd ○ (JATS)" }, // ○
  { fingerprint: "290ab8491d808fd9", codePoint: 0x2264, source: "MathematicalPiLTStd ⩽ (JATS)" }, // ≤
  { fingerprint: "6acbf26893b6ead1", codePoint: 0x2265, source: "MathematicalPiLTStd ⩾ (JATS)" }, // ≥
  { fingerprint: "e89d4dde6e4599ef", text: "ff", source: "Merriweather-Regular U+FFFD" }, // ff
  { fingerprint: "09f29f078ce0235d", text: "ffi", source: "Merriweather-Regular U+FFFD" }, // ffi
  { fingerprint: "8cd631a0e83f5157", text: "fi", source: "Merriweather-Regular U+FFFD" }, // fi
  { fingerprint: "f878659d2807553f", codePoint: 0x03b3, source: "MinionGreek-Italic c (JATS)" }, // γ
  { fingerprint: "8c7fed855f851e25", codePoint: 0x003d, source: "MinionMath-Regular = (JATS)" }, // =
  { fingerprint: "23978ae5022fe957", codePoint: 0x0032, source: "MinionPro-It U+F63A (JATS)" }, // 2
  { fingerprint: "269d34faefd260a6", codePoint: 0x0033, source: "MinionPro-It U+F63B (JATS)" }, // 3
  { fingerprint: "18c0d7413d30ac5f", codePoint: 0x0031, source: "MinionPro-It U+F6DC (JATS)" }, // 1
  { fingerprint: "0348e5e937f618de", codePoint: 0x00d7, source: "MyriadPro-Regular × (JATS)" }, // ×
  { fingerprint: "d21cac40d342640b", codePoint: 0x25a0, source: "OurOwn-CJS f (JATS)" }, // ■
  { fingerprint: "707453cf69d9443b", codePoint: 0x2265, source: "Palatino-Roman ! (JATS)" }, // ≥
  { fingerprint: "8e5098c11465adc6", codePoint: 0x003e, source: "QtmrgdAdvPSMP4 [ (JATS)" }, // >
  { fingerprint: "1b391c62e9ef6725", codePoint: 0x003c, source: "QtmrgdAdvPSMP4 \ (JATS)" }, // <
  { fingerprint: "f54b04197310f54b", codePoint: 0x0394, source: "RBLMI U+FFFD (JATS)" }, // Δ
  { fingerprint: "183392368ceafdcf", codePoint: 0x0394, source: "RMTMI U+FFFD" }, // Δ
  { fingerprint: "d2a22a8e19f28d65", codePoint: 0x03a6, source: "RMTMI U+FFFD" }, // Φ
  { fingerprint: "4ff12cf1fdb7dc29", codePoint: 0x03a8, source: "RMTMI U+FFFD" }, // Ψ
  { fingerprint: "d8bad7bd8df2a4f8", codePoint: 0x03a9, source: "RMTMI U+FFFD" }, // Ω
  { fingerprint: "0464b0680828afd5", text: "ffi", source: "Roboto-Regular U+FFFD" }, // ffi
  { fingerprint: "ed74ac55c5381e05", text: "ffi", source: "Roboto-Regular U+FFFD" }, // ffi
  { fingerprint: "04bd255f89336bf4", text: "fi", source: "Roboto-Regular U+FFFD" }, // fi
  { fingerprint: "4f435a25dd465b66", text: "fi", source: "Roboto-Regular U+FFFD" }, // fi
  { fingerprint: "c6542b83a134f1c0", text: "fl", source: "Roboto-Regular U+FFFD" }, // fl
  { fingerprint: "df64f245150940a0", text: "fl", source: "Roboto-Regular U+FFFD" }, // fl
  { fingerprint: "b3d458989cf74a33", codePoint: 0x00b7, source: "STIX-Regular · (JATS)" }, // ·
  { fingerprint: "3c06ca62dec4851a", codePoint: 0x002c, source: "STIXGeneral-Regular-Iden , (JATS)" }, // ,
  { fingerprint: "e0a55f7c81922f8d", codePoint: 0x03b1, source: "STIXMath-Italic 𝛼 (JATS)" }, // α
  { fingerprint: "16f2e901cbb29f89", codePoint: 0x03c9, source: "STIXMath-Italic19 휔 (JATS)" }, // ω
  { fingerprint: "625db66c6ede965f", codePoint: 0x03c3, source: "STIXMath-Italic2 휎 (JATS)" }, // σ
  { fingerprint: "ebd8e9d1655d73ec", codePoint: 0x002b, source: "STIXMath-Regular + (JATS)" }, // +
  { fingerprint: "3cdd6aea3803ec17", codePoint: 0x0044, source: "STIXMathCalligraphy-Regu  (JATS)" }, // D
  { fingerprint: "6a3ba14763ca96a9", codePoint: 0x0047, source: "STIXMathCalligraphy-Regu  (JATS)" }, // G
  { fingerprint: "5e526add306dc382", codePoint: 0x221a, source: "STIXMathExtensions-Regul U+FFFD" }, // √
  { fingerprint: "b9be8758fb42b308", codePoint: 0x003d, source: "STIXNonUnicode-Regular U+FFFD (JATS)" }, // =
  { fingerprint: "0d29c35706c1aa94", codePoint: 0x002b, source: "ScienceTypeCustomPi-No5T q (JATS)" }, // +
  { fingerprint: "ac6211ffe19cb8a8", codePoint: 0x003d, source: "ScienceTypeCustomPi-No5T s (JATS)" }, // =
  { fingerprint: "6817b7cecfa82115", codePoint: 0x005b, source: "ScienceTypeCustomPi-No5T w (JATS)" }, // [
  { fingerprint: "3b31618318f5d847", codePoint: 0x005d, source: "ScienceTypeCustomPi-No5T x (JATS)" }, // ]
  { fingerprint: "5a91c6c8d1677887", codePoint: 0x0061, source: "SourceSansRoman-Bold U+FFFD" }, // a
  { fingerprint: "a5286358b7aba3d2", codePoint: 0x0064, source: "SourceSansRoman-Bold U+FFFD" }, // d
  { fingerprint: "68fc86f3894f3bd2", codePoint: 0x0065, source: "SourceSansRoman-Bold U+FFFD" }, // e
  { fingerprint: "67b1224ee2ec8a8b", codePoint: 0x0070, source: "SourceSansRoman-Bold U+FFFD" }, // p
  { fingerprint: "6cd77d08502fbe9a", codePoint: 0x0073, source: "SourceSansRoman-Bold U+FFFD" }, // s
  { fingerprint: "8606c244917d6c83", codePoint: 0x0074, source: "SourceSansRoman-Bold U+FFFD" }, // t
  { fingerprint: "9776561436bc8553", codePoint: 0x0075, source: "SourceSansRoman-Bold U+FFFD" }, // u
  { fingerprint: "2dd1eebfa59e319c", codePoint: 0x0063, source: "SourceSansRoman-Regular U+FFFD" }, // c
  { fingerprint: "18437b8a64903105", codePoint: 0x0065, source: "SourceSansRoman-Regular U+FFFD" }, // e
  { fingerprint: "a541f91542b57f6a", codePoint: 0x0066, source: "SourceSansRoman-Regular U+FFFD" }, // f
  { fingerprint: "de808ce9086aa546", codePoint: 0x0068, source: "SourceSansRoman-Regular U+FFFD" }, // h
  { fingerprint: "8a5a3cf28e8b8873", codePoint: 0x006b, source: "SourceSansRoman-Regular U+FFFD" }, // k
  { fingerprint: "6e796831e45595b1", codePoint: 0x006f, source: "SourceSansRoman-Regular U+FFFD" }, // o
  { fingerprint: "98f833f6c13c1089", codePoint: 0x0072, source: "SourceSansRoman-Regular U+FFFD" }, // r
  { fingerprint: "4e60299c60d2429a", codePoint: 0x2191, source: "StandardSymL U+FFFD (JATS)" }, // ↑
  { fingerprint: "88d7a6c9a3f94cd5", codePoint: 0x2264, source: "StandardSymL £ (JATS)" }, // ≤
  { fingerprint: "67e2d0c1f7e74a67", codePoint: 0x2192, source: "StandardSymL ® (JATS)" }, // →
  { fingerprint: "7f079477cbf49d31", codePoint: 0x00ae, source: "Symbol U+F6DA (JATS)" }, // ®
  { fingerprint: "dc4611dd6d308a94", codePoint: 0x0032, source: "Symbol U+FFFD" }, // 2
  { fingerprint: "f34257d9f547a041", codePoint: 0x003a, source: "Symbol U+FFFD" }, // :
  { fingerprint: "3f6dd31baaa1ab93", codePoint: 0x03b1, source: "Symbol U+FFFD" }, // α
  { fingerprint: "66388e0ef6d3e202", codePoint: 0x2206, source: "Symbol U+FFFD" }, // ∆
  { fingerprint: "f0bd63a4954cebb9", codePoint: 0x03ba, source: "Symbol U+FFFD (JATS)" }, // κ
  { fingerprint: "7acf7b01d3c92b21", codePoint: 0x03bc, source: "Symbol m" }, // μ
  { fingerprint: "19874af4f0c1e9df", codePoint: 0x00d7, source: "Symbol ¥ (JATS)" }, // ×
  { fingerprint: "c895911445a4aaae", codePoint: 0x2265, source: "Symbol ³ (JATS)" }, // ≥
  { fingerprint: "7844390ec4683f1d", codePoint: 0x00a9, source: "Symbol Ó (JATS)" }, // ©
  { fingerprint: "c5204485d107887a", codePoint: 0x0393, source: "Symbol Γ (JATS)" }, // Γ
  { fingerprint: "5179afdc6dbd72be", codePoint: 0x0394, source: "Symbol Δ (JATS)" }, // Δ
  { fingerprint: "4e0eb830e708bd36", codePoint: 0x03a9, source: "Symbol Ω (JATS)" }, // Ω
  { fingerprint: "11be82c1f0e33c15", codePoint: 0x2248, source: "Symbol ≈ (JATS)" }, // ≈
  { fingerprint: "9111f9bc44b74981", codePoint: 0x2264, source: "Symbol ≤ (JATS)" }, // ≤
  { fingerprint: "2dc9c6a552ffad5b", codePoint: 0x23a1, source: "Symbol ⎡" }, // ⎡
  { fingerprint: "bedd0dff1581afae", codePoint: 0x23a3, source: "Symbol ⎣" }, // ⎣
  { fingerprint: "d931b0c78004d225", codePoint: 0x23a4, source: "Symbol ⎤" }, // ⎤
  { fingerprint: "b81988f1c2d86758", codePoint: 0x23a6, source: "Symbol ⎦" }, // ⎦
  { fingerprint: "bf96e57b0e43f7de", codePoint: 0x23a7, source: "Symbol ⎧" }, // ⎧
  { fingerprint: "bc3245e656d4aae7", codePoint: 0x23a8, source: "Symbol ⎨" }, // ⎨
  { fingerprint: "f39f381e25dddc60", codePoint: 0x23a9, source: "Symbol ⎩" }, // ⎩
  { fingerprint: "9a1380b157ded4d6", codePoint: 0x23ab, source: "Symbol ⎫" }, // ⎫
  { fingerprint: "209566b1b1ddf5cc", codePoint: 0x23ac, source: "Symbol ⎬" }, // ⎬
  { fingerprint: "5d5fb4da64a0d550", codePoint: 0x23ad, source: "Symbol ⎭" }, // ⎭
  { fingerprint: "9b95df7eb93a4aec", codePoint: 0x007c, source: "Symbol  (JATS)" }, // |
  { fingerprint: "174390cef397c053", codePoint: 0x2022, source: "Symbol-Italic ∑" }, // •
  { fingerprint: "0ceafacfd09fbb64", codePoint: 0x03b1, source: "SymbolBold ` (JATS)" }, // α
  { fingerprint: "ebeda8a177a78803", codePoint: 0x2206, source: "SymbolMT D" }, // ∆
  { fingerprint: "a8650512802535f7", codePoint: 0x0028, source: "SymbolMT U+FFFD" }, // (
  { fingerprint: "b4dd28bb372e9a62", codePoint: 0x0029, source: "SymbolMT U+FFFD" }, // )
  { fingerprint: "a2a2fe4edb03c42c", codePoint: 0x002b, source: "SymbolMT U+FFFD" }, // +
  { fingerprint: "97e69493b18ff7d1", codePoint: 0x003d, source: "SymbolMT U+FFFD" }, // =
  { fingerprint: "19542eeb651d87db", codePoint: 0x003e, source: "SymbolMT U+FFFD" }, // >
  { fingerprint: "6873d8e79ea2da0e", codePoint: 0x00b5, source: "SymbolMT U+FFFD" }, // µ
  { fingerprint: "a4f8b70d852ecf8d", codePoint: 0x03b1, source: "SymbolMT U+FFFD" }, // α
  { fingerprint: "c85879de3ad34312", codePoint: 0x03b2, source: "SymbolMT U+FFFD" }, // β
  { fingerprint: "bd83ad3fe895ce06", codePoint: 0x03b3, source: "SymbolMT U+FFFD" }, // γ
  { fingerprint: "1d29beca1a025cc5", codePoint: 0x03b4, source: "SymbolMT U+FFFD" }, // δ
  { fingerprint: "5ac71d4d7ddb631a", codePoint: 0x03b6, source: "SymbolMT U+FFFD" }, // ζ
  { fingerprint: "ffb06b3e05bbeb6a", codePoint: 0x03b7, source: "SymbolMT U+FFFD" }, // η
  { fingerprint: "a79981a17fb27ec5", codePoint: 0x03bd, source: "SymbolMT U+FFFD" }, // ν
  { fingerprint: "6862c9169ffdacd2", codePoint: 0x03c4, source: "SymbolMT U+FFFD" }, // τ
  { fingerprint: "a4654f8caf827199", codePoint: 0x03c7, source: "SymbolMT U+FFFD" }, // χ
  { fingerprint: "e7e6aef334b1cab3", codePoint: 0x03c8, source: "SymbolMT U+FFFD" }, // ψ
  { fingerprint: "23733ef1c529ccd6", codePoint: 0x2192, source: "SymbolMT U+FFFD" }, // →
  { fingerprint: "418c42799041124c", codePoint: 0x2193, source: "SymbolMT U+FFFD" }, // ↓
  { fingerprint: "b1618e49d24322c1", codePoint: 0x2206, source: "SymbolMT U+FFFD" }, // ∆
  { fingerprint: "3bcad0f71c52dd1b", codePoint: 0x2212, source: "SymbolMT U+FFFD" }, // −
  { fingerprint: "40602888cb889516", codePoint: 0x2265, source: "SymbolMT U+FFFD" }, // ≥
  { fingerprint: "f92dedee44926e05", codePoint: 0x2126, source: "SymbolMT W" }, // Ω
  { fingerprint: "f4e47e042d90e8d1", codePoint: 0x03b2, source: "SymbolMT b" }, // β
  { fingerprint: "156bab77e4a49cd6", codePoint: 0x03c7, source: "SymbolMT c" }, // χ
  { fingerprint: "95578e2bacf8fe83", codePoint: 0x03b3, source: "SymbolMT g" }, // γ
  { fingerprint: "31dba6d36cf60d52", codePoint: 0x03bb, source: "SymbolMT l" }, // λ
  { fingerprint: "304ea599bd3e0233", codePoint: 0x03b8, source: "SymbolMT q" }, // θ
  { fingerprint: "08619c9b82a4012a", codePoint: 0x03b6, source: "SymbolMT z" }, // ζ
  { fingerprint: "5d8191d73fe269cd", codePoint: 0x00d7, source: "SymbolMT ´" }, // ×
  { fingerprint: "0c5356b4cd43023d", codePoint: 0x2208, source: "SymbolMT Î" }, // ∈
  { fingerprint: "e792bcca1884c46e", codePoint: 0x00ae, source: "SymbolMT Ò" }, // ®
  { fingerprint: "5e43ee109a556f5c", codePoint: 0x2211, source: "SymbolMT å" }, // ∑
  { fingerprint: "8d06acfbb57c6c48", codePoint: 0x2212, source: "SymbolMT ∀" }, // −
  { fingerprint: "00d0fb66b60b183c", codePoint: 0x00b5, source: "SymbolSSK m" }, // µ
  { fingerprint: "1f871e8fe0b6e38b", codePoint: 0x0050, source: "TT161t00 U+FFFD" }, // P
  { fingerprint: "26b3703acfa904ca", codePoint: 0x0070, source: "TT161t00 U+FFFD" }, // p
  { fingerprint: "9db54dca96eea9b5", codePoint: 0x0075, source: "TT161t00 U+FFFD" }, // u
  { fingerprint: "0161703a2d1acf7c", codePoint: 0x03b2, source: "TT161t00 U+FFFD" }, // β
  { fingerprint: "8d69fbdc2e554cba", codePoint: 0x03bc, source: "TT161t00 U+FFFD" }, // μ
  { fingerprint: "dcd9311cd97d68d1", codePoint: 0x003c, source: "TT3BCBo00 U+F03C (JATS)" }, // <
  { fingerprint: "c27f548f4099c8c8", codePoint: 0x003d, source: "TT3BCBo00 U+F03D (JATS)" }, // =
  { fingerprint: "45ca47bd8b7e8355", codePoint: 0x03bc, source: "TT3BCBo00 U+F06D (JATS)" }, // μ
  { fingerprint: "b4219c9443875d29", codePoint: 0x00b0, source: "TT3BCBo00 U+F0B0 (JATS)" }, // °
  { fingerprint: "24c900f5741db2c2", codePoint: 0x00d7, source: "TT3BCBo00 U+F0B4 (JATS)" }, // ×
  { fingerprint: "c80301ccc88b31c9", codePoint: 0x003d, source: "TT3BD1o00 U+F03D (JATS)" }, // =
  { fingerprint: "b30ea0e635acbe0e", codePoint: 0x03bc, source: "TT3BD1o00 U+F06D (JATS)" }, // μ
  { fingerprint: "df8e9a62b3bf9ea6", codePoint: 0x2032, source: "TapSymbol = (JATS)" }, // ′
  { fingerprint: "820ce0a4b8147d65", codePoint: 0x2192, source: "TeX_CM_Maths_Symbols !" }, // →
  { fingerprint: "0af8adfd76168244", codePoint: 0x2217, source: "TeX_CM_Maths_Symbols U+FFFD" }, // ∗
  { fingerprint: "adae72d30f48474d", codePoint: 0x002f, source: "TeX_Times_Math_Italic / (JATS)" }, // /
  { fingerprint: "8a060d0cc002a949", codePoint: 0x03b8, source: "TeX_Times_Math_Italic U+FFFD (JATS)" }, // θ
  { fingerprint: "2ab78287cb428f21", codePoint: 0x27e8, source: "TeX_Times_Math_Symbol h (JATS)" }, // ⟨
  { fingerprint: "ea3db76416b3b222", codePoint: 0x27e9, source: "TeX_Times_Math_Symbol i (JATS)" }, // ⟩
  { fingerprint: "7b471901ab088ce7", codePoint: 0x03c0, source: "TimesNewRomanPS-ItalicMT U+FFFD" }, // π
  { fingerprint: "b6df1cdc66804ddf", codePoint: 0x004e, source: "TimesNewRomanPS-ItalicMT n" }, // N
  { fingerprint: "c6300ae57db2d63d", codePoint: 0x0054, source: "TimesNewRomanPS-ItalicMT t" }, // T
  { fingerprint: "272d6eab71322f06", codePoint: 0x005a, source: "TimesNewRomanPS-ItalicMT z" }, // Z
  { fingerprint: "a2c53ab37039a3bf", codePoint: 0x003c, source: "TimesNewRomanPSMT < (JATS)" }, // <
  { fingerprint: "2b2639a0720230c3", codePoint: 0x015f, source: "TimesNewRomanPSMT U+FFFD" }, // ş
  { fingerprint: "23c41e865fa67893", codePoint: 0x0161, source: "TimesNewRomanPSMT U+FFFD" }, // š
  { fingerprint: "7df9c8a28d78dfd6", codePoint: 0x03b1, source: "TimesNewRomanPSMT U+FFFD" }, // α
  { fingerprint: "d605ba5dfe249d7b", codePoint: 0x03b2, source: "TimesNewRomanPSMT U+FFFD" }, // β
  { fingerprint: "034f23fbed29ffbb", codePoint: 0x03b5, source: "TimesNewRomanPSMT U+FFFD" }, // ε
  { fingerprint: "49b7d058e9dba30b", codePoint: 0x03bc, source: "TimesNewRomanPSMT U+FFFD" }, // μ
  { fingerprint: "03a24e7144a0c832", codePoint: 0x03c6, source: "TimesNewRomanPSMT U+FFFD" }, // φ
  { fingerprint: "4f32c5f663f45eff", codePoint: 0x2248, source: "TimesNewRomanPSMT U+FFFD" }, // ≈
  { fingerprint: "03e46952d4e809eb", codePoint: 0x005a, source: "TimesNewRomanPSMT z" }, // Z
  { fingerprint: "c7eb95566adad9a4", codePoint: 0x00d7, source: "TimesNewRomanPSMT × (JATS)" }, // ×
  { fingerprint: "90e5f9405ca17f69", codePoint: 0x03c7, source: "TimesNewRomanPSMT χ (JATS)" }, // χ
  { fingerprint: "f5fa9b2d28801280", codePoint: 0x2212, source: "TimesNewRomanPSMT − (JATS)" }, // −
  { fingerprint: "df82fd6b22988af1", codePoint: 0x2260, source: "Universal-GreekwithMathP U+FFFD" }, // ≠
  { fingerprint: "a5a9845fbb5ca7f3", codePoint: 0x00b7, source: "VddvlhAdvP4C4E74 U+FFFD" }, // ·
  { fingerprint: "6aaefa46ce202faf", codePoint: 0x2709, source: "Wingdings-Regular *" }, // ✉
  { fingerprint: "6b34b4bcd462090a", codePoint: 0x2756, source: "Wingdings-Regular U+FFFD" }, // ❖
  { fingerprint: "e0b142cb91562329", codePoint: 0x27a9, source: "Wingdings-Regular U+FFFD (JATS)" }, // ➩
  { fingerprint: "40b619bd6f35a90a", codePoint: 0x279c, source: "Wingdings-Regular U+FFFD (JATS)" }, // ➜
  { fingerprint: "ccd5d4b06080bdc2", codePoint: 0x25a0, source: "Wingdings-Regular n" }, // ■
  { fingerprint: "0a5e4498143eaa54", codePoint: 0x03b7, source: "XdfjxjAdvPSMP10 g" }, // η
  { fingerprint: "62c94c4d986dfcc8", codePoint: 0x2713, source: "bbding U+FFFD" }, // ✓
  { fingerprint: "01c5d476c660e87b", codePoint: 0x2717, source: "bbding U+FFFD" }, // ✗
];
