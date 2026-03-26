/**
 * PoC: Patchright 持久化 Profile + ScienceDirect 全文提取
 *
 * Usage:
 *   npx tsx scripts/test-elsevier-download.ts login            # 打开浏览器登录
 *   npx tsx scripts/test-elsevier-download.ts <DOI_or_URL>     # 提取 HTML 全文
 *
 * login: 打开系统 Chrome 到 ScienceDirect，手动登录学校账号，关窗口退出。
 * <DOI_or_URL>: 导航到论文页面，直接从 HTML 提取全文（跳过 PDF+OCR）。
 */

import { chromium } from "patchright";
import { existsSync, mkdirSync } from "fs";
import { writeFile } from "fs/promises";
import path from "path";

// 用 channel:"chrome" 已验证的 profile（有 Cloudflare cookie + 学校登录态）
const PROFILE_DIR = path.join(process.env.LOCALAPPDATA ?? path.resolve("data"), "citemine-browser-profile");
const OUTPUT_DIR = path.resolve("data/test-downloads");

/** DOI → full URL */
function resolveUrl(input: string): string {
  if (input.startsWith("http")) return input;
  const doi = input.replace(/^doi:\s*/i, "");
  return `https://doi.org/${doi}`;
}

async function launchContext(acceptDownloads = false) {
  return chromium.launchPersistentContext(PROFILE_DIR, {
    channel: "chrome", // 系统 Chrome：真实 TLS 指纹 + profile 里有 Cloudflare cookie
    headless: false,
    acceptDownloads,
    viewport: { width: 1280, height: 900 },
  });
}

/** Wait for Cloudflare challenge to resolve. Returns true if passed. */
async function waitForCloudflare(page: import("patchright").Page): Promise<boolean> {
  // Wait for page to stabilize — either article content or Cloudflare challenge
  // "commit" returns too early, title might still be blank
  await Promise.race([
    page.waitForSelector("#body, .Body, h1 span.title-text, .title-text", { timeout: 15000 }),
    page.waitForSelector("#captcha-box, [id*='cf-chl-widget']", { timeout: 15000 }),
  ]).catch(() => {});

  // Now check what loaded
  if (!isChallengePage(await page.title())) return true;

  console.log("    检测到 Cloudflare 挑战，等待自动通过...");

  // Phase 1: auto-wait 15s (usually enough for turnstile auto-solve)
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(2000);
    if (await challengeResolved(page)) {
      console.log(`    Cloudflare 自动通过！(${(i + 1) * 2}s)`);
      await page.waitForSelector("h1, .title-text", { timeout: 10000 }).catch(() => {});
      return true;
    }
  }

  // Phase 2: needs manual interaction — wait up to 5 minutes
  console.log("    自动通过失败，请在浏览器中手动完成验证...");
  for (let i = 0; i < 150; i++) {
    await page.waitForTimeout(2000);
    if (await challengeResolved(page)) {
      console.log("    Cloudflare 手动通过！继续提取...");
      await page.waitForSelector("h1, .title-text", { timeout: 10000 }).catch(() => {});
      return true;
    }
  }

  return false;
}

function isChallengePage(title: string): boolean {
  return title.includes("请稍候") || title.includes("Just a moment") || title.includes("Checking");
}

async function challengeResolved(page: import("patchright").Page): Promise<boolean> {
  return !isChallengePage(await page.title());
}

async function login() {
  console.log("[login] 打开浏览器，请登录学校账号。关闭浏览器窗口即自动退出。\n");
  const context = await launchContext();
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto("https://www.sciencedirect.com/", { waitUntil: "domcontentloaded", timeout: 30000 });
  console.log("  已导航到 ScienceDirect（系统 Chrome）。");
  console.log("  登录路径：右上角 Sign in → Institutional access → 选学校 → CAS/Shibboleth\n");
  console.log("  登录完成后直接关闭浏览器窗口，Cookie 会自动保存。");
  await new Promise<void>((resolve) => context.on("close", resolve));
  console.log("\n浏览器已关闭。Profile 已保存到", PROFILE_DIR);
}

/**
 * 从 ScienceDirect 论文页面提取结构化全文。
 *
 * ScienceDirect DOM 结构：
 *   - 标题: h1.title-text, span.title-text
 *   - 作者: a.author (inside .author-group)
 *   - 摘要: div.abstract.author > div (class="abstract author")
 *   - 正文各节: section (inside div#body) > h2/h3 (标题) + p/div (内容)
 *   - 图表标题: .figure span.label + span.caption
 *   - 参考文献: ol.reference (inside section#bibliography)
 */
