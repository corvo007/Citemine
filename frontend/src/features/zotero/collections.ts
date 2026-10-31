import type { ZoteroCollectionInfo } from "@/Types/Zotero";

/** A collection placed in Zotero's tree: subcollections follow their parent, one level deeper. */
export interface OrderedCollection {
  key: string;
  name: string;
  depth: number;
  itemCount: number;
}

/**
 * Zotero lists collections flat, each naming its parent. Order them as Zotero's sidebar shows them:
 * by name within a parent, each followed by its subcollections. A collection whose parent is not in
 * the list (or that sits in a parent loop) is listed at the top level rather than dropped.
 */
export function orderCollections(collections: readonly ZoteroCollectionInfo[]): OrderedCollection[] {
  const keys = new Set(collections.map((collection) => collection.key));
  const children = new Map<string | null, ZoteroCollectionInfo[]>();
  for (const collection of collections) {
    const parent = collection.parentKey !== false && keys.has(collection.parentKey) ? collection.parentKey : null;
    children.set(parent, [...(children.get(parent) ?? []), collection]);
  }
  const ordered: OrderedCollection[] = [];
  const placed = new Set<string>();
  const place = (collection: ZoteroCollectionInfo, depth: number) => {
    if (placed.has(collection.key)) return;
    placed.add(collection.key);
    ordered.push({ key: collection.key, name: collection.name, depth, itemCount: collection.itemCount });
    for (const child of byName(children.get(collection.key) ?? [])) place(child, depth + 1);
  };
  for (const root of byName(children.get(null) ?? [])) place(root, 0);
  for (const rest of byName(collections.filter((collection) => !placed.has(collection.key)))) place(rest, 0);
  return ordered;
}

function byName(collections: readonly ZoteroCollectionInfo[]): ZoteroCollectionInfo[] {
  return [...collections].sort((a, b) => a.name.localeCompare(b.name));
}
