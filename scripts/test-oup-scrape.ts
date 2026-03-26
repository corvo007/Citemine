import 'dotenv/config';
import { initializeDatabase } from '@/DB/Seed';
import { registerAllProviders } from '@/Lib/ProviderRegistry';
await initializeDatabase();
registerAllProviders();

import { tryExtractFullText } from '@/Providers/FullText';
import { getSettings } from '@/Services/Settings';

const settings = getSettings();
const globalConfig = settings.onlineSearch.fullText;
const providers = settings.onlineSearch.fullTextProviders;

console.log('fullText enabled:', globalConfig.enabled);
console.log('providers:', providers.map(p => p.provider + '=' + p.enabled).join(', '));

const papers = [
  { title: 'OUP NDT', doi: '10.1093/ndt/gfaf110', landingPageUrl: 'https://doi.org/10.1093/ndt/gfaf110', publisherDomain: null, authors: [], abstract: null, pdfUrl: null, s2Id: null, year: null, journal: null, citationCount: null, isRetracted: false, quality: null },
  { title: 'MDPI IJMS', doi: '10.3390/ijms26231144', landingPageUrl: 'https://www.mdpi.com/1422-0067/26/23/11443', publisherDomain: 'mdpi.com', authors: [], abstract: null, pdfUrl: null, s2Id: null, year: null, journal: null, citationCount: null, isRetracted: false, quality: null },
  { title: 'MDPI JCM', doi: '10.3390/jcm14196758', landingPageUrl: 'https://www.mdpi.com/2077-0383/14/19/6758', publisherDomain: 'mdpi.com', authors: [], abstract: null, pdfUrl: null, s2Id: null, year: null, journal: null, citationCount: null, isRetracted: false, quality: null },
];

for (const paper of papers) {
  console.log(`\n[${paper.title}]`);
  const start = Date.now();
  const result = await tryExtractFullText(paper as any, globalConfig, providers);
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  if (result != null) {
    const total = result.abstract.length + result.sections.reduce((s, x) => s + x.text.length, 0);
    console.log(`  ✅ ${elapsed}s | ${total} chars | ${result.sections.length} sections`);
  } else {
    console.log(`  ❌ ${elapsed}s | null`);
  }
}
process.exit(0);
