/**
 * Verify CSS selectors against real publisher pages.
 *
 * Checks two things:
 * 1. Do our existing body selectors (from selectors/*.ts) still match?
 * 2. Which "junk" selectors (nav/sidebar/recommendations) actually exist on each publisher?
 *
 * Usage:
 *   npx tsx scripts/verify-selectors.ts              # test all publishers
 *   npx tsx scripts/verify-selectors.ts nature wiley  # test specific publishers
 */

import { chromium } from "patchright";
import path from "path";

const PROFILE_DIR = path.join(process.env.LOCALAPPDATA ?? path.resolve("data"), "citemine-browser-profile");

// ── Test URLs: one OA article per publisher ──

interface TestCase {
  id: string;
  url: string;
  /** Body selectors from our selectors/*.ts files */
  bodySelectors: string[];
}

const TEST_CASES: TestCase[] = [
  {
    id: "nature",
    url: "https://www.nature.com/articles/s41467-024-55110-3",
    bodySelectors: ["div.c-article-body", "main#main-content", "article", "main"],
  },
  {
    id: "wiley",
    url: "https://onlinelibrary.wiley.com/doi/10.1002/advs.202404809",
    bodySelectors: ["div.article-body-section", "section.article-section__content", "main", "article"],
  },
  {
    id: "taylor",
    url: "https://www.tandfonline.com/doi/full/10.1080/13543776.2024.2310619",
    bodySelectors: ["div.hlFld-Fulltext", "main", "article", "div.article-body"],
  },
  {
    id: "oup",
    url: "https://academic.oup.com/nar/article/52/D1/D419/7416609",
    bodySelectors: ["div.article-body", "div.widget-items", "main", "article", "#ContentTab"],
  },
  {
    id: "pmc",
    url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC11003261/",
    bodySelectors: ["main", "article", "#mc", "#maincontent"],
  },
  {
    id: "frontiers",
    url: "https://www.frontiersin.org/journals/immunology/articles/10.3389/fimmu.2024.1488534/full",
    bodySelectors: ["div.JournalFullText", "div.article-section", "div#article-content", "main"],
  },
  {
    id: "plos",
    url: "https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0309800",
    bodySelectors: ["div#artText", "div.article-text", "div.article-content"],
  },
  {
    id: "bmc",
    url: "https://bmcbiol.biomedcentral.com/articles/10.1186/s12915-024-01824-1",
    bodySelectors: ["div.c-article-body", "main#main-content", "article"],
  },
  {
    id: "sciencedirect",
    url: "https://www.sciencedirect.com/science/article/pii/S2589004224006527",
    bodySelectors: ["#body", ".Body"],
  },
  {
    id: "mdpi",
    url: "https://www.mdpi.com/2076-3417/12/24/12631",
    bodySelectors: ["div.html-body", "main", "article"],
  },
];

// ── Candidate junk selectors to verify ──

const JUNK_CANDIDATES = [
  // Semantic HTML
  "nav",
  "aside",
  '[role="complementary"]',
  '[role="navigation"]',
  // Common patterns (proposed in design doc)
  ".recommendations",
  ".related-articles",
  ".related-content",
  ".article-metrics",
  ".subscribe",
  ".login",
  ".cookie-banner",
  ".footer",
  ".sidebar",
  ".share-access",
  ".access-options",
  // Additional candidates to test
  ".c-article-references",       // Nature refs section
  ".c-article-metrics",          // Nature metrics
  ".c-article-identifiers",      // Nature DOI box
  ".c-article-access-provider",  // Nature institution access
  ".c-article-sidebar",          // Nature sidebar
  ".c-recommendations",          // Nature recommendations
  ".article-aside",              // Generic
  ".article-header",             // Generic
  ".article-footer",             // Generic
  ".share-widget",               // Generic
  ".social-share",               // Generic
  ".citation-download",          // Generic
  ".jump-to-section",            // Generic ToC
  ".banner",                     // Generic
  "[data-component='article-container'] aside", // Nature aside inside article
  ".app-article-access",         // Nature access box
  ".c-article-supplementary",    // Nature supplementary
  ".c-article-associated-content", // Nature associated
  ".similar-content",            // Wiley/others
  ".related",                    // Generic
  ".metric-term",                // PLOS metrics
  "#figures-list",               // PLOS figure sidebar
  ".author-info",                // OUP author info box
  ".ref-list",                   // OUP refs (not junk, but test)
  ".article-nav",                // T&F
  ".toc-section",                // T&F table of contents
];

// ── Main ──

