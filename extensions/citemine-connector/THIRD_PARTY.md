# Source provenance

Migrated from scripts/extension-poc on the existing Windows project. The attachment monitor and visible-window workflow in background.js were adapted there from Zotero Connector, copyright Corporation for Digital Scholarship and George Mason University, licensed under AGPL-3.0. See COPYING. The authentication, queue client, article matching, popup, and current CiteMine integration were added during the macOS migration.

Version 0.2.0 restores the Zotero-derived attachment monitor and visible-window workflow in `publisherSession.js` for ScienceDirect. The request layer also follows the documented Zotero clearance-cookie and attachment-Referer handling. Navigation headers remain browser-managed. Temporary resources are restricted to task-owned pages and approved publisher hosts. The old permanently timing-out hidden-iframe branch is skipped, as allowed by the original handoff's known-issues recommendation.

`htmlParser.js` is generated from the locked LinkeDOM worker distribution; dependency notices are included in `HTML_PARSER_LICENSES.txt`. It remains in use for direct proxy requests.
