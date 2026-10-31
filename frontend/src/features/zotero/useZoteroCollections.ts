import { useEffect, useState } from "react";
import { api } from "@/lib/api/client";
import { readError } from "@/lib/errors";
import type { UiMessage } from "@/lib/i18n/message";
import { orderCollections, type OrderedCollection } from "./collections";

export interface ZoteroCollectionsView {
  collections: OrderedCollection[];
  loading: boolean;
  error: UiMessage | null;
}

/** The Zotero collection tree, read when `enabled` turns on (Zotero answering). */
export function useZoteroCollections(enabled: boolean): ZoteroCollectionsView {
  const [collections, setCollections] = useState<OrderedCollection[]>([]);
  const [loading, setLoading] = useState(false);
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
          if (current) setCollections(orderCollections(list));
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
  return { collections, loading, error };
}
