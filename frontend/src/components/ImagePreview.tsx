import { cloneElement, useState, type HTMLAttributes, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import Lightbox, { type SlideImage } from "yet-another-react-lightbox";
import Zoom from "yet-another-react-lightbox/plugins/zoom";
import "yet-another-react-lightbox/styles.css";
import { cn } from "./ui";

/** Keep the original figure in the report; create the preview only when the reader opens it. */
export function ImagePreview({
  source,
  alt,
  children,
}: {
  source: string | (() => SlideImage);
  alt?: string;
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
      {slides != null && (
        <Lightbox
          open
          close={() => setSlides(null)}
          slides={slides}
          plugins={[Zoom]}
          zoom={{ scrollToZoom: true, maxZoomPixelRatio: 8 }}
          carousel={{ finite: true, imageProps: { style: { backgroundColor: "var(--surface)", borderRadius: 4 } } }}
          controller={{ closeOnBackdropClick: true, aria: true }}
          render={{ buttonPrev: () => null, buttonNext: () => null }}
          styles={{ toolbar: { backgroundColor: "rgba(0, 0, 0, 0.6)", borderRadius: 8, margin: 8 } }}
          labels={{
            Lightbox: t("common.previewImage"),
            Close: t("common.close"),
            "Zoom in": t("common.zoomIn"),
            "Zoom out": t("common.zoomOut"),
          }}
        />
      )}
    </>
  );
}
