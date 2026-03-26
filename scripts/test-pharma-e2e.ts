/**
 * 端到端测试：药学 + 计算机方向，各 Tier 出版商
 *
 * 每个 Tier 选真实文章，验证：
 * 1. 文本全文提取
 * 2. 图片/figure 下载
 * 3. 结构化存储
 */

import { chromium } from "patchright";
import { existsSync, mkdirSync } from "fs";
import { writeFile } from "fs/promises";
import path from "path";

const PROFILE_DIR = path.join(process.env.LOCALAPPDATA ?? path.resolve("data"), "citemine-browser-profile");
const OUTPUT_DIR = path.resolve("data/test-downloads/e2e-test");

// ===== 真实测试文章（搜索得来）=====

interface TestArticle {
  id: string;
  tier: 1 | 2 | 3;
  field: "pharma" | "cs";
  name: string;
  source: "html" | "api";
  url: string;
  doi?: string;
  apiKey?: string;
  description: string;
}

const TEST_ARTICLES: TestArticle[] = [
  // === Tier 1: OA, easy access ===
  {
    id: "mdpi-pharma",
    tier: 1,
    field: "pharma",
    name: "MDPI - Drug Discovery",
    source: "html",
    url: "https://www.mdpi.com/1422-0067/25/6/3389",
    description: "Machine learning in drug discovery (Int J Mol Sci)",
  },
  {
    id: "plos-pharma",
    tier: 1,
    field: "pharma",
    name: "PLOS - Pharmacology",
    source: "html",
    url: "https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0313592",
    description: "Alpha-glucosidase inhibition (natural products)",
  },
  {
    id: "arxiv-transformer",
    tier: 1,
    field: "cs",
    name: "arXiv - Transformer",
    source: "html",
    url: "https://ar5iv.labs.arxiv.org/html/2410.02703",
    description: "Selective Attention improves Transformer",
  },
  // === Tier 2: Springer Nature OA ===
  {
    id: "nature-transformer",
    tier: 2,
    field: "cs",
    name: "Nature - Transformer/Brain",
    source: "api",
    url: "https://api.springernature.com/openaccess/jats",
    doi: "10.1038/s41467-024-49173-5",
    apiKey: "974c18ba3f18481950932676e87e7043",
    description: "Shared functional specialization in transformer-based language models",
  },
  {
    id: "bmc-pharma",
    tier: 2,
    field: "pharma",
    name: "BMC - Drug Target",
    source: "html",
    url: "https://bmcbiol.biomedcentral.com/articles/10.1186/s12915-024-01981-3",
    description: "Multi-view graph deep model for drug-target affinity prediction",
  },
  // === Tier 3: Elsevier API (需要 key) ===
  {
    id: "elsevier-pharma",
    tier: 3,
    field: "pharma",
    name: "ScienceDirect - Drug Delivery",
    source: "api",
    url: "https://api.elsevier.com/content/article",
    doi: "10.1016/j.jconrel.2024.01.001",
    apiKey: "91b0b2cde5b5102e9a1c6e5b67905940",
    description: "Journal of Controlled Release - drug delivery systems",
  },
];

// ===== 提取结果类型 =====

interface ExtractionResult {
  testId: string;
  tier: number;
  field: string;
  name: string;
  title: string;
  abstract: string;
  bodyText: string;
  sections: Array<{ heading: string; text: string }>;
  figures: Array<{
    id: string;
    caption: string;
    imgUrl: string;
    downloaded: boolean;
    localPath?: string;
  }>;
  references: string[];
  error?: string;
  durationMs: number;
}

// ===== HTML 抓取逻辑 =====

