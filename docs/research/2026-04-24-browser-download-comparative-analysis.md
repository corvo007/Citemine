# Browser-Based Institutional PDF Download: Comparative Analysis

**Date:** 2026-04-24
**Status:** Research complete
**Context:** CiteMine needs a mechanism to download paywalled papers by leveraging the user's institutional access (university library subscriptions). This document analyzes how existing tools solve this problem.

## Executive Summary

There are **four distinct architectural patterns** for leveraging institutional access to download paywalled PDFs:

1. **Extension-only + EZProxy URL rewriting** (Zotero, Lean Library, LibKey Nomad) -- extension rewrites URLs through institutional proxy, download happens in browser context with user's cookies
2. **Extension + cloud API** (EndNote Click, Mendeley Web Importer, Paperpile) -- extension detects articles, cloud service locates PDF links, download uses the user's browser session
3. **Extension + desktop app** (Zotero Connector) -- extension communicates with desktop app via HTTP/messaging, desktop app can also make direct requests
4. **CDP relay** (OpenClaw Browser Relay) -- desktop app attaches to user's existing browser tab via Chrome DevTools Protocol WebSocket, controls it programmatically

For CiteMine, **Pattern 4 (CDP relay)** is the most relevant because we already have a desktop application (or will have one) and don't want to require users to install a browser extension. Pattern 1 (EZProxy rewriting) is the simplest fallback.

---

## Comparative Table

| Tool | Architecture | Open Source | Auth Mechanism | PDF Detection | Permissions | Inst. Setup Required |
|------|-------------|-------------|----------------|---------------|-------------|---------------------|
| **Zotero Connector** | Extension + Desktop App | Yes (AGPL-3.0) | EZProxy URL rewrite + proxy auto-detect + cookies | Site-specific translators (1000+) | `<all_urls>`, tabs, cookies, webRequest, webRequestBlocking, webNavigation, storage, scripting | No (auto-detects proxy) |
| **EndNote Click (Kopernio)** | Extension + Cloud API | No (Clarivate) | Institutional subscription check via cloud + user's browser session | DOI/PMID detection on allowlisted sites | `<all_urls>`, tabs, cookies, storage | Optional (better with institutional setup) |
| **Mendeley Web Importer** | Extension + Cloud API | No (Elsevier) | User's browser session + Elsevier OA catalogue | Allowlisted sites + identifier detection + proprietary link-follow | `<all_urls>`, tabs, cookies, storage | No |
| **Paperpile** | Extension + Cloud App (SaaS) | No | EZProxy proxy connection (user configures) | Publisher page detection | `<all_urls>`, tabs, cookies | Yes (user adds EZProxy URL) |
| **LibKey Nomad** | Extension + Cloud API | No (Third Iron) | Institutional holdings file + DOI/PMID lookup via LibKey API | DOI/PMID scanning on publisher pages | `<all_urls>`, tabs, storage | Yes (library must send holdings data) |
| **Lean Library** | Extension + Cloud Config | No (Sage/Technology from Sage) | Domain-based proxy redirect (library defines domain list) + EZProxy | Domain allowlist matching | `<all_urls>`, tabs, cookies, storage | Yes (library defines domain list) |
| **Unpaywall** | Extension only (OA only) | Yes (MIT) | None (OA only) | DOI detection via content script | `*://*.oadoi.org/*`, storage | No |
| **Google Scholar Button** | Extension only | No (Google) | Library Links (OpenURL resolver) | Google Scholar search by selected text | activeTab, storage | Optional (user configures Library Links) |
| **Sci-Hub extensions** | Extension only | Yes (various GPL) | None (redirects to Sci-Hub) | DOI extraction from current page | activeTab or `<all_urls>` | No |
| **OpenClaw Browser Relay** | CDP via Chrome Extension | Yes (MIT-ish, unofficial) | Full access to attached tab's session/cookies | N/A (general browser automation) | debugger, activeTab, storage | Yes (OpenClaw Gateway + node host) |

---

## Detailed Analysis per Tool

### 1. Zotero Connector

**Repo:** `github.com/zotero/zotero-connectors` (AGPL-3.0, 1,738 commits)

