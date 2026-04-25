/**
 * WebVPN 测试 — 用真实存在的 DOI（已通过 CrossRef 验证）
 * Usage: npx tsx scripts/test-webvpn-real.ts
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
  const pathAndQuery = url.pathname + url.search + url.hash;
  const encryptedHost = encryptHost(url.host);
  if (url.port) return `${WEBVPN_BASE}/${protocol}-${url.port}/${encryptedHost}${pathAndQuery}`;
  return `${WEBVPN_BASE}/${protocol}/${encryptedHost}${pathAndQuery}`;
}

// 全部经 CrossRef/doi.org 验证的真实 DOI
const TEST_PAPERS = [
  {
    name: 'Nature',
    url: 'https://www.nature.com/articles/s41586-023-06336-6',
    doi: '10.1038/s41586-023-06336-6',
  },
  {
    name: 'NatureCommunications',
    url: 'https://www.nature.com/articles/s41467-022-34984-1',
    doi: '10.1038/s41467-022-34984-1',
  },
  {
    name: 'Elsevier-DMPK',
    url: 'https://www.sciencedirect.com/science/article/pii/S1347436723000568',
    doi: '10.1016/j.dmpk.2023.100568',
  },
  {
    name: 'Wiley',
    url: 'https://onlinelibrary.wiley.com/doi/10.1002/adma.202301472',
    doi: '10.1002/adma.202301472',
  },
];

async function main() {
  const pw = await import('playwright');
  const outputDir = path.join(process.cwd(), 'data', 'webvpn-test-real');
  fs.mkdirSync(outputDir, { recursive: true });

  console.log('=== WebVPN 测试（真实 DOI）===\n');

  const browser = await pw.chromium.launch({ headless: false });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  console.log('导航到 WebVPN 登录页...');
  await page.goto(`${WEBVPN_BASE}/login`, { timeout: 30000, waitUntil: 'domcontentloaded' });
  console.log(`当前: ${page.url()}\n`);
  console.log('请在浏览器登录，登录成功后自动继续...\n');

  try {
    await page.waitForURL(
      (url) => {
        const u = url.toString();
        return u.includes(WEBVPN_HOST) && !u.includes('/login') && !u.includes('/cas') && !u.includes('authserver');
      },
      { timeout: 300000 }
    );
  } catch {
    await page.waitForTimeout(5000);
  }
  console.log(`✓ 登录成功！\n`);

  for (const paper of TEST_PAPERS) {
    const converted = convertUrl(paper.url);
    console.log(`── ${paper.name} (DOI: ${paper.doi}) ──`);
    console.log(`  原始: ${paper.url}`);

    try {
      const start = Date.now();
      const resp = await page.goto(converted, { timeout: 90000, waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(5000); // 给 JS 渲染时间
      const elapsed = Date.now() - start;

      const status = resp?.status() ?? '?';
      const title = await page.title();
      const finalUrl = page.url();

      console.log(`  Status: ${status} | Title: ${title} | Time: ${elapsed}ms`);

      const info = await page.evaluate(() => {
        const text = document.body?.innerText || '';
        // 找 PDF 下载链接
        const pdfLinks = Array.from(document.querySelectorAll('a[href*="pdf"], a[href*="PDF"]'))
          .map(a => (a as HTMLAnchorElement).href)
          .filter(h => h && !h.includes('javascript:'))
          .slice(0, 3);
        return {
          len: text.length,
          hasAbstract: /abstract/i.test(text),
          hasFullText: /full.text|introduction|methods|conclusion|references/i.test(text),
          hasError: /there was a problem|page unavailable|access denied|not found|您没有访问权限/i.test(text),
          hasPaywall: /buy this article|purchase|subscribe to access|institutional access/i.test(text),
          pdfLinks,
          first300: text.slice(0, 300).replace(/\n+/g, ' '),
        };
      });

      if (info.hasError) {
        console.log(`  ✗ 错误页面`);
      } else if (info.hasFullText) {
        console.log(`  ✓ 全文可见！长度: ${info.len} chars`);
      } else if (info.hasAbstract && info.hasPaywall) {
        console.log(`  ⚠ 只有摘要 + 付费墙提示`);
      } else if (info.hasAbstract) {
        console.log(`  ⚠ 只有摘要（可能没拿到全文权限）`);
      } else {
        console.log(`  ? 不确定: ${info.len} chars`);
      }

      console.log(`  Abstract: ${info.hasAbstract ? '✓' : '✗'} | FullText: ${info.hasFullText ? '✓' : '✗'} | PDF链接: ${info.pdfLinks.length}`);
      if (info.pdfLinks.length > 0) {
        for (const link of info.pdfLinks) {
          console.log(`    PDF: ${link.slice(0, 120)}`);
        }
      }
      console.log(`  预览: ${info.first300.slice(0, 200)}`);

      const screenshotName = `${paper.name.toLowerCase()}.png`;
      await page.screenshot({ path: path.join(outputDir, screenshotName), fullPage: false });
    } catch (e: any) {
      console.log(`  ✗ ERROR: ${e.message.slice(0, 150)}`);
    }
    console.log();
  }

  console.log('=== 测试完成 ===');
  console.log(`截图: ${outputDir}\n`);
  console.log('浏览器保持打开');
  await new Promise(() => {});
}

main().catch(console.error);
