import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { Button } from "@/Components/Ui";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { trackClientEvent, type ExportSurface } from "@/Features/Telemetry/Telemetry";
import type { CopyResult } from "./Clipboard";

type CopyWrite = () => Promise<CopyResult | void>;

/**
 * Copy on click: `copied` for a moment once the text is on the clipboard, or `error` with the reason
 * it is not (the browser refused, the page lost focus) until the next try. `notice` is what a copy
 * that succeeded still reports, such as a figure copied as its source.
 */
export function useCopy(
  onCopied?: () => void,
  onFailed?: () => void,
): {
  copied: boolean;
  error: UiMessage | null;
  notice: UiMessage | null;
  copy: (write: CopyWrite) => void;
} {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const [notice, setNotice] = useState<UiMessage | null>(null);
  const copy = (write: CopyWrite) => {
    setError(null);
    setNotice(null);
    try {
      // Invoke during the gesture; ClipboardItem may contain promises for images still rendering.
      void write()
        .then((result) => {
          setNotice(result?.notice ?? null);
          setCopied(true);
          onCopied?.();
          window.setTimeout(() => setCopied(false), 1600);
        })
        .catch((err: unknown) => {
          setError(readError(err));
          onFailed?.();
        });
    } catch (err) {
      setError(readError(err));
      onFailed?.();
    }
  };
  return { copied, error, notice, copy };
}

/**
 * Copy an answer, a report or a turn; `write` builds the copy on click, from the page as it is then.
 * `surface` names what was copied in the usage statistics (only that a copy happened, never its text).
 */
export function CopyButton({ label, write, surface }: { label: string; write: CopyWrite; surface: ExportSurface }) {
  const { t } = useTranslation();
  const { copied, error, notice, copy } = useCopy(
    () => trackClientEvent("export_completed", { format: "copy", surface }),
    () => trackClientEvent("export_failed", { format: "copy", surface }),
  );
  return (
    <>
      {error != null && (
        <span className="max-w-48 truncate text-xs text-danger" title={messageText(error)}>
          {t("export.copyFailed", { message: messageText(error) })}
        </span>
      )}
      {notice != null && (
        <span className="max-w-48 truncate text-xs text-warn" title={messageText(notice)}>
          {messageText(notice)}
        </span>
      )}
      <Button
        size="xs"
        variant="ghost"
        icon={copied ? Check : Copy}
        data-telemetry-id={`copy_${surface}`}
        onClick={() => copy(write)}
      >
        {copied ? t("search.copied") : label}
      </Button>
    </>
  );
}
