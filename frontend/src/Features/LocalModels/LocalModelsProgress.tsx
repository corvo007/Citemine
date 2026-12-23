import { useTranslation } from "react-i18next";
import { AlertCircle, CheckCircle2, Download, RefreshCw } from "lucide-react";
import { Button, cn } from "@/Components/Ui";
import { messageText } from "@/Lib/I18n/Message";
import { megabytes, useLocalModels } from "@/Features/LocalModels/useLocalModels";

/**
 * One line on the local models' download: progress while it runs, the reason and a retry when it failed.
 * Shows nothing for a CITEMINE_MODELS_DIR, or once the models are all in place unless `showReady` asks for it.
 */
export function LocalModelsProgress({
  start = false,
  showReady = false,
  className,
}: {
  /** Start the download on mount if it has not begun (onboarding). */
  start?: boolean;
  showReady?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const { status, loadError, retry } = useLocalModels({ start });
  if (loadError != null) {
    return <p className={cn("text-xs text-danger", className)}>{messageText(loadError)}</p>;
  }
  if (status == null || status.source !== "downloaded") return null;
  const values = { received: megabytes(status.receivedBytes), total: megabytes(status.totalBytes) };

  if (status.state === "ready") {
    if (!showReady) return null;
    return (
      <p className={cn("flex items-center gap-1.5 text-xs text-muted", className)}>
        <CheckCircle2 size={13} className="shrink-0 text-ok" />
        {t("localModels.ready", values)}
      </p>
    );
  }

  if (status.state === "failed") {
    return (
      <div role="alert" className={cn("space-y-1.5 text-xs", className)}>
        <p className="flex items-start gap-1.5 text-danger">
          <AlertCircle size={13} className="mt-0.5 shrink-0" />
          <span className="min-w-0">
            {t("localModels.failed")}
            {status.error != null && <span className="mt-0.5 block break-words text-muted">{status.error}</span>}
          </span>
        </p>
        <Button variant="secondary" size="xs" icon={RefreshCw} onClick={retry}>
          {t("localModels.retry")}
        </Button>
      </div>
    );
  }

  const share = status.totalBytes > 0 ? status.receivedBytes / status.totalBytes : 0;
  return (
    <div role="status" className={cn("space-y-1 text-xs text-muted", className)}>
      <p className="flex items-center gap-1.5">
        <Download size={13} className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate">
          {t(status.state === "downloading" ? "localModels.downloading" : "localModels.waiting", values)}
        </span>
        {status.state === "missing" && (
          <Button variant="ghost" size="xs" onClick={retry}>
            {t("localModels.start")}
          </Button>
        )}
      </p>
      {status.state === "downloading" && (
        <div className="h-1 overflow-hidden rounded-full bg-surface-2">
          <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${Math.round(share * 100)}%` }} />
        </div>
      )}
    </div>
  );
}
