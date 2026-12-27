import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import rootPackage from "@root/package.json" with { type: "json" };
import { log } from "@/Lib/Logger";
import { resolveDataDir, resolveResource } from "@/Lib/Paths";
import { CITEMINE_LICENSE, getDaemonEnvironment } from "@/Lib/Server/Version";
import { daemonAboutSchema, type DaemonAbout, type DaemonAboutDependency } from "@/Types/Daemon";

export const REPOSITORY_OWNER = "corvo007";
export const REPOSITORY_NAME = "Citemine";
export const REPOSITORY_URL = `https://github.com/${REPOSITORY_OWNER}/${REPOSITORY_NAME}`;
export const RELEASES_URL = `${REPOSITORY_URL}/releases`;

const CORE_DEPENDENCIES = ["@citemine/docext", "@lancedb/lancedb", "better-sqlite3", "hono"] as const;

type CoreDependencyName = (typeof CORE_DEPENDENCIES)[number];

const packageVersionSchema = z.object({ version: z.string().min(1) });

function candidatePackageJsonPaths(name: CoreDependencyName): string[] {
  const segments = name.split("/");
  if (typeof __CITEMINE_SEA__ !== "undefined" && __CITEMINE_SEA__) {
    return [join(dirname(process.execPath), "node_modules", ...segments, "package.json")];
  }
  if (typeof __CITEMINE_PACKAGED__ !== "undefined" && __CITEMINE_PACKAGED__) {
    const here = import.meta.dirname;
    return [
      join(here, "node_modules", ...segments, "package.json"),
      resolve(here, "..", "node_modules", ...segments, "package.json"),
    ];
  }
  const repoRoot = resolve(import.meta.dirname, "..", "..", "..");
  return [
    ...(name === "@citemine/docext" ? [join(repoRoot, "packages", "docext", "package.json")] : []),
    join(repoRoot, "node_modules", ...segments, "package.json"),
  ];
}

const warnedDeclaredOnly = new Set<CoreDependencyName>();

/**
 * The installed version, or the range package.json declares when no installed package.json is found
 * (a dependency the bundle inlines, such as hono): shown as a range, with a warning, so About never
 * presents the range's minimum as the shipped version.
 */
function readInstalledVersion(name: CoreDependencyName): string {
  for (const candidate of candidatePackageJsonPaths(name)) {
    if (!existsSync(candidate)) continue;
    const parsed = packageVersionSchema.safeParse(JSON.parse(readFileSync(candidate, "utf8")));
    if (parsed.success) return parsed.data.version;
  }
  const declared = rootPackage.dependencies[name];
  if (!warnedDeclaredOnly.has(name)) {
    warnedDeclaredOnly.add(name);
    log.warn({ module: "About" }, `No installed package.json for ${name}; showing the declared range ${declared}`);
  }
  return `${declared} (declared)`;
}

function collectCoreDependencies(): DaemonAboutDependency[] {
  return CORE_DEPENDENCIES.map((name) => ({
    name,
    version: readInstalledVersion(name),
  }));
}

/** Collects version, build metadata, core engine versions, and local paths for the About page. */
export async function getDaemonAbout(): Promise<DaemonAbout> {
  const environment = await getDaemonEnvironment();
  const dataDir = resolveDataDir();
  return daemonAboutSchema.parse({
    environment,
    license: CITEMINE_LICENSE,
    repositoryUrl: REPOSITORY_URL,
    releasesUrl: RELEASES_URL,
    dependencies: collectCoreDependencies(),
    paths: {
      dataDir,
      databasePath: join(dataDir, "app.db"),
      logDir: join(dataDir, "logs"),
      resourcesDir: resolveResource(),
      execPath: process.execPath,
    },
  });
}
