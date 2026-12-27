/**
 * Publisher-specific full-text extraction strategies.
 * Combines built-in HTML selector maps with dynamically registered FullText API adapters
 * (built-in Elsevier/Springer plus any runtime FullText plugins).
 */

import type { HtmlStrategy, ApiStrategy } from "./Types";
import { listFullTextApiRules } from "@/Lib/ProviderRouting/ProviderRegistry";
import { mdpiSelectors } from "./Selectors/Mdpi";
import { plosSelectors } from "./Selectors/Plos";
import { arxivSelectors } from "./Selectors/Arxiv";
import { pmcSelectors } from "./Selectors/Pmc";
import { frontiersSelectors } from "./Selectors/Frontiers";
import { bmcSelectors } from "./Selectors/Bmc";
import { natureSelectors } from "./Selectors/Nature";
import { springerSelectors } from "./Selectors/Springer";
import { sciencedirectSelectors } from "./Selectors/ScienceDirect";
import { wileySelectors } from "./Selectors/Wiley";
import { taylorSelectors } from "./Selectors/Taylor";
import { oupSelectors } from "./Selectors/Oup";
import { ieeeSelectors } from "./Selectors/Ieee";
import { silverchairSelectors } from "./Selectors/Silverchair";
import { cellLancetSelectors } from "./Selectors/CellLancet";

type PublisherStrategy = HtmlStrategy | ApiStrategy;

/** Domain → built-in HTML strategy */
const HTML_STRATEGIES: Map<string, HtmlStrategy> = new Map([
  ["mdpi.com", { type: "html", priority: 1, domainPattern: /mdpi\.com/, selectors: mdpiSelectors }],
  ["plos.org", { type: "html", priority: 1, domainPattern: /plos\.org/, selectors: plosSelectors }],
  ["arxiv.org", { type: "html", priority: 1, domainPattern: /arxiv\.org/, selectors: arxivSelectors }],
  ["ar5iv.org", { type: "html", priority: 1, domainPattern: /ar5iv\.org/, selectors: arxivSelectors }],
  ["ncbi.nlm.nih.gov", { type: "html", priority: 1, domainPattern: /ncbi\.nlm\.nih\.gov/, selectors: pmcSelectors }],
  ["frontiersin.org", { type: "html", priority: 1, domainPattern: /frontiersin\.org/, selectors: frontiersSelectors }],
  ["biomedcentral.com", { type: "html", priority: 1, domainPattern: /biomedcentral\.com/, selectors: bmcSelectors }],
  ["nature.com", { type: "html", priority: 2, domainPattern: /nature\.com/, selectors: natureSelectors }],
  ["springer.com", { type: "html", priority: 2, domainPattern: /springer\.com/, selectors: springerSelectors }],
  [
    "sciencedirect.com",
    { type: "html", priority: 2, domainPattern: /sciencedirect\.com/, selectors: sciencedirectSelectors },
  ],
  ["cell.com", { type: "html", priority: 2, domainPattern: /cell\.com/, selectors: cellLancetSelectors }],
  ["thelancet.com", { type: "html", priority: 2, domainPattern: /thelancet\.com/, selectors: cellLancetSelectors }],
  ["wiley.com", { type: "html", priority: 1, domainPattern: /wiley\.com/, selectors: wileySelectors }],
  ["tandfonline.com", { type: "html", priority: 1, domainPattern: /tandfonline\.com/, selectors: taylorSelectors }],
  ["academic.oup.com", { type: "html", priority: 1, domainPattern: /academic\.oup\.com/, selectors: oupSelectors }],
  ["pubs.acs.org", { type: "html", priority: 1, domainPattern: /pubs\.acs\.org/, selectors: silverchairSelectors }],
  ["pubs.rsc.org", { type: "html", priority: 1, domainPattern: /pubs\.rsc\.org/, selectors: silverchairSelectors }],
  [
    "ieeexplore.ieee.org",
    { type: "html", priority: 1, domainPattern: /ieeexplore\.ieee\.org/, selectors: ieeeSelectors },
  ],
]);

function matchesDomain(host: string, target: string): boolean {
  const cleanHost = host.toLowerCase().replace(/^www\./, "");
  const cleanTarget = target.toLowerCase().replace(/^www\./, "");
  return cleanHost === cleanTarget || cleanHost.endsWith(`.${cleanTarget}`);
}

/** Get extraction strategies for a given domain, sorted by priority. */
export function getStrategiesForDomain(domain: string, enabledApiProviders?: ReadonlySet<string>): PublisherStrategy[] {
  const matched: PublisherStrategy[] = [];

  for (const { providerType, rule } of listFullTextApiRules()) {
    if (enabledApiProviders != null && !enabledApiProviders.has(providerType)) continue;
    if (rule.domains?.some((d) => matchesDomain(domain, d)) === true) {
      matched.push({
        type: "api",
        priority: rule.priority ?? 1,
        providerType,
        endpoint: rule.endpoint,
      });
    }
  }

  const exactHtml = HTML_STRATEGIES.get(domain);
  if (exactHtml != null) {
    matched.push(exactHtml);
  } else {
    for (const html of HTML_STRATEGIES.values()) {
      if (html.domainPattern.test(domain)) {
        matched.push(html);
        break;
      }
    }
  }

  return matched.sort((a, b) => a.priority - b.priority);
}

/** Get strategies from a URL */
export function getStrategiesForUrl(url: string, enabledApiProviders?: ReadonlySet<string>): PublisherStrategy[] {
  try {
    const domain = new URL(url).hostname.replace(/^www\./, "");
    return getStrategiesForDomain(domain, enabledApiProviders);
  } catch {
    return [];
  }
}

/** DOI prefix → canonical HTML fallback domain for sub-brand domains not in the domain map */
const DOI_PREFIX_HTML_DOMAIN: Map<string, string> = new Map([
  ["10.1016", "sciencedirect.com"],
  ["10.1007", "springer.com"],
  ["10.1038", "nature.com"],
]);

/** Fallback: resolve DOI prefix to publisher strategies when domain lookup fails */
export function getStrategiesByDoiPrefix(doi: string, enabledApiProviders?: ReadonlySet<string>): PublisherStrategy[] {
  const slash = doi.indexOf("/");
  const prefix = slash > 0 ? doi.substring(0, slash) : "";
  if (prefix.length === 0) return [];

  const matched: PublisherStrategy[] = [];
  for (const { providerType, rule } of listFullTextApiRules()) {
    if (enabledApiProviders != null && !enabledApiProviders.has(providerType)) continue;
    if (rule.doiPrefixes?.includes(prefix) === true) {
      matched.push({
        type: "api",
        priority: rule.priority ?? 1,
        providerType,
        endpoint: rule.endpoint,
      });
    }
  }

  const canonicalDomain = DOI_PREFIX_HTML_DOMAIN.get(prefix);
  if (canonicalDomain != null) {
    const html = HTML_STRATEGIES.get(canonicalDomain);
    if (html != null) matched.push(html);
  }

  return matched.sort((a, b) => a.priority - b.priority);
}
