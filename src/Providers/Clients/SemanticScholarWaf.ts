/*
 * MIT License
 *
 * Copyright (c) 2025 xKiian/awswaf contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * Adapted from pytr-org/pytr@080bc590b1229c7a51e827ebbf1339f0d50b94ea,
 * whose pytr/awswaf implementation is vendored from xKiian/awswaf.
 */

import { createCipheriv, randomBytes, randomInt, randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";

export const NETWORK_BANDWIDTH_CHALLENGE = "ha9faaffd31b4d5ede2a2e19d2d7fd525f66fee61911511960dcbb52d3c48ce25";

const AES_KEY = Buffer.from("6f71a512b1e035eaab53d8be73120d3fb68a0ca346b9560aab3e5cdf753d5e98", "hex");
const DEFAULT_BANDWIDTH_SIZE = 0x400;

const DEFAULT_BANDWIDTH_SIZES: Readonly<Record<number, number>> = {
  1: DEFAULT_BANDWIDTH_SIZE,
  2: 0xa * 0x400,
  3: 0x64 * 0x400,
  4: 0x100000,
  5: 0xa * 0x100000,
};

// Only these three values are consumed by the WAF payload. This is the Windows
// Intel profile from pytr's webgl.json; the unused diagnostic fields are omitted.
const GPU_PROFILE = {
  vendor: "Google Inc. (Intel)",
  model: "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)",
  extensions:
    "ANGLE_instanced_arrays;EXT_blend_minmax;EXT_clip_control;EXT_color_buffer_half_float;EXT_depth_clamp;" +
    "EXT_disjoint_timer_query;EXT_float_blend;EXT_frag_depth;EXT_polygon_offset_clamp;EXT_shader_texture_lod;" +
    "EXT_texture_compression_bptc;EXT_texture_compression_rgtc;EXT_texture_filter_anisotropic;" +
    "EXT_texture_mirror_clamp_to_edge;EXT_sRGB;KHR_parallel_shader_compile;OES_element_index_uint;" +
    "OES_fbo_render_mipmap;OES_standard_derivatives;OES_texture_float;OES_texture_float_linear;" +
    "OES_texture_half_float;OES_texture_half_float_linear;OES_vertex_array_object;WEBGL_blend_func_extended;" +
    "WEBGL_color_buffer_float;WEBGL_compressed_texture_s3tc;WEBGL_compressed_texture_s3tc_srgb;" +
    "WEBGL_debug_renderer_info;WEBGL_debug_shaders;WEBGL_depth_texture;WEBGL_draw_buffers;WEBGL_lose_context;" +
    "WEBGL_multi_draw;WEBGL_polygon_mode",
} as const;

export interface ParsedWafScript {
  solutionField: string;
  metadataField: string;
  bandwidthSizes: Readonly<Record<number, number>>;
}

export interface WafInputs {
  challenge_type: string;
  difficulty: number;
  challenge: Record<string, unknown> & { input: string };
}

interface WafPayload {
  challenge: WafInputs["challenge"];
  checksum: string;
  solution: string | null;
  signals: Array<{ name: string; value: { Present: string } }>;
  existing_token: null;
  client: "Browser";
  domain: string;
  metrics: Array<{ name: string; value: number; unit: string }>;
}

export function parseWafChallengeScript(script: string): ParsedWafScript {
  const fieldMatch = script.match(/'verify'\s*,\s*'\w+'\s*:\s*'(solution_\w+)'\s*,\s*'\w+'\s*:\s*'(solution_\w+)'/);

  const sizeMatch = script.match(
    /case\s+0x1:return\s+(0x[0-9a-f]+);case\s+0x2:return[^;]*\((0x[0-9a-f]+),(0x[0-9a-f]+)\);case\s+0x3:return[^;]*\((0x[0-9a-f]+),(0x[0-9a-f]+)\);case\s+0x4:return[^;]*\((0x[0-9a-f]+),(0x[0-9a-f]+)\);case\s+0x5:return[^;]*\((0x[0-9a-f]+),(0x[0-9a-f]+)\)/,
  );

  let bandwidthSizes: Readonly<Record<number, number>> = DEFAULT_BANDWIDTH_SIZES;
  if (sizeMatch != null) {
    const values = sizeMatch.slice(1).map((value) => Number.parseInt(value ?? "", 16));
    if (values.length === 9 && values.every(Number.isFinite)) {
      bandwidthSizes = {
        1: values[0] ?? DEFAULT_BANDWIDTH_SIZE,
        2: (values[1] ?? 0xa) * (values[2] ?? DEFAULT_BANDWIDTH_SIZE),
        3: (values[3] ?? 0x64) * (values[4] ?? DEFAULT_BANDWIDTH_SIZE),
        4: (values[5] ?? 1) * (values[6] ?? 0x100000),
        5: (values[7] ?? 0xa) * (values[8] ?? 0x100000),
      };
    }
  }

  return {
    solutionField: fieldMatch?.[1] ?? "solution_data",
    metadataField: fieldMatch?.[2] ?? "solution_metadata",
    bandwidthSizes,
  };
}

export function buildWafPayload(
  inputs: WafInputs,
  domain: string,
  userAgent: string,
  parsedScript: ParsedWafScript,
): WafPayload {
  if (inputs.challenge_type !== NETWORK_BANDWIDTH_CHALLENGE) {
    throw new Error(`Unsupported S2 AWS WAF challenge type: ${inputs.challenge_type}`);
  }

  const { checksum, encryptedFingerprint } = buildFingerprint(userAgent);
  const solution = buildNetworkBandwidthSolution(inputs.difficulty, parsedScript.bandwidthSizes);

  return {
    challenge: inputs.challenge,
    checksum,
    solution,
    signals: [{ name: "Zoey", value: { Present: encryptedFingerprint } }],
    existing_token: null,
    client: "Browser",
    domain,
    metrics: [
      { name: "2", value: Math.random(), unit: "2" },
      { name: "100", value: 0, unit: "2" },
      { name: "101", value: 0, unit: "2" },
      { name: "102", value: 0, unit: "2" },
      { name: "103", value: 8, unit: "2" },
      { name: "104", value: 0, unit: "2" },
      { name: "105", value: 0, unit: "2" },
      { name: "106", value: 0, unit: "2" },
      { name: "107", value: 0, unit: "2" },
      { name: "108", value: 1, unit: "2" },
      { name: "undefined", value: 0, unit: "2" },
      { name: "110", value: 0, unit: "2" },
      { name: "111", value: 2, unit: "2" },
      { name: "112", value: 0, unit: "2" },
      { name: "undefined", value: 0, unit: "2" },
      { name: "3", value: 4, unit: "2" },
      { name: "7", value: 0, unit: "4" },
      { name: "1", value: 10 + Math.random() * 10, unit: "2" },
      { name: "4", value: 36.5, unit: "2" },
      { name: "5", value: Math.random(), unit: "2" },
      { name: "6", value: 50 + Math.random() * 10, unit: "2" },
      { name: "0", value: 130 + Math.random() * 10, unit: "2" },
      { name: "8", value: 1, unit: "4" },
    ],
  };
}

export function takeMultipartPayload(payload: WafPayload): { solution: string; metadata: string } {
  if (payload.solution == null) throw new Error("AWS WAF payload solution was already consumed");
  const solution = payload.solution;
  payload.solution = null;
  return { solution, metadata: JSON.stringify(payload) };
}

export function buildNetworkBandwidthSolution(
  difficulty: number,
  sizes: Readonly<Record<number, number>> = DEFAULT_BANDWIDTH_SIZES,
): string {
  const size = sizes[difficulty] ?? DEFAULT_BANDWIDTH_SIZE;
  return Buffer.alloc(size).toString("base64");
}

function buildFingerprint(userAgent: string): { checksum: string; encryptedFingerprint: string } {
  const timestamp = Date.now();
  const histogramBins = Array.from({ length: 256 }, () => randomInt(0, 40));
  histogramBins[0] = randomInt(14_473, 16_573);
  histogramBins[histogramBins.length - 1] = randomInt(14_473, 16_573);

  const fingerprint = {
    metrics: {
      fp2: 1,
      browser: 0,
      capabilities: 1,
      gpu: 7,
      dnt: 0,
      math: 0,
      screen: 0,
      navigator: 0,
      auto: 1,
      stealth: 0,
      subtle: 0,
      canvas: 5,
      formdetector: 1,
      be: 0,
    },
    start: timestamp,
    flashVersion: null,
    plugins: [
      { name: "PDF Viewer", str: "PDF Viewer " },
      { name: "Chrome PDF Viewer", str: "Chrome PDF Viewer " },
      { name: "Chromium PDF Viewer", str: "Chromium PDF Viewer " },
      { name: "Microsoft Edge PDF Viewer", str: "Microsoft Edge PDF Viewer " },
      { name: "WebKit built-in PDF", str: "WebKit built-in PDF " },
    ],
    dupedPlugins:
      "PDF Viewer Chrome PDF Viewer Chromium PDF Viewer Microsoft Edge PDF Viewer WebKit built-in PDF " +
      "||1920-1080-1032-24-*-*-*",
    screenInfo: "1920-1080-1032-24-*-*-*",
    referrer: "",
    userAgent,
    location: "",
    webDriver: false,
    capabilities: {
      css: {
        textShadow: 1,
        WebkitTextStroke: 1,
        boxShadow: 1,
        borderRadius: 1,
        borderImage: 1,
        opacity: 1,
        transform: 1,
        transition: 1,
      },
      js: {
        audio: true,
        geolocation: Math.random() < 0.5,
        localStorage: "supported",
        touch: false,
        video: true,
        webWorker: Math.random() < 0.5,
      },
      elapsed: 1,
    },
    gpu: {
      vendor: GPU_PROFILE.vendor,
      model: GPU_PROFILE.model,
      extensions: GPU_PROFILE.extensions.split(";"),
    },
    dnt: null,
    math: {
      tan: "-1.4214488238747245",
      sin: "0.8178819121159085",
      cos: "-0.5753861119575491",
    },
    automation: {
      wd: { properties: { document: [], window: [], navigator: [] } },
      phantom: { properties: { window: [] } },
    },
    stealth: { t1: 0, t2: 0, i: 1, mte: 0, mtd: false },
    crypto: {
      crypto: 1,
      subtle: 1,
      encrypt: true,
      decrypt: true,
      wrapKey: true,
      unwrapKey: true,
      sign: true,
      verify: true,
      digest: true,
      deriveBits: true,
      deriveKey: true,
      getRandomValues: true,
      randomUUID: true,
    },
    canvas: {
      hash: randomInt(645_172_295, 735_192_295),
      emailHash: null,
      histogramBins,
    },
    formDetected: false,
    numForms: 0,
    numFormElements: 0,
    be: { si: false },
    end: timestamp + 1,
    errors: [],
    version: "2.4.0",
    id: randomUUID(),
  };

  const serialized = Buffer.from(JSON.stringify(fingerprint), "utf8");
  const checksum = (crc32(serialized) >>> 0).toString(16).padStart(8, "0").toUpperCase();
  const plaintext = Buffer.concat([Buffer.from(checksum, "ascii"), Buffer.from("#"), serialized]);
  return { checksum, encryptedFingerprint: encryptFingerprint(plaintext) };
}

function encryptFingerprint(plaintext: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", AES_KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}::${tag.toString("hex")}::${ciphertext.toString("hex")}`;
}
