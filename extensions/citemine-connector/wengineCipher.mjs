// AES-128-CFB128 host codec for Wengine WebVPN gateways (adapted from lcandy2/webvpn-converter, MIT).
// Bundled into wengineCipher.js via scripts/build-connector.mjs because WebCrypto does not support AES-CFB.
import aesjs from "aes-js";

export const DEFAULT_WENGINE_KEY = "wrdvpnisthebest!";
export const DEFAULT_WENGINE_IV = "wrdvpnisthebest!";

const { utf8, hex } = aesjs.utils;
const AesCfb = aesjs.ModeOfOperation.cfb;

function padRight(text, segmentSize) {
  const remainder = text.length % segmentSize;
  const appendLength = remainder === 0 ? segmentSize : segmentSize - remainder;
  return text.padEnd(text.length + appendLength, "0");
}

function keyIvBytes(key, iv) {
  const k = utf8.toBytes(String(key || DEFAULT_WENGINE_KEY));
  const v = utf8.toBytes(String(iv || DEFAULT_WENGINE_IV));
  if (k.length !== 16 || v.length !== 16) return null;
  return { k, v };
}

export function encryptWengineHost(host, key = DEFAULT_WENGINE_KEY, iv = DEFAULT_WENGINE_IV) {
  const pair = keyIvBytes(key, iv);
  if (!pair || !host) return null;
  const plain = String(host).trim().toLowerCase();
  const cfb = new AesCfb(pair.k, pair.v, 16);
  const encrypted = cfb.encrypt(utf8.toBytes(padRight(plain, 16)));
  return hex.fromBytes(pair.v) + hex.fromBytes(encrypted).slice(0, plain.length * 2);
}

export function decryptWengineHost(token, key = DEFAULT_WENGINE_KEY, iv = DEFAULT_WENGINE_IV) {
  const raw = String(token || "").trim().toLowerCase();
  if (raw.length <= 32 || raw.length % 2 !== 0 || !/^[0-9a-f]+$/.test(raw)) return null;
  const pair = keyIvBytes(key, iv);
  if (!pair) return null;
  // Wengine prefixes the 16-byte IV as 32 hex chars; decrypt using that prefix directly.
  const ivBytes = hex.toBytes(raw.slice(0, 32));
  const cipherHex = raw.slice(32);
  const textLen = cipherHex.length / 2;
  const cfb = new AesCfb(pair.k, ivBytes, 16);
  const decrypted = cfb.decrypt(hex.toBytes(padRight(cipherHex, 32)));
  const decoded = utf8.fromBytes(decrypted).slice(0, textLen).toLowerCase();
  if (!decoded || !/^[a-z0-9.-]+$/.test(decoded) || !decoded.includes(".")) return null;
  return decoded;
}
