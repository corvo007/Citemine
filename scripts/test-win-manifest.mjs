import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyWindowsManifest,
  compareSdkVersionDirs,
  findWindowsMtExe,
  hasExpectedManifestSettings,
  verifyWindowsManifest,
} from "./win-manifest.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const manifestFile = join(here, "citemine.win.manifest");

describe("citemine.win.manifest", () => {
  it("declares longPathAware=true and activeCodePage=UTF-8", () => {
    const xml = readFileSync(manifestFile, "utf8");
    assert.equal(hasExpectedManifestSettings(xml), true);
  });

  it("rejects manifests missing either required setting", () => {
    assert.equal(hasExpectedManifestSettings("<assembly><longPathAware>true</longPathAware></assembly>"), false);
    assert.equal(hasExpectedManifestSettings("<assembly><activeCodePage>UTF-8</activeCodePage></assembly>"), false);
  });
});

describe("findWindowsMtExe", () => {
  it("selects the highest Windows SDK version directory when mt.exe is not on PATH", () => {
    assert.ok(compareSdkVersionDirs("10.0.22621.0", "10.0.19041.0") > 0);
    const chosen = findWindowsMtExe({
      execFileSync: () => {
        throw new Error("not on PATH");
      },
      kitsBinRoot: "/kits",
      existsSync: (p) => p === "/kits" || p === "/kits/10.0.22621.0/x64/mt.exe" || p === "/kits/10.0.19041.0/x64/mt.exe",
      readdirSync: () => ["10.0.19041.0", "10.0.22621.0", "arm64"],
    });
    assert.equal(chosen, "/kits/10.0.22621.0/x64/mt.exe");
  });
});

describe("applyWindowsManifest & verifyWindowsManifest", () => {
  it("merges existing manifest and verifies readback", () => {
    const work = mkdtempSync(join(tmpdir(), "citemine-manifest-test-"));
    try {
      const calls = [];
      const mockExec = (bin, args) => {
        calls.push([bin, args]);
        const outArg = args.find((a) => a.startsWith("-out:"));
        if (outArg != null) {
          const outPath = outArg.slice("-out:".length);
          if (outPath.endsWith("existing.win.manifest")) {
            writeFileSync(outPath, "<assembly><trustInfo/></assembly>", "utf8");
          } else {
            writeFileSync(outPath, readFileSync(manifestFile, "utf8"), "utf8");
          }
        }
        return "";
      };

      const applied = applyWindowsManifest("citemine.exe", manifestFile, work, {
        mtExe: "mt.exe",
        execFileSync: mockExec,
        isCi: true,
      });
      assert.equal(applied.applied, true);
      assert.equal(applied.mergedExisting, true);
      assert.equal(calls.length, 2);
      assert.ok(calls[1][1].includes(manifestFile));

      const verified = verifyWindowsManifest("citemine.exe", work, {
        mtExe: "mt.exe",
        execFileSync: mockExec,
      });
      assert.equal(hasExpectedManifestSettings(verified), true);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it("throws in CI and skips locally when mt.exe is missing", () => {
    const work = mkdtempSync(join(tmpdir(), "citemine-manifest-missing-"));
    try {
      assert.throws(
        () => applyWindowsManifest("citemine.exe", manifestFile, work, { mtExe: null, isCi: true }),
        /mt\.exe not found in CI/,
      );
      const local = applyWindowsManifest("citemine.exe", manifestFile, work, { mtExe: null, isCi: false });
      assert.equal(local.applied, false);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