const EXTRACT_FULLTEXT_JS = `(() => {
  const result = { title: '', authors: [], abstract: '', sections: [], references: [] };

  // Title
  const titleEl = document.querySelector('h1 span.title-text') || document.querySelector('h1.title-text');
  if (titleEl) result.title = titleEl.textContent.trim();

  // Authors — try multiple patterns
  const authorEls = document.querySelectorAll('.author-group a.author, .AuthorGroups a[class*="author"], #author-group a');
  for (const a of authorEls) {
    const name = a.textContent.trim();
    if (name && !result.authors.includes(name)) result.authors.push(name);
  }

  // Abstract
  const absEl = document.querySelector('.abstract.author div')
    || document.querySelector('[id*="abstract"] div')
    || document.querySelector('.Abstracts .abstract div');
  if (absEl) result.abstract = absEl.textContent.trim();

  // Body: walk all headings in document order, collect text between them.
  // ScienceDirect uses nested <section> with <h2>/<h3> headings and <div> (not <p>) for paragraphs.
  const bodyEl = document.querySelector('#body') || document.querySelector('.Body');
  if (bodyEl) {
    // Collect all headings in order
    const headings = bodyEl.querySelectorAll('h2, h3, h4');
    if (headings.length > 0) {
      for (const heading of headings) {
        const headingText = heading.textContent.trim();
        const level = heading.tagName; // H2, H3, H4

        // Find the parent section of this heading
        const section = heading.closest('section');
        if (!section) continue;

        // Collect direct text content from this section (not from nested sub-sections)
        const paras = [];
        for (const child of section.children) {
          // Skip nested sections (they have their own headings)
          if (child.tagName === 'SECTION') continue;
          // Skip the heading itself
          if (child === heading) continue;
          // Skip figure/table elements (handle separately)
          if (child.classList.contains('figure') || child.classList.contains('table-wrapper')) continue;

          const text = child.textContent?.trim();
          if (text && text.length > 20) paras.push(text);
        }

        // Collect figure/table captions within this section (not nested)
        for (const fig of section.querySelectorAll(':scope > .figure, :scope > .table-wrapper, :scope > div > .figure, :scope > div > .table-wrapper')) {
          const label = fig.querySelector('.label');
          const caption = fig.querySelector('.caption, figcaption');
          if (label || caption) {
            const text = ((label?.textContent || '') + ' ' + (caption?.textContent || '')).trim();
            if (text) paras.push('[Figure/Table] ' + text);
          }
        }

        if (paras.length > 0) {
          result.sections.push({
            heading: (level === 'H3' || level === 'H4' ? '  ' : '') + headingText,
            text: paras.join('\\n\\n')
          });
        }
      }
    }

    // Fallback: if no sections found via headings, grab all text content
    if (result.sections.length === 0) {
      const text = bodyEl.textContent.trim();
      if (text.length > 100) {
        result.sections.push({ heading: '(Full text)', text });
      }
    }
  }

  // References
  const refList = document.querySelector('#bibliography ol, .References ol, [class*="reference"] ol');
  if (refList) {
    for (const li of refList.querySelectorAll('li')) {
      const text = li.textContent.trim().replace(/\\s+/g, ' ');
      if (text) result.references.push(text);
    }
  }

  return result;
})()`;

interface ExtractedArticle {
  title: string;
  authors: string[];
  abstract: string;
  sections: Array<{ heading: string; text: string }>;
  references: string[];
}