**Architecture (3-layer):**
- **(a) Content scripts (inject):** Run on every page. Execute site-specific "translators" that know how to extract metadata and find PDF links for 1000+ academic sites. Translators are maintained as a separate submodule (`zotero/translators`).
- **(b) Background process:** Middle layer between content scripts and Zotero desktop/zotero.org. Maintains translator cache, performs URL-based translator detection, manages proxy state.
- **(c) Zotero desktop app:** Communicates with the extension via HTTP on localhost (port 23119). The desktop app actually downloads the PDF using its own HTTP client. When the desktop app is not running, saves go to zotero.org instead.

**Proxy/Authentication mechanism:**
- **Auto-detection:** The extension uses `webRequest` and `webNavigation` APIs to monitor HTTP traffic. When it detects a redirect through an EZProxy pattern (e.g., `jstor.org.proxy.university.edu`), it learns the proxy scheme and stores it.
- **Supported patterns:** EZProxy prefix (`%h.proxy.university.edu/%p`), EZProxy suffix, OpenAthens redirects (with 12-hour redirect interval to avoid loops).
- **URL rewriting:** Once a proxy is learned, future requests to known hosts are automatically redirected through the proxy, ensuring the user always hits the authenticated version.
- **PDF download split:** When the desktop app is running, it makes the actual HTTP request for the PDF. This can cause authentication issues because the desktop app's IP/cookies may differ from the browser's. Zotero is actively working on changes to "download files from the browser" to solve this.

**Key permissions:** `http://*/*`, `https://*/*`, `tabs`, `cookies`, `webRequest`, `webRequestBlocking`, `webNavigation`, `declarativeNetRequest`, `scripting`, `storage`, `contextMenus`

**Critical insight for CiteMine:** The Zotero architecture reveals a fundamental tension: the extension can detect authenticated pages, but when the desktop app (separate process) tries to download the PDF, it may lack the browser's authentication cookies. This is the exact problem CiteMine would face with a headless browser approach. Zotero's solution is moving toward browser-side downloads.

### 2. EndNote Click (formerly Kopernio)

**Owner:** Clarivate (acquired Kopernio in 2018, rebranded to EndNote Click)

**Architecture:**
- Browser extension (Chrome, formerly Firefox -- Firefox support dropped) + Clarivate cloud backend.
- When user visits an article page, the extension detects DOI/PMID.
- Extension queries Clarivate's backend with the identifier. Backend checks: (1) institutional subscription via the user's IP or configured institution, (2) Unpaywall/OA repositories.
- If institutional access exists, the extension generates a "View PDF" badge. Clicking it uses the **user's browser session** (cookies, institutional proxy) to fetch the PDF.
- PDFs stored in "EndNote Click Locker" (100MB free, 2GB with referral).

**How institutional access works:**
- **IP-based:** If the user is on-campus, their IP is recognized by publishers. The extension just follows the PDF link.
- **Off-campus:** Users link their institutional account. The extension works with institutional link resolvers (OpenURL). Some institutions configure it to fall back to NILDE or ILL services.
- **Hybrid:** Combines institutional subscription check with Unpaywall OA data.

**Key insight:** EndNote Click works "without institutional setup" because it piggybacks on the user's existing authenticated browser session. The cloud backend only determines *whether* access exists and *where* the PDF link is -- the actual download uses the browser's cookies. This is a crucial architectural distinction.

### 3. Mendeley Web Importer

**Owner:** Elsevier (closed source)

**Architecture (3-step pipeline):**
1. **Content script on allowlisted pages:** Runs automatically on a curated allowlist of academic sites. Detects article identifiers (DOI, PMID, publisher-specific IDs). Also runs on manual invocation from toolbar.
2. **Proprietary PDF link resolution:** Uses Mendeley's OA catalogue + a custom library of "link-follow and page-parsing strategies" to locate valid PDF URLs. This is essentially a set of publisher-specific scrapers.
3. **Browser-side download:** "The browser extension at that time makes a request for the PDF on behalf of the user. This is functionally equivalent to the user clicking the download link on your website." -- from Mendeley's publisher documentation. The download uses the user's browser session (cookies, IP-based authentication).

**Permissions:** "Access data for all websites" (`<all_urls>`), "Access browser tabs"

**Key insight:** Mendeley explicitly states the download is "functionally equivalent to the user clicking the download link" -- meaning it uses `fetch()` or `XMLHttpRequest` from the content script context, which inherits the page's cookies and authentication state. This is the cleanest model for CiteMine to study.

### 4. Paperpile

**Owner:** Paperpile LLC (closed source SaaS)

