import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { renderMermaid } from "@/Lib/Mermaid";
import { useTheme } from "@/Lib/Theme";
import { svgPreview } from "@/Lib/FigurePreview";
import { renderFigure } from "@/Features/Export/Figures";
import { ImagePreview } from "./ImagePreview";

/**
 * Timeline and mindmap sections take Mermaid's colour slots cScale0–11 in turn, with cScaleInv as their
 * lines. Mermaid fills an unset slot by rotating primaryColor's hue (violet, magenta) and an unset line
 * by inverting the fill (brown, red), so all twelve repeat these token pairs.
 */
const SECTION_TOKENS = [
  { fill: "--accent-soft", line: "--accent" },
  { fill: "--surface-2", line: "--line-strong" },
  { fill: "--struct-soft", line: "--struct" },
] as const;
const SECTION_SLOTS = 12;

/** Read the page's design tokens so the diagram follows the light or dark theme. */
function themeVariables(): Record<string, string> {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(name).trim();
  const sections: Record<string, string> = {};
  for (let i = 0; i < SECTION_SLOTS; i++) {
    const section = SECTION_TOKENS[i % SECTION_TOKENS.length];
    sections[`cScale${i}`] = token(section.fill);
    sections[`cScaleInv${i}`] = token(section.line);
    sections[`cScaleLabel${i}`] = token("--ink");
  }
  return {
    fontFamily: style.fontFamily,
    fontSize: "13px",
    background: token("--surface"),
    primaryColor: token("--accent-soft"),
    primaryTextColor: token("--ink"),
    primaryBorderColor: token("--accent"),
    secondaryColor: token("--surface-2"),
    secondaryTextColor: token("--ink"),
    secondaryBorderColor: token("--line-strong"),
    tertiaryColor: token("--surface-3"),
    tertiaryTextColor: token("--ink-2"),
    tertiaryBorderColor: token("--line"),
    lineColor: token("--ink-2"),
    textColor: token("--ink"),
    mainBkg: token("--accent-soft"),
    nodeBorder: token("--accent"),
    clusterBkg: token("--surface-2"),
    clusterBorder: token("--line"),
    titleColor: token("--ink"),
    edgeLabelBackground: token("--surface"),
    // quadrantChart
    quadrant1Fill: token("--surface-2"),
    quadrant2Fill: token("--surface"),
    quadrant3Fill: token("--surface-2"),
    quadrant4Fill: token("--surface"),
    quadrantPointFill: token("--accent"),
    quadrantPointTextFill: token("--ink"),
    quadrantXAxisTextFill: token("--ink-2"),
    quadrantYAxisTextFill: token("--ink-2"),
    quadrantTitleFill: token("--ink"),
    // mindmap root: left unset, it is primaryColor darkened by a quarter, near black in the dark theme
    git0: token("--accent"),
    gitBranchLabel0: token("--surface"),
    ...sections,
  };
}

const WIDE_VIEWBOX_THRESHOLD = 1100;
const MIN_READABLE_SCALE = 0.65;

function readableMinWidth(svg: string): number | undefined {
  const match = /\bviewBox="\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+[\d.]+\s*"/u.exec(svg);
  const width = match?.[1] != null ? Number(match[1]) : NaN;
  if (!Number.isFinite(width) || width <= WIDE_VIEWBOX_THRESHOLD) return undefined;
  return Math.round(width * MIN_READABLE_SCALE);
}

/**
 * A Mermaid figure from a report. The source is model output, so Mermaid runs in strict mode (tags
 * escaped, clicks disabled) and the rendered SVG is used as Mermaid returns it. A diagram that fails
 * to render falls back to its source so the reader still sees what was intended.
 */
export function MermaidFigure({ code }: { code: string }) {
  const { t } = useTranslation();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const { resolved } = useTheme();
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    renderMermaid(`fig-${id}-${resolved}`, code, {
      startOnLoad: false,
      securityLevel: "strict",
      // Otherwise a failed render draws Mermaid's own error graphic into a temporary element on
      // <body> and leaves it there, below the whole page; the fallback below shows the source instead.
      suppressErrorRendering: true,
      // Point labels are centred under their point with no box; a wider chart keeps them off the axes.
      quadrantChart: { chartWidth: 700, chartHeight: 500 },
      theme: "base",
      themeVariables: themeVariables(),
      flowchart: { htmlLabels: true, curve: "basis" },
    })
      .then((result) => {
        if (!cancelled) setSvg(result.svg);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [code, id, resolved]);

  if (error != null) {
    return (
      <div className="not-prose my-4 rounded border border-warn/40 bg-warn-soft/40 p-3 text-xs text-ink-2">
        <div className="mb-1 font-medium">{t("common.figureFailed")}</div>
        <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px]">{code}</pre>
      </div>
    );
  }
  if (svg == null) return <div className="not-prose my-4 h-32 animate-pulse rounded bg-surface-2" aria-busy="true" />;
  const minWidth = readableMinWidth(svg);
  return (
    <ImagePreview source={() => svgPreview(svg)} pngSource={() => renderFigure(code).then((image) => image.src)}>
      <figure className="not-prose my-4 overflow-x-auto rounded border border-line bg-surface p-3">
        {/* Mermaid returns SVG it has already sanitized in strict mode; a generic sanitizer would strip the label foreignObjects. */}
        <div
          className="mermaid-figure [&_svg]:mx-auto [&_svg]:block [&_svg]:h-auto [&_svg]:max-w-full"
          style={minWidth != null ? { minWidth: `${minWidth}px` } : undefined}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </figure>
    </ImagePreview>
  );
}
