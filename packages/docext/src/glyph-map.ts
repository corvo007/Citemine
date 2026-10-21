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

export const GLYPH_MAP: readonly GlyphMapEntry[] = [
  { fingerprint: "0b35272dcf86448e", codePoint: 0x002a, source: "AdvCORRESAST ⇑" }, // *
  { fingerprint: "990d18cc4157c2b3", codePoint: 0x20ac, source: "AdvEURO e" }, // €
  { fingerprint: "2b01a9df8b51c508", codePoint: 0x2192, source: "AdvEls-Ent1 -" }, // →
  { fingerprint: "b67efa994f8a1d5c", codePoint: 0x00a9, source: "AdvEls-ent3 r" }, // ©
  { fingerprint: "2cddfe154169a384", codePoint: 0x003c, source: "AdvEls-ent4 o" }, // <
  { fingerprint: "8d11902b4384773d", codePoint: 0x2264, source: "AdvEls-ent4 r" }, // ≤
  { fingerprint: "23dae24c2b53fe14", codePoint: 0x00b0, source: "AdvEls-ent5 1" }, // °
  { fingerprint: "0efafbbdbf9c514e", codePoint: 0x2265, source: "AdvEls-ent5 Z" }, // ≥
  { fingerprint: "6546749f8801be12", codePoint: 0x003d, source: "AdvEls-ent6 Q" }, // =
  { fingerprint: "424028890ee74428", codePoint: 0x223c, source: "AdvEls-ent7 B" }, // ∼
  { fingerprint: "dcfed8dc5c2af4a2", codePoint: 0x03bc, source: "AdvGreekM m" }, // μ
  { fingerprint: "a6bd6b7010ba9ee0", codePoint: 0x2192, source: "AdvMacMthSyN !" }, // →
  { fingerprint: "b0e4c6000d134a7f", codePoint: 0x221e, source: "AdvMacMthSyN 1" }, // ∞
  { fingerprint: "da008e35849d0c7e", codePoint: 0x2208, source: "AdvMacMthSyN 2" }, // ∈
  { fingerprint: "49f847d1e0b627fa", codePoint: 0x003d, source: "AdvMacMthSyN ¼" }, // =
  { fingerprint: "8d91496a5aa5c07a", codePoint: 0x0029, source: "AdvMacMthSyN Þ" }, // )
  { fingerprint: "558bf271216610b2", codePoint: 0x0028, source: "AdvMacMthSyN ð" }, // (
  { fingerprint: "f17526786b696340", codePoint: 0x00a9, source: "AdvP42A1B7 !" }, // ©
  { fingerprint: "0cb0f48411fbe196", codePoint: 0x03b2, source: "AdvP4A5FDB b" }, // β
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
  { fingerprint: "6facffcb042eabfc", codePoint: 0x2264, source: "AdvP4C4E74 U+FFFD" }, // ≤
  { fingerprint: "744f382e2aae5f1f", codePoint: 0x2265, source: "AdvP4C4E74 U+FFFD" }, // ≥
  { fingerprint: "c31739fdcbad548a", codePoint: 0x27e8, source: "AdvP4C4E74 h" }, // ⟨
  { fingerprint: "4c1464f3b30f9a41", codePoint: 0x2016, source: "AdvP4C4E74 k" }, // ‖
  { fingerprint: "699a7d375634d5f5", codePoint: 0x2020, source: "AdvP4C4E74 y" }, // †
  { fingerprint: "6b5a8f817b2c6b85", codePoint: 0x003d, source: "AdvP4C4E74 ¼" }, // =
  { fingerprint: "dc557d15207c9a44", codePoint: 0x0029, source: "AdvP4C4E74 Þ" }, // )
  { fingerprint: "859df98e2d409375", codePoint: 0x0028, source: "AdvP4C4E74 ð" }, // (
  { fingerprint: "93c2d8d28cd313b4", codePoint: 0x002b, source: "AdvP4C4E74 þ" }, // +
  { fingerprint: "54862213aa3d7241", codePoint: 0x03ba, source: "AdvP697C k" }, // κ
  { fingerprint: "68d2424707243c84", codePoint: 0x0394, source: "AdvP7DA6 D" }, // Δ
  { fingerprint: "a97b0db4b9f81324", codePoint: 0x03b7, source: "AdvP7DA6 h" }, // η
  { fingerprint: "8e0a647dc882488c", codePoint: 0x03ba, source: "AdvP7DA6 k" }, // κ
  { fingerprint: "f9275544990578a2", codePoint: 0x03bb, source: "AdvP7DA6 l" }, // λ
  { fingerprint: "55e265c24a512499", codePoint: 0x223c, source: "AdvP7DB7 ," }, // ∼
  { fingerprint: "3e2bc824253137f1", codePoint: 0x00d7, source: "AdvP7DED 3" }, // ×
  { fingerprint: "1a8d3ed9ea881fb1", codePoint: 0x03b2, source: "AdvP7DED b" }, // β
  { fingerprint: "168bdde58edde31f", codePoint: 0x25cb, source: "AdvP80516 V" }, // ○
  { fingerprint: "8bf4e4e7e1f8518a", codePoint: 0x2606, source: "AdvPS.MH6 q" }, // ☆
  { fingerprint: "41b27c584d7a4339", codePoint: 0x0394, source: "AdvPS3F4C13 D" }, // Δ
  { fingerprint: "b77b0e853a0dc1a1", codePoint: 0x03a8, source: "AdvPS3F4C13 J" }, // Ψ
  { fingerprint: "ae35bb00aa51132f", codePoint: 0x03b2, source: "AdvPS3F4C13 b" }, // β
  { fingerprint: "a84dc698af6a1372", codePoint: 0x03b4, source: "AdvPS3F4C13 d" }, // δ
  { fingerprint: "f8d1e6c98bcf437c", codePoint: 0x03b3, source: "AdvPS3F4C13 g" }, // γ
  { fingerprint: "e66148ca509f400d", codePoint: 0x03ba, source: "AdvPS3F4C13 k" }, // κ
  { fingerprint: "6e27200735a0bc43", codePoint: 0x03bb, source: "AdvPS3F4C13 l" }, // λ
  { fingerprint: "29f3f3e642834872", codePoint: 0x03bc, source: "AdvPS3F4C13 m" }, // μ
  { fingerprint: "404787d2baec3285", codePoint: 0x03c9, source: "AdvPS3F4C13 u" }, // ω
  { fingerprint: "80f804f476942daf", codePoint: 0x03b6, source: "AdvPS3F4C13 z" }, // ζ
  { fingerprint: "04d1e53bf2a94dd8", codePoint: 0x2026, source: "AdvPS3FDD77 ." }, // …
  { fingerprint: "82a503c45fb38e4e", codePoint: 0x223c, source: "AdvPS3FDD77 w" }, // ∼
  { fingerprint: "9aa10dd58e8b7100", codePoint: 0x2192, source: "AdvPS40C6FB /" }, // →
  { fingerprint: "491c3c0f019d6ca2", codePoint: 0x00b7, source: "AdvPS44A44B $" }, // ·
  { fingerprint: "8ebcaac130f7a261", codePoint: 0x00b1, source: "AdvPS44A44B G" }, // ±
  { fingerprint: "fa90bc72004953d4", codePoint: 0x03b2, source: "AdvPS4721B4 b" }, // β
  { fingerprint: "a67d52cffd407621", codePoint: 0x03b3, source: "AdvPS4721B4 g" }, // γ
  { fingerprint: "2a094832fae49ca2", codePoint: 0x2264, source: "AdvPS4731B1 %" }, // ≤
  { fingerprint: "a0dc62c9fe3d91ad", codePoint: 0x2265, source: "AdvPS4731B1 R" }, // ≥
  { fingerprint: "c700b0d76ad0e0eb", codePoint: 0x2605, source: "AdvPS480274 +" }, // ★
  { fingerprint: "c5e52ae790aa397d", codePoint: 0x25cb, source: "AdvPS480274 B" }, // ○
  { fingerprint: "bbb264a94bc0488b", codePoint: 0x03b2, source: "AdvPS4BD310 b" }, // β
  { fingerprint: "51ffb09b4ac27730", codePoint: 0x03b3, source: "AdvPS4BD310 g" }, // γ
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
  { fingerprint: "1669718a77e3aa59", codePoint: 0x03b2, source: "AdvPS7DA6 b" }, // β
  { fingerprint: "986a3e795b6e941b", codePoint: 0x03b4, source: "AdvPS7DA6 d" }, // δ
  { fingerprint: "26b4b53eb9ec9117", codePoint: 0x03b2, source: "AdvPSMP10 b" }, // β
  { fingerprint: "c61296bf991f500e", codePoint: 0x03b3, source: "AdvPSMP10 c" }, // γ
  { fingerprint: "1ef11286a41c336d", codePoint: 0x03b8, source: "AdvPSMP10 h" }, // θ
  { fingerprint: "6ca77584187dd8b6", codePoint: 0x03bb, source: "AdvPSMP10 k" }, // λ
  { fingerprint: "ef6bd2466cf20648", codePoint: 0x03bc, source: "AdvPSMP10 l" }, // μ
  { fingerprint: "8e8285988fb17025", codePoint: 0x03c7, source: "AdvPSMP10 v" }, // χ
  { fingerprint: "9fcba03f480ad576", codePoint: 0x0394, source: "AdvPSMP13 D" }, // Δ
  { fingerprint: "340570eac21109f7", codePoint: 0x03b2, source: "AdvPSMP13 b" }, // β
  { fingerprint: "9ec64de7e1a5330d", codePoint: 0x03b3, source: "AdvPSMP13 c" }, // γ
  { fingerprint: "d88568e8e7b4e0ec", codePoint: 0x03ba, source: "AdvPSMP13 j" }, // κ
  { fingerprint: "8f00488c1cba6047", codePoint: 0x03bc, source: "AdvPSMP13 l" }, // μ
  { fingerprint: "e6c1dffef215a653", codePoint: 0x03c0, source: "AdvPSMP13 p" }, // π
  { fingerprint: "c87da1eced521d7c", codePoint: 0x25cf, source: "AdvPSMPi6 d" }, // ●
  { fingerprint: "e20b035b8a9f5176", codePoint: 0x00a9, source: "AdvPSSym U+FFFD" }, // ©
  { fingerprint: "4570e271ea969e44", codePoint: 0x00ae, source: "AdvPSSym U+FFFD" }, // ®
  { fingerprint: "acb1fc513b5b78ce", codePoint: 0x00b0, source: "AdvPSSym U+FFFD" }, // °
  { fingerprint: "fdddb9de7ee97d69", codePoint: 0x2122, source: "AdvPSSym U+FFFD" }, // ™
  { fingerprint: "a9e133193713a7bc", codePoint: 0x2032, source: "AdvPSSym ¢" }, // ′
  { fingerprint: "a5e062baa47cd3fe", codePoint: 0x00a9, source: "AdvPSSym ª" }, // ©
  { fingerprint: "ef57da273d293913", codePoint: 0x00d7, source: "AdvPSSym ·" }, // ×
  { fingerprint: "3fe46f993ffc849b", codePoint: 0x00b1, source: "AdvPSSym –" }, // ±
  { fingerprint: "487cf807f7d8c8a2", codePoint: 0x25a0, source: "AdvPSUnvNCp n" }, // ■
  { fingerprint: "7bf713bfda63820d", codePoint: 0x03bc, source: "AdvPS_GRTU m" }, // μ
  { fingerprint: "1da9a446d5305bee", codePoint: 0x223c, source: "AdvPi1 *" }, // ∼
  { fingerprint: "2c03ba121ac40d85", codePoint: 0x00b1, source: "AdvPi1 +" }, // ±
  { fingerprint: "f6a909534b90790c", codePoint: 0x2022, source: "AdvPi1 ." }, // •
  { fingerprint: "62ede6d3187bd13c", codePoint: 0x003e, source: "AdvPi1 4" }, // >
  { fingerprint: "7206aac6d79bca05", codePoint: 0x00b0, source: "AdvPi1 8" }, // °
  { fingerprint: "5a6e720155ce918b", codePoint: 0x0394, source: "AdvPi1 D" }, // Δ
  { fingerprint: "f1fb451c57c1f8ef", codePoint: 0x03b2, source: "AdvPi1 b" }, // β
  { fingerprint: "f11d1b1455bb3606", codePoint: 0x03b4, source: "AdvPi1 d" }, // δ
  { fingerprint: "b0d1d78a93b2e68e", codePoint: 0x03b3, source: "AdvPi1 g" }, // γ
  { fingerprint: "db9504a056c7fe2c", codePoint: 0x03ba, source: "AdvPi1 k" }, // κ
  { fingerprint: "e010cb9b030ef61d", codePoint: 0x03bc, source: "AdvPi1 m" }, // μ
  { fingerprint: "4a565b5d6d51411c", codePoint: 0x03c0, source: "AdvPi1 p" }, // π
  { fingerprint: "fdc295cd5236ad07", codePoint: 0x2020, source: "AdvPi1 {" }, // †
  { fingerprint: "cda20abeeaf97a4e", codePoint: 0x00a9, source: "AdvPi3 #" }, // ©
  { fingerprint: "5c43804c506536d5", codePoint: 0x25a0, source: "AdvPi3 &" }, // ■
  { fingerprint: "4a0288488d3ab1d3", codePoint: 0x25cf, source: "AdvPi3 *" }, // ●
  { fingerprint: "cfdda1edf44972ec", codePoint: 0x00ae, source: "AdvPi3 1" }, // ®
  { fingerprint: "c4dec00393e83090", codePoint: 0x00a9, source: "AdvT001 U+FFFD" }, // ©
  { fingerprint: "43c30f7f72329f97", codePoint: 0x00a9, source: "AdvTA42 &" }, // ©
  { fingerprint: "fa47c8d3c6e2be0c", codePoint: 0x00ae, source: "AdvTT32a07b98 R" }, // ®
  { fingerprint: "2c58d685bd0e9f53", codePoint: 0x0394, source: "AdvTTcd7bcd39 D" }, // Δ
  { fingerprint: "71dbe7f01228c37f", codePoint: 0x03b2, source: "AdvTTcd7bcd39 b" }, // β
  { fingerprint: "9b20cb10e0321574", codePoint: 0x03b3, source: "AdvTTcd7bcd39 g" }, // γ
  { fingerprint: "3bb933ce78cda1b5", codePoint: 0x03bc, source: "AdvTTcd7bcd39 m" }, // μ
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
  { fingerprint: "5a321b4b32af1a82", codePoint: 0x0044, source: "Cambria U+FFFD" }, // D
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
  { fingerprint: "31f50d5c9a6fb8c4", codePoint: 0x0043, source: "CambriaMath &" }, // C
  { fingerprint: "85afb61b94369d6c", codePoint: 0x0053, source: "CambriaMath '" }, // S
  { fingerprint: "eac218ac41c0ad8f", codePoint: 0x0073, source: "CambriaMath )" }, // s
  { fingerprint: "e95e3a4e683b7d12", codePoint: 0x0047, source: "CambriaMath *" }, // G
  { fingerprint: "3122f925c9efda88", codePoint: 0x0074, source: "CambriaMath ," }, // t
  { fingerprint: "35a9f27c349aba2a", codePoint: 0x0068, source: "CambriaMath -" }, // h
  { fingerprint: "7b1dedc2b35a244f", codePoint: 0x2211, source: "CambriaMath 0" }, // ∑
  { fingerprint: "0805f1735f1e6d71", codePoint: 0x0028, source: "CambriaMath 2" }, // (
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
  { fingerprint: "23e4da93e7572f8e", codePoint: 0x0050, source: "CambriaMath U+FFFD" }, // P
  { fingerprint: "78cf576e3a7363ae", codePoint: 0x0053, source: "CambriaMath U+FFFD" }, // S
  { fingerprint: "58b9ebd3c42a55ec", codePoint: 0x0061, source: "CambriaMath U+FFFD" }, // a
  { fingerprint: "c2deee1ccc89e052", codePoint: 0x0061, source: "CambriaMath U+FFFD" }, // a
  { fingerprint: "0c1483091febede4", codePoint: 0x0062, source: "CambriaMath U+FFFD" }, // b
  { fingerprint: "87e59c6ccef27f5e", codePoint: 0x0063, source: "CambriaMath U+FFFD" }, // c
  { fingerprint: "6440419f38ec074c", codePoint: 0x0064, source: "CambriaMath U+FFFD" }, // d
  { fingerprint: "7cf056836d9439bd", codePoint: 0x0065, source: "CambriaMath U+FFFD" }, // e
  { fingerprint: "c71a882c9905b62d", codePoint: 0x0065, source: "CambriaMath U+FFFD" }, // e
  { fingerprint: "52375c7a1f1aeab6", codePoint: 0x0069, source: "CambriaMath U+FFFD" }, // i
  { fingerprint: "73e1eeaa754e54c2", codePoint: 0x0069, source: "CambriaMath U+FFFD" }, // i
  { fingerprint: "c66c7986c94d0caf", codePoint: 0x006c, source: "CambriaMath U+FFFD" }, // l
  { fingerprint: "4427c01a2fa25dcf", codePoint: 0x0072, source: "CambriaMath U+FFFD" }, // r
  { fingerprint: "82a0cb7a13abff9b", codePoint: 0x0072, source: "CambriaMath U+FFFD" }, // r
  { fingerprint: "07bb0f22811dc8e0", codePoint: 0x0073, source: "CambriaMath U+FFFD" }, // s
  { fingerprint: "b7f396e89dc0b25e", codePoint: 0x0074, source: "CambriaMath U+FFFD" }, // t
  { fingerprint: "202b7b359f3a4841", codePoint: 0x0036, source: 'CambriaMath "' }, // 6
  { fingerprint: "57f6a314a1c516eb", codePoint: 0x0046, source: "CambriaMath 𝐹" }, // F
  { fingerprint: "74b22d0525a6b410", codePoint: 0x00b1, source: "ChemBats2 (" }, // ±
  { fingerprint: "8e6cb7a68b68f287", codePoint: 0x0052, source: "DY6+ZJSIhS-6 *" }, // R
  { fingerprint: "f1fa072c3fadaa23", codePoint: 0x0041, source: "DY6+ZJSIhS-6 ," }, // A
  { fingerprint: "6a041788eaf9383d", codePoint: 0x0048, source: "DY8+ZJSIhS-8 (" }, // H
  { fingerprint: "996f35ac595674ff", codePoint: 0x25a0, source: "ESSTIX-Two -" }, // ■
  { fingerprint: "3fceedfe4ae16ebd", codePoint: 0x2022, source: "GfvbnbAdvP0005 &" }, // •
  { fingerprint: "14c572646a4f4ff4", codePoint: 0x2709, source: "KlrnvdAdvPSSPS-AS &" }, // ✉
  { fingerprint: "183392368ceafdcf", codePoint: 0x0394, source: "RMTMI U+FFFD" }, // Δ
  { fingerprint: "04bd255f89336bf4", codePoint: 0xfb01, source: "Roboto-Regular U+FFFD" }, // ﬁ
  { fingerprint: "4f435a25dd465b66", codePoint: 0xfb01, source: "Roboto-Regular U+FFFD" }, // ﬁ
  { fingerprint: "c6542b83a134f1c0", codePoint: 0xfb02, source: "Roboto-Regular U+FFFD" }, // ﬂ
  { fingerprint: "df64f245150940a0", codePoint: 0xfb02, source: "Roboto-Regular U+FFFD" }, // ﬂ
  { fingerprint: "ed74ac55c5381e05", codePoint: 0xfb03, source: "Roboto-Regular U+FFFD" }, // ﬃ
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
  { fingerprint: "7acf7b01d3c92b21", codePoint: 0x03bc, source: "Symbol m" }, // μ
  { fingerprint: "f4e47e042d90e8d1", codePoint: 0x03b2, source: "SymbolMT b" }, // β
  { fingerprint: "156bab77e4a49cd6", codePoint: 0x03c7, source: "SymbolMT c" }, // χ
  { fingerprint: "820ce0a4b8147d65", codePoint: 0x2192, source: "TeX_CM_Maths_Symbols !" }, // →
  { fingerprint: "0af8adfd76168244", codePoint: 0x2217, source: "TeX_CM_Maths_Symbols U+FFFD" }, // ∗
  { fingerprint: "a5a9845fbb5ca7f3", codePoint: 0x00b7, source: "VddvlhAdvP4C4E74 U+FFFD" }, // ·
  { fingerprint: "6aaefa46ce202faf", codePoint: 0x2709, source: "Wingdings-Regular *" }, // ✉
  { fingerprint: "ccd5d4b06080bdc2", codePoint: 0x25a0, source: "Wingdings-Regular n" }, // ■
  { fingerprint: "0a5e4498143eaa54", codePoint: 0x03b7, source: "XdfjxjAdvPSMP10 g" }, // η
];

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
  ["vextendsingle", 0x007c],
  ["vextenddouble", 0x2016],
];
