/**
 * Tier 3 出版商测试：Wiley / Taylor & Francis / OUP / IEEE
 *
 * 各找一篇有效文章，测试 HTML 抓取可行性
 */

import { chromium } from "patchright";
import { existsSync, mkdirSync } from "fs";
import path from "path";

const PROFILE_DIR = path.join(process.env.LOCALAPPDATA ?? path.resolve("data"), "citemine-browser-profile");

interface Tier3Test {
  id: string;
  name: string;
  url: string;
  selectors: {
    title: string[];
    abstract: string[];
    body: string[];
    figures: string[];
  };
}

const TIER3_TESTS: Tier3Test[] = [
  {
    id: "wiley",
    name: "Wiley - Advanced Science",
    url: "https://advanced.onlinelibrary.wiley.com/doi/10.1002/advs.202401861",
    selectors: {
      title: ["h1", ".citation__title"],
      abstract: [".article-section__abstract", "section.abstract", ".abstract"],
      body: ["article", "main", ".article-body"],
      figures: ["figure", ".figure", ".article-figure"],
    },
  },
  {
    id: "taylor",
    name: "Taylor & Francis - Drug Delivery",
    url: "https://www.tandfonline.com/doi/full/10.1080/17435889.2024.2426969",
    selectors: {
      title: ["h1", ".citation__title", "h1.NLM_article-title"],
      abstract: [".abstractSection", ".hlFld-Abstract", "div.abstract"],
      body: ["article", "main", "div.hlFld-Fulltext"],
      figures: ["figure", ".figure", ".table-image"],
    },
  },
  {
    id: "oup",
    name: "OUP - Nucleic Acids Research",
    url: "https://academic.oup.com/nar/article/52/D1/D480/6006196",
    selectors: {
      title: ["h1", ".wi-article-title", "h1.article-title"],
      abstract: ["section.abstract", "div.abstract", ".widget-items .abstract"],
      body: ["article", "main", "div.widget-items", "#ContentTab"],
      figures: ["figure", ".figure", ".fig"],
    },
  },
  {
    id: "ieee",
    name: "IEEE Xplore - Transformer",
    url: "https://ieeexplore.ieee.org/document/10297591",
    selectors: {
      title: ["h1", ".document-title"],
      abstract: [".abstract-text", "div.abstract", "section.abstract"],
      body: ["article", "main", ".document-details", "#article"],
      figures: ["figure", ".figure", ".img-wrap"],
    },
  },
];

