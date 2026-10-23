/** Named entities seen in JATS/Crossref payloads; numeric references are decoded generically. */
const NAMED_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&ndash;": "–",
  "&mdash;": "—",
  "&nbsp;": " ",
  "&ensp;": " ",
  "&emsp;": " ",
  "&alpha;": "α",
  "&beta;": "β",
  "&gamma;": "γ",
  "&delta;": "δ",
  "&epsilon;": "ε",
  "&zeta;": "ζ",
  "&eta;": "η",
  "&theta;": "θ",
  "&kappa;": "κ",
  "&lambda;": "λ",
  "&mu;": "μ",
  "&micro;": "µ",
  "&pi;": "π",
  "&sigma;": "σ",
  "&tau;": "τ",
  "&omega;": "ω",
  "&deg;": "°",
  "&plusmn;": "±",
  "&times;": "×",
  "&divide;": "÷",
  "&le;": "≤",
  "&ge;": "≥",
  "&ne;": "≠",
  "&asymp;": "≈",
  "&prime;": "′",
  "&Prime;": "″",
  "&infin;": "∞",
  "&rarr;": "→",
  "&larr;": "←",
  "&harr;": "↔",
  "&lsquo;": "‘",
  "&rsquo;": "’",
  "&ldquo;": "“",
  "&rdquo;": "”",
  "&hellip;": "…",
  "&trade;": "™",
  "&reg;": "®",
  "&copy;": "©",
  "&sup2;": "²",
  "&sup3;": "³",
};
const ENTITY_RE = new RegExp(
  Object.keys(NAMED_ENTITIES)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|"),
  "g",
);

/** Decode XML/HTML entities in text; `&amp;` is decoded last so `&amp;lt;` yields `&lt;`, not `<`. */
export function decodeHtmlEntities(text: string): string {
  return text
    .replace(ENTITY_RE, (m) => (m === "&amp;" ? m : (NAMED_ENTITIES[m] ?? m)))
    .replace(/&#x([\da-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}
