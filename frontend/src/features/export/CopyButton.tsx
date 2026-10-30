import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui";
import { readError } from "@/lib/errors";
import { messageText, type UiMessage } from "@/lib/i18n/message";
import type { CopyResult } from "./clipboard";

type CopyWrite = () => Promise<CopyResult | void>;

/**
 * Copy on click: `copied` for a moment once the text is on the clipboard, or `error` with the reason
 * it is not (the browser refused, the page lost focus) until the next try. `notice` is what a copy
 * that succeeded still reports, such as a figure copied as its source.
 */
export function useCopy(): {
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
          window.setTimeout(() => setCopied(false), 1600);
        })
        .catch((err: unknown) => setError(readError(err)));
    } catch (err) {
      setError(readError(err));
    }
  };
  return { copied, error, notice, copy };
}

/** Copy an answer, a report or a turn; `write` builds the copy on click, from the page as it is then. */
export function CopyButton({ label, write }: { label: string; write: CopyWrite }) {
  const { t } = useTranslation();
  const { copied, error, notice, copy } = useCopy();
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
      <Button size="xs" variant="ghost" icon={copied ? Check : Copy} onClick={() => copy(write)}>
        {copied ? t("search.copied") : label}
      </Button>
    </>
  );
}
