/**
 * Input text normalization and sanitization utilities.
 */

const MIN_REPEAT_LEN = 15;
const MIN_REPEAT_COUNT = 3;
const MAX_PASSES = 5;
const MAX_ANCHOR_PROBES = 16;

// Dual 26-bit prime moduli: MOD * MOD < 2^52 < Number.MAX_SAFE_INTEGER (2^53 - 1),
// so all intermediate products and combined 52-bit hash keys stay exact in IEEE-754 float64.
const MOD1 = 67_108_859;
const BASE1 = 131_071;
const MOD2 = 67_108_879;
const BASE2 = 131_101;

const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

function isWhitespaceCode(code: number): boolean {
  if (code === 0x20 || (code >= 0x09 && code <= 0x0d)) return true;
  if (code < 0x80) return false;
  return (
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

/** Whether a candidate repeated unit is legitimate structured markup that must not be collapsed. */
function isProtectedUnit(unit: string): boolean {
  if (!HAS_LETTER_OR_DIGIT.test(unit)) return true;
  if (!unit.includes("\n") && unit.startsWith("|") && unit.endsWith("|")) return true;
  return false;
}

/**
 * Single linear-time pass that folds runs of >= 3 consecutive identical units (length >= 15,
 * optionally separated by whitespace) down to a single copy.
 *
 * Uses dual-prime polynomial prefix hashes for O(1) substring equality pre-checks and bounds
 * per-position anchor probes to MAX_ANCHOR_PROBES, guaranteeing O(n) worst-case time on all inputs.
 */
function collapseOnce(text: string): string {
  const n = text.length;
  if (n < MIN_REPEAT_LEN * MIN_REPEAT_COUNT) return text;

  const h1 = new Int32Array(n + 1);
  const h2 = new Int32Array(n + 1);
  const p1 = new Int32Array(n + 1);
  const p2 = new Int32Array(n + 1);
  p1[0] = 1;
  p2[0] = 1;

  // prevNonWs[idx]: index right after the last non-whitespace char strictly before idx.
  const prevNonWs = new Int32Array(n + 1);
  let lastNonWsEnd = 0;
  for (let i = 0; i < n; i++) {
    prevNonWs[i] = lastNonWsEnd;
    const code = text.charCodeAt(i);
    if (!isWhitespaceCode(code)) lastNonWsEnd = i + 1;
    h1[i + 1] = ((h1[i] ?? 0) * BASE1 + code) % MOD1;
    h2[i + 1] = ((h2[i] ?? 0) * BASE2 + code) % MOD2;
    p1[i + 1] = ((p1[i] ?? 1) * BASE1) % MOD1;
    p2[i + 1] = ((p2[i] ?? 1) * BASE2) % MOD2;
  }
  prevNonWs[n] = lastNonWsEnd;

  // nextNonWs[idx]: index of the first non-whitespace char at or after idx (n if none).
  const nextNonWs = new Int32Array(n + 1);
  nextNonWs[n] = n;
  for (let i = n - 1; i >= 0; i--) {
    nextNonWs[i] = isWhitespaceCode(text.charCodeAt(i)) ? (nextNonWs[i + 1] ?? n) : i;
  }

  const subHash = (start: number, len: number): number => {
    const end = start + len;
    let v1 = ((h1[end] ?? 0) - (((h1[start] ?? 0) * (p1[len] ?? 1)) % MOD1)) % MOD1;
    if (v1 < 0) v1 += MOD1;
    let v2 = ((h2[end] ?? 0) - (((h2[start] ?? 0) * (p2[len] ?? 1)) % MOD2)) % MOD2;
    if (v2 < 0) v2 += MOD2;
    return v1 * MOD2 + v2;
  };

  // Index non-whitespace, non-low-surrogate starting positions by their 15-char anchor hash.
  const buckets = new Map<number, number[]>();
  const maxAnchorStart = n - MIN_REPEAT_LEN;
  for (let i = 0; i <= maxAnchorStart; i++) {
    const code = text.charCodeAt(i);
    if (isWhitespaceCode(code) || (code & 0xfc00) === 0xdc00) continue;
    const key = subHash(i, MIN_REPEAT_LEN);
    const list = buckets.get(key);
    if (list != null) {
      list.push(i);
    } else {
      buckets.set(key, [i]);
    }
  }

  const cursors = new Map<number, number>();
  const chunks: string[] = [];
  let copyFrom = 0;
  let changed = false;

  let i = 0;
  while (i <= maxAnchorStart) {
    const code = text.charCodeAt(i);
    if (isWhitespaceCode(code) || (code & 0xfc00) === 0xdc00) {
      i++;
      continue;
    }

    const key = subHash(i, MIN_REPEAT_LEN);
    const list = buckets.get(key);
    if (list == null || list.length < MIN_REPEAT_COUNT) {
      i++;
      continue;
    }

    let cursor = cursors.get(key) ?? 0;
    while (cursor < list.length && (list[cursor] ?? n) < i) cursor++;
    cursors.set(key, cursor);

    let matchedEnd = -1;
    let matchedUnitLen = 0;
    const probeEnd = Math.min(list.length, cursor + 1 + MAX_ANCHOR_PROBES);

    for (let p = cursor + 1; p < probeEnd; p++) {
      const j = list[p];
      if (j == null || j < i + MIN_REPEAT_LEN) continue;
      const end1 = prevNonWs[j] ?? 0;
      const unitLen = end1 - i;
      if (unitLen < MIN_REPEAT_LEN) continue;
      if (j + unitLen > n) break;

      const unitHash = subHash(i, unitLen);
      if (subHash(j, unitLen) !== unitHash) continue;

      const k = nextNonWs[j + unitLen] ?? n;
      if (k + unitLen > n || subHash(k, unitLen) !== unitHash) continue;

      const unit = text.slice(i, i + unitLen);
      if (isProtectedUnit(unit)) continue;
      if (text.slice(j, j + unitLen) !== unit || text.slice(k, k + unitLen) !== unit) continue;

      // Greedily consume all further consecutive copies of the same unit.
      let runEnd = k + unitLen;
      while (runEnd < n) {
        const nextPos = nextNonWs[runEnd] ?? n;
        if (nextPos + unitLen > n) break;
        if (subHash(nextPos, unitLen) !== unitHash) break;
        if (text.slice(nextPos, nextPos + unitLen) !== unit) break;
        runEnd = nextPos + unitLen;
      }

      matchedEnd = runEnd;
      matchedUnitLen = unitLen;
      break;
    }

    if (matchedEnd > 0) {
      if (i > copyFrom) chunks.push(text.slice(copyFrom, i));
      chunks.push(text.slice(i, i + matchedUnitLen));
      copyFrom = matchedEnd;
      i = matchedEnd;
      changed = true;
    } else {
      i++;
    }
  }

  if (!changed) return text;
  if (copyFrom < n) chunks.push(text.slice(copyFrom));
  return chunks.join("");
}

/**
 * Collapses accidental multi-paste repetitions in user query inputs.
 * When a user accidentally pastes the same phrase or paragraph 3+ times in a row,
 * this folds the repetition down to a single instance while leaving legitimate
 * multi-paragraph prompts, experimental memos, and Markdown tables intact.
 */
export function collapseRepeatedPaste(input: string): string {
  let text = input.trim();
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const next = collapseOnce(text);
    if (next === text) break;
    text = next;
  }
  return text;
}
