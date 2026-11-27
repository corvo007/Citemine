interface TimelineEntry {
  period: string;
  events: string[];
}

interface QuadrantPoint {
  label: string;
  x: number;
  y: number;
}

interface QuadrantSpec {
  title: string;
  xLeft: string;
  xRight: string;
  yBottom: string;
  yTop: string;
  q1: string;
  q2: string;
  q3: string;
  q4: string;
  points: QuadrantPoint[];
}

function parseTimeline(source: string): { title: string; entries: TimelineEntry[] } {
  let title = "";
  const entries: TimelineEntry[] = [];
  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();
    if (!line || line === "timeline") continue;
    if (line.startsWith("title ")) {
      title = line.slice(6).trim();
      continue;
    }
    const parts = line.split(" : ").map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      entries.push({ period: parts[0], events: parts.slice(1) });
    }
  }
  return { title, entries };
}

function parseQuadrant(source: string): QuadrantSpec {
  const spec: QuadrantSpec = {
    title: "",
    xLeft: "",
    xRight: "",
    yBottom: "",
    yTop: "",
    q1: "",
    q2: "",
    q3: "",
    q4: "",
    points: [],
  };

  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();
    if (!line || line === "quadrantChart") continue;
    if (line.startsWith("title ")) {
      spec.title = line.slice(6).trim();
    } else if (line.startsWith("x-axis ")) {
      const [left, right] = line.slice(7).split("-->").map((s) => s.trim());
      spec.xLeft = left ?? "";
      spec.xRight = right ?? "";
    } else if (line.startsWith("y-axis ")) {
      const [bottom, top] = line.slice(7).split("-->").map((s) => s.trim());
      spec.yBottom = bottom ?? "";
      spec.yTop = top ?? "";
    } else if (line.startsWith("quadrant-1 ")) {
      spec.q1 = line.slice(11).trim();
    } else if (line.startsWith("quadrant-2 ")) {
      spec.q2 = line.slice(11).trim();
    } else if (line.startsWith("quadrant-3 ")) {
      spec.q3 = line.slice(11).trim();
    } else if (line.startsWith("quadrant-4 ")) {
      spec.q4 = line.slice(11).trim();
    } else {
      const match = /^(.+?):\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*\]$/.exec(line);
      if (match != null) {
        spec.points.push({
          label: match[1].trim(),
          x: Number(match[2]),
          y: Number(match[3]),
        });
      }
    }
  }
  return spec;
}

