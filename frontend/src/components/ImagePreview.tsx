import { cloneElement, useState, type HTMLAttributes, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import Lightbox, { type SlideImage } from "yet-another-react-lightbox";
import Zoom from "yet-another-react-lightbox/plugins/zoom";
import "yet-another-react-lightbox/styles.css";
import { Check, Copy } from "lucide-react";
import { useCopy } from "@/features/export/CopyButton";
import { writePngImage } from "@/features/export/clipboard";
import { imageToPng } from "@/lib/imagePng";
import { messageText } from "@/lib/i18n/message";
import { cn } from "./ui";

/** Keep the original figure in the report; create the preview only when the reader opens it. */
export function ImagePreview({
  source,
  alt,
  pngSource,
  children,
}: {
  source: string | (() => SlideImage);
  alt?: string;
  /** Mermaid uses SVG text labels for canvas export, avoiding its preview's foreignObjects. */
  pngSource?: () => Promise<string>;
  children: ReactElement<HTMLAttributes<HTMLElement>>;
}) {
  const { t } = useTranslation();
  const [slides, setSlides] = useState<SlideImage[] | null>(null);
  const open = () => setSlides([{ ...(typeof source === "string" ? { src: source } : source()), alt }]);
  const label = alt != null && alt.length > 0 ? `${t("common.previewImage")} · ${alt}` : t("common.previewImage");
  return (
    <>
      {cloneElement(children, {
        role: "button",
        tabIndex: 0,
        title: t("common.previewImage"),
        "aria-label": label,
        className: cn(
          children.props.className,
          "cursor-zoom-in rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        ),
        onClick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          open();
        },
        onKeyDown: (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            open();
          }
        },
      })}
      {slides != null && <PreviewLightbox close={() => setSlides(null)} slides={slides} pngSource={pngSource} />}
    </>
  );
}

function PreviewLightbox({
  slides,
  close,
  pngSource,
}: {
  slides: SlideImage[];
  close: () => void;
  pngSource?: () => Promise<string>;
}) {
  const { t } = useTranslation();
  const { copied, error, copy } = useCopy();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const copyImage = () => {
    setMenu(null);
    copy(() => writePngImage(pngSource?.() ?? imageToPng(slides[0].src).then((image) => image.src)));
  };
  const copyLabel = copied ? t("search.copied") : t("common.copyPng");
  return (
    <Lightbox
      open
      close={close}
      slides={slides}
      plugins={[Zoom]}
      zoom={{ scrollToZoom: true, maxZoomPixelRatio: 8 }}
      carousel={{
        finite: true,
        imageProps: {
          style: { backgroundColor: "var(--surface)", borderRadius: 4 },
          onContextMenu: (event) => {
            event.preventDefault();
            setMenu({
              x: Math.min(event.clientX, window.innerWidth - 160),
              y: Math.min(event.clientY, window.innerHeight - 60),
            });
          },
        },
      }}
      controller={{ closeOnBackdropClick: true, aria: true }}
      render={{
        buttonPrev: () => null,
        buttonNext: () => null,
        controls: () => (
          <>
            {error != null && (
              <div
                role="alert"
                className="absolute bottom-5 left-1/2 z-10 max-w-[90vw] -translate-x-1/2 rounded bg-danger px-4 py-2 text-sm text-white"
              >
                {t("export.copyFailed", { message: messageText(error) })}
              </div>
            )}
            {menu != null && (
              <div
                className="absolute inset-0 z-10"
                onPointerDown={() => setMenu(null)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setMenu(null);
                }}
              >
                <div
                  role="menu"
                  aria-label={t("common.copyPng")}
                  style={{ position: "fixed", left: menu.x, top: menu.y }}
                  className="rounded-md border border-line bg-surface p-1 shadow-lg"
                  onPointerDown={(event) => event.stopPropagation()}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      setMenu(null);
                    }
                  }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    autoFocus
                    onClick={copyImage}
                    className="flex items-center gap-2 rounded px-3 py-2 text-sm text-ink hover:bg-surface-2 focus:bg-surface-2"
                  >
                    <Copy size={16} />
                    {t("common.copyPng")}
                  </button>
                </div>
              </div>
            )}
          </>
        ),
      }}
      toolbar={{
        buttons: [
          <button
            key="copy-png"
            type="button"
            className="yarl__button flex items-center gap-2"
            onClick={copyImage}
            aria-label={copyLabel}
          >
            {copied ? <Check size={22} /> : <Copy size={22} />}
            <span className="text-sm">{copyLabel}</span>
          </button>,
          "close",
        ],
      }}
      styles={{ toolbar: { backgroundColor: "rgba(0, 0, 0, 0.6)", borderRadius: 8, margin: 8 } }}
      labels={{
        Lightbox: t("common.previewImage"),
        Close: t("common.close"),
        "Zoom in": t("common.zoomIn"),
        "Zoom out": t("common.zoomOut"),
      }}
    />
  );
}
