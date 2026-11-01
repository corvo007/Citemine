import { useEffect, useState } from "react";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import { orderCollections, type OrderedCollection } from "./Collections";

export interface ZoteroCollectionsView {
  collections: OrderedCollection[];
  loading: boolean;
  /** The list has been read: a key it lacks is not in Zotero (deleted, in the trash). */
  loaded: boolean;
  error: UiMessage | null;
}

/** The Zotero collection tree, read when `enabled` turns on (Zotero answering). */
export function useZoteroCollections(enabled: boolean): ZoteroCollectionsView {
  const [collections, setCollections] = useState<OrderedCollection[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    setLoading(true);
    setError(null);
    api
      .zoteroCollections()
      .then(
        (list) => {
          if (!current) return;
          setCollections(orderCollections(list));
          setLoaded(true);
        },
        (err: unknown) => {
          if (current) setError(readError(err));
        },
      )
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [enabled]);
  return { collections, loading, loaded, error };
}
