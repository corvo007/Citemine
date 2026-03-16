import type { Browser } from "patchright";

/** Singleton browser instance shared across browser-based providers */
let browserPromise: Promise<Browser> | null = null;

export function getBrowser(): Promise<Browser> {
  if (browserPromise != null) return browserPromise;
  const p = launchBrowser();
  browserPromise = p;
  // Reset on rejection so next call retries instead of returning cached rejected promise
  p.catch(() => {
    if (browserPromise === p) browserPromise = null;
  });
  return p;
}

async function launchBrowser(): Promise<Browser> {
  const { chromium } = await import("patchright");
  return chromium.launch({ headless: true });
}

/** Shutdown the singleton browser instance (call on process exit) */
export async function closeBrowser(): Promise<void> {
  if (browserPromise != null) {
    const browser = await browserPromise;
    await browser.close();
    browserPromise = null;
  }
}
