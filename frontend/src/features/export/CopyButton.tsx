import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui";
import { readError } from "@/lib/errors";
import { messageText, type UiMessage } from "@/lib/i18n/message";

/**
 * Copy on click: `copied` for a moment once the text is on the clipboard, or `error` with the reason
 * it is not (the browser refused, the page lost focus) until the next try.
 */
export function useCopy(): { copied: boolean; error: UiMessage | null; copy: (write: () => Promise<void>) => void } {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const copy = (write: () => Promise<void>) => {
    setError(null);
    try {
      // Invoke during the gesture; ClipboardItem may contain promises for images still rendering.
      void write()
        .then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        })
        .catch((err: unknown) => setError(readError(err)));
    } catch (err) {
      setError(readError(err));
    }
  };
  return { copied, error, copy };
}

/** Copy an answer, a report or a turn; `write` builds the copy on click, from the page as it is then. */
export function CopyButton({ label, write }: { label: string; write: () => Promise<void> }) {
  const { t } = useTranslation();
  const { copied, error, copy } = useCopy();
  return (
    <>
      {error != null && (
        <span className="max-w-48 truncate text-xs text-danger" title={messageText(error)}>
          {t("export.copyFailed", { message: messageText(error) })}
        </span>
      )}
      <Button size="xs" variant="ghost" icon={copied ? Check : Copy} onClick={() => copy(write)}>
        {copied ? t("search.copied") : label}
      </Button>
    </>
  );
}
