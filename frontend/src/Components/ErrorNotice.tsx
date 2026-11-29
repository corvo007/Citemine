import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { reportShownError } from "@/Features/Telemetry/Telemetry";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { AlertTriangle } from "lucide-react";
import { cn } from "./Ui";

/** A failure shown in full where the run's content goes, with what the user can do about it beside it. */
export function ErrorNotice({
  title,
  message,
  children,
  className,
}: {
  title: string;
  message: UiMessage;
  /** The actions that answer this failure. */
  children?: ReactNode;
  className?: string;
}) {
  useTranslation();
  const text = messageText(message);
  // Once per failure shown, not per render.
  useEffect(() => reportShownError(title, text), [title, text]);
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-start gap-x-4 gap-y-2 rounded-lg border border-danger/25 bg-danger-soft px-4 py-3",
        className,
      )}
    >
      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-danger" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-danger">{title}</p>
        <p className="mt-0.5 whitespace-pre-line break-words text-xs leading-5 text-ink-2">{text}</p>
      </div>
      {children != null && <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}
