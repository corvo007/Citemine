/**
 * Publisher-specific full-text extraction strategies
 * Maps domains to extraction methods (HTML scraping or API)
 */

import type { FullTextStrategy, HtmlStrategy } from "./types";
import { mdpiSelectors } from "./selectors/mdpi";
import { plosSelectors } from "./selectors/plos";
import { arxivSelectors } from "./selectors/arxiv";
import { pmcSelectors } from "./selectors/pmc";
import { frontiersSelectors } from "./selectors/frontiers";
import { bmcSelectors } from "./selectors/bmc";
import { natureSelectors } from "./selectors/nature";
import { springerSelectors } from "./selectors/springer";
import { sciencedirectSelectors } from "./selectors/sciencedirect";
import { wileySelectors } from "./selectors/wiley";
import { taylorSelectors } from "./selectors/taylor";
import { oupSelectors } from "./selectors/oup";
import { ieeeSelectors } from "./selectors/ieee";

/** Domain to strategy mapping */
export const PUBLISHER_STRATEGIES: Map<string, FullTextStrategy[]> = new Map([
  // Tier 1: OA publishers - HTML scraping only
  [
    "mdpi.com",
    [
      {
        type: "html",
        priority: 1,
        domainPattern: /mdpi\.com/,
        selectors: mdpiSelectors,
      },
    ],
  ],
  [
    "plos.org",
    [
      {
        type: "html",
        priority: 1,
        domainPattern: /plos\.org/,
        selectors: plosSelectors,
      },
    ],
  ],
  [
    "arxiv.org",
    [
      {
        type: "html",
        priority: 1,
        domainPattern: /arxiv\.org/,
        selectors: arxivSelectors,
      },
    ],
  ],
  [
    "ar5iv.org",
    [
      {
        type: "html",
        priority: 1,
        domainPattern: /ar5iv\.org/,
        selectors: arxivSelectors,
      },
    ],
  ],
  [
    "ncbi.nlm.nih.gov",
    [
      {
        type: "html",
        priority: 1,
        domainPattern: /ncbi\.nlm\.nih\.gov/,
        selectors: pmcSelectors,
      },
    ],
  ],

  // Tier 2: Hybrid publishers - API first, then HTML
  [
    "frontiersin.org",
    [
      {
        type: "html",
        priority: 1,
        domainPattern: /frontiersin\.org/,
        selectors: frontiersSelectors,
      },
    ],
  ],
  [
    "biomedcentral.com",
    [
      {
        type: "html",
        priority: 1,
        domainPattern: /biomedcentral\.com/,
        selectors: bmcSelectors,
      },
    ],
  ],
  [
    "nature.com",
    [
      {
        type: "api",
        priority: 1,
        provider: "springer",
        endpoint: "https://api.springernature.com/openaccess/jats",
        apiKeyEnv: "SPRINGER_API_KEY",
      },
      {
        type: "html",
        priority: 2,
        domainPattern: /nature\.com/,
        selectors: natureSelectors,
      },
    ],
  ],
  [
    "springer.com",
    [
      {
        type: "api",
        priority: 1,
        provider: "springer",
        endpoint: "https://api.springernature.com/openaccess/jats",
        apiKeyEnv: "SPRINGER_API_KEY",
      },
      {
        type: "html",
        priority: 2,
        domainPattern: /springer\.com/,
        selectors: springerSelectors,
      },
    ],
  ],

  // Tier 3: Major publishers with APIs
  [
    "sciencedirect.com",
    [
      {
        type: "api",
        priority: 1,
        provider: "elsevier",
        endpoint: "https://api.elsevier.com/content/article",
        apiKeyEnv: "ELSEVIER_API_KEY",
      },
      {
        type: "html",
        priority: 2,
        domainPattern: /sciencedirect\.com/,
        selectors: sciencedirectSelectors,
      },
    ],
  ],
  [
    "cell.com",
    [
      {
        type: "api",
        priority: 1,
        provider: "elsevier",
        endpoint: "https://api.elsevier.com/content/article",
        apiKeyEnv: "ELSEVIER_API_KEY",
      },
    ],
  ],
  [
    "wiley.com",
    [
      {
        type: "api",
        priority: 1,
        provider: "wiley",
        endpoint: "https://api.wiley.com/onlinelibrary/tdm/v1/articles",
        apiKeyEnv: "WILEY_TDM_TOKEN",
      },
      {
        type: "html",
        priority: 2,
        domainPattern: /wiley\.com/,
        selectors: wileySelectors,
      },
    ],
  ],
  [
    "tandfonline.com",
    [
      {
        type: "html",
        priority: 1,
        domainPattern: /tandfonline\.com/,
        selectors: taylorSelectors,
      },
    ],
  ],
  [
    "academic.oup.com",
    [
      {
        type: "html",
        priority: 1,
        domainPattern: /academic\.oup\.com/,
        selectors: oupSelectors,
      },
    ],
  ],
  [
    "ieeexplore.ieee.org",
    [
      {
        type: "html",
        priority: 1,
        domainPattern: /ieeexplore\.ieee\.org/,
        selectors: ieeeSelectors,
      },
    ],
  ],
]);

/**
 * Get extraction strategies for a given domain
 * Returns strategies sorted by priority
 */
export function getStrategiesForDomain(domain: string): FullTextStrategy[] {
  // Exact match
  const exactMatch = PUBLISHER_STRATEGIES.get(domain);
  if (exactMatch) {
    return [...exactMatch].sort((a, b) => a.priority - b.priority);
  }

  // Pattern match
  for (const [_key, strategies] of PUBLISHER_STRATEGIES.entries()) {
    const htmlStrategy = strategies.find((s) => s.type === "html") as HtmlStrategy | undefined;
    if (htmlStrategy?.domainPattern?.test(domain)) {
      return [...strategies].sort((a, b) => a.priority - b.priority);
    }
  }

  return [];
}

/**
 * Get strategy by publisher domain from URL
 */
export function getStrategiesForUrl(url: string): FullTextStrategy[] {
  try {
    const urlObj = new URL(url);
    const domain = urlObj.hostname.replace(/^www\./, "");
    return getStrategiesForDomain(domain);
  } catch {
    return [];
  }
}

/**
 * Check if a domain has full-text extraction support
 */
export function isSupportedDomain(domain: string): boolean {
  return getStrategiesForDomain(domain).length > 0;
}

/**
 * List all supported domains
 */
export function getSupportedDomains(): string[] {
  return Array.from(PUBLISHER_STRATEGIES.keys());
}
