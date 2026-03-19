import type { Browser, BrowserContext } from "patchright";
import path from "path";

const PROFILE_DIR = path.join(process.env.LOCALAPPDATA ?? path.resolve("data"), "citemine-browser-profile");

/** Singleton persistent browser context — shared for HTML scraping (retains CF cookies) */
let contextPromise: Promise<BrowserContext> | null = null;

export function getBrowserContext(): Promise<BrowserContext> {
  if (contextPromise != null) return contextPromise;
  const p = launchContext();
  contextPromise = p;
  p.catch(() => {
    if (contextPromise === p) contextPromise = null;
  });
  return p;
}

async function launchContext(): Promise<BrowserContext> {
  const { chromium } = await import("patchright");
  return chromium.launchPersistentContext(PROFILE_DIR, {
    headless: true,
    viewport: { width: 1280, height: 900 },
    args: ["--disable-blink-features=AutomationControlled"],
  });
}

/** Singleton plain browser — used by BrowserDownload (needs acceptDownloads per-context) */
let browserPromise: Promise<Browser> | null = null;

export function getBrowser(): Promise<Browser> {
  if (browserPromise != null) return browserPromise;
  const p = launchBrowser();
  browserPromise = p;
  p.catch(() => {
    if (browserPromise === p) browserPromise = null;
  });
  return p;
}

async function launchBrowser(): Promise<Browser> {
  const { chromium } = await import("patchright");
  return chromium.launch({ headless: true, args: ["--disable-blink-features=AutomationControlled"] });
}

/** Shutdown all browser instances (call on process exit) */
export async function closeBrowser(): Promise<void> {
  await Promise.allSettled([contextPromise?.then((ctx) => ctx.close()), browserPromise?.then((b) => b.close())]);
  contextPromise = null;
  browserPromise = null;
}
