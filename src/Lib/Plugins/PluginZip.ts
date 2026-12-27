/**
 * Safe zero-new-dependency `.zip` plugin extractor powered by `fflate`.
 *
 * Defenses enforced before touching the target `<pluginsDir>`:
 *   1. 4-byte `50 4B 03 04` local-file ZIP magic check (rejects HTML error pages & raw gzip streams)
 *   2. Archive size <= 15 MB, entry count <= 500, uncompressed bytes <= 50 MB (checked both pre- and post-inflate)
 *   3. Central Directory UNIX `S_IFLNK` (`0o120000`) symlink rejection (CVE-2026-19693 class defense)
 *   4. Path traversal (`..`, leading `/`, `\`, Windows drive letters, NUL) & file/directory collision rejection
 *   5. Depth-0 (`manifest.json`) or depth-1 (`<wrapper>/manifest.json`) anchor unwrapping into `.staging/<id>/`
 */

import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { unzipSync } from "fflate";
import { BadRequestError } from "@/Lib/Errors/ApiError";

export const MAX_PLUGIN_ZIP_BYTES = 15 * 1024 * 1024;
const MAX_PLUGIN_ZIP_ENTRIES = 500;
const MAX_PLUGIN_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

const ZIP_LOCAL_HEADER_MAGIC = 0x04034b50;
const ZIP_CENTRAL_DIR_MAGIC = 0x02014b50;
const ZIP_EOCD_MAGIC = 0x06054b50;
const UNIX_FILE_TYPE_MASK = 0o170000;
const UNIX_SYMLINK_MODE = 0o120000;

function readU16LE(buf: Uint8Array, offset: number): number {
  return (buf[offset] ?? 0) | ((buf[offset + 1] ?? 0) << 8);
}

function readU32LE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] ?? 0) |
      ((buf[offset + 1] ?? 0) << 8) |
      ((buf[offset + 2] ?? 0) << 16) |
      ((buf[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

/**
 * Scan the ZIP Central Directory before decompression to reject any entry carrying UNIX symlink mode bits
 * (`S_IFLNK = 0o120000`), which `fflate` does not expose in `UnzipFileInfo`.
 */
function assertNoZipSymlinks(zipBytes: Uint8Array): void {
  const minEocdOffset = Math.max(0, zipBytes.byteLength - 65_557);
  let eocdOffset = -1;
  for (let i = zipBytes.byteLength - 22; i >= minEocdOffset; i--) {
    if (readU32LE(zipBytes, i) === ZIP_EOCD_MAGIC) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new BadRequestError("Invalid or truncated ZIP archive (missing Central Directory)");
  }

  const totalEntries = readU16LE(zipBytes, eocdOffset + 10);
  const cdOffset = readU32LE(zipBytes, eocdOffset + 16);
  if (totalEntries > MAX_PLUGIN_ZIP_ENTRIES) {
    throw new BadRequestError(`ZIP archive exceeds maximum entry limit (${MAX_PLUGIN_ZIP_ENTRIES})`);
  }

  const seenCdLowerNames = new Set<string>();
  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > zipBytes.byteLength || readU32LE(zipBytes, cursor) !== ZIP_CENTRAL_DIR_MAGIC) {
      throw new BadRequestError("Corrupt ZIP Central Directory entry");
    }
    const nameLen = readU16LE(zipBytes, cursor + 28);
    const extraLen = readU16LE(zipBytes, cursor + 30);
    const commentLen = readU16LE(zipBytes, cursor + 32);
    const externalAttrs = readU32LE(zipBytes, cursor + 38);
    const unixMode = (externalAttrs >>> 16) & UNIX_FILE_TYPE_MASK;
    if (unixMode === UNIX_SYMLINK_MODE) {
      throw new BadRequestError("ZIP archive contains symbolic links, which are not allowed in plugins");
    }
    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > zipBytes.byteLength) {
      throw new BadRequestError("Truncated ZIP Central Directory filename");
    }
    const entryName = Buffer.from(zipBytes.subarray(cursor + 46, nameEnd)).toString("utf8");
    const trimmed = entryName.replace(/\/+$/, "");
    if (!entryName.endsWith("/") && trimmed.length > 0 && !isOsMetadataJunk(entryName)) {
      const lowerKey = entryName.toLowerCase();
      if (seenCdLowerNames.has(lowerKey)) {
        throw new BadRequestError(`Duplicate or case-colliding path "${entryName}" in plugin ZIP`);
      }
      seenCdLowerNames.add(lowerKey);
    }
    cursor = nameEnd + extraLen + commentLen;
  }
}