**Architecture:**
- Browser extension + web app (paperpile.com) -- no desktop app.
- For institutional access, Paperpile uses **EZProxy integration** explicitly.
- User configures their institution's EZProxy URL in Settings (e.g., `login.ezproxy.library.university.edu/login?url=$@`).
- When Paperpile can't download a PDF directly, it retries through the configured proxy connection.
- Users must sign in to the EZProxy to maintain an authenticated session.

**Key characteristic:** Paperpile is the most transparent about its proxy approach. It's essentially automated EZProxy URL rewriting at the application level. Multiple proxy connections can be configured and activated/deactivated. The extension shows warnings when the user is signed out of their proxy.

**Limitations:** Only works with EZProxy-compatible institutions. Other remote access technologies (VPN, direct proxy) require system-level configuration outside Paperpile.

### 5. LibKey Nomad

**Owner:** Third Iron (closed source, institutional subscription)

**Architecture:**
- Browser extension + LibKey cloud API.
- Active **only on specified domains** (publisher pages, PubMed, Wikipedia, Google Scholar).
- On supported pages, scans for DOI/PMID.
- Sends `{LibKey ID, API key, DOI/PMID, requesting IP}` to Third Iron's API.
- API checks against the institution's holdings data (sent by the library during setup) and returns: Download PDF / Article Link / Manuscript PDF / Access Options (ILL link).
- Also uses Unpaywall to find OA versions when institutional access is not available.

**How authentication works:**
- The extension relies on the **institution's authentication system**. When a user clicks "Download PDF," they may be prompted to authenticate (e.g., Shibboleth/Duo) if off-campus.
- LibKey determines the "fastest path to content" -- sometimes a direct publisher link, sometimes through the library proxy, sometimes OA.
- Critically: LibKey Nomad does NOT read or store cookies. It only sends DOI/PMID + requesting IP. Privacy is strong.

**Key insight:** LibKey works at the **holdings data level** -- the institution tells Third Iron which journals it subscribes to, and LibKey routes accordingly. This is the most "library-native" approach but requires institutional buy-in.

### 6. Lean Library

**Owner:** Technology from Sage (closed source, institutional subscription)

**Architecture:**
- Browser extension + library-configured domain list.
- The library defines a list of domains where Lean Library should be active.
- When the user visits a domain on the list, Lean Library **automatically offers to proxy the site** through the institution's EZProxy.
- Also supports: OA discovery (via CORE Discovery), link resolvers, ILL/DDS, retraction alerts, trust ratings.

**How it differs:** Lean Library operates at the **domain level** (not article level). It proxies entire sites, not individual PDFs. This is closer to a traditional proxy bookmarklet but automated.

### 7. Unpaywall

**Repo:** `github.com/ourresearch/unpaywall-extension` (MIT license, 293 commits)

**Architecture (minimal):**
- Content script (`unpaywall.js`) injected on all pages via `<all_urls>` match.
- Detects DOI on the current page using regex patterns.
- Queries `api.oadoi.org` (Unpaywall API) with the DOI.
- If an OA version is found, displays a green lock tab linking to the free PDF.

**Permissions:** Only `*://*.oadoi.org/*` and `storage`. Does NOT request `cookies`, `webRequest`, or broad host permissions.

**Key limitation:** Unpaywall ONLY finds OA versions. It does NOT leverage institutional access at all. No proxy support, no cookie access. This is by design -- Unpaywall's mission is OA discovery, not institutional access.

### 8. Google Scholar Button

**Architecture:**
- Browser extension by Google (closed source).
- Adds a toolbar button that searches Google Scholar for selected text or current page.
- Uses Google Scholar's **Library Links** feature: user configures their institution in Google Scholar Settings, and Scholar shows "Find it @ [University]" links that go through the institution's OpenURL resolver.
- The extension does NOT directly download PDFs -- it links to Google Scholar results which may include library access links.

**Key insight:** Google Scholar Button is an indirect approach -- it leverages Google Scholar's existing library integration. The PDF download happens through normal browser navigation to the institution's link resolver, not through the extension itself.

### 9. Sci-Hub Extensions

**Examples:**
- `github.com/gchenfc/sci-hub-now` (Sci-Hub X Now!) -- Chrome/Firefox/Edge
- Sci-Hub Injector -- Embeds Sci-Hub links into publisher pages
- Auto Sci-Hub -- Redirects current page to Sci-Hub