async function main() {
  console.log("=== Tier 3 出版商测试 ===\n");

  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: "chrome",
    headless: false,
    viewport: { width: 1280, height: 900 },
  });
  const page = context.pages()[0] ?? (await context.newPage());

  for (const test of TIER3_TESTS) {
    console.log(`\n━━━ ${test.name} ━━━`);
    console.log(`URL: ${test.url}`);

    try {
      // Navigate
      await page.goto(test.url, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForTimeout(3000);

      // Check for Cloudflare
      const title = await page.title();
      if (title.includes("请稍候") || title.includes("Just a moment") || title.includes("Checking")) {
        console.log("  Cloudflare 检测中，等待 15s...");
        for (let i = 0; i < 8; i++) {
          await page.waitForTimeout(2000);
          const t = await page.title();
          if (!t.includes("请稍候") && !t.includes("Just a moment")) break;
        }
      }

      // Wait for page to stabilize after Cloudflare
      await page.waitForTimeout(3000);

      // Extract diagnostic info
      const diag = await page.evaluate((selectors) => {
        const r: Record<string, any> = {};

        try {
          // Title
          for (const sel of selectors.title) {
            const el = document.querySelector(sel);
            if (el?.textContent?.trim()) {
              r.title = el.textContent.trim().slice(0, 100);
              break;
            }
          }

          // Abstract
          for (const sel of selectors.abstract) {
            const el = document.querySelector(sel);
            if (el?.textContent?.trim() && el.textContent.length > 50) {
              r.abstractLen = el.textContent.trim().length;
              break;
            }
          }

          // Body
          for (const sel of selectors.body) {
            const el = document.querySelector(sel);
            if (el?.textContent && el.textContent.length > 500) {
              r.bodyLen = el.textContent.length;
              break;
            }
          }

          // Figures
          const figs: any[] = [];
          for (const sel of selectors.figures) {
            const figures = document.querySelectorAll(sel);
            for (const fig of figures) {
              try {
                const img = fig.querySelector("img");
                const src = img?.src || img?.getAttribute("data-src") || "";
                const captionEl = fig.querySelector("figcaption, .caption, .figure-caption");
                const caption = captionEl?.textContent?.trim() || "";
                if (src && !src.includes("icon") && !src.includes("logo")) {
                  figs.push({ src: src.slice(0, 100), caption: caption.slice(0, 80) });
                }
              } catch { /* skip */ }
            }
          }
          r.figures = figs.slice(0, 5);

          // Check for paywall / access denied
          const bodyText = document.body?.textContent || "";
          r.hasPaywall = /purchase|subscribe|sign in|get access|institutional login/i.test(bodyText);
          r.hasFullText = /full text|pdf|html|article body/i.test(bodyText) && (r.bodyLen || 0) > 1000;

          // All IDs for debugging
          r.allIds = [...document.querySelectorAll("[id]")].map((e) => e.id).filter((id) => id.length < 40).slice(0, 20);
        } catch (e) {
          r.error = String(e);
        }

        return r;
      }, test.selectors);

      console.log(`  标题: ${diag.title || "(not found)"}`);
      console.log(`  摘要: ${diag.abstractLen || 0} chars`);
      console.log(`  正文: ${diag.bodyLen || 0} chars`);
      console.log(`  图片: ${diag.figures?.length || 0}`);
      console.log(`  Paywall: ${diag.hasPaywall ? "⚠️ YES" : "✅ No"}`);
      console.log(`  Full text: ${diag.hasFullText ? "✅ YES" : "❌ No"}`);

      // For OUP - wait longer for Cloudflare redirect to complete
      if (test.id === "oup") {
        console.log("  [OUP] 等待 Cloudflare 跳转完成 (10s)...");
        await page.waitForTimeout(10000);
        const finalUrl = page.url();
        const finalTitle = await page.title();
        console.log(`  [OUP] 跳转后 URL: ${finalUrl.slice(0, 80)}`);
        console.log(`  [OUP] 跳转后标题: ${finalTitle.slice(0, 60)}`);
      }

      if (diag.figures?.length > 0) {
        console.log("  Figure samples:");
        for (const fig of diag.figures.slice(0, 3)) {
          console.log(`    - ${fig.caption.slice(0, 50)}`);
        }
      }

      // Try to scroll and get more content
      if (!diag.bodyLen || diag.bodyLen < 500) {
        console.log("  尝试滚动加载更多内容...");
        await page.evaluate("window.scrollTo(0, document.body.scrollHeight / 2)");
        await page.waitForTimeout(2000);
        await page.evaluate("window.scrollTo(0, document.body.scrollHeight)");
        await page.waitForTimeout(2000);

        const bodyAfterScroll = await page.evaluate(() => {
          const selectors = ["article", "main", ".article-body", ".document-details"];
          for (const sel of selectors) {
            const el = document.querySelector(sel);
            if (el?.textContent && el.textContent.length > 500) {
              return el.textContent.length;
            }
          }
          return document.body.textContent?.length || 0;
        });
        console.log(`  滚动后正文: ${bodyAfterScroll} chars`);
      }
    } catch (err) {
      console.log(`  ❌ 错误: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  console.log("\n\n所有测试完成！");
  console.log("浏览器保持打开，请检查各标签页内容。");
  console.log("关闭窗口退出。");
  await new Promise<void>((resolve) => context.on("close", resolve));
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
