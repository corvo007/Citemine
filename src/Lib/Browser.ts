import type { Browser } from "patchright";

/** Singleton browser instance shared across browser-based providers */
let browserInstance: Browser | null = null;

export async function getBrowser(): Promise<Browser> {
  if (browserInstance !== null && browserInstance.isConnected()) {
    return browserInstance;
  }

  const { chromium } = await import("patchright");
  browserInstance = await chromium.launch({ headless: true });
  return browserInstance;
}

/** Shutdown the singleton browser instance (call on process exit) */
export async function closeBrowser(): Promise<void> {
  if (browserInstance !== null) {
    await browserInstance.close();
    browserInstance = null;
  }
}