async function extractFromHtml(
  page: import("patchright").Page,
  article: TestArticle
): Promise<ExtractionResult> {
  const start = Date.now();
  const result: ExtractionResult = {
    testId: article.id,
    tier: article.tier,
    field: article.field,
    name: article.name,
    title: "",
    abstract: "",
    bodyText: "",
    sections: [],
    figures: [],
    references: [],
    durationMs: 0,
  };

  try {
    console.log(`  导航到 ${article.url}...`);
    await page.goto(article.url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(3000);

    // Cloudflare/anti-bot check
    const title = await page.title();
    if (title.includes("请稍候") || title.includes("Just a moment") || title.includes("Checking")) {
      console.log("    检测到 Cloudflare，等待 15s...");
      for (let i = 0; i < 8; i++) {
        await page.waitForTimeout(2000);
        const t = await page.title();
        if (!t.includes("请稍候") && !t.includes("Just a moment")) break;
      }
    }

    // Wait for content
    await page.waitForSelector("h1, article, main", { timeout: 15000 }).catch(() => {});

    // Scroll for lazy loading
    await page.evaluate("window.scrollTo(0, document.body.scrollHeight / 3)");
    await page.waitForTimeout(1500);
    await page.evaluate("window.scrollTo(0, document.body.scrollHeight * 2 / 3)");
    await page.waitForTimeout(1500);

    // Extract
    const data = await page.evaluate(() => {
      const r = {
        title: "",
        abstract: "",
        bodyText: "",
        sections: [] as Array<{ heading: string; text: string }>,
        figures: [] as Array<{ id: string; caption: string; imgUrl: string }>,
        references: [] as string[],
      };

      // Title
      const titleEl = document.querySelector("h1");
      if (titleEl) r.title = titleEl.textContent?.trim().slice(0, 200) || "";

      // Abstract
      const absSelectors = [".abstract", "section.abstract", "div.abstract", "[id*='abstract']"];
      for (const sel of absSelectors) {
        const el = document.querySelector(sel);
        if (el?.textContent && el.textContent.length > 50) {
          r.abstract = el.textContent.trim().slice(0, 1000);
          break;
        }
      }

      // Body
      const bodySelectors = ["article", "main", "#body", ".article-body", ".c-article-body", "div.article"];
      for (const sel of bodySelectors) {
        const el = document.querySelector(sel);
        if (el?.textContent && el.textContent.length > 500) {
          r.bodyText = el.textContent.trim().slice(0, 50000);
          break;
        }
      }

      // Sections
      for (const h of document.querySelectorAll("h2, h3")) {
        const heading = h.textContent?.trim() || "";
        if (heading.length > 3 && heading.length < 150) {
          let next = h.nextElementSibling;
          let text = "";
          while (next && !next.matches("h2, h3")) {
            if (next.textContent) text += next.textContent + " ";
            next = next.nextElementSibling;
          }
          if (text.length > 100) {
            r.sections.push({ heading, text: text.trim().slice(0, 1500) });
          }
        }
      }

      // Figures
      for (const fig of document.querySelectorAll("figure, .figure")) {
        const img = fig.querySelector("img");
        if (!img) continue;
        const src = img.src || img.getAttribute("data-src") || "";
        if (!src || src.includes("logo") || src.includes("icon")) continue;

        const caption = fig.querySelector("figcaption, .caption")?.textContent?.trim() || "";
        const id = fig.id || `fig-${r.figures.length + 1}`;
        r.figures.push({ id, caption: caption.slice(0, 200), imgUrl: src });
      }

      // References
      for (const li of document.querySelectorAll(".references li, ol.references li")) {
        const text = li.textContent?.trim();
        if (text && text.length > 10) r.references.push(text);
      }

      return r;
    });

    result.title = data.title;
    result.abstract = data.abstract;
    result.bodyText = data.bodyText;
    result.sections = data.sections.slice(0, 10);
    result.references = data.references.slice(0, 20);

    // Download figures
    const testDir = path.join(OUTPUT_DIR, article.id);
    if (!existsSync(testDir)) mkdirSync(testDir, { recursive: true });

    for (const fig of data.figures.slice(0, 5)) {
      try {
        // Resolve relative URLs
        let imgUrl = fig.imgUrl;
        if (imgUrl.startsWith("//")) imgUrl = "https:" + imgUrl;
        else if (imgUrl.startsWith("/")) {
          const urlObj = new URL(article.url);
          imgUrl = `${urlObj.protocol}//${urlObj.host}${imgUrl}`;
        }

        const response = await fetch(imgUrl);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const blob = await response.blob();
        const ext = imgUrl.match(/\.(jpg|jpeg|png|gif|webp)/i)?.[1] || "jpg";
        const filename = `${fig.id}.${ext}`;
        const filepath = path.join(testDir, filename);

        const arrayBuffer = await blob.arrayBuffer();
        await writeFile(filepath, Buffer.from(arrayBuffer));

        result.figures.push({ ...fig, downloaded: true, localPath: filepath });
      } catch {
        result.figures.push({ ...fig, downloaded: false });
      }
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }

  result.durationMs = Date.now() - start;
  return result;
}

// ===== API 调用逻辑 =====

async function fetchFromApi(article: TestArticle): Promise<ExtractionResult> {
  const start = Date.now();
  const result: ExtractionResult = {
    testId: article.id,
    tier: article.tier,
    field: article.field,
    name: article.name,
    title: "",
    abstract: "",
    bodyText: "",
    sections: [],
    figures: [],
    references: [],
    durationMs: 0,
  };

  try {
    if (article.id === "elsevier-pharma" && article.doi) {
      console.log(`  调用 Elsevier API: ${article.doi}`);
      const apiUrl = `${article.url}/doi/${article.doi}`;
      const response = await fetch(apiUrl, {
        headers: {
          "X-ELS-APIKey": article.apiKey || "",
          Accept: "text/xml",
        },
      });

      if (!response.ok) throw new Error(`API ${response.status}`);
      const xml = await response.text();

      result.title = xml.match(/<dc:title>([^<]+)/)?.[1] || "";
      result.abstract = xml.match(/<dc:description>([^<]+)/)?.[1] || "";
      result.bodyText = xml.slice(0, 30000);

      // Extract figure references
      const figMatches = xml.match(/<ce:figure[^>]*>/g);
      if (figMatches) {
        for (let i = 0; i < Math.min(figMatches.length, 5); i++) {
          result.figures.push({
            id: `fig${i + 1}`,
            caption: `Figure ${i + 1}`,
            imgUrl: `https://ars.els-cdn.com/content/image/${article.doi?.replace(/\//g, "-")}-gr${i + 1}_lrg.jpg`,
            downloaded: false,
          });
        }
      }
    } else if (article.id === "nature-transformer" && article.doi) {
      console.log(`  调用 Springer Nature API: ${article.doi}`);
      const apiUrl = `${article.url}?q=doi:${article.doi}&api_key=${article.apiKey}`;
      const response = await fetch(apiUrl);

      if (!response.ok) throw new Error(`API ${response.status}`);
      const xml = await response.text();

      result.title = xml.match(/<article-title>([^<]+)/)?.[1] || "";
      result.abstract = xml.match(/<abstract[^>]*>([\s\S]*?)<\/abstract>/)?.[1]?.replace(/<[^>]+>/g, "").trim().slice(0, 1000) || "";
      result.bodyText = xml.slice(0, 30000);

      const figMatches = xml.match(/<fig[^>]*>/g);
      if (figMatches) {
        for (let i = 0; i < Math.min(figMatches.length, 5); i++) {
          result.figures.push({
            id: `fig${i + 1}`,
            caption: `Figure ${i + 1}`,
            imgUrl: "",
            downloaded: false,
          });
        }
      }
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }

  result.durationMs = Date.now() - start;
  return result;
}

// ===== 主流程 =====

async function main() {
  if (!existsSync(OUTPUT_DIR)) mkdirSync(OUTPUT_DIR, { recursive: true });

  console.log("=== 端到端测试：药学 + 计算机方向 ===\n");
  console.log(`输出目录: ${OUTPUT_DIR}\n`);

  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: "chrome",
    headless: false,
    viewport: { width: 1280, height: 900 },
  });
  const page = context.pages()[0] ?? (await context.newPage());

  const results: ExtractionResult[] = [];

  for (const article of TEST_ARTICLES) {
    console.log(`\n━━━ [Tier ${article.tier}] ${article.name} ━━━`);
    console.log(`领域: ${article.field} | ${article.description}`);

    let result: ExtractionResult;
    if (article.source === "api") {
      result = await fetchFromApi(article);
    } else {
      result = await extractFromHtml(page, article);
    }
    results.push(result);

    // Print result
    if (result.error) {
      console.log(`  ❌ 错误: ${result.error}`);
    } else {
      const textSize = (result.bodyText.length / 1024).toFixed(1);
      const figDownloaded = result.figures.filter((f) => f.downloaded).length;
      console.log(`  ✅ ${result.title.slice(0, 60)}`);
      console.log(`  正文: ${textSize}KB | 摘要: ${result.abstract.length} chars | 章节: ${result.sections.length}`);
      console.log(`  图片: ${figDownloaded}/${result.figures.length} | 引用: ${result.references.length} | 耗时: ${result.durationMs}ms`);
    }
  }

  // Summary table
  console.log("\n\n═══ 汇总 ═══\n");
  console.log("测试".padEnd(22) + "领域".padStart(6) + "Tier".padStart(5) + "正文(KB)".padStart(10) + "图片".padStart(6) + "耗时".padStart(8) + " 状态");
  console.log("─".repeat(65));
  for (const r of results) {
    const status = r.error ? "❌" : "✅";
    const textSize = (r.bodyText.length / 1024).toFixed(1);
    console.log(
      r.name.slice(0, 22).padEnd(22) +
        r.field.padStart(6) +
        `${r.tier}`.padStart(5) +
        `${textSize}`.padStart(10) +
        `${r.figures.length}`.padStart(6) +
        `${r.durationMs}ms`.padStart(8) +
        `  ${status}`
    );
  }

  // Save report
  const reportPath = path.join(OUTPUT_DIR, `e2e-report-${Date.now()}.json`);
  await writeFile(reportPath, JSON.stringify(results, null, 2), "utf-8");
  console.log(`\n详细报告: ${reportPath}`);

  console.log("\n浏览器保持打开，关闭窗口退出。");
  await new Promise<void>((resolve) => context.on("close", resolve));
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
