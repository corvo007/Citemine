import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookMarked, ChevronDown, Loader2 } from "lucide-react";
import { buttonClass, cn } from "@/Components/Ui";
import { ZoteroExportDialog, type ZoteroExportRequest } from "@/Features/Zotero/ExportDialog";
import { api } from "@/Lib/Api/Client";
import { isDemoMode } from "@/Lib/Demo";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { exportFileName, saveFile } from "./Download";

const FORMATS = [
  { format: "ris", extension: "ris", type: "application/x-research-info-systems" },
  { format: "bibtex", extension: "bib", type: "application/x-bibtex" },
] as const;

/**
 * "导出参考文献 ▾": the papers an answer or report cites, as RIS (reference managers) or BibTeX
 * (LaTeX), built by the backend from the works table, or written into a Zotero collection. Trials,
 * labels and database records have no bibliographic record; the menu says how many it skipped.
 */
export function CitationExportMenu({
  collect,
  name,
  disabled = false,
  placement = "down",
  variant = "ghost",
  compact = false,
  className,
}: {
  /** Read on click, from the page as it is then. */
  collect: () => { paperIds: string[]; skipped: number };
  /** What the run (or the list) is called; names the file. */
  name: string;
  /** Nothing to export yet (no paper picked): the menu does not open. */
  disabled?: boolean;
  /** Where the menu opens: below the button, or above it on a bar pinned to the bottom of the view. */
  placement?: "down" | "up";
  /** Framed in a wide toolbar; plain beside a heading; only its icon in the narrow evidence column (named on hover). */
  variant?: "ghost" | "secondary" | "icon";
  /** On a phone only the icon shows, as a Button's `compact`. */
  compact?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const iconOnly = variant === "icon";
  const menuRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ danger: boolean; texts: UiMessage[] } | null>(null);
  const [zoteroRequest, setZoteroRequest] = useState<ZoteroExportRequest | null>(null);

  // A <details> menu stays open on an outside click unless told otherwise.
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target) !== true) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  useEffect(() => {
    if (notice == null || notice.danger) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const exportAs = (choice: (typeof FORMATS)[number]) => {
    setOpen(false);
    const { paperIds, skipped } = collect();
    if (paperIds.length === 0) {
      setNotice({ danger: false, texts: [{ key: "export.noPapers" }] });
      return;
    }
    setBusy(true);
    setNotice(null);
    api
      .exportCitations({ paperIds, format: choice.format })
      .then((result) => {
        const fileName = exportFileName(name, choice.extension, new Date());
        saveFile(new Blob([result.content], { type: choice.type }), fileName);
        const left = skipped + result.missing.length;
        const texts: UiMessage[] = [];
        if (left > 0) texts.push({ key: "export.skipped", values: { count: left } });
        if (result.untitled.length > 0) texts.push({ key: "export.untitled", values: { count: result.untitled.length } });
        if (texts.length > 0) setNotice({ danger: false, texts });
      })
      .catch((err: unknown) =>
        setNotice({ danger: true, texts: [{ key: "export.failed", values: { message: readError(err) } }] }),
      )
      .finally(() => setBusy(false));
  };

  // The same cited papers, written into Zotero instead of a file.
  const writeToZotero = () => {
    setOpen(false);
    const papers = collect();
    if (papers.paperIds.length === 0) setNotice({ danger: false, texts: [{ key: "export.noPapers" }] });
    else setZoteroRequest(papers);
  };

  return (
    <span className={cn("not-prose relative inline-flex items-center gap-2 align-middle", className)}>
      <details ref={menuRef} open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="relative">
        <summary
          aria-disabled={disabled || undefined}
          onClick={(event) => {
            if (disabled) event.preventDefault();
          }}
          aria-label={iconOnly ? t("export.references") : undefined}
          title={iconOnly || compact ? t("export.references") : undefined}
          className={cn(
            "flex",
            buttonClass(iconOnly ? "ghost" : variant, "xs"),
            "cursor-pointer list-none [&::-webkit-details-marker]:hidden",
            compact && "max-sm:px-2",
            compact && variant === "secondary" && "max-sm:border-transparent max-sm:bg-transparent",
            disabled && "cursor-not-allowed opacity-50",
          )}
        >
          {busy ? (
            <Loader2 size={iconOnly ? 14 : 12} className="animate-spin" />
          ) : (
            <BookMarked size={iconOnly ? 14 : 12} />
          )}
          {!iconOnly && <span className={cn(compact && "max-sm:sr-only")}>{t("export.references")}</span>}
          <ChevronDown size={12} />
        </summary>
        <div
          className={cn(
            "absolute right-0 z-30 w-60 rounded-md border border-line bg-surface p-1 font-sans shadow-float",
            placement === "up" ? "bottom-full mb-1" : "mt-1",
          )}
        >
          {FORMATS.map((choice) => (
            <button
              key={choice.format}
              type="button"
              onClick={() => exportAs(choice)}
              className="flex w-full items-baseline justify-between gap-3 rounded px-2 py-1.5 text-left text-xs text-ink hover:bg-surface-2"
            >
              <span className="font-medium">{t(`export.${choice.format}`)}</span>
              <span className="text-[11px] text-faint">{t(`export.${choice.format}Hint`)}</span>
            </button>
          ))}
          {!isDemoMode() && (
            <button
              type="button"
              onClick={writeToZotero}
              className="flex w-full items-baseline justify-between gap-3 rounded border-t border-line px-2 py-1.5 text-left text-xs text-ink hover:bg-surface-2"
            >
              <span className="shrink-0 font-medium">{t("zotero.menuItem")}</span>
              <span className="text-[11px] text-faint">{t("zotero.menuHint")}</span>
            </button>
          )}
        </div>
      </details>
      <ZoteroExportDialog request={zoteroRequest} onClose={() => setZoteroRequest(null)} />
      {notice != null && (
        <span
          className={cn(
            "max-w-64 truncate font-sans text-[11px] font-normal",
            notice.danger ? "text-danger" : "text-muted",
          )}
          title={notice.texts.map(messageText).join(" ")}
        >
          {notice.texts.map(messageText).join(" ")}
        </span>
      )}
    </span>
  );
}
