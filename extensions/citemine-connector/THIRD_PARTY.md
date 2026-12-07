# Source provenance

Migrated from scripts/extension-poc on the existing Windows project. The attachment monitor and visible-window workflow in background.js were adapted there from Zotero Connector, copyright Corporation for Digital Scholarship and George Mason University, licensed under AGPL-3.0. See COPYING. The authentication, queue client, article matching, popup, and current CiteMine integration were added during the macOS migration.

Version 0.2.0 restores the Zotero-derived attachment monitor and visible-window workflow in `publisherSession.js` for ScienceDirect. The request layer also follows the documented Zotero clearance-cookie and attachment-Referer handling. Navigation headers remain browser-managed. Temporary resources are restricted to task-owned pages and approved publisher hosts. The old permanently timing-out hidden-iframe branch is skipped, as allowed by the original handoff's known-issues recommendation.

`htmlParser.js` is generated from the locked LinkeDOM worker distribution; dependency notices are included in `HTML_PARSER_LICENSES.txt`. It remains in use for direct proxy requests.

## Institutional proxy presets and Wengine codec

- `proxyPresets.js` and the Wengine AES-128-CFB URL conversion rules in `connectorCore.js` / `wengineCipher.mjs` incorporate university gateway presets and conversion logic from [`lcandy2/webvpn-converter`](https://github.com/lcandy2/webvpn-converter), Copyright (c) lcandy2, licensed under the MIT License.
- Gateway type definitions (`ezproxy`, `wengine`, `subdomain`), Astraeus subdomain rewriting rules, and additional presets (including `webvpn.bjmu.edu.cn`) were adapted from [`poco-ai/Agentero`](https://github.com/poco-ai/Agentero), Copyright (c) 2026 poco-ai, licensed under the MIT License.
- `wengineCipher.js` bundles [`aes-js`](https://github.com/ricmoo/aes-js), Copyright (c) 2015–2018 Richard Moore, licensed under the MIT License.
