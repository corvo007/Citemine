import type { LucideIcon } from "lucide-react";
import { isApplePlatform } from "@/Lib/Platform";
import { Kbd } from "@/Components/Ui";

/**
 * A blank question page under its box: what the page does, and sample questions that fill the box.
 * Quick search and Deep Research share it, so the two start pages look the same.
 */
export function IdleState({
  icon: Icon,
  title,
  subtitle,
  samples,
  setQuestion,
  shortcutHint,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  /** Sample questions; picking one puts it in the box. */
  samples: readonly string[];
  setQuestion: (question: string) => void;
  /** A keyboard shortcut that reaches this box from anywhere (⌘K, Ctrl+K off Apple systems), when there is one. */
  shortcutHint?: string;
}) {
  return (
    <div className="mt-12 flex flex-col items-center text-center sm:mt-20">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent-ink">
        <Icon size={22} strokeWidth={1.8} />
      </div>
      <h1 className="font-serif text-2xl font-semibold tracking-tight text-ink">{title}</h1>
      <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted">{subtitle}</p>
      <div className="mt-6 flex max-w-2xl flex-wrap justify-center gap-2">
        {samples.map((sample) => (
          <button
            key={sample}
            type="button"
            onClick={() => setQuestion(sample)}
            className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-ink-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-ink"
          >
            {sample}
          </button>
        ))}
      </div>
      {shortcutHint != null && (
        <p className="mt-8 flex items-center gap-1.5 text-[11px] text-faint">
          <Kbd>{isApplePlatform() ? "⌘" : "Ctrl"}</Kbd>
          <Kbd>K</Kbd>
          {shortcutHint}
        </p>
      )}
    </div>
  );
}
