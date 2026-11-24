import { ImageZoom } from "fumadocs-ui/components/image-zoom";
import { cn } from "@/lib/cn";

/** A product screenshot in a window frame; clicking it opens it full size. */
export function Shot({ name, alt, className }: { name: string; alt: string; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border border-cm-line-strong bg-fd-card shadow-window", className)}>
      <ImageZoom
        src={`/screenshots/${name}.png`}
        alt={alt}
        width={2000}
        height={1250}
        sizes="(max-width: 768px) 100vw, 720px"
      />
    </div>
  );
}