function isOsMetadataJunk(entryName: string): boolean {
  const parts = entryName.split("/");
  if (parts[0] === "__MACOSX") return true;
  const base = parts[parts.length - 1] ?? "";
  return base === ".DS_Store" || base.startsWith("._");
}

function validateSafeRelativeEntryPath(entryName: string): string[] {
  if (entryName.length === 0 || entryName.includes("\0") || entryName.includes("\\")) {
    throw new BadRequestError(`Unsafe path in plugin ZIP: "${entryName}"`);
  }
  if (entryName.startsWith("/") || /^[a-zA-Z]:/.test(entryName)) {
    throw new BadRequestError(`Absolute path not permitted in plugin ZIP: "${entryName}"`);
  }
  const segments = entryName.split("/");
  for (const seg of segments) {
    if (seg.length === 0 || seg === "." || seg === "..") {
      throw new BadRequestError(`Invalid path segment in plugin ZIP: "${entryName}"`);
    }
  }
  return segments;
}

function assertLexicallyInside(childPath: string, rootDir: string): void {
  const rel = relative(resolve(rootDir), resolve(childPath));
  if (rel.length === 0 || rel.startsWith("..") || isAbsolute(rel)) {
    throw new BadRequestError("Plugin archive entry escaped staging directory");
  }
}

export interface ExtractedPluginStage {
  stageDir: string;
  manifestRaw: unknown;
}

/**
 * Validate and extract a `.zip` plugin buffer into `<stagingRoot>/stage-<random>/`.
 * Caller owns deleting or renaming `stageDir` once validation succeeds.
 */
