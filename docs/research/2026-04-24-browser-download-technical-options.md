# Browser Download: Technical Options for Institutional PDF Retrieval

> Date: 2026-04-24
> Status: Research complete, decision pending
> Context: CiteMine needs to download paywalled PDFs using the user's existing institutional login session. This is the only full-text acquisition path that doesn't require API keys or provider credentials, making it critical for open-source users.

## Problem Statement

Academic publishers (Elsevier, Wiley, Springer, etc.) gate full-text PDFs behind institutional authentication (Shibboleth/SAML, IP-range, EZProxy). Users already have authenticated browser sessions (logged in through their university). CiteMine needs to leverage these existing sessions to download PDFs without requiring users to configure API keys, insttokens, or SciHub.

**Requirements:**
- Download PDFs using the browser's existing authenticated session
- Minimal UX friction (ideally one-time setup, not per-download)
- Cross-platform (Windows/Mac/Linux)
- Works with Electron desktop app and CLI
- No legal risk (we use the user's legitimate institutional access)
- Manifest V3 compatible (for Chrome extension approaches)

---

## Option 1: Chrome Extension + Local HTTP Server (Zotero Model)

### How It Works

A Chrome extension communicates with the local CiteMine server via HTTP requests to `localhost:PORT`. When CiteMine needs to download a PDF:

1. CiteMine backend sends a download request to its own HTTP endpoint
2. The Chrome extension polls/WebSocket-connects to CiteMine's local server
3. Extension receives the URL to download
4. Extension uses `fetch()` or `XMLHttpRequest` from the browser context (which includes the user's cookies/session)
5. Extension sends the downloaded PDF data back to the local server

### How Zotero Does It

Zotero's architecture is well-documented in their [connectors repo](https://github.com/zotero/zotero-connectors):

- **Zotero desktop runs an HTTP server on port 23119** (`127.0.0.1:23119`)
- The Chrome extension (Zotero Connector) makes HTTP requests to this server
- Communication is **always extension-initiated** (Zotero cannot push to the extension)
- The extension detects the page type via "translators" (site-specific scrapers), extracts metadata, and sends it to Zotero
- For PDFs: the extension can download the PDF from the browser context (using the user's session cookies) and POST the binary data to the local server
- If Zotero desktop isn't running, the extension falls back to saving to zotero.org online library

**Key insight**: Zotero's extension **downloads the PDF within the browser context** (where the user is authenticated), not from the desktop app. The desktop app just receives the result.

### Manifest V3 Considerations

- **Service workers** replace background pages. Service workers are ephemeral (30s idle timeout), but WebSocket connections and active fetch requests extend lifetime
- **localhost HTTP requests work**: `fetch('http://127.0.0.1:PORT')` from a service worker is allowed with `host_permissions: ["http://127.0.0.1/*"]`
- **WebSocket connections work since Chrome 116**: With keepalive messages every 20s, WebSocket connections stay alive in service workers
- **No persistent background page**: Must handle reconnection gracefully
- **CSP**: Extensions can connect to localhost without special CSP configuration if `host_permissions` are declared

### Security Implications

- **localhost binding**: Server MUST bind to `127.0.0.1` only (not `0.0.0.0`)
- **Origin validation**: Server should verify requests come from the known extension ID via `Origin` header
- **No cookie exfiltration**: The extension doesn't send cookies to the server -- it downloads the file itself and sends the binary content
- Zotero's model has been running for 10+ years across millions of users without security incidents

### Assessment

| Dimension | Rating |
|-----------|--------|
| Technical feasibility | **Proven** (Zotero, Paperpile, Mendeley all use this) |
| UX friction | **Low** (install extension once, then transparent) |
| Security | **Good** (no cookie exfiltration, localhost-only) |
| Platform compat | **All** (any platform with Chrome/Edge/Firefox) |
| MV3 compatible | **Yes** (localhost HTTP + WebSocket both work) |
| Electron compat | **Excellent** (server already runs) |
| CLI compat | **Yes** (CLI starts daemon with HTTP server) |
| Code complexity | **Medium** (~500-800 lines extension + ~200 lines server endpoint) |

---

## Option 2: Chrome DevTools Protocol (CDP)

### How It Works

Connect to the user's Chrome/Edge browser via CDP, then use the browser's network stack (with all its cookies/sessions) to navigate to PDF URLs and capture the response.

### Connecting to an Existing Browser

There are now **three ways** to connect:

#### 2a. `--remote-debugging-port` flag (Classic)

User launches Chrome with `--remote-debugging-port=9222`, then:
```js
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const context = browser.contexts()[0]; // existing browser context with cookies
const page = await context.newPage();
await page.goto('https://publisher.com/doi/pdf/10.xxxx');
```

**CRITICAL: Chrome 136+ breaking change** (May 2025): Chrome no longer respects `--remote-debugging-port` for the **default user data directory**. You MUST use `--user-data-dir=<non-default-path>`. This means:
- Cannot connect to the user's normal Chrome instance with their login sessions
- Must copy the profile to a separate directory first
- The copied profile may not have live session cookies (cookies are bound to the original profile path)

#### 2b. `chrome://inspect/#remote-debugging` (Chrome 144+, New)

Chrome 144+ (currently beta, ~mid-2026 stable) introduces a new permission-based flow:
1. User navigates to `chrome://inspect/#remote-debugging` and enables it
2. MCP/CDP clients can request a connection
3. Chrome shows a **permission dialog** for each connection attempt
4. An "automated test software" banner appears during the session

This is designed for the Chrome DevTools MCP server. It does NOT require `--remote-debugging-port` or a non-default user-data-dir. But it requires Chrome 144+ and the UX includes a persistent warning banner.

#### 2c. Playwright MCP Bridge Extension (New, 2026)

Playwright now offers a Chrome extension called "Playwright MCP Bridge" that:
- Connects to existing browser tabs
- Reuses logged-in sessions, cookies, and installed extensions
- Works via `playwright-cli attach --extension`

This is essentially Option 1 (Chrome extension) but using Playwright's extension as the bridge. It requires installing the extension but avoids the `--remote-debugging-port` requirement.

### Using CDP for Downloads

Once connected, you can:
1. **Navigate + intercept**: `page.goto(pdfUrl)` and intercept the response via `page.route()` or `Network.getResponseBody`
2. **Extract cookies via CDP**: `Network.getCookies({urls: ['https://publisher.com']})` to get all cookies, then use them in a regular HTTP client
3. **Download via CDP**: Use `Browser.setDownloadBehavior` to set download path, then trigger download

### Security Implications

- **Chrome debug mode warning**: "Chrome is being controlled by automated test software" banner is shown
- For Chrome 136+, the classic `--remote-debugging-port` approach requires a non-default profile, defeating the purpose (no existing session)
- The new Chrome 144+ permission dialog is better UX but still shows an alarming banner
- CDP gives **full control** over the browser, which is overpowered for just downloading files

### Assessment

| Dimension | Rating |
|-----------|--------|
| Technical feasibility | **Proven** (CDP is mature), but **severely constrained since Chrome 136** |
| UX friction | **High** (must launch Chrome with flag OR enable debug mode + accept warning) |
| Security | **Concerning** (full browser control, debug banner, profile restrictions) |
| Platform compat | **All** (any Chromium browser) |
| MV3 compatible | **N/A** (doesn't use extension model) |
| Electron compat | **Yes** |
| CLI compat | **Yes** |
| Code complexity | **Low** (~100-200 lines with Playwright) |

**Verdict**: CDP was the best option before Chrome 136. The Chrome 136+ restriction on default profiles makes it impractical for our use case (we need the user's existing authenticated session in their default profile). Chrome 144+ `chrome://inspect` flow is promising but requires beta Chrome and shows warning banners. Not recommended as primary approach.

---

## Option 3: Native Messaging

### How It Works

Chrome's Native Messaging API (`chrome.runtime.connectNative()`) allows a Chrome extension to launch and communicate with a native application via stdin/stdout. The native app is registered in the OS (Windows registry / macOS/Linux manifest file).

```
Chrome Extension <--stdin/stdout--> Native Host (CiteMine executable)
```

### Registration

**Windows**: Registry key at `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.citemine.host` pointing to a JSON manifest:
```json
{
  "name": "com.citemine.host",
  "description": "CiteMine Download Bridge",
  "path": "C:\\Program Files\\CiteMine\\native_messaging_host.exe",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://EXTENSION_ID/"]
}
```

**macOS**: JSON manifest at `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.citemine.host.json`

**Linux**: JSON manifest at `~/.config/google-chrome/NativeMessagingHosts/com.citemine.host.json`

### Comparison with Option 1 (HTTP Server)

| Aspect | Native Messaging | HTTP Server (Zotero) |
|--------|-----------------|---------------------|
| Setup | OS-level registration (registry/file) | Just extension + running server |
| Communication | stdin/stdout (binary, reliable) | HTTP (standard, well-understood) |
| Discovery | Chrome finds app via registry | Extension finds server via localhost port |
| Message size | Chrome limits messages to 1MB | HTTP has no practical limit (stream large PDFs) |
| Lifecycle | Chrome launches/kills the host process | Server runs independently |
| Bidirectional | Chrome starts the app; app can only respond | Both sides can initiate (extension polls or WebSocket) |
| Multiple clients | One extension = one host instance | Multiple extensions/clients can connect |
| Edge support | Same API (Edge is Chromium) | Same (Edge = Chromium) |

### Key Limitation: 1MB Message Size

Native Messaging has a **1MB per-message limit**. Academic PDFs average 2-10MB, some exceed 50MB. This means:
- Cannot send PDF binary in a single message
- Must implement chunking protocol on top of Native Messaging
- Or: extension downloads PDF, saves to disk, sends only the file path via Native Messaging

### Assessment

| Dimension | Rating |
|-----------|--------|
| Technical feasibility | **Proven** (used by password managers like 1Password, KeePass) |
| UX friction | **Medium** (requires OS-level registration during install) |
| Security | **Good** (Chrome verifies the host manifest, allowed_origins restricts access) |
| Platform compat | **All** (Windows/Mac/Linux, each with different registration) |
| MV3 compatible | **Yes** (fully supported in MV3) |
| Electron compat | **Awkward** (Electron already IS a browser; adding Chrome extension feels redundant) |
| CLI compat | **No** (requires Chrome extension as the initiator) |
| Code complexity | **High** (per-platform registration, chunking for large files, process lifecycle) |

**Verdict**: More complex than HTTP server with no clear advantage for our use case. The 1MB message limit is a deal-breaker for transferring PDF binaries. Password managers use this (small messages), but file transfer tools don't. If we're building a Chrome extension anyway, HTTP to localhost is simpler and more capable.

---

## Option 4: Local Proxy Server

### How It Works

Run a local proxy server (e.g., `http-proxy`, `node-http-proxy`). User configures their browser to use `localhost:8080` as HTTP proxy. The proxy intercepts all traffic, identifies PDF download responses from academic publishers, and saves them locally.

### HTTPS Problem (The Showstopper)

Academic publisher sites are **all HTTPS**. To intercept HTTPS traffic:

1. **MITM approach**: Generate a local CA certificate, install it in the user's trust store, then dynamically generate per-domain certificates. This is what mitmproxy does.
   - **UX**: User must install a root CA certificate (huge security risk, OS-level trust)
   - **Security**: Any process with access to the CA private key can MITM all HTTPS traffic
   - **Corporate environments**: May conflict with existing corporate proxy/certificates
   
2. **CONNECT tunnel approach**: Let HTTPS pass through without decryption. But then you can't read the response content (it's encrypted end-to-end).
   - **Result**: Cannot intercept PDF downloads

3. **Selective interception**: Only MITM specific domains (publisher sites). Reduces risk but still requires root CA installation.

### Assessment

| Dimension | Rating |
|-----------|--------|
| Technical feasibility | **Theoretical** (mitmproxy proves it works technically) |
| UX friction | **Very High** (proxy config + CA cert install + security warnings) |
| Security | **Dangerous** (root CA installation = MITM all HTTPS traffic) |
| Platform compat | **All** (but CA install differs per OS) |
| MV3 compatible | **N/A** |
| Electron compat | **Awkward** |
| CLI compat | **Yes** |
| Code complexity | **Very High** (TLS, certificate generation, proxy protocol) |

**Verdict**: Rejected. Installing a root CA certificate is unacceptable for an academic tool. The security implications are severe, the UX is terrible, and corporate/university network policies may block custom CAs. This approach is appropriate for developers debugging their own apps, not end users.

---

## Option 5: Cookie Extraction (Direct Database Read)

### How It Works

Read Chrome's cookie database (`Cookies` SQLite file) directly, decrypt the cookies, and use them in CiteMine's own HTTP client (impit) to make authenticated requests to publisher sites.

Chrome's cookie storage path:
- **Windows**: `%LOCALAPPDATA%\Google\Chrome\User Data\Default\Cookies`
- **macOS**: `~/Library/Application Support/Google/Chrome/Default/Cookies`
- **Linux**: `~/.config/google-chrome/Default/Cookies`

### Chrome's Cookie Encryption Evolution

| Chrome Version | Encryption Method | External Access |
|---------------|-------------------|-----------------|
| < 127 | DPAPI (user-level) | **Easy**: any process as same user can decrypt |
| 127-136 | App-Bound Encryption (DPAPI + SYSTEM) | **Hard**: requires SYSTEM privileges or COM server exploitation |
| 137+ (domain-joined) | Additional AES key via CNG KSP | **Very Hard**: requires elevation service interaction |
| 146+ | Device Bound Session Credentials (DBSC) | **Near impossible**: hardware-backed key pair, server must support |

**App-Bound Encryption (Chrome 127+, July 2024):**
- Cookies are encrypted with a key that's protected by both user DPAPI and SYSTEM DPAPI
- Decryption is delegated to an "elevation service" (COM server running as SYSTEM)
- In theory, any process can call the COM server. In practice, Chrome is hardening this path with each release
- Infostealer malware has bypassed this by calling the COM server or using `--remote-debugging-port` to access cookies via CDP

**Device Bound Session Credentials (Chrome 146+, 2025-2026):**
- Cryptographically binds session cookies to the device using hardware-backed keys (TPM)
- Stolen cookies expire quickly and become useless on other devices
- Websites must adopt the protocol (not universal yet)

### Ethical and Practical Concerns

- **Chrome explicitly discourages external cookie access** and actively hardens against it with each release
- **This is the same technique used by infostealer malware** -- even if our intent is legitimate, the approach is identical
- **Brittle**: Chrome changes encryption scheme every few releases; maintenance cost is ongoing
- **Chrome may detect and block** external cookie access in future versions
- **Profile lock**: Chrome holds a lock on the Cookies database while running; you'd need to copy the file first
- **Cross-browser**: Firefox uses a completely different encryption scheme; Safari uses Keychain

### Assessment

| Dimension | Rating |
|-----------|--------|
| Technical feasibility | **Deprecated** (worked pre-Chrome 127; increasingly difficult and fragile) |
| UX friction | **Low** (transparent to user if it works) |
| Security | **Severe concerns** (identical to malware technique, ethically problematic) |
| Platform compat | **Windows only** (DPAPI/App-Bound is Windows-specific; Mac/Linux have different schemes) |
| MV3 compatible | **N/A** |
| Electron compat | **Yes** (if we solve decryption) |
| CLI compat | **Yes** |
| Code complexity | **Very High** (per-OS decryption, reverse-engineering Chrome's changing schemes) |

**Verdict**: Firmly rejected. This is the approach used by credential-stealing malware. Even if technically possible today, it's ethically dubious, legally risky, and requires constant reverse-engineering to keep up with Chrome's hardening. An open-source academic tool cannot use techniques that are indistinguishable from malware.

---

## Option 6: Browser Profile Sharing / Copy

### How It Works

Launch a NEW browser instance (via Playwright/Patchright) using the user's existing Chrome profile, then use that browser to navigate to publisher sites and download PDFs.

### Profile Lock Problem

**Chrome profile locking**: Chrome acquires locks on the profile directory when running:
- `SingletonLock`, `SingletonCookie`, `SingletonSocket` (lock files)
- `Cookies`, `History`, `Web Data` (SQLite WAL locks)

**Cannot use the same profile directory while Chrome is running.** Two approaches:

#### 6a. Direct Use with Lock Removal
```js
// Remove stale lock files (DANGEROUS)
for (const file of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
  rmSync(path.join(userDataDir, file), { force: true });
}
const context = await chromium.launchPersistentContext(userDataDir, {
  channel: 'chrome',
  headless: false,
  args: ['--profile-directory=Profile 2'],
});
```
- **Risk**: Removing lock files while Chrome is running can corrupt the profile database (SQLite WAL corruption)
- **Chrome 136+**: `launchPersistentContext` with the default user-data-dir may not work (same restriction as CDP)

#### 6b. Profile Copy
Copy the entire profile directory to a temporary location:
```
xcopy /E /I "%LOCALAPPDATA%\Google\Chrome\User Data\Default" "C:\temp\citemine-profile\Default"
```
Then launch with the copy:
```js
const context = await chromium.launchPersistentContext('C:\\temp\\citemine-profile', {
  channel: 'chrome',
  headless: false,
});
```

**Problems:**
- Profile directories are 500MB-5GB (browsing history, cached data, extensions)
- Copy takes 10-60 seconds
- Copied session cookies may expire if the publisher uses DBSC (Chrome 146+)
- User's cookies are on their main Chrome; new sessions added in the copy don't sync back
- Chrome may invalidate cookies when it detects them used from a different profile path

#### 6c. Symlink Trick
Create a symlink to the profile directory to bypass Chrome 136+'s "non-default directory" check:
```bash
mklink /D "C:\temp\citemine-profile" "%LOCALAPPDATA%\Google\Chrome\User Data"
```
- **Risk**: Both Chrome and the automated instance access the same SQLite databases simultaneously = corruption
- May not work if Chrome checks symlink targets

### Assessment

| Dimension | Rating |
|-----------|--------|
| Technical feasibility | **Experimental** (works sometimes, fragile) |
| UX friction | **Medium-High** (profile copy time, visible browser window) |
| Security | **Medium** (profile copy includes all cookies/passwords in the copy) |
| Platform compat | **All** (but paths differ per OS) |
| MV3 compatible | **N/A** |
| Electron compat | **Yes** |
| CLI compat | **Yes** |
| Code complexity | **Medium** (~200-300 lines) |

**Verdict**: Too fragile. Profile lock conflicts, Chrome 136+ restrictions, large copy size, and DBSC cookie invalidation make this unreliable. Not recommended.

---

## Firefox Equivalents

Firefox has its own remote debugging protocol (formerly "Marionette", now CDP-compatible via `about:debugging`):

- **Remote debugging**: `firefox --remote-debugging-port 9222` or via `about:config` → `devtools.debugger.remote-enabled`
- **CDP support**: Firefox has partial CDP support; Playwright/Puppeteer can connect
- **Profile model**: Firefox profiles are more independent; can copy profiles more reliably
- **Cookie encryption**: Firefox encrypts cookies differently (NSS/PKCS#11), varies by OS
- **Extension model**: Firefox supports WebExtension APIs including Native Messaging, very similar to Chrome

**For our use case**: Firefox's extension ecosystem mirrors Chrome's sufficiently. The Chrome extension approach (Option 1) can be ported to Firefox with minimal changes using the WebExtension API.

## Edge-Specific Considerations

Edge is Chromium-based, so:
- **All CDP approaches work identically** (same `--remote-debugging-port`, same `connectOverCDP()`)
- **Chrome extensions work in Edge** (can install from Chrome Web Store or sideload)
- **Native Messaging uses different registry paths**: `HKCU\Software\Microsoft\Edge\NativeMessagingHosts\`
- **Edge cookie path differs**: `%LOCALAPPDATA%\Microsoft\Edge\User Data\Default\Cookies`
- **Edge follows Chrome's security hardening** (App-Bound Encryption, DBSC) with slight delay

For the extension approach (Option 1), the same extension package works in both Chrome and Edge without modification.

---

## Comparison Matrix

| Dimension | Option 1: Extension + HTTP | Option 2: CDP | Option 3: Native Messaging | Option 4: Proxy | Option 5: Cookie Theft | Option 6: Profile Copy |
|-----------|--------------------------|---------------|---------------------------|----------------|----------------------|----------------------|
| **Feasibility** | Proven (Zotero) | Proven but constrained (Chrome 136+) | Proven (1Password) | Theoretical | Deprecated | Experimental |
| **UX friction** | Low (one-time install) | High (debug flags/warnings) | Medium (OS registration) | Very High (CA cert) | Low (if works) | Medium-High |
| **Security** | Good | Concerning | Good | Dangerous | Severe | Medium |
| **Windows** | Yes | Yes (with caveats) | Yes | Yes | Partially | Yes |
| **macOS** | Yes | Yes (with caveats) | Yes | Yes | No (different scheme) | Yes |
| **Linux** | Yes | Yes (with caveats) | Yes | Yes | No (different scheme) | Yes |
| **MV3 compat** | Yes | N/A | Yes | N/A | N/A | N/A |
| **Electron** | Excellent | Yes | Awkward | Awkward | Yes | Yes |
| **CLI** | Yes (daemon mode) | Yes | No (needs extension) | Yes | Yes | Yes |
| **Code complexity** | Medium | Low | High | Very High | Very High | Medium |
| **Maintenance** | Low (stable APIs) | Medium (Chrome changes) | Medium (per-OS) | High (TLS) | Very High (arms race) | High (Chrome changes) |
| **PDF size limit** | None (HTTP streaming) | None | 1MB (needs chunking) | None | None | None |
| **Browser support** | Chrome/Edge/Firefox | Chromium only | Chrome/Edge/Firefox | All | Chrome only | Chromium only |

---

## Recommendation

### Primary: Option 1 -- Chrome Extension + Local HTTP Server

This is the clear winner, validated by 10+ years of Zotero's deployment to millions of academic users. The reasons:

1. **Proven in production** by Zotero, Paperpile, Mendeley -- the exact same use case (academic PDF download with institutional auth)
2. **Minimal UX friction**: install extension once, CiteMine server is already running
3. **No security concerns**: cookies never leave the browser; extension downloads the file and sends binary data to localhost
4. **Manifest V3 fully compatible**: HTTP requests to localhost and WebSocket connections work in service workers
5. **Cross-platform**: same extension code works on Chrome, Edge, and Firefox (WebExtension API)
6. **Works with Electron and CLI**: CiteMine already runs an HTTP server (Hono)
7. **No dependency on Chrome's debugging infrastructure**: immune to Chrome 136+ restrictions, DBSC, App-Bound Encryption
8. **Low maintenance**: browser extension APIs are stable; HTTP to localhost is the simplest possible communication channel

### Implementation Sketch

**Extension side:**
- Manifest V3 with `host_permissions: ["http://127.0.0.1:*"]` and `permissions: ["downloads"]`
- Service worker polls `http://127.0.0.1:23120/api/extension/pending-downloads` for download tasks
- On receiving a task: `fetch(pdfUrl)` from browser context (authenticated), get blob, POST to `http://127.0.0.1:23120/api/extension/upload`
- Content script on publisher pages: detect PDF links, report available downloads

**Server side (CiteMine):**
- New route group: `POST /api/extension/pending-downloads`, `POST /api/extension/upload`
- Queue system: online search pipeline puts download URLs into a queue; extension picks them up
- Fallback: if extension not connected, fall back to existing direct download (Unpaywall OA, PMC, etc.)

### Secondary consideration: CDP via Chrome 144+ (Future)

The Chrome 144+ `chrome://inspect/#remote-debugging` permission-based flow is worth monitoring. If it stabilizes in Chrome stable (likely H2 2026), it could serve as an **alternative** path that doesn't require extension installation. But it requires:
- Chrome 144+ (not yet stable)
- User must enable remote debugging in Chrome settings
- Warning banner during use
- Only Chromium browsers (no Firefox)

This should NOT be the primary approach but could be offered as an option for advanced users.

### What NOT to pursue

- **Option 4 (Proxy)**: Unacceptable -- root CA installation is a security liability
- **Option 5 (Cookie Extraction)**: Unacceptable -- identical to malware technique, ethically wrong, technically fragile
- **Option 6 (Profile Copy)**: Too fragile -- Chrome 136+ restrictions and profile corruption risks
- **Option 3 (Native Messaging)**: No advantage over HTTP, 1MB message limit is a deal-breaker

---

## Existing Tools Using Each Approach

| Approach | Tools |
|----------|-------|
| Extension + HTTP Server | **Zotero Connector** (port 23119), **Paperpile** (cloud + extension), **Mendeley**, **EndNote Click** |
| CDP | Selenium/Playwright test automation, Chrome DevTools MCP server |
| Native Messaging | **1Password**, **KeePassXC**, **Bitwarden** (password autofill, small messages) |
| Proxy | **mitmproxy** (developer tool), **Charles Proxy**, **Fiddler** |
| Cookie Extraction | **Infostealer malware** (Lumma, RedLine, Vidar) -- NOT legitimate tools |
| Profile Copy | Various Selenium scripts (brittle, not production tools) |

## Implementation Priority

Given the project's current status (frontend development first, then packaging):

1. **Now**: No action needed. Document this research for future reference
2. **With frontend**: Design the extension communication API alongside frontend routes
3. **After frontend + packaging**: Implement the Chrome extension as a separate npm package
4. **Distribution**: Publish extension to Chrome Web Store (free); sideload instructions for development

The extension is a separable component that doesn't block any current work. It plugs into the existing IngestionPipeline as an alternative PDF source alongside Unpaywall, PMC, SciHub, etc.
