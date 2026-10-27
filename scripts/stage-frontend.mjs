import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const source = join(dirname(fileURLToPath(import.meta.url)), "..", "frontend", "dist");

export function stageFrontend(resources) {
  if (!existsSync(join(source, "index.html"))) {
    throw new Error("Build the frontend first: yarn --cwd frontend install --frozen-lockfile && yarn --cwd frontend build");
  }
  mkdirSync(resources, { recursive: true });
  cpSync(source, join(resources, "frontend"), { recursive: true });
}
