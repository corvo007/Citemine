import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { messageText } from "@/Lib/I18n/Message";
import type { ZoteroCollectionsView } from "./useZoteroCollections";

/** The collection value that stands for "no particular collection" (the whole library, or the library root). */
export const WHOLE_LIBRARY = "";
const UNCHOSEN = "__unchosen__";

/** Zotero's collections as its sidebar shows them; `value` null = not chosen yet. */
export function CollectionSelect({
  view,
  value,
  onChange,
  rootLabel,
  disabled = false,
}: {
  view: ZoteroCollectionsView;
  value: string | null;
  onChange: (key: string) => void;
  /** What the no-collection choice means here: the whole library to read, or the library root to write to. */
  rootLabel: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  // A value the list does not hold (still loading, or a collection deleted or trashed in Zotero) is shown as
  // what it is: without its own option the select would show the first one, the whole library.
  const missing =
    value != null && value !== WHOLE_LIBRARY && !view.collections.some((collection) => collection.key === value)
      ? value
      : null;
  return (
    <div>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-ink-2">{t("zotero.collection")}</span>
        {/* Drawn like LibraryPicker beside it: a chip with its own chevron. */}
        <span className="relative block">
          <select
            value={value ?? UNCHOSEN}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            className="h-9 w-full cursor-pointer appearance-none truncate rounded-md border border-line bg-surface pl-2.5 pr-7 text-xs text-ink outline-none transition-colors hover:border-line-strong focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            {value == null && (
              <option value={UNCHOSEN} disabled>
                {t(view.loading ? "zotero.loadingCollections" : "zotero.chooseCollection")}
              </option>
            )}
            {missing != null && (
              <option value={missing} disabled>
                {view.loaded
                  ? t("zotero.unknownCollection", { key: missing })
                  : view.loading
                    ? t("zotero.loadingCollections")
                    : missing}
              </option>
            )}
            <option value={WHOLE_LIBRARY}>{rootLabel}</option>
            {view.collections.map((collection) => (
              <option key={collection.key} value={collection.key}>
                {`${"   ".repeat(collection.depth)}${collection.name} · ${collection.itemCount}`}
              </option>
            ))}
          </select>
          <ChevronDown size={12} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-faint" />
        </span>
        {view.error != null && (
          <span role="alert" className="mt-1 block text-xs text-danger">
            {t("zotero.collectionsFailed", { message: messageText(view.error) })}
          </span>
        )}
      </label>
      {/* Outside the label, which names the select */}
      {missing != null && view.loaded && <p className="mt-1 text-xs text-warn">{t("zotero.collectionGone")}</p>}
    </div>
  );
}
