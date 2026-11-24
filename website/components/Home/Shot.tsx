import { ImageZoom } from "fumadocs-ui/components/image-zoom";
import { cn } from "@/lib/cn";

/** A product screenshot; framed by default, or bare inside an outer stage frame. Clicking opens it full size. */
export function Shot({
  name,
  alt,
  className,
  bare = false,
  sizes = "(max-width: 1024px) 100vw, 720px",
  imageClassName,
}: {
  name: string;
  alt: string;
  className?: string;
  bare?: boolean;
  sizes?: string;
  imageClassName?: string;
}) {
  const image = (
    <ImageZoom
      src={`/screenshots/${name}.png`}
      alt={alt}
      width={2000}
      height={1250}
      sizes={sizes}
      className={cn("block h-auto w-full dark:brightness-[0.95]", imageClassName)}
    />
  );

  if (bare) return <div className={className}>{image}</div>;

  return (
    <div className={cn("overflow-hidden rounded-xl border border-cm-line-strong bg-fd-card shadow-window", className)}>
      {image}
    </div>
  );
}