async function main() {
  const filterIds = process.argv.slice(2);
  const cases = filterIds.length > 0
    ? TEST_CASES.filter(t => filterIds.includes(t.id))
    : TEST_CASES;

  console.log(`\n🔍 Verifying selectors on ${cases.length} publisher(s)...\n`);

  const browser = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: true,
    args: ["--disable-blink-features=AutomationControlled"],
  });

  for (const tc of cases) {
    console.log(`\n${"═".repeat(70)}`);
    console.log(`  ${tc.id.toUpperCase()} — ${tc.url.slice(0, 70)}`);
    console.log(`${"═".repeat(70)}`);

    const page = await browser.newPage();
    try {
      await page.goto(tc.url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForTimeout(3000);

      // Check for Cloudflare
      const title = await page.title();
      if (/Just a moment|请稍候|Checking/i.test(title)) {
        console.log("  ⚠️  Cloudflare challenge detected, waiting 15s...");
        await page.waitForTimeout(15000);
      }

      // 1. Verify body selectors
      console.log("\n  📄 Body selectors:");
      for (const sel of tc.bodySelectors) {
        const result = await page.evaluate((s: string) => {
          const el = document.querySelector(s);
          if (!el) return null;
          const text = el.textContent ?? "";
          const childH2 = el.querySelectorAll("h2, h3").length;
          return {
            tag: el.tagName.toLowerCase(),
            className: el.className?.toString().slice(0, 80) ?? "",
            textLen: text.length,
            headings: childH2,
          };
        }, sel);
        if (result) {
          console.log(`    ✅ ${sel} → <${result.tag}> class="${result.className}" text=${result.textLen} headings=${result.headings}`);
        } else {
          console.log(`    ❌ ${sel} → NOT FOUND`);
        }
      }

      // 2. Scan for junk selectors
      console.log("\n  🗑️  Junk selectors found:");
      let junkFound = 0;
      for (const sel of JUNK_CANDIDATES) {
        const result = await page.evaluate((s: string) => {
          try {
            const els = document.querySelectorAll(s);
            if (els.length === 0) return null;
            const items = Array.from(els).slice(0, 3).map(el => ({
              tag: el.tagName.toLowerCase(),
              className: el.className?.toString().slice(0, 60) ?? "",
              textLen: (el.textContent ?? "").length,
              id: el.id?.slice(0, 40) ?? "",
            }));
            return { count: els.length, items };
          } catch {
            return null;
          }
        }, sel);
        if (result) {
          junkFound++;
          const preview = result.items.map(i =>
            `<${i.tag}${i.id ? "#" + i.id : ""}${i.className ? "." + i.className.split(" ")[0] : ""}> ${i.textLen}ch`
          ).join(", ");
          console.log(`    ✅ ${sel} (×${result.count}) → ${preview}`);
        }
      }
      if (junkFound === 0) {
        console.log("    (none matched)");
      }

      // 3. Find what's INSIDE the first matching body selector that ISN'T article content
      const firstBody = tc.bodySelectors[0];
      console.log(`\n  🔎 Non-content elements inside "${firstBody}":`);
      const innerJunk = await page.evaluate((bodySel: string) => {
        const body = document.querySelector(bodySel);
        if (!body) return ["(body not found)"];
        const found: string[] = [];
        // Check for elements that are likely NOT article content
        const suspects = body.querySelectorAll(
          "nav, aside, [role='complementary'], [role='navigation'], " +
          "div[class*='recommend'], div[class*='related'], div[class*='similar'], " +
          "div[class*='metric'], div[class*='share'], div[class*='social'], " +
          "div[class*='subscribe'], div[class*='access'], div[class*='login'], " +
          "div[class*='sidebar'], div[class*='footer'], div[class*='banner'], " +
          "div[class*='cookie'], div[class*='consent'], div[class*='nav'], " +
          "div[class*='cite-download'], div[class*='supplementary']"
        );
        for (const el of suspects) {
          const cls = el.className?.toString() ?? "";
          const id = el.id ?? "";
          const textLen = (el.textContent ?? "").length;
          found.push(`<${el.tagName.toLowerCase()}${id ? "#" + id : ""} class="${cls.slice(0, 70)}"> ${textLen}ch`);
        }
        return found.length > 0 ? found.slice(0, 15) : ["(none found — body is clean)"];
      }, firstBody);

      for (const line of innerJunk) {
        console.log(`    ${line}`);
      }

    } catch (err) {
      console.log(`  ❌ ERROR: ${(err as Error).message}`);
    } finally {
      await page.close();
    }
  }

  await browser.close();
  console.log("\n✅ Done.\n");
}

main().catch(console.error);