**Architecture:** Extremely simple. Extract DOI from current page, redirect to `sci-hub.{mirror}/DOI`.

**Chrome Web Store status:** Most have been **removed from Chrome Web Store** for violating policy: "Do not facilitate unauthorized access to content on websites, such as circumventing paywalls." Some remain on Firefox Add-ons (Mozilla is less strict). Most require manual installation via developer mode.

### 10. OpenClaw Browser Relay

**Repo:** Part of the OpenClaw ecosystem (MIT license)

**Architecture:**
- Chrome extension acts as a **CDP bridge** between a desktop agent (OpenClaw Gateway) and the user's existing browser.
- A local relay server (default port 18792) accepts WebSocket connections.
- The extension uses Chrome's `debugger` API to attach to a tab when the user clicks the extension icon.
- Once attached, the desktop agent can: navigate, click, type, read page content, access cookies, download files -- all within the user's authenticated session.
- The tab retains all its cookies, institutional login, proxy settings.

**Key characteristic:** This is NOT an academic tool -- it's a general browser automation framework. But the architecture is directly applicable to our use case: a desktop app that needs to download PDFs using the user's browser authentication.

**Security model:** User must explicitly click the extension icon to attach a tab. The extension does NOT auto-attach. Uses Chrome's `debugger` API which shows a warning banner.

---

## Authentication Patterns Summary

### Pattern A: EZProxy URL Rewriting
**Used by:** Zotero, Paperpile, Lean Library

The tool rewrites URLs to go through the institution's EZProxy. For example, `https://www.nature.com/articles/123` becomes `https://www.nature.com.proxy.university.edu/articles/123`. The proxied request carries the user's institutional authentication.

**Pros:** Simple, well-understood, works with any publisher. No special API needed.
**Cons:** Requires the user to configure their EZProxy URL. Only works with EZProxy-compatible institutions. URL patterns vary. Can cause redirect loops.

### Pattern B: DOI-to-Holdings API Lookup
**Used by:** LibKey Nomad, EndNote Click

The tool sends DOI/PMID to a cloud API that checks against institutional holdings data. The API returns a direct link to the PDF or article page.

**Pros:** Clean API model. No proxy configuration needed. Works with any authentication method.
**Cons:** Requires institutional partnership (library must send holdings data to vendor). Introduces a third-party dependency.

### Pattern C: Browser Session Piggybacking
**Used by:** Mendeley Web Importer, all extensions that use `fetch()` from content scripts

The extension's content script makes HTTP requests from within the page context. These requests inherit the page's cookies, authentication state, and IP-based access.

**Pros:** Transparent to the user. No configuration needed. Works with any authentication method (IP, cookies, Shibboleth session, VPN).
**Cons:** Requires the user to already be authenticated (on-campus or VPN). The extension needs broad permissions (`<all_urls>`).

### Pattern D: CDP/Debugger Attachment
**Used by:** OpenClaw Browser Relay

A desktop application connects to the user's browser via CDP (Chrome DevTools Protocol) and controls a tab programmatically. The tab retains its full authentication state.

**Pros:** Full control over the browser. Accesses the user's exact authenticated session. No URL rewriting needed. Works with any authentication method.
**Cons:** Requires a Chrome extension as relay (or Chrome launched with `--remote-debugging-port`). Shows a Chrome debugger warning banner. More complex setup.

---

## Chrome Web Store Policy Considerations

From Chrome Web Store Program Policies (key excerpts):

> "Do not facilitate unauthorized access to content on websites, such as **circumventing paywalls** or login restrictions."

> "Do not encourage, facilitate, or enable the **unauthorized access, download, or streaming** of copyrighted content or media."

**Analysis:** Extensions that use the user's **own institutional access** are NOT circumventing paywalls -- they're facilitating authorized access. Zotero, EndNote Click, LibKey Nomad, Lean Library, and Mendeley are all approved in the Chrome Web Store. The policy targets tools like Sci-Hub extensions (accessing content without authorization) and Bypass Paywalls Clean (removing publisher paywalls).

**For CiteMine:** A browser extension that helps users download PDFs they already have access to (through institutional subscriptions) is policy-compliant. The key is that the user must have legitimate access.

---

## Architectural Options for CiteMine

### Option 1: Browser Extension (Zotero Model)
Build a CiteMine Connector extension that:
- Detects DOI/PMID on academic pages
- Communicates with CiteMine daemon via localhost HTTP
- Downloads PDFs using the browser's authenticated session (content script `fetch()`)
- Sends PDF data to CiteMine for ingestion

