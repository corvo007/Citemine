/**
 * WebVPN 测试 — 原版 Playwright（非 Patchright）
 * Usage: npx tsx scripts/test-webvpn-playwright.ts
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const WEBVPN_HOST = 'webvpn.cpu.edu.cn';
const WEBVPN_KEY = 'wrdvpnisthebest!';
const WEBVPN_IV = 'wrdvpnisthebest!';
const WEBVPN_BASE = `https://${WEBVPN_HOST}`;

function encryptHost(host: string): string {
  const keyBytes = Buffer.from(WEBVPN_KEY, 'utf8');
  const ivBytes = Buffer.from(WEBVPN_IV, 'utf8');
  const padded = host.padEnd(host.length + (16 - (host.length % 16)), '0');
  const cipher = crypto.createCipheriv('aes-128-cfb', keyBytes, ivBytes);
  cipher.setAutoPadding(false);
  const encrypted = Buffer.concat([cipher.update(padded, 'utf8'), cipher.final()]);
  return ivBytes.toString('hex') + encrypted.toString('hex').slice(0, host.length * 2);
}

function convertUrl(originalUrl: string): string {
  const url = new URL(originalUrl);
  const protocol = url.protocol.slice(0, -1);
  const host = url.host;
  const pathAndQuery = url.pathname + url.search + url.hash;
  const encryptedHost = encryptHost(host);
  if (url.port) return `${WEBVPN_BASE}/${protocol}-${url.port}/${encryptedHost}${pathAndQuery}`;
  return `${WEBVPN_BASE}/${protocol}/${encryptedHost}${pathAndQuery}`;
}

const TEST_PAPERS = [
  { name: 'PubMed', url: 'https://pubmed.ncbi.nlm.nih.gov/39106895/' },
  { name: 'Elsevier', url: 'https://www.sciencedirect.com/science/article/pii/S0169409X23004891' },
  { name: 'Springer', url: 'https://link.springer.com/article/10.1007/s11095-023-03548-9' },
  { name: 'Nature', url: 'https://www.nature.com/articles/s41573-023-00848-w' },
];

async function main() {
  // 用原版 playwright，不用 patchright
  const pw = await import('playwright');
  const outputDir = path.join(process.cwd(), 'data', 'webvpn-test');
  fs.mkdirSync(outputDir, { recursive: true });

  console.log('=== WebVPN 测试（原版 Playwright）===\n');

  const browser = await pw.chromium.launch({ headless: false });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  // 登录
  console.log('导航到 WebVPN 登录页...');
  await page.goto(`${WEBVPN_BASE}/login`, { timeout: 30000, waitUntil: 'domcontentloaded' });
  console.log(`当前页面: ${page.url()}`);
  console.log('\n请在浏览器中登录，登录成功后脚本自动继续...\n');

  try {
    await page.waitForURL(
      (url) => {
        const u = url.toString();
        return u.includes(WEBVPN_HOST) && !u.includes('/login') && !u.includes('/cas') && !u.includes('authserver');
      },
      { timeout: 300000 }
    );
  } catch {
    // CAS 可能多步跳转，放宽条件
    await page.waitForTimeout(5000);
  }
  console.log(`✓ 登录成功！当前: ${page.url()}\n`);

  // 提取 cookie
  const cookies = await context.cookies();
  const vpnCookies = cookies.filter(c => c.domain.includes('cpu.edu.cn'));
  console.log(`Cookie: ${vpnCookies.length} 个`);
  for (const c of vpnCookies) {
    console.log(`  ${c.name} = ${c.value.slice(0, 30)}...`);
  }
  console.log();

  // 逐个用浏览器访问（不是 fetch，是真实页面导航）
  for (const paper of TEST_PAPERS) {
    const converted = convertUrl(paper.url);
    console.log(`── ${paper.name} ──`);
    console.log(`  原始: ${paper.url}`);
    console.log(`  WebVPN: ${converted.slice(0, 100)}...`);

    try {
      const start = Date.now();
      const resp = await page.goto(converted, { timeout: 60000, waitUntil: 'domcontentloaded' });
      // 等页面加载完
      await page.waitForTimeout(3000);
      const elapsed = Date.now() - start;

      const status = resp?.status() ?? '?';
      const title = await page.title();
      const url = page.url();

      console.log(`  Status: ${status} | Title: ${title} | Time: ${elapsed}ms`);
      console.log(`  Final URL: ${url.slice(0, 120)}`);

      // 检查页面内容
      const info = await page.evaluate(() => {
        const text = document.body?.innerText || '';
        return {
          len: text.length,
          hasAbstract: /abstract/i.test(text),
          hasIntro: /introduction/i.test(text),
          hasLogin: /登录|login|sign.?in/i.test(text),
          hasError: /error|problem|denied|forbidden|403/i.test(text),
          hasPdf: !!document.querySelector('a[href*="pdf"], a[href*="PDF"]'),
          first200: text.slice(0, 200).replace(/\n+/g, ' '),
        };
      });

      if (info.hasLogin) {
        console.log(`  ⚠ 可能是登录页`);
      } else if (info.hasError) {
        console.log(`  ✗ 错误页面`);
      } else {
        console.log(`  文本: ${info.len} chars | Abstract: ${info.hasAbstract ? '✓' : '✗'} | Intro: ${info.hasIntro ? '✓' : '✗'} | PDF链接: ${info.hasPdf ? '✓' : '✗'}`);
      }
      console.log(`  预览: ${info.first200.slice(0, 150)}`);

      // 截图
      const screenshotName = `playwright-${paper.name.toLowerCase()}.png`;
      await page.screenshot({ path: path.join(outputDir, screenshotName), fullPage: false });
      console.log(`  截图: ${screenshotName}`);
    } catch (e: any) {
      console.log(`  ✗ ERROR: ${e.message.slice(0, 100)}`);
    }
    console.log();
  }

  console.log('=== 测试完成 ===');
  console.log(`截图在: ${outputDir}`);
  console.log('\n浏览器保持打开，按 Ctrl+C 退出');
  await new Promise(() => {});
}

main().catch(console.error);
