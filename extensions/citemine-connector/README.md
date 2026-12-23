# CiteMine Connector

Browser extension for Edge and Chrome that saves journal articles to a CiteMine library through your signed-in institutional browser session.

## Installation and pairing

1. Start CiteMine (desktop app, `citemine serve --daemon`, or a remote HTTPS CiteMine instance).
2. Open `edge://extensions` or `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select this directory (the folder containing `manifest.json`).
3. Generate a pairing code in CiteMine under **Settings → Online Search → Edge / Chrome connector** (or run `citemine browser pair`). Codes expire after 5 minutes.
4. Click the CiteMine Connector toolbar icon, expand **连接设置**, enter your server URL (`http://127.0.0.1:3000` by default, or a remote `https://` URL) and pairing code, then click **配对**.

## Institutional proxy fallback (optional)

If your institution uses WebVPN (Wengine), EZproxy, or an Astraeus subdomain proxy for off-campus access, expand **机构访问** in the extension popup to search and select from 138 built-in university presets or configure a custom proxy (EZproxy / WebVPN / Subdomain). If you already use a campus VPN client, no proxy preset is needed.

When direct access fails, the connector automatically retries through your institutional proxy before falling back to a temporary publisher session tab. Automatic proxy fallback covers 27 major publisher platforms:

Nature · Wiley · ScienceDirect · Springer · ACS · RSC · Taylor & Francis · Science · PNAS · Cell · Oxford · Cambridge · BMJ · JAMA · NEJM · LWW · SAGE · Karger · Thieme · Frontiers · MDPI · PLOS · eLife · IEEE · IOP · AIP · APS

Manual saves from the popup work on any public HTTPS article page.

## Usage

### Manual save from the popup

Open a journal article page with full-text access, click the extension icon, choose a target library, and click **保存到文献库**. Progress continues in the background and is displayed on the originating page even if the popup closes.

### Automatic fallback during search

Enable **Edge / Chrome connector** under **Settings → Online Search → Downloaders** and save. When open-access APIs and standard PDF sources cannot retrieve full text during Quick Search or Deep Research, CiteMine automatically retries through the connected browser.

### CLI and MCP

```sh
citemine browser status
citemine browser save 'https://www.sciencedirect.com/science/article/pii/S0960894X18302804' --doi '10.1016/j.bmcl.2018.03.075' --library <library-id>
```

MCP exposes `browser_download` (starts full-text acquisition and returns a job ID) and `browser_download_status` (checks progress or cancels an active job).

## Operational details

- **HTML-first ingestion**: Qualifying article HTML is ingested directly through CiteMine's full-text pipeline before falling back to PDF download and local OCR.
- **Deduplication**: Articles matching an already indexed DOI reuse the existing full-text record or upgrade an abstract-only record without creating duplicates.
- **Security**: Pairing binds a bearer token to the extension origin; remote servers must use HTTPS (plain HTTP is allowed only for `127.0.0.1` / `localhost`). PDF uploads verify PDF magic bytes and enforce a 100 MB size limit.
- **Concurrency**: Up to 6 tasks run concurrently across publisher hosts while limiting verification windows to one at a time.

## Development

After editing `articleParser.mjs`, rebuild `htmlParser.js` from the repository root:

```sh
node scripts/build-connector.mjs
```

Run the connector test suite from the repository root:

```sh
node --experimental-test-module-mocks --import tsx --test \
  scripts/test-browser-connector.ts \
  scripts/test-connector-direct.mjs \
  scripts/test-connector-proxy.mjs \
  scripts/test-connector-session.mjs \
  scripts/test-browser-pdf-dedup.ts \
  scripts/test-body-presence.ts \
  scripts/test-html-body.ts
```

## License

Licensed under [AGPL-3.0](./COPYING). Portions of the attachment monitor derive from Zotero Connectors (AGPL-3.0); see [THIRD_PARTY.md](./THIRD_PARTY.md) and [HTML_PARSER_LICENSES.txt](./HTML_PARSER_LICENSES.txt) for notices.
