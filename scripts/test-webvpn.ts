/**
 * WebVPN Browser Download 可行性测试
 * 测试目标：用中国药科大学的 WebVPN 代理下载出版商页面/PDF
 *
 * Usage: npx tsx scripts/test-webvpn.ts
 */

import crypto from 'node:crypto';

// ── WebVPN 配置（中国药科大学） ──────────────────────────────
const WEBVPN_HOST = 'webvpn.cpu.edu.cn';
const WEBVPN_KEY = 'wrdvpnisthebest!';
const WEBVPN_IV = 'wrdvpnisthebest!';

// ── AES-CFB 加密（与 wrdvpn 一致） ──────────────────────────
function encryptHost(host: string, key: string, iv: string): string {
  const keyBytes = Buffer.from(key, 'utf8');
  const ivBytes = Buffer.from(iv, 'utf8');

  // Pad to 16-byte boundary
  const padded = host.padEnd(host.length + (16 - (host.length % 16)), '0');
  const cipher = crypto.createCipheriv('aes-128-cfb', keyBytes, ivBytes);
  cipher.setAutoPadding(false);
  const encrypted = Buffer.concat([cipher.update(padded, 'utf8'), cipher.final()]);

  // Output: hex(iv) + hex(encrypted)[:host.length*2]
  const ivHex = ivBytes.toString('hex');
  const encHex = encrypted.toString('hex').slice(0, host.length * 2);
  return ivHex + encHex;
}

function convertUrl(originalUrl: string): string {
  const url = new URL(originalUrl);
  const protocol = url.protocol.slice(0, -1); // 'https' or 'http'
  const host = url.host; // includes port if non-default
  const pathAndQuery = url.pathname + url.search + url.hash;

  const encryptedHost = encryptHost(host, WEBVPN_KEY, WEBVPN_IV);

  const port = url.port;
  if (port) {
    return `https://${WEBVPN_HOST}/${protocol}-${port}/${encryptedHost}${pathAndQuery}`;
  }
  return `https://${WEBVPN_HOST}/${protocol}/${encryptedHost}${pathAndQuery}`;
}

// ── 测试用例 ──────────────────────────────────────────────────
const TEST_URLS = [
  // PubMed（公开，验证 URL 转换正确性）
  'https://pubmed.ncbi.nlm.nih.gov/39106895/',
  // Nature（部分付费）
  'https://www.nature.com/articles/s41573-023-00848-w',
  // Elsevier ScienceDirect（付费）
  'https://www.sciencedirect.com/science/article/pii/S0169409X23004891',
  // Wiley（付费）
  'https://onlinelibrary.wiley.com/doi/10.1002/adma.202301472',
  // Springer（付费）
  'https://link.springer.com/article/10.1007/s11095-023-03548-9',
];

async function testWebVPN() {
  console.log('=== WebVPN URL 转换测试 ===\n');
  console.log(`WebVPN Host: ${WEBVPN_HOST}`);
  console.log(`Key: ${WEBVPN_KEY}`);
  console.log(`IV:  ${WEBVPN_IV}\n`);

  // Step 1: 验证 URL 转换
  console.log('── Step 1: URL 转换 ──\n');
  const convertedUrls: { original: string; converted: string }[] = [];
  for (const url of TEST_URLS) {
    const converted = convertUrl(url);
    convertedUrls.push({ original: url, converted });
    const host = new URL(url).hostname;
    console.log(`  ${host}`);
    console.log(`  → ${converted}\n`);
  }

  // Step 2: 测试 WebVPN 服务器是否可达
  console.log('── Step 2: WebVPN 服务器可达性 ──\n');
  try {
    const pingUrl = `https://${WEBVPN_HOST}/`;
    const start = Date.now();
    const resp = await fetch(pingUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
    const elapsed = Date.now() - start;
    console.log(`  GET ${pingUrl}`);
    console.log(`  Status: ${resp.status} ${resp.statusText}`);
    console.log(`  Time: ${elapsed}ms`);
    const location = resp.headers.get('location');
    if (location) console.log(`  Redirect: ${location}`);
    console.log();
  } catch (e: any) {
    console.log(`  ERROR: ${e.message}\n`);
  }

  // Step 3: 测试未登录状态下访问 WebVPN 转换后的 URL
  console.log('── Step 3: 未登录状态访问转换后 URL ──\n');
  for (const { original, converted } of convertedUrls) {
    const host = new URL(original).hostname;
    try {
      const start = Date.now();
      const resp = await fetch(converted, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      });
      const elapsed = Date.now() - start;
      const location = resp.headers.get('location') || '';
      const contentType = resp.headers.get('content-type') || '';
      const contentLength = resp.headers.get('content-length') || '?';

      console.log(`  ${host}`);
      console.log(`    Status: ${resp.status} | Type: ${contentType.split(';')[0]} | Size: ${contentLength} | Time: ${elapsed}ms`);
      if (location) {
        // 判断是否跳转到登录页
        const isLoginRedirect = location.includes('login') || location.includes('cas') || location.includes('auth');
        console.log(`    Redirect: ${location.slice(0, 120)}`);
        if (isLoginRedirect) {
          console.log(`    ✓ 符合预期：未登录 → 跳转到 CAS/登录页`);
        }
      }
      if (resp.status === 200) {
        const body = await resp.text();
        const isLogin = body.includes('login') || body.includes('登录') || body.includes('cas');
        if (isLogin) {
          console.log(`    ✓ 返回登录页面（${body.length} chars）`);
        } else {
          console.log(`    ⚠ 返回了内容（${body.length} chars），可能是公开页面或 WebVPN 不需要登录`);
          // 检查是否包含论文内容的特征
          const hasPaperContent = body.includes('abstract') || body.includes('Abstract') || body.includes('doi');
          if (hasPaperContent) console.log(`    ⚠ 页面包含论文特征字段`);
        }
      }
      console.log();
    } catch (e: any) {
      console.log(`  ${host}`);
      console.log(`    ERROR: ${e.message}\n`);
    }
  }

  // Step 4: 验证解密（round-trip）
  console.log('── Step 4: 加密/解密 Round-trip 验证 ──\n');
  for (const url of TEST_URLS) {
    const host = new URL(url).hostname;
    const encrypted = encryptHost(host, WEBVPN_KEY, WEBVPN_IV);

    // Decrypt
    const ivHex = Buffer.from(WEBVPN_IV, 'utf8').toString('hex');
    const encHex = encrypted.slice(ivHex.length);
    // Pad encrypted hex to 32-byte boundary for decryption
    const padLen = 32 - (encHex.length % 32);
    const paddedEncHex = encHex + '0'.repeat(padLen);
    const decipher = crypto.createDecipheriv(
      'aes-128-cfb',
      Buffer.from(WEBVPN_KEY, 'utf8'),
      Buffer.from(WEBVPN_IV, 'utf8')
    );
    decipher.setAutoPadding(false);
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(paddedEncHex, 'hex')),
      decipher.final(),
    ]).toString('utf8').slice(0, host.length);

    const match = decrypted === host;
    console.log(`  ${host} → encrypt → decrypt → ${decrypted} ${match ? '✓' : '✗ MISMATCH'}`);
  }

  console.log('\n=== 测试完成 ===');
  console.log('\n如果 Step 3 显示跳转到登录页，说明 WebVPN 服务器正常工作。');
  console.log('下一步：在浏览器中登录 WebVPN，获取 session cookie，然后带 cookie 重试。');
}

testWebVPN().catch(console.error);
