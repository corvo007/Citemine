/**
 * Generates a lowercase hexadecimal short random ID that works in both secure (HTTPS / localhost)
 * and non-secure (LAN HTTP) browser contexts where `crypto.randomUUID` is unavailable.
 *
 * Priority: `globalThis.crypto?.randomUUID?.()` -> `globalThis.crypto?.getRandomValues?.()` -> `Math.random()`.
 */
export function randomShortId(length = 8): string {
  if (length <= 0) return "";
  const cryptoObj = globalThis.crypto;
  if (typeof cryptoObj?.randomUUID === "function") {
    const hex = cryptoObj.randomUUID().replace(/-/g, "");
    if (hex.length >= length) return hex.slice(0, length);
  }
  if (typeof cryptoObj?.getRandomValues === "function") {
    const byteCount = Math.ceil(length / 2);
    const bytes = new Uint8Array(byteCount);
    cryptoObj.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, length);
  }
  let out = "";
  while (out.length < length) {
    out += Math.floor(Math.random() * 0x100000000)
      .toString(16)
      .padStart(8, "0");
  }
  return out.slice(0, length);
}
