/**
 * PoC: 多出版商 HTML 全文抓取测试
 *
 * 对各大学术出版商的文章页面进行 HTML 全文提取测试。
 * 每个出版商选一篇 OA 论文，验证提取可行性。
 *
 * Usage:
 *   npx tsx scripts/test-publisher-scrape.ts            # 测试全部出版商
 *   npx tsx scripts/test-publisher-scrape.ts plos mdpi   # 只测指定出版商
 */

import { chromium } from "patchright";
import { existsSync, mkdirSync } from "fs";
import { writeFile } from "fs/promises";
import path from "path";

const PROFILE_DIR = path.join(process.env.LOCALAPPDATA ?? path.resolve("data"), "citemine-browser-profile");
const OUTPUT_DIR = path.resolve("data/test-downloads/publisher-test");

// ── Test articles: one OA article per publisher ──

interface PublisherTest {
  id: string;
  name: string;
  url: string;
  /** CSS selectors for content extraction, tried in order */
  bodySelectors: string[];
  headingSelectors: string[];
  abstractSelectors: string[];
  titleSelectors: string[];
  refSelectors: string[];
}

const PUBLISHERS: PublisherTest[] = [
  {
    id: "plos",
    name: "PLOS ONE",
    url: "https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0309800",
    bodySelectors: ["div#artText", "div.article-text", "div.article-content"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["div.abstract-content", "div.abstract.toc-section", "div[id*='abstract']"],
    titleSelectors: ["h1#artTitle", "h1.article-title"],
    refSelectors: ["ol.references li, div.references li"],
  },
  {
    id: "mdpi",
    name: "MDPI",
    url: "https://www.mdpi.com/2076-3417/12/24/12631",
    bodySelectors: ["div.html-body", "main", "article"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["section#html-abstract div.html-p", "div.art-abstract"],
    titleSelectors: ["h1.title", "h1.article-title"],
    refSelectors: ["section#html-references_list li, ol.references li"],
  },
  {
    id: "arxiv",
    name: "arXiv (ar5iv HTML)",
    url: "https://ar5iv.labs.arxiv.org/html/2301.00234",
    bodySelectors: ["article.ltx_document", "div.ltx_page_main", "main"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["div.ltx_abstract", "div.abstract"],
    titleSelectors: ["h1.ltx_title", "h1"],
    refSelectors: ["ul.ltx_biblist li, section.ltx_bibliography li"],
  },
  {
    id: "frontiers",
    name: "Frontiers",
    url: "https://www.frontiersin.org/journals/immunology/articles/10.3389/fimmu.2024.1488534/full",
    bodySelectors: ["div.JournalFullText", "div.article-section", "div#article-content", "main"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["div.JournalAbstract", "div.abstract", "section.abstract"],
    titleSelectors: ["h1.article-title", "h1"],
    refSelectors: ["div.References li, ol.ReferencesCited li"],
  },
  {
    id: "bmc",
    name: "BMC (BioMed Central)",
    url: "https://bmcbiol.biomedcentral.com/articles/10.1186/s12915-024-01824-1",
    bodySelectors: ["div.c-article-body", "main#main-content", "article"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["div#Abs1-content", "section[data-title='Abstract']"],
    titleSelectors: ["h1.c-article-title", "h1"],
    refSelectors: ["ol.c-article-references li, div#Bib1 li"],
  },
  {
    id: "nature",
    name: "Nature Communications (OA)",
    url: "https://www.nature.com/articles/s41467-024-55110-3",
    bodySelectors: ["div.c-article-body", "main#main-content", "article"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["div#Abs1-content", "div.c-article-section__content p:first-child"],
    titleSelectors: ["h1.c-article-title", "h1"],
    refSelectors: ["ol.c-article-references li, div#Bib1 li"],
  },
  {
    id: "springer",
    name: "Springer (OA)",
    url: "https://link.springer.com/article/10.1186/s13244-024-01794-6",
    bodySelectors: ["div.c-article-body", "main#main-content", "article"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["div#Abs1-content", "section[data-title='Abstract']"],
    titleSelectors: ["h1.c-article-title", "h1"],
    refSelectors: ["ol.c-article-references li, div#Bib1 li"],
  },
  {
    id: "sciencedirect",
    name: "ScienceDirect (Elsevier)",
    url: "https://www.sciencedirect.com/science/article/pii/S2589004224006527",
    bodySelectors: ["#body", ".Body"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: [".abstract.author div", "[id*='abstract'] div", ".Abstracts .abstract div"],
    titleSelectors: ["h1 span.title-text", "h1.title-text"],
    refSelectors: ["#bibliography ol li, .References ol li, [class*='reference'] ol li"],
  },
  {
    id: "wiley",
    name: "Wiley Online Library",
    url: "https://onlinelibrary.wiley.com/doi/10.1002/advs.202404809",
    bodySelectors: ["div.article-body-section", "section.article-section__content", "main", "article"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["div.article-section__content.en.main", "section.article-section--abstract", "div[class*='abstract']"],
    titleSelectors: ["h1.citation__title", "h1"],
    refSelectors: ["ul.rlist--references li, section.article-section--references li, ol.references li"],
  },
  {
    id: "taylor",
    name: "Taylor & Francis",
    url: "https://www.tandfonline.com/doi/full/10.1080/13543776.2024.2310619",
    bodySelectors: ["div.hlFld-Fulltext", "article", "main"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["div.abstractSection", "div.hlFld-Abstract"],
    titleSelectors: ["h1.citation__title", "span.NLM_article-title", "h1"],
    refSelectors: ["ul.references li, div.references li"],
  },
  {
    id: "oup",
    name: "Oxford University Press",
    url: "https://academic.oup.com/nar/article/52/D1/D419/7416609",
    bodySelectors: ["div.article-body", "div.widget-items", "main", "article"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["section.abstract", "div.abstract"],
    titleSelectors: ["h1.wi-article-title", "h1.article-title", "h1"],
    refSelectors: ["div.ref-list li, ol.cit-list li"],
  },
  {
    id: "ieee",
    name: "IEEE Xplore",
    url: "https://ieeexplore.ieee.org/document/10380602",
    bodySelectors: ["div.article-text", "section.article-body", "main", "article"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["div.abstract-text", "div[class*='abstract']"],
    titleSelectors: ["h1.document-title", "h1"],
    refSelectors: ["ol.references li, div.references li"],
  },
  {
    id: "pmc",
    name: "PubMed Central",
    url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC11003261/",
    bodySelectors: ["main", "article", "#mc", "#maincontent"],
    headingSelectors: ["h2, h3, h4"],
    abstractSelectors: ["div[id*='abstract'], .abstract, #eng-abstract"],
    titleSelectors: ["h1.content-title, h1.article-title, h1"],
    refSelectors: ["ol.ref-list li, div.ref-list li, section.ref-list li, ol.cit-list li"],
  },
];

// ── Generic extraction logic ──

interface ExtractionResult {
  publisher: string;
  url: string;
  title: string;
  abstractLen: number;
  bodyTextLen: number;
  sectionCount: number;
  headings: string[];
  refCount: number;
  error: string | null;
  durationMs: number;
}

/**
 * Build a JS snippet that extracts content using the given selector lists.
 * Returns it as a string for page.evaluate().
 */
function buildExtractorJs(pub: PublisherTest): string {
  return `(() => {
    const r = { title: '', abstractLen: 0, bodyTextLen: 0, sectionCount: 0, headings: [], refCount: 0 };

    // Title
    const titleSels = ${JSON.stringify(pub.titleSelectors)};
    for (const sel of titleSels) {
      const el = document.querySelector(sel);
      if (el?.textContent?.trim()) { r.title = el.textContent.trim(); break; }
    }

    // Abstract
    const absSels = ${JSON.stringify(pub.abstractSelectors)};
    for (const sel of absSels) {
      const el = document.querySelector(sel);
      if (el?.textContent?.trim().length > 50) { r.abstractLen = el.textContent.trim().length; break; }
    }

    // Body
    const bodySels = ${JSON.stringify(pub.bodySelectors)};
    let bodyEl = null;
    for (const sel of bodySels) {
      const el = document.querySelector(sel);
      if (el && el.textContent.trim().length > 200) { bodyEl = el; break; }
    }

    if (bodyEl) {
      r.bodyTextLen = bodyEl.textContent.trim().length;

      // Headings
      const headingSels = ${JSON.stringify(pub.headingSelectors)};
      for (const sel of headingSels) {
        for (const h of bodyEl.querySelectorAll(sel)) {
          const t = h.textContent.trim().slice(0, 60);
          if (t) r.headings.push(t);
        }
        if (r.headings.length > 0) break;
      }
      r.sectionCount = r.headings.length;
    }

    // References
    const refSels = ${JSON.stringify(pub.refSelectors)};
    for (const sel of refSels) {
      const items = document.querySelectorAll(sel);
      if (items.length > 0) { r.refCount = items.length; break; }
    }

    return r;
  })()`;
}

// ── Cloudflare / anti-bot handling ──

function isChallengePage(title: string): boolean {
  return /请稍候|Just a moment|Checking|Attention Required|Access Denied/i.test(title);
}

async function waitForContent(page: import("patchright").Page, pub: PublisherTest, timeoutMs = 30000): Promise<boolean> {
  const allSelectors = [...pub.bodySelectors, ...pub.titleSelectors].join(", ");
  const cfSelectors = "#captcha-box, [id*='cf-chl-widget'], .cf-challenge";

  // Wait for either real content or a challenge page
  await Promise.race([
    page.waitForSelector(allSelectors, { timeout: timeoutMs }),
    page.waitForSelector(cfSelectors, { timeout: timeoutMs }),
    page.waitForTimeout(timeoutMs),
  ]).catch(() => {});

  const title = await page.title();
  if (!isChallengePage(title)) return true;

  // Cloudflare detected — auto-wait up to 20s
  console.log(`      Cloudflare 挑战，等待自动通过...`);
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(2000);
    if (!isChallengePage(await page.title())) {
      console.log(`      Cloudflare 通过 (${(i + 1) * 2}s)`);
      await page.waitForSelector(allSelectors, { timeout: 10000 }).catch(() => {});
      return true;
    }
  }

  // Manual intervention — wait up to 2 minutes
  console.log(`      需要手动验证，请在浏览器中操作...`);
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(2000);
    if (!isChallengePage(await page.title())) {
      console.log(`      手动通过！`);
      await page.waitForSelector(allSelectors, { timeout: 10000 }).catch(() => {});
      return true;
    }
  }

  return false;
}

// ── Main test runner ──

async function testPublisher(
  page: import("patchright").Page,
  pub: PublisherTest,
): Promise<ExtractionResult> {
  const start = Date.now();
  const result: ExtractionResult = {
    publisher: pub.name,
    url: pub.url,
    title: "",
    abstractLen: 0,
    bodyTextLen: 0,
    sectionCount: 0,
    headings: [],
    refCount: 0,
    error: null,
    durationMs: 0,
  };

  try {
    console.log(`  [${pub.id}] 导航...`);
    await page.goto(pub.url, { waitUntil: "domcontentloaded", timeout: 45000 });

    const passed = await waitForContent(page, pub);
    if (!passed) {
      result.error = "Blocked (Cloudflare/anti-bot)";
      result.durationMs = Date.now() - start;
      return result;
    }

    // Scroll to trigger lazy loading
    await page.evaluate("window.scrollTo(0, document.body.scrollHeight / 3)");
    await page.waitForTimeout(1500);
    await page.evaluate("window.scrollTo(0, document.body.scrollHeight * 2 / 3)");
    await page.waitForTimeout(1500);
    await page.evaluate("window.scrollTo(0, 0)");

    // Extract
    const extractorJs = buildExtractorJs(pub);
    const data = (await page.evaluate(extractorJs)) as {
      title: string;
      abstractLen: number;
      bodyTextLen: number;
      sectionCount: number;
      headings: string[];
      refCount: number;
    };

    result.title = data.title;
    result.abstractLen = data.abstractLen;
    result.bodyTextLen = data.bodyTextLen;
    result.sectionCount = data.sectionCount;
    result.headings = data.headings.slice(0, 10); // first 10
    result.refCount = data.refCount;
  } catch (err) {
    result.error = err instanceof Error ? err.message.slice(0, 120) : String(err);
  }

  result.durationMs = Date.now() - start;
  return result;
}

async function main() {
  if (!existsSync(PROFILE_DIR)) mkdirSync(PROFILE_DIR, { recursive: true });
  if (!existsSync(OUTPUT_DIR)) mkdirSync(OUTPUT_DIR, { recursive: true });

  // Filter publishers if args provided
  const filterIds = process.argv.slice(2).map((a) => a.toLowerCase());
  const publishers =
    filterIds.length > 0 ? PUBLISHERS.filter((p) => filterIds.includes(p.id)) : PUBLISHERS;

  console.log(`=== 多出版商 HTML 全文抓取测试 ===\n`);
  console.log(`Profile: ${PROFILE_DIR}`);
  console.log(`测试 ${publishers.length} 个出版商\n`);

  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: "chrome",
    headless: false,
    viewport: { width: 1280, height: 900 },
  });

  const page = context.pages()[0] ?? (await context.newPage());
  const results: ExtractionResult[] = [];

  for (const pub of publishers) {
    console.log(`\n━━━ ${pub.name} ━━━`);
    const result = await testPublisher(page, pub);
    results.push(result);

    // Print result inline
    if (result.error) {
      console.log(`  ❌ 错误: ${result.error}`);
    } else {
      const status =
        result.bodyTextLen > 5000 ? "✅ 全文" : result.bodyTextLen > 500 ? "⚠️  部分" : "❌ 失败";
      console.log(`  ${status} | ${result.title.slice(0, 60)}`);
      console.log(
        `  正文: ${(result.bodyTextLen / 1024).toFixed(1)}KB | 摘要: ${result.abstractLen} chars | ${result.sectionCount} sections | ${result.refCount} refs | ${result.durationMs}ms`,
      );
      if (result.headings.length > 0) {
        console.log(`  章节: ${result.headings.slice(0, 5).join(" / ")}`);
      }
    }
  }

  // Summary table
  console.log("\n\n═══ 汇总 ═══\n");
  console.log(
    "出版商".padEnd(25) +
      "全文(KB)".padStart(10) +
      "摘要".padStart(8) +
      "章节".padStart(6) +
      "引用".padStart(6) +
      "耗时".padStart(8) +
      "  状态",
  );
  console.log("─".repeat(75));

  for (const r of results) {
    const status = r.error
      ? `❌ ${r.error.slice(0, 30)}`
      : r.bodyTextLen > 5000
        ? "✅ 全文"
        : r.bodyTextLen > 500
          ? "⚠️  部分"
          : "❌ 空";
    console.log(
      r.publisher.padEnd(25) +
        `${(r.bodyTextLen / 1024).toFixed(1)}`.padStart(10) +
        `${r.abstractLen}`.padStart(8) +
        `${r.sectionCount}`.padStart(6) +
        `${r.refCount}`.padStart(6) +
        `${r.durationMs}ms`.padStart(8) +
        `  ${status}`,
    );
  }

  // Save detailed JSON report
  const reportPath = path.join(OUTPUT_DIR, `publisher-test-${Date.now()}.json`);
  await writeFile(reportPath, JSON.stringify(results, null, 2), "utf-8");
  console.log(`\n详细报告: ${reportPath}`);

  console.log("\n浏览器保持打开，关闭窗口退出。");
  await new Promise<void>((resolve) => context.on("close", resolve));
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