async function scrape(input: string) {
  const url = resolveUrl(input);
  console.log(`[scrape] 目标: ${url}\n`);

  const context = await launchContext();
  const page = context.pages()[0] ?? (await context.newPage());

  try {
    console.log("[1] 导航到论文页面...");
    await page.goto(url, { waitUntil: "commit", timeout: 60000 });

    // Cloudflare challenge detection + wait
    const cfPassed = await waitForCloudflare(page);
    if (!cfPassed) {
      console.log("    Cloudflare 挑战未通过。浏览器保持打开，你可以手动解决后关窗口退出。");
      await new Promise<void>((resolve) => context.on("close", resolve));
      return;
    }

    const finalUrl = page.url();
    console.log(`    最终 URL: ${finalUrl}`);
    console.log(`    标题: ${await page.title()}`);

    // Check access
    const bodyText = await page.textContent("body");
    if (bodyText?.includes("Access Denied") || bodyText?.includes("not authorized")) {
      console.log("\n    访问被拒绝！机构登录可能未生效。");
      console.log("    浏览器保持打开，关闭窗口退出。");
      await new Promise<void>((resolve) => context.on("close", resolve));
      return;
    }

    // Wait for content to render (ScienceDirect uses lazy loading)
    console.log("\n[2] 等待全文加载...");
    try {
      await page.waitForSelector("#body, .Body", { timeout: 10000 });
    } catch {
      console.log("    未找到正文容器 (#body / .Body)。");
    }

    // Scroll down to trigger lazy loading
    console.log("    滚动页面触发懒加载...");
    await page.evaluate("window.scrollTo(0, document.body.scrollHeight / 2)");
    await page.waitForTimeout(2000);
    await page.evaluate("window.scrollTo(0, document.body.scrollHeight)");
    await page.waitForTimeout(2000);
    await page.evaluate("window.scrollTo(0, 0)");

    // DOM diagnostic — check what's actually on the page
    console.log("\n[3] DOM 诊断...");
    const diag = await page.evaluate(`(() => {
      const r = {};
      r.hasBody = !!document.querySelector('#body');
      r.hasDotBody = !!document.querySelector('.Body');
      r.hasShowFullText = !!document.querySelector('[class*="show-full-text"], [class*="ShowFullText"]');
      r.hasGetAccess = !!(document.body.textContent || '').match(/Get (full )?access|Sign in|Subscribe/i);

      // Check what's inside #body or .Body
      const bodyEl = document.querySelector('#body') || document.querySelector('.Body');
      if (bodyEl) {
        r.bodyChildTags = [...new Set([...bodyEl.children].map(c => c.tagName.toLowerCase()))];
        r.bodySections = bodyEl.querySelectorAll('section').length;
        r.bodyDivs = bodyEl.querySelectorAll('div').length;
        r.bodyPs = bodyEl.querySelectorAll('p').length;
        r.bodyH2s = [...bodyEl.querySelectorAll('h2')].map(h => h.textContent.trim().slice(0, 50));
        r.bodyH3s = [...bodyEl.querySelectorAll('h3')].map(h => h.textContent.trim().slice(0, 50));
        r.bodyTextLength = bodyEl.textContent.length;
        r.bodyFirst500 = bodyEl.textContent.trim().slice(0, 500);
      } else {
        r.bodyNote = 'No #body or .Body found';
        // Check other potential containers
        r.articleEl = !!document.querySelector('article');
        r.mainEl = !!document.querySelector('main');
        r.contentEl = !!document.querySelector('[class*="content"], [class*="article"]');
        // List all IDs in the page for debugging
        r.allIds = [...document.querySelectorAll('[id]')].map(e => e.id).filter(id => id.length < 40).slice(0, 30);
      }
      return r;
    })()`);
    console.log("    诊断结果:", JSON.stringify(diag, null, 2));

    // Extract
    console.log("\n[4] 提取全文...");
    const article = (await page.evaluate(EXTRACT_FULLTEXT_JS)) as ExtractedArticle;

    // Report
    console.log(`\n=== 提取结果 ===`);
    console.log(`标题: ${article.title}`);
    console.log(`作者: ${article.authors.join(", ")}`);
    console.log(`摘要: ${article.abstract.slice(0, 200)}${article.abstract.length > 200 ? "..." : ""}`);
    console.log(`正文段落数: ${article.sections.length} sections`);

    let totalChars = 0;
    for (const sec of article.sections) {
      const charCount = sec.text.length;
      totalChars += charCount;
      console.log(`  [${sec.heading || "(untitled)"}] ${charCount} chars`);
    }
    console.log(`参考文献: ${article.references.length} 条`);
    console.log(`全文总字符数: ${totalChars}`);

    // Save as markdown
    const md = formatMarkdown(article, finalUrl);
    const slug = article.title.slice(0, 60).replace(/[^a-zA-Z0-9]+/g, "-").replace(/-+$/, "");
    const savePath = path.join(OUTPUT_DIR, `${slug || "article"}-${Date.now()}.md`);
    await writeFile(savePath, md, "utf-8");
    console.log(`\n已保存 Markdown: ${savePath} (${(md.length / 1024).toFixed(1)} KB)`);

    // Keep browser open for inspection
    console.log("\n浏览器保持打开，关闭窗口退出。");
    await new Promise<void>((resolve) => context.on("close", resolve));
  } catch (err) {
    console.error("Error:", err instanceof Error ? err.message : err);
    console.log("\n浏览器保持打开。关闭窗口退出。");
    await new Promise<void>((resolve) => context.on("close", resolve));
  }
}

function formatMarkdown(article: ExtractedArticle, url: string): string {
  const lines: string[] = [];
  lines.push(`# ${article.title}\n`);
  if (article.authors.length > 0) lines.push(`**Authors:** ${article.authors.join(", ")}\n`);
  lines.push(`**Source:** ${url}\n`);

  if (article.abstract) {
    lines.push(`## Abstract\n`);
    lines.push(`${article.abstract}\n`);
  }

  for (const sec of article.sections) {
    if (sec.heading) lines.push(`## ${sec.heading}\n`);
    lines.push(`${sec.text}\n`);
  }

  if (article.references.length > 0) {
    lines.push(`## References\n`);
    for (const ref of article.references) {
      lines.push(`- ${ref}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

// ── Entry ──

if (!existsSync(PROFILE_DIR)) mkdirSync(PROFILE_DIR, { recursive: true });
if (!existsSync(OUTPUT_DIR)) mkdirSync(OUTPUT_DIR, { recursive: true });

const arg = process.argv[2];
console.log("=== Patchright + ScienceDirect HTML Full-Text Extraction ===\n");
console.log(`Profile:  ${PROFILE_DIR}`);
console.log(`Output:   ${OUTPUT_DIR}\n`);

if (arg == null || arg === "login") {
  login().catch((e) => { console.error("Fatal:", e); process.exit(1); });
} else {
  scrape(arg).catch((e) => { console.error("Fatal:", e); process.exit(1); });
}