export function extractPluginZipToStaging(zipBytes: Uint8Array, stagingRoot: string): ExtractedPluginStage {
  if (zipBytes.byteLength < 4 || readU32LE(zipBytes, 0) !== ZIP_LOCAL_HEADER_MAGIC) {
    throw new BadRequestError("Uploaded file is not a valid ZIP archive");
  }
  if (zipBytes.byteLength > MAX_PLUGIN_ZIP_BYTES) {
    throw new BadRequestError(`Plugin ZIP exceeds maximum size of ${MAX_PLUGIN_ZIP_BYTES / (1024 * 1024)} MB`);
  }

  assertNoZipSymlinks(zipBytes);

  let seenFiles = 0;
  let declaredBytes = 0;
  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(zipBytes, {
      filter(file) {
        const normalized = file.name.replace(/\/+$/, "");
        if (file.name.endsWith("/")) {
          if (normalized.length > 0 && !isOsMetadataJunk(normalized)) {
            validateSafeRelativeEntryPath(normalized);
          }
          return false;
        }
        if (isOsMetadataJunk(file.name)) return false;
        validateSafeRelativeEntryPath(file.name);
        seenFiles++;
        if (seenFiles > MAX_PLUGIN_ZIP_ENTRIES) {
          throw new BadRequestError(`Plugin ZIP exceeds ${MAX_PLUGIN_ZIP_ENTRIES} files`);
        }
        declaredBytes += Math.max(0, file.originalSize);
        if (declaredBytes > MAX_PLUGIN_UNCOMPRESSED_BYTES) {
          throw new BadRequestError("Plugin ZIP uncompressed payload exceeds 50 MB limit");
        }
        return true;
      },
    });
  } catch (err) {
    if (err instanceof BadRequestError) throw err;
    throw new BadRequestError(`Failed to decompress plugin ZIP: ${err instanceof Error ? err.message : String(err)}`);
  }

  const rawEntries = Object.entries(unzipped);
  if (rawEntries.length === 0) {
    throw new BadRequestError("Plugin ZIP archive is empty");
  }

  let actualBytes = 0;
  for (const [, content] of rawEntries) {
    actualBytes += content.byteLength;
    if (actualBytes > MAX_PLUGIN_UNCOMPRESSED_BYTES) {
      throw new BadRequestError("Plugin ZIP uncompressed payload exceeds 50 MB limit");
    }
  }

  // Locate depth-0 (`manifest.json`) or depth-1 (`<wrapper>/manifest.json`) anchor.
  const manifestCandidates = rawEntries
    .map(([path]) => path.split("/"))
    .filter((parts) => (parts.length === 1 || parts.length === 2) && parts[parts.length - 1] === "manifest.json");

  if (manifestCandidates.length === 0) {
    throw new BadRequestError("Plugin ZIP must contain manifest.json at root or inside a single top-level folder");
  }
  if (manifestCandidates.length > 1) {
    throw new BadRequestError("Plugin ZIP contains multiple manifest.json files");
  }

  const anchor = manifestCandidates[0];
  const wrapperPrefix = anchor != null && anchor.length === 2 ? `${anchor[0]}/` : "";

  // Build unwrapped relative file map and reject file/directory or case-insensitive name collisions.
  const unwrappedFiles = new Map<string, Uint8Array>();
  const lowerFiles = new Set<string>();
  const lowerParentDirs = new Set<string>();

  for (const [fullPath, bytes] of rawEntries) {
    if (wrapperPrefix.length > 0 && !fullPath.startsWith(wrapperPrefix)) {
      throw new BadRequestError(
        `All files in wrapped plugin ZIP must reside inside top-level folder "${wrapperPrefix.slice(0, -1)}/"`,
      );
    }
    const relPath = wrapperPrefix.length > 0 ? fullPath.slice(wrapperPrefix.length) : fullPath;
    const segments = validateSafeRelativeEntryPath(relPath);
    const lowerRel = relPath.toLowerCase();
    if (lowerFiles.has(lowerRel) || lowerParentDirs.has(lowerRel)) {
      throw new BadRequestError(`Duplicate or colliding path "${relPath}" in plugin ZIP`);
    }
    for (let i = 1; i < segments.length; i++) {
      const dirPrefix = segments.slice(0, i).join("/");
      const lowerPrefix = dirPrefix.toLowerCase();
      if (lowerFiles.has(lowerPrefix)) {
        throw new BadRequestError(`File/directory collision at "${dirPrefix}" in plugin ZIP`);
      }
      lowerParentDirs.add(lowerPrefix);
    }
    lowerFiles.add(lowerRel);
    unwrappedFiles.set(relPath, bytes);
  }

  const manifestBytes = unwrappedFiles.get("manifest.json");
  if (manifestBytes == null) {
    throw new BadRequestError("manifest.json missing after archive unwrapping");
  }

  let manifestRaw: unknown;
  try {
    manifestRaw = JSON.parse(Buffer.from(manifestBytes).toString("utf8"));
  } catch (err) {
    throw new BadRequestError(`manifest.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }

  mkdirSync(stagingRoot, { recursive: true });
  const stageDir = join(stagingRoot, `stage-${Date.now()}-${randomBytes(6).toString("hex")}`);
  mkdirSync(stageDir, { recursive: true });

  try {
    for (const [relPath, bytes] of unwrappedFiles) {
      const destPath = join(stageDir, ...relPath.split("/"));
      assertLexicallyInside(destPath, stageDir);
      mkdirSync(dirname(destPath), { recursive: true });
      writeFileSync(destPath, bytes);
    }
    return { stageDir, manifestRaw };
  } catch (err) {
    rmSync(stageDir, { recursive: true, force: true });
    throw err;
  }
}
