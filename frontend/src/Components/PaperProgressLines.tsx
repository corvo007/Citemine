import { messageText } from "@/Lib/I18n/Message";
import { progressMessage, type PaperProgressLine } from "@/Lib/Progress";
import { cn } from "./Ui";

/**
 * A task's papers, one line each: what happened to it first, so a narrow column cuts the title rather
 * than the outcome; a failure in the danger colour. The full line is in the tooltip.
 */
export function PaperProgressLines({ lines, untitled }: { lines: readonly PaperProgressLine[]; untitled: string }) {
  return (
    <>
      {lines.map((line) => {
        const outcome = messageText(progressMessage(line.event));
        const title = line.title ?? untitled;
        return (
          <div key={line.key} className="flex gap-1.5" title={`${title}: ${outcome}`}>
            <span className={cn("shrink-0", line.event.status === "failed" ? "text-danger" : "text-ink-2")}>
              {outcome}
            </span>
            <span className={cn("min-w-0 truncate", line.title == null && "italic")}>{title}</span>
          </div>
        );
      })}
    </>
  );
}
