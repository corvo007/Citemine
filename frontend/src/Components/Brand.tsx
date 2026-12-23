import { cn } from "./Ui";

/** The CiteMine mark: a "C" with an accent evidence bar, matching public/favicon.svg. */
export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className={cn("shrink-0", className)}>
      <rect width="48" height="48" rx="11" className="fill-ink" />
      <path d="M14 14h20v5H20v10h12v5H14z" className="fill-paper" />
      <path d="M31 19h5v15h-5z" className="fill-accent" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return <span className={cn("font-semibold tracking-tight text-ink", className)}>CiteMine</span>;
}
