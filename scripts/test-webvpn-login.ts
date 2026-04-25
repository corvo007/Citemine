/**
 * WebVPN 登录 + Cookie 提取 + 付费论文下载测试
 *
 * 流程：
 * 1. 启动 Patchright 浏览器（可见模式）
 * 2. 导航到 WebVPN 登录页
 * 3. 等待用户手动登录（学校 CAS 认证）
 * 4. 登录成功后自动提取 cookie
 * 5. 用 cookie 测试通过 WebVPN 下载付费论文
 *
 * Usage: npx tsx scripts/test-webvpn-login.ts
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// ── WebVPN 配置（中国药科大学） ──────────────────────────────
const WEBVPN_HOST = 'webvpn.cpu.edu.cn';
const WEBVPN_KEY = 'wrdvpnisthebest!';
const WEBVPN_IV = 'wrdvpnisthebest!';
const WEBVPN_BASE = `https://${WEBVPN_HOST}`;

// ── AES-CFB 加密 ────────────────────────────────────────────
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
  if (url.port) {
    return `${WEBVPN_BASE}/${protocol}-${url.port}/${encryptedHost}${pathAndQuery}`;
  }
  return `${WEBVPN_BASE}/${protocol}/${encryptedHost}${pathAndQuery}`;
}

// ── 测试论文 URL ────────────────────────────────────────────
const TEST_PAPERS = [
  {
    name: 'PubMed (公开)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/39106895/',
    expectPdf: false,
  },
  {
    name: 'Nature Reviews (付费)',
    url: 'https://www.nature.com/articles/s41573-023-00848-w',
    expectPdf: false,
  },
  {
    name: 'Elsevier ScienceDirect (付费)',
    url: 'https://www.sciencedirect.com/science/article/pii/S0169409X23004891',
    expectPdf: false,
  },
  {
    name: 'Elsevier PDF 直链 (付费)',
    url: 'https://www.sciencedirect.com/science/article/pii/S0169409X23004891/pdfft?isDTMRedir=true&download=true',
    expectPdf: true,
  },
  {
    name: 'Springer (付费)',
    url: 'https://link.springer.com/content/pdf/10.1007/s11095-023-03548-9.pdf',
    expectPdf: true,
  },
];

async function main() {
  // 动态导入 patchright（项目已有依赖）
  const { chromium } = await import('patchright');

  console.log('=== WebVPN 登录 + 下载测试 ===\n');

  // Step 1: 启动浏览器
  console.log('── Step 1: 启动浏览器 ──\n');
  const browser = await chromium.launch({
    headless: false,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();

  // Step 2: 导航到 WebVPN 登录页
  console.log('── Step 2: 导航到 WebVPN 登录页 ──\n');
  console.log(`  打开 ${WEBVPN_BASE}/login`);
  await page.goto(`${WEBVPN_BASE}/login`, { timeout: 30000, waitUntil: 'domcontentloaded' });
  console.log(`  当前页面: ${page.url()}\n`);

  // Step 3: 等待用户登录
  console.log('── Step 3: 请在浏览器中登录 ──\n');
  console.log('  请在弹出的浏览器窗口中完成登录（学号 + 密码 + 验证码）');
  console.log('  登录成功后页面会跳转，脚本会自动检测...\n');

  // 等待 URL 变化（离开 /login 页面），超时 5 分钟
  try {
    await page.waitForURL((url) => {
      const u = url.toString();
      return !u.includes('/login') && !u.includes('/cas') && !u.includes('authserver');
    }, { timeout: 300000 });
    console.log(`  ✓ 登录成功！当前页面: ${page.url()}\n`);
  } catch {
    // 可能是 CAS 跳转多步，再等一下
    console.log('  等待中...检查是否在 CAS 认证页面');
    await page.waitForURL((url) => !url.toString().includes('/login'), { timeout: 120000 });
    console.log(`  ✓ 登录成功！当前页面: ${page.url()}\n`);
  }

  // Step 4: 提取 cookie
  console.log('── Step 4: 提取 Cookie ──\n');
  const cookies = await context.cookies();
  const webvpnCookies = cookies.filter(c => c.domain.includes(WEBVPN_HOST) || c.domain.includes('cpu.edu.cn'));
  console.log(`  提取到 ${webvpnCookies.length} 个 WebVPN 相关 cookie：`);
  for (const c of webvpnCookies) {
    const expires = c.expires > 0 ? new Date(c.expires * 1000).toISOString() : 'session';
    console.log(`    ${c.name} = ${c.value.slice(0, 20)}... (domain: ${c.domain}, expires: ${expires})`);
  }
  console.log();

  // 构建 cookie header
  const cookieHeader = webvpnCookies.map(c => `${c.name}=${c.value}`).join('; ');

  // Step 5: 用 cookie 通过 WebVPN 下载论文
  console.log('── Step 5: 通过 WebVPN 代理访问论文 ──\n');

  const outputDir = path.join(process.cwd(), 'data', 'webvpn-test');
  fs.mkdirSync(outputDir, { recursive: true });

  for (const paper of TEST_PAPERS) {
    const converted = convertUrl(paper.url);
    console.log(`  📄 ${paper.name}`);
    console.log(`     原始: ${paper.url.slice(0, 80)}`);
    console.log(`     转换: ${converted.slice(0, 100)}...`);

    try {
      const start = Date.now();
      const resp = await fetch(converted, {
        method: 'GET',
        headers: {
          'Cookie': cookieHeader,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Referer': WEBVPN_BASE,
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(60000),
      });
      const elapsed = Date.now() - start;
      const contentType = resp.headers.get('content-type') || '';
      const contentLength = resp.headers.get('content-length') || '?';

      console.log(`     Status: ${resp.status} | Type: ${contentType.split(';')[0]} | Size: ${contentLength} | Time: ${elapsed}ms`);

      if (resp.status === 302 || resp.status === 301) {
        const location = resp.headers.get('location') || '';
        console.log(`     Redirect: ${location.slice(0, 100)}`);
        if (location.includes('login')) {
          console.log(`     ✗ Cookie 失效，需要重新登录`);
        }
      } else if (resp.status === 200) {
        const isPdf = contentType.includes('pdf');
        const isHtml = contentType.includes('html');

        if (isPdf) {
          const buffer = Buffer.from(await resp.arrayBuffer());
          const filename = `test-${paper.name.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`;
          const filepath = path.join(outputDir, filename);
          fs.writeFileSync(filepath, buffer);
          console.log(`     ✓ PDF 下载成功！${buffer.length} bytes → ${filepath}`);

          // 验证 PDF magic bytes
          const magic = buffer.slice(0, 5).toString('ascii');
          if (magic === '%PDF-') {
            console.log(`     ✓ PDF 格式验证通过（${magic}${buffer.slice(5, 8).toString('ascii')}）`);
          } else {
            console.log(`     ⚠ 不是有效 PDF（前 5 字节: ${magic}）`);
          }
        } else if (isHtml) {
          const body = await resp.text();
          const hasAbstract = body.includes('abstract') || body.includes('Abstract');
          const hasFullText = body.includes('full-text') || body.includes('fulltext') || body.includes('article-body');
          const hasPdfLink = body.includes('.pdf') || body.includes('download');
          const isLoginPage = body.includes('登录') || body.includes('login') || body.includes('Sign in');

          if (isLoginPage) {
            console.log(`     ⚠ 返回登录页面（cookie 可能失效）`);
          } else {
            console.log(`     HTML 页面 (${body.length} chars)`);
            console.log(`       Abstract: ${hasAbstract ? '✓' : '✗'} | FullText: ${hasFullText ? '✓' : '✗'} | PDF Link: ${hasPdfLink ? '✓' : '✗'}`);

            // 保存 HTML 以便人工检查
            const filename = `test-${paper.name.replace(/[^a-zA-Z0-9]/g, '_')}.html`;
            fs.writeFileSync(path.join(outputDir, filename), body);
          }
        } else {
          // 可能是 PDF 但 content-type 不对
          const buffer = Buffer.from(await resp.arrayBuffer());
          const magic = buffer.slice(0, 5).toString('ascii');
          if (magic === '%PDF-') {
            const filename = `test-${paper.name.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`;
            const filepath = path.join(outputDir, filename);
            fs.writeFileSync(filepath, buffer);
            console.log(`     ✓ PDF 下载成功（content-type 不匹配但内容是 PDF）！${buffer.length} bytes → ${filepath}`);
          } else {
            console.log(`     ? 未知内容类型: ${contentType} (${buffer.length} bytes, magic: ${magic})`);
          }
        }
      }
    } catch (e: any) {
      console.log(`     ✗ ERROR: ${e.message}`);
    }
    console.log();
  }

  // Step 6: 用浏览器直接访问（对比测试）
  console.log('── Step 6: 浏览器直接访问对比 ──\n');
  const elsevier = convertUrl('https://www.sciencedirect.com/science/article/pii/S0169409X23004891');
  console.log(`  用浏览器（带 session）访问 Elsevier 页面...`);
  try {
    await page.goto(elsevier, { timeout: 60000, waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    const title = await page.title();
    console.log(`  页面标题: ${title}`);

    // 检查是否能看到全文
    const hasFullText = await page.evaluate(() => {
      const body = document.body.innerText;
      return {
        length: body.length,
        hasAbstract: body.includes('Abstract') || body.includes('abstract'),
        hasIntroduction: body.includes('Introduction') || body.includes('introduction'),
        hasConclusion: body.includes('Conclusion') || body.includes('conclusion'),
        hasDownload: !!document.querySelector('a[href*="pdf"], button[class*="pdf"], .pdf-download'),
      };
    });
    console.log(`  文本长度: ${hasFullText.length} chars`);
    console.log(`  Abstract: ${hasFullText.hasAbstract ? '✓' : '✗'} | Introduction: ${hasFullText.hasIntroduction ? '✓' : '✗'} | Conclusion: ${hasFullText.hasConclusion ? '✓' : '✗'}`);
    console.log(`  PDF 下载按钮: ${hasFullText.hasDownload ? '✓' : '✗'}`);

    // 截图保存
    await page.screenshot({ path: path.join(outputDir, 'elsevier-webvpn.png'), fullPage: false });
    console.log(`  截图已保存: ${path.join(outputDir, 'elsevier-webvpn.png')}`);
  } catch (e: any) {
    console.log(`  ERROR: ${e.message}`);
  }

  console.log('\n=== 测试完成 ===');
  console.log(`\n输出文件在: ${outputDir}`);
  console.log('\n按 Ctrl+C 关闭浏览器退出');

  // 保持浏览器打开让用户检查
  await new Promise(() => {});
}

main().catch(console.error);
