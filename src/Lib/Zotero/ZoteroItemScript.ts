import { z } from "zod";
import { splitPersonName } from "@/Lib/Paper/PersonName";
import type { ExportableWork, ZoteroCreator } from "@/Types/Zotero";

/** A stored author as a Zotero creator; a name with no given part (a group, one word) is one field, as Zotero keeps institutions */
function zoteroCreator(author: string): ZoteroCreator {
  const { family, given } = splitPersonName(author);
  return given.length > 0
    ? { creatorType: "author", firstName: given, lastName: family }
    : { creatorType: "author", name: family };
}

/**
 * Build a JS script that creates a Zotero item + links a PDF, to be executed
 * in Zotero's process via the Debug Bridge plugin.
 *
 * Verified against the Zotero 7.0 / 8.0 / 9.0 / 10.0 sources (2026-10-23):
 * `Zotero.Search` field conditions, `Item.setCollections(keys)`,
 * `Item.addToCollection(key)`, `saveTx()` and `Attachments.linkFromFile({ file, parentItemID })`
 * are unchanged across those releases. `Collection.addItem()` requires an open
 * transaction in all of them, so collection membership is set on the item instead.
 *
 * The script returns a plain object (`bbtExportResultSchema`); the bridge JSON-encodes
 * it once, so the script must not stringify it itself.
 *
 * Dedup: an item already in the user library with the same DOI (compared after
 * `Zotero.Utilities.cleanDOI`, so `https://doi.org/…` forms match) is reused; without a
 * DOI, so is an item of the same year whose title has the same letters and digits (case, markup
 * and punctuation aside), and a work with neither DOI nor year is never auto-linked. The search
 * only narrows to the year: its `is` compares titles as stored (SQL `=`, case-sensitive; checked
 * in the Zotero 10.0.6 source), and plugins re-case the titles of new items (Linter makes them
 * sentence case). A reused item is added to the collection, and gets the PDF linked if it has no
 * PDF attachment yet.
 *
 * The script is the unit of write: it either returns the new item's key or leaves no new
 * item behind (one whose PDF link failed goes to the Zotero trash), because an item whose key
 * CiteMine never records is created again on the next run when nothing else matches it.
 *
 * `pdfAbsPath` null = metadata-only item (HTML / abstract-only works): no attachment.
 */
export function buildItemScript(work: ExportableWork, pdfAbsPath: string | null, collectionKey?: string): string {
  const authors: string[] = work.authors != null ? z.array(z.string()).parse(JSON.parse(work.authors)) : [];
  const creators = authors.map(zoteroCreator);
  const creatorsJson = JSON.stringify(creators);
  const doi = work.doi != null && work.doi !== "" ? work.doi : null;
  const title = work.title ?? "";
  const collectionJson = collectionKey != null ? JSON.stringify(collectionKey) : "null";
  // Forward slashes work on all platforms in Zotero
  const pdfJson = pdfAbsPath != null ? JSON.stringify(pdfAbsPath.replace(/\\/g, "/")) : "null";

  const lines = [
    `var libraryID = Zotero.Libraries.userLibraryID;`,
    `var collectionKey = ${collectionJson};`,
    `var pdfPath = ${pdfJson};`,
    `var doi = ${JSON.stringify(doi)};`,
    `var title = ${JSON.stringify(title)};`,
    `var year = ${JSON.stringify(work.year)};`,
    `var col = collectionKey ? Zotero.Collections.getByLibraryAndKey(libraryID, collectionKey) : null;`,
    `if (collectionKey && !col) throw new Error('Zotero collection not found: ' + collectionKey);`,
    `async function searchItems(field, operator, value) {`,
    `  var s = new Zotero.Search();`,
    `  s.libraryID = libraryID;`,
    `  s.addCondition(field, operator, value);`,
    `  s.addCondition('itemType', 'isNot', 'attachment');`,
    `  s.addCondition('itemType', 'isNot', 'note');`,
    `  s.addCondition('deleted', 'false');`,
    `  return Zotero.Items.get(await s.search());`,
    `}`,
    `function sameDoi(a, b) { return (Zotero.Utilities.cleanDOI(a) || a).toLowerCase() === (Zotero.Utilities.cleanDOI(b) || b).toLowerCase(); }`,
    `function titleKey(t) { return t.replace(/<\\/?[a-z][^<>]*>/gi, '').normalize('NFKC').toLowerCase().replace(/[^\\p{L}\\p{N}]/gu, ''); }`,
    `var existing = null;`,
    `if (doi) existing = (await searchItems('DOI', 'contains', doi)).find(function (it) { return sameDoi(it.getField('DOI'), doi); }) || null;`,
    `if (!existing && titleKey(title) !== '' && year != null) existing = (await searchItems('year', 'is', String(year))).find(function (it) { return titleKey(it.getField('title')) === titleKey(title); }) || null;`,
    `async function linkPdfIfMissing(item) {`,
    `  if (!pdfPath) return false;`,
    `  await item.loadDataType('childItems');`,
    `  var hasPdf = Zotero.Items.get(item.getAttachments()).some(function (a) { return a.attachmentContentType === 'application/pdf'; });`,
    `  if (hasPdf) return false;`,
    `  await Zotero.Attachments.linkFromFile({ file: pdfPath, parentItemID: item.id });`,
    `  return true;`,
    `}`,
    `if (existing) {`,
    `  if (col) {`,
    `    await existing.loadDataType('collections');`,
    `    if (!existing.inCollection(col.id)) { existing.addToCollection(col.id); await existing.saveTx(); }`,
    `  }`,
    `  return { key: existing.key, existed: true, attached: await linkPdfIfMissing(existing) };`,
    `}`,
    `var item = new Zotero.Item('journalArticle');`,
    `item.setField('title', title);`,
  ];

  if (doi != null) lines.push(`item.setField('DOI', doi);`);
  if (work.year != null) lines.push(`item.setField('date', ${JSON.stringify(String(work.year))});`);
  if (work.journal != null && work.journal !== "")
    lines.push(`item.setField('publicationTitle', ${JSON.stringify(work.journal)});`);
  if (work.url != null && work.url !== "") lines.push(`item.setField('url', ${JSON.stringify(work.url)});`);

  lines.push(`item.setCreators(${creatorsJson});`);
  lines.push(`if (col) item.setCollections([col.id]);`);
  lines.push(`await item.saveTx();`);
  // Link PDF (not copy) — the file stays in CiteMine's data dir. A failed link throws, so CiteMine
  // never learns this item's key: trash it rather than leave an item the next run creates again.
  lines.push(`var attached;`);
  lines.push(`try { attached = await linkPdfIfMissing(item); }`);
  lines.push(`catch (e) { await Zotero.Items.trashTx([item.id]); throw e; }`);
  lines.push(`return { key: item.key, existed: false, attached: attached };`);

  return lines.join("\n");
}

/**
 * A script answering which of the given keys still name an item of the user library outside the
 * trash (`bbtLiveItemsResultSchema`): a key CiteMine recorded holds only until the user deletes or
 * trashes the item in Zotero. Read-only.
 */
export function buildLiveItemsScript(keys: readonly string[]): string {
  return [
    `var libraryID = Zotero.Libraries.userLibraryID;`,
    `var keys = ${JSON.stringify(keys)};`,
    `return { live: keys.filter(function (key) { var item = Zotero.Items.getByLibraryAndKey(libraryID, key); return !!item && !item.deleted; }) };`,
  ].join("\n");
}