function TimelineFigure({ source }: { source: string }) {
  const { title, entries } = parseTimeline(source);
  return (
    <figure className="my-7 rounded-xl border border-fd-border bg-fd-card p-5 md:p-6">
      {title && <figcaption className="text-sm font-semibold text-fd-foreground">{title}</figcaption>}
      <ol className="relative mt-5 space-y-4 border-l border-fd-border pl-5">
        {entries.map((entry) => (
          <li key={entry.period} className="relative">
            <span
              aria-hidden
              className="absolute -left-[25px] top-1.5 size-2 rounded-full bg-fd-primary ring-4 ring-fd-card"
            />
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-baseline sm:gap-4">
              <span className="w-24 shrink-0 font-mono text-xs font-semibold text-fd-primary">{entry.period}</span>
              <ul className="space-y-1 text-sm leading-relaxed text-fd-muted-foreground">
                {entry.events.map((ev) => (
                  <li key={ev}>{ev}</li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ol>
    </figure>
  );
}

function QuadrantFigure({ source }: { source: string }) {
  const spec = parseQuadrant(source);
  const w = 600;
  const h = 350;
  const padL = 48;
  const padR = 24;
  const padT = 28;
  const padB = 42;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const midX = padL + plotW / 2;
  const midY = padT + plotH / 2;

  return (
    <figure className="my-7 rounded-xl border border-fd-border bg-fd-card p-5 md:p-6">
      {spec.title && <figcaption className="mb-4 text-sm font-semibold text-fd-foreground">{spec.title}</figcaption>}
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${w} ${h}`} className="mx-auto block h-auto w-full max-w-[600px]" role="img" aria-label={spec.title}>
          <rect x={padL} y={padT} width={plotW / 2} height={plotH / 2} className="fill-fd-muted/45" />
          <rect x={midX} y={padT} width={plotW / 2} height={plotH / 2} className="fill-cm-accent-soft/55" />
          <rect x={padL} y={midY} width={plotW / 2} height={plotH / 2} className="fill-fd-background" />
          <rect x={midX} y={midY} width={plotW / 2} height={plotH / 2} className="fill-fd-muted/45" />

          <rect x={padL} y={padT} width={plotW} height={plotH} fill="none" className="stroke-fd-border" strokeWidth="1" />
          <line x1={midX} y1={padT} x2={midX} y2={padT + plotH} className="stroke-fd-border" strokeDasharray="4 4" />
          <line x1={padL} y1={midY} x2={padL + plotW} y2={midY} className="stroke-fd-border" strokeDasharray="4 4" />

          {/* Quadrant captions */}
          <text x={padL + 10} y={padT + 18} className="fill-fd-muted-foreground text-[11px]">{spec.q2}</text>
          <text x={w - padR - 10} y={padT + 18} textAnchor="end" className="fill-cm-accent-ink text-[11px] font-medium">{spec.q1}</text>
          <text x={padL + 10} y={padT + plotH - 10} className="fill-fd-muted-foreground text-[11px]">{spec.q3}</text>
          <text x={w - padR - 10} y={padT + plotH - 10} textAnchor="end" className="fill-fd-muted-foreground text-[11px]">{spec.q4}</text>

          {/* Axes labels */}
          <text x={padL} y={h - 14} className="fill-fd-muted-foreground text-[11px]">{spec.xLeft}</text>
          <text x={w - padR} y={h - 14} textAnchor="end" className="fill-fd-muted-foreground text-[11px]">{spec.xRight} →</text>
          <text x={15} y={padT + plotH} transform={`rotate(-90 15 ${padT + plotH})`} className="fill-fd-muted-foreground text-[11px]">
            {spec.yBottom}
          </text>
          <text x={15} y={padT + 4} textAnchor="end" transform={`rotate(-90 15 ${padT + 4})`} className="fill-fd-muted-foreground text-[11px]">
            {spec.yTop} →
          </text>

          {/* Plotted real points */}
          {spec.points.map((pt) => {
            const cx = padL + pt.x * plotW;
            const cy = padT + (1 - pt.y) * plotH;
            const placeLeft = pt.x > 0.6;
            return (
              <g key={pt.label}>
                <circle cx={cx} cy={cy} r="5" className="fill-fd-primary" />
                <text
                  x={placeLeft ? cx - 9 : cx + 9}
                  y={cy + 4}
                  textAnchor={placeLeft ? "end" : "start"}
                  className="fill-fd-foreground text-[12px] font-medium"
                >
                  {pt.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}

/** Crisp SVG renderer for the SSB lithium filament penetration causal flowchart (zero external Mermaid bundle). */
function SsbFlowchartFigure({ isZh }: { isZh: boolean }) {
  if (!isZh) {
    return (
      <figure className="my-7 rounded-xl border border-fd-border bg-fd-card p-5 md:p-6">
        <figcaption className="mb-4 text-sm font-semibold text-fd-foreground">
          Mechanically coupled pathway of lithium filament penetration and interfacial voiding
        </figcaption>
        <div className="overflow-x-auto">
          <svg
            viewBox="0 0 740 432"
            className="mx-auto block h-auto w-full max-w-[740px]"
            role="img"
            aria-label="Lithium filament penetration mechanics flowchart"
          >
            <defs>
              <marker id="cm-arrow-en" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" className="fill-fd-muted-foreground" />
              </marker>
              <marker id="cm-arrow-blue-en" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" className="fill-fd-primary" />
              </marker>
            </defs>

            {/* Left branch: stripping void chain */}
            <g className="text-[11.5px]">
              <rect x="16" y="18" width="188" height="42" rx="8" className="fill-fd-muted/60 stroke-fd-border" />
              <text x="110" y="36" textAnchor="middle" className="fill-fd-foreground">Stripping flux exceeds</text>
              <text x="110" y="51" textAnchor="middle" className="fill-fd-foreground">creep replenishment</text>

              <line x1="110" y1="60" x2="110" y2="92" className="stroke-fd-muted-foreground" strokeWidth="1.25" markerEnd="url(#cm-arrow-en)" />

              <rect x="16" y="96" width="188" height="42" rx="8" className="fill-fd-muted/60 stroke-fd-border" />
              <text x="110" y="114" textAnchor="middle" className="fill-fd-foreground">Interfacial voiding</text>
              <text x="110" y="129" textAnchor="middle" className="fill-fd-foreground">&amp; contact loss</text>

              <line x1="110" y1="138" x2="110" y2="170" className="stroke-fd-muted-foreground" strokeWidth="1.25" markerEnd="url(#cm-arrow-en)" />

              <rect x="16" y="174" width="188" height="42" rx="8" className="fill-fd-muted/60 stroke-fd-border" />
              <text x="110" y="192" textAnchor="middle" className="fill-fd-foreground">Elevated local</text>
              <text x="110" y="207" textAnchor="middle" className="fill-fd-foreground">current density</text>

              {/* Feeds into A */}
              <path d="M 204 195 L 224 195 L 224 30 L 276 30" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.25" markerEnd="url(#cm-arrow-en)" />
            </g>

            {/* Main center fracture chain */}
            <g className="text-[11.5px]">
              <rect x="280" y="18" width="188" height="42" rx="8" className="fill-cm-accent-soft stroke-fd-primary/40" />
              <text x="374" y="36" textAnchor="middle" className="fill-fd-foreground font-medium">Lithium filling of</text>
              <text x="374" y="51" textAnchor="middle" className="fill-fd-foreground font-medium">subsurface pores</text>

              <line x1="374" y1="60" x2="374" y2="96" className="stroke-fd-primary" strokeWidth="1.4" markerEnd="url(#cm-arrow-blue-en)" />

              <rect x="270" y="100" width="208" height="48" rx="10" className="fill-fd-card stroke-fd-primary" strokeWidth="1.4" />
              <text x="374" y="120" textAnchor="middle" className="fill-fd-foreground font-medium">Pore pressure &gt; local</text>
              <text x="374" y="137" textAnchor="middle" className="fill-fd-foreground font-medium">grain-boundary strength?</text>

              {/* Loop back if not exceeded */}
              <path d="M 270 124 L 246 124 L 246 48 L 276 48" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.15" strokeDasharray="3 3" markerEnd="url(#cm-arrow-en)" />
              <text x="242" y="88" textAnchor="end" className="fill-fd-muted-foreground text-[10.5px]">No</text>

              <line x1="374" y1="148" x2="374" y2="188" className="stroke-fd-primary" strokeWidth="1.4" markerEnd="url(#cm-arrow-blue-en)" />
              <text x="383" y="172" className="fill-fd-primary text-[11px] font-medium">Yes</text>

              <rect x="302" y="192" width="144" height="38" rx="8" className="fill-fd-muted/60 stroke-fd-border" />
              <text x="374" y="215" textAnchor="middle" className="fill-fd-foreground">Crack initiation</text>

              <line x1="374" y1="230" x2="374" y2="268" className="stroke-fd-primary" strokeWidth="1.4" markerEnd="url(#cm-arrow-blue-en)" />

              <rect x="276" y="272" width="196" height="42" rx="8" className="fill-fd-muted/60 stroke-fd-border" />
              <text x="374" y="290" textAnchor="middle" className="fill-fd-foreground">Propagation driven by</text>
              <text x="374" y="305" textAnchor="middle" className="fill-fd-foreground">rear-end wedging</text>

              <line x1="374" y1="314" x2="374" y2="354" className="stroke-fd-primary" strokeWidth="1.4" markerEnd="url(#cm-arrow-blue-en)" />

              <rect x="284" y="358" width="180" height="40" rx="8" className="fill-fd-foreground" />
              <text x="374" y="382" textAnchor="middle" className="fill-fd-background font-semibold">Through-thickness short</text>
            </g>

            {/* Right control knobs: Relative density & Stack pressure */}
            <g className="text-[11.5px]">
              <rect x="564" y="128" width="160" height="42" rx="8" className="fill-fd-card stroke-fd-border" />
              <text x="644" y="146" textAnchor="middle" className="fill-fd-foreground font-medium">Higher relative</text>
              <text x="644" y="161" textAnchor="middle" className="fill-fd-foreground font-medium">density</text>

              <path d="M 644 128 L 644 39 L 472 39" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.2" strokeDasharray="4 4" markerEnd="url(#cm-arrow-en)" />
              <text x="558" y="29" textAnchor="middle" className="fill-fd-muted-foreground text-[10.5px]">Accelerates (percolating)</text>

              <path d="M 616 170 L 616 282 L 476 282" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.2" strokeDasharray="4 4" markerEnd="url(#cm-arrow-en)" />
              <text x="546" y="262" textAnchor="middle" className="fill-fd-muted-foreground text-[10.5px]">Suppresses</text>
              <text x="546" y="275" textAnchor="middle" className="fill-fd-muted-foreground text-[10.5px]">(non-percolating)</text>

              <rect x="564" y="312" width="160" height="42" rx="8" className="fill-fd-card stroke-fd-border" />
              <text x="644" y="330" textAnchor="middle" className="fill-fd-foreground font-medium">Higher stack</text>
              <text x="644" y="345" textAnchor="middle" className="fill-fd-foreground font-medium">pressure</text>

              <path d="M 564 328 L 516 328 L 516 302 L 476 302" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.2" strokeDasharray="4 4" markerEnd="url(#cm-arrow-en)" />
              <text x="554" y="344" textAnchor="end" className="fill-fd-muted-foreground text-[10.5px]">Suppresses growth</text>

              <path d="M 644 354 L 644 378 L 468 378" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.2" strokeDasharray="4 4" markerEnd="url(#cm-arrow-en)" />
              <text x="556" y="396" textAnchor="middle" className="fill-fd-muted-foreground text-[10.5px]">Worsens Li extrusion</text>
            </g>
          </svg>
        </div>
      </figure>
    );
  }

  return (
    <figure className="my-7 rounded-xl border border-fd-border bg-fd-card p-5 md:p-6">
      <figcaption className="mb-4 text-sm font-semibold text-fd-foreground">锂丝穿透与界面孔洞的力学耦合路径</figcaption>
      <div className="overflow-x-auto">
        <svg viewBox="0 0 680 420" className="mx-auto block h-auto w-full max-w-[680px]" role="img" aria-label="锂丝穿透力学流程图">
          <defs>
            <marker id="cm-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" className="fill-fd-muted-foreground" />
            </marker>
            <marker id="cm-arrow-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" className="fill-fd-primary" />
            </marker>
          </defs>

          {/* Left branch: stripping void chain */}
          <g className="text-[12px]">
            <rect x="20" y="20" width="166" height="36" rx="8" className="fill-fd-muted/60 stroke-fd-border" />
            <text x="103" y="42" textAnchor="middle" className="fill-fd-foreground">剥离通量大于蠕变补充</text>

            <line x1="103" y1="56" x2="103" y2="86" className="stroke-fd-muted-foreground" strokeWidth="1.25" markerEnd="url(#cm-arrow)" />

            <rect x="20" y="90" width="166" height="36" rx="8" className="fill-fd-muted/60 stroke-fd-border" />
            <text x="103" y="112" textAnchor="middle" className="fill-fd-foreground">界面空洞与接触损失</text>

            <line x1="103" y1="126" x2="103" y2="156" className="stroke-fd-muted-foreground" strokeWidth="1.25" markerEnd="url(#cm-arrow)" />

            <rect x="20" y="160" width="166" height="36" rx="8" className="fill-fd-muted/60 stroke-fd-border" />
            <text x="103" y="182" textAnchor="middle" className="fill-fd-foreground">局部电流密度升高</text>

            {/* Feeds into A */}
            <path d="M 186 178 L 236 178 L 236 38 L 258 38" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.25" markerEnd="url(#cm-arrow)" />
          </g>

          {/* Main center fracture chain */}
          <g className="text-[12px]">
            <rect x="262" y="20" width="156" height="36" rx="8" className="fill-cm-accent-soft stroke-fd-primary/40" />
            <text x="340" y="42" textAnchor="middle" className="fill-fd-foreground font-medium">亚表面孔洞充锂</text>

            <line x1="340" y1="56" x2="340" y2="90" className="stroke-fd-primary" strokeWidth="1.4" markerEnd="url(#cm-arrow-blue)" />

            <rect x="248" y="94" width="184" height="46" rx="10" className="fill-fd-card stroke-fd-primary" strokeWidth="1.4" />
            <text x="340" y="114" textAnchor="middle" className="fill-fd-foreground font-medium">孔压是否超过</text>
            <text x="340" y="131" textAnchor="middle" className="fill-fd-foreground font-medium">局部晶界断裂强度</text>

            {/* Loop back if not exceeded */}
            <path d="M 248 117 L 220 117 L 220 38 L 258 38" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.15" strokeDasharray="3 3" markerEnd="url(#cm-arrow)" />
            <text x="206" y="82" textAnchor="end" className="fill-fd-muted-foreground text-[10.5px]">未超过</text>

            <line x1="340" y1="140" x2="340" y2="180" className="stroke-fd-primary" strokeWidth="1.4" markerEnd="url(#cm-arrow-blue)" />
            <text x="348" y="164" className="fill-fd-primary text-[11px] font-medium">超过</text>

            <rect x="275" y="184" width="130" height="36" rx="8" className="fill-fd-muted/60 stroke-fd-border" />
            <text x="340" y="206" textAnchor="middle" className="fill-fd-foreground">裂纹萌生</text>

            <line x1="340" y1="220" x2="340" y2="258" className="stroke-fd-primary" strokeWidth="1.4" markerEnd="url(#cm-arrow-blue)" />

            <rect x="262" y="262" width="156" height="36" rx="8" className="fill-fd-muted/60 stroke-fd-border" />
            <text x="340" y="284" textAnchor="middle" className="fill-fd-foreground">后端楔开驱动扩展</text>

            <line x1="340" y1="298" x2="340" y2="338" className="stroke-fd-primary" strokeWidth="1.4" markerEnd="url(#cm-arrow-blue)" />

            <rect x="275" y="342" width="130" height="36" rx="8" className="fill-fd-foreground" />
            <text x="340" y="364" textAnchor="middle" className="fill-fd-background font-semibold">贯穿短路</text>
          </g>

          {/* Right control knobs: Relative density & Stack pressure */}
          <g className="text-[12px]">
            <rect x="520" y="128" width="136" height="36" rx="8" className="fill-fd-card stroke-fd-border" />
            <text x="588" y="150" textAnchor="middle" className="fill-fd-foreground font-medium">相对密度升高</text>

            <path d="M 588 128 L 588 38 L 422 38" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.2" strokeDasharray="4 4" markerEnd="url(#cm-arrow)" />
            <text x="504" y="31" textAnchor="middle" className="fill-fd-muted-foreground text-[10.5px]">逾渗孔区加速</text>

            <path d="M 555 164 L 555 272 L 422 272" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.2" strokeDasharray="4 4" markerEnd="url(#cm-arrow)" />
            <text x="488" y="265" textAnchor="middle" className="fill-fd-muted-foreground text-[10.5px]">非逾渗区抑制</text>

            <rect x="520" y="302" width="136" height="36" rx="8" className="fill-fd-card stroke-fd-border" />
            <text x="588" y="324" textAnchor="middle" className="fill-fd-foreground font-medium">堆压升高</text>

            <path d="M 520 314 L 468 314 L 468 286 L 422 286" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.2" strokeDasharray="4 4" markerEnd="url(#cm-arrow)" />
            <text x="492" y="306" textAnchor="middle" className="fill-fd-muted-foreground text-[10.5px]">抑制扩展</text>

            <path d="M 588 338 L 588 360 L 409 360" fill="none" className="stroke-fd-muted-foreground" strokeWidth="1.2" strokeDasharray="4 4" markerEnd="url(#cm-arrow)" />
            <text x="498" y="376" textAnchor="middle" className="fill-fd-muted-foreground text-[10.5px]">加剧锂挤出</text>
          </g>
        </svg>
      </div>
    </figure>
  );
}

export function ReportDiagram({ source, lang }: { source: string; lang: string }) {
  const trimmed = source.trim();
  if (trimmed.startsWith("timeline")) return <TimelineFigure source={trimmed} />;
  if (trimmed.startsWith("quadrantChart")) return <QuadrantFigure source={trimmed} />;
  if (trimmed.startsWith("flowchart")) return <SsbFlowchartFigure isZh={lang === "zh"} />;

  return (
    <pre className="my-6 overflow-x-auto rounded-xl border border-fd-border bg-fd-muted/40 p-4 font-mono text-xs text-fd-muted-foreground">
      {trimmed}
    </pre>
  );
}