**Pros:** Most user-friendly. Automatic. Proven model (Zotero, Mendeley).
**Cons:** Requires building and maintaining a browser extension. Chrome Web Store review process. Must support multiple browsers.

### Option 2: CDP Relay (OpenClaw Model)
Build a minimal Chrome extension that:
- Connects to CiteMine daemon via WebSocket
- Exposes the attached tab to CiteMine for programmatic control
- CiteMine navigates to publisher pages and downloads PDFs using the tab's session

**Pros:** More flexible. Can handle complex authentication flows (Shibboleth redirects, CAPTCHA). Reuses CiteMine's existing Patchright/Playwright knowledge.
**Cons:** Shows Chrome debugger warning. More complex user flow (must click extension icon to attach). CDP is Chromium-only.

### Option 3: EZProxy Configuration (Paperpile Model)
No extension needed. CiteMine:
- Asks user for their institution's EZProxy URL
- Rewrites all publisher URLs through the proxy
- Handles authentication via a login flow in a browser window

**Pros:** No extension needed. Simple implementation. Works with any HTTP client.
**Cons:** Only works with EZProxy institutions. User must know their EZProxy URL. Some institutions use other remote access technologies.

### Option 4: Cookie Import (Manual/Semi-automatic)
CiteMine:
- Reads cookies from the user's browser profile (Chrome/Firefox cookie databases)
- Uses those cookies in its own HTTP requests to publisher sites
- Periodically re-reads cookies to stay fresh

**Pros:** No extension needed. No proxy configuration.
**Cons:** Cookie databases are encrypted/locked by running browsers. Browser profile paths vary. Privacy concerns. Cookies expire. Chrome Manifest V3 partitioned cookies add complexity.

### Option 5: Hybrid (Recommended for CiteMine)
Phase 1: **EZProxy configuration** (zero-extension, covers most universities).
Phase 2: **Minimal CDP relay extension** (for complex auth flows, already have Patchright expertise).
Phase 3: **Full connector extension** (if user demand justifies the maintenance burden).

---

## Recommendations for CiteMine

1. **Start with EZProxy integration (Phase 1).** Paperpile's approach is the simplest: user enters their EZProxy URL, CiteMine rewrites publisher URLs. Most universities use EZProxy. This covers the majority of cases with zero extension overhead.

2. **Build a minimal CDP relay extension (Phase 2).** Following the OpenClaw pattern, create a simple Chrome extension (~100 lines) that connects to CiteMine's daemon via WebSocket and exposes the attached tab for programmatic control. This handles Shibboleth, CAPTCHA, and non-EZProxy institutions.

3. **Do NOT try to read browser cookies directly.** This approach is fragile (encrypted cookie DBs, locked files, partitioned cookies) and raises privacy red flags.

4. **The Mendeley "content script fetch" pattern is the gold standard** for a full extension. The download request comes from the content script context, inheriting the page's full authentication state. This is "functionally equivalent to the user clicking the download link."

5. **Avoid the Zotero pitfall** where the desktop app makes the HTTP request separately from the browser. This causes authentication mismatches (different IP, missing cookies). Either download in the browser context (extension) or control the browser directly (CDP).

---

## Key Repos and Resources

| Resource | URL |
|----------|-----|
| Zotero Connectors | `github.com/zotero/zotero-connectors` |
| Zotero Translators | `github.com/zotero/translators` |
| Unpaywall Extension | `github.com/ourresearch/unpaywall-extension` |
| Sci-Hub X Now | `github.com/gchenfc/sci-hub-now` |
| OpenClaw Browser Relay | Chrome Web Store (search "OpenClaw Browser Relay") |
| OpenClaw Browser Docs | `openclaws.io/docs/tools/browser/` |
| Access Broker Extensions Survey | Aaron Tay, Library Technology Reports vol.58 no.5 (ALA, 2022) |
| Mendeley Publisher Guide | `mendeley.com/guides/information-for-publishers` |
| Chrome Web Store Policies | `developer.chrome.com/docs/webstore/program-policies` |
| LibKey Nomad Technical FAQ | `support.thirdiron.com/support/solutions/articles/72000569997` |
| LibKey Nomad IT FAQ | `support.thirdiron.com/support/solutions/articles/72000570000` |
