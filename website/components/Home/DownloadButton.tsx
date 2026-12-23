import { Download } from "lucide-react";
import { cn } from "@/lib/cn";
import { releasesUrl } from "@/lib/shared";

/** The page's one primary action. Releases list every system's installer, so one link serves them all. */
export function DownloadButton({ label, className }: { label: string; className?: string }) {
  return (
    <a
      href={releasesUrl}
      className={cn(
        "inline-flex h-12 items-center justify-center gap-2 rounded-full bg-fd-primary px-6 text-[15px] font-semibold text-fd-primary-foreground",
        "transition-[filter,translate] duration-150 hover:brightness-110 active:translate-y-px",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring",
        className,
      )}
    >
      <Download aria-hidden className="size-4" />
      {label}
    </a>
  );
}
