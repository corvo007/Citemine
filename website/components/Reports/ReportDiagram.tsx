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
/** Layered SVG renderer for mermaid `flowchart` blocks (no external Mermaid bundle). */
interface FlowNode {
  id: string;
  lines: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  terminal: boolean;
}

interface FlowEdge {
  from: string;
  to: string;
  dashed: boolean;
}

interface FlowLayout {
  width: number;
  height: number;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

const FLOW_WIDTH = 680;
const FLOW_PAD_X = 14;
const FLOW_PAD_Y = 10;
const FLOW_GAP_X = 20;
const FLOW_GAP_Y = 34;
const FLOW_LINE_H = 15;
const FLOW_BOX_PAD_Y = 11;
const FLOW_TOKEN = /(-\.->|-->|---|==>)|([A-Za-z_]\w*)(?:\[([^\]]*)\]|\(([^)]*)\)|\{([^}]*)\})?/g;
const FLOW_WIDE_CHAR = /[　-鿿＀-￯]/;

function flowTextWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += FLOW_WIDE_CHAR.test(ch) ? 12.4 : 6.45;
  return width;
}

function flowWrap(label: string, maxWidth: number): string[] {
  const byWord = label.includes(" ");
  const units = byWord ? label.split(/\s+/) : Array.from(label);
  const joiner = byWord ? " " : "";
  const out: string[] = [];
  let current = "";
  for (const unit of units) {
    const next = current === "" ? unit : current + joiner + unit;
    if (current !== "" && flowTextWidth(next) > maxWidth) {
      out.push(current);
      current = unit;
    } else {
      current = next;
    }
  }
  if (current !== "") out.push(current);
  return out.length > 0 ? out : [label];
}

function buildFlowLayout(source: string): FlowLayout | null {
  const labels = new Map<string, string>();
  const order: string[] = [];
  const edges: FlowEdge[] = [];

  const register = (id: string, label?: string) => {
    if (!labels.has(id)) {
      labels.set(id, label ?? id);
      order.push(id);
    } else if (label != null && labels.get(id) === id) {
      labels.set(id, label);
    }
  };

  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("%%") || /^(flowchart|graph)\b/.test(line)) continue;
    const tokens: Array<{ arrow: true; dashed: boolean } | { arrow: false; id: string }> = [];
    for (const match of line.replace(/\|[^|]*\|/g, " ").matchAll(FLOW_TOKEN)) {
      if (match[1] != null) {
        tokens.push({ arrow: true, dashed: match[1] === "-.->" });
        continue;
      }
      const id = match[2];
      if (id == null) continue;
      const label = match[3] ?? match[4] ?? match[5];
      register(id, label == null ? undefined : label.replace(/^["'“”]|["'“”]$/g, "").trim());
      tokens.push({ arrow: false, id });
    }
    for (let i = 1; i + 1 < tokens.length; i += 1) {
      const from = tokens[i - 1];
      const arrow = tokens[i];
      const to = tokens[i + 1];
      if (!from.arrow && arrow.arrow && !to.arrow) {
        edges.push({ from: from.id, to: to.id, dashed: arrow.dashed });
      }
    }
  }

  if (order.length === 0) return null;

  const rank = new Map<string, number>(order.map((id) => [id, 0]));
  for (let pass = 0; pass <= order.length; pass += 1) {
    let moved = false;
    for (const edge of edges) {
      const want = (rank.get(edge.from) ?? 0) + 1;
      if (want > (rank.get(edge.to) ?? 0)) {
        rank.set(edge.to, want);
        moved = true;
      }
    }
    if (!moved) break;
  }

  const rows: string[][] = [];
  for (const id of order) {
    const r = rank.get(id) ?? 0;
    while (rows.length <= r) rows.push([]);
    rows[r].push(id);
  }

  const hasOutgoing = new Set(edges.map((edge) => edge.from));
  const nodes: FlowNode[] = [];
  const available = FLOW_WIDTH - 2 * FLOW_PAD_X;
  let y = FLOW_PAD_Y;

  for (const row of rows) {
    const boxW = (available - (row.length - 1) * FLOW_GAP_X) / row.length;
    const wrapped = row.map((id) => flowWrap(labels.get(id) ?? id, boxW - 22));
    const boxH = Math.max(...wrapped.map((ls) => ls.length)) * FLOW_LINE_H + 2 * FLOW_BOX_PAD_Y;
    row.forEach((id, col) => {
      nodes.push({
        id,
        lines: wrapped[col],
        x: FLOW_PAD_X + col * (boxW + FLOW_GAP_X),
        y,
        w: boxW,
        h: boxH,
        terminal: !hasOutgoing.has(id),
      });
    });
    y += boxH + FLOW_GAP_Y;
  }

  return { width: FLOW_WIDTH, height: y - FLOW_GAP_Y + FLOW_PAD_Y, nodes, edges };
}

function flowEdgePath(from: FlowNode, to: FlowNode): string {
  const fromCx = from.x + from.w / 2;
  const toCx = to.x + to.w / 2;
  if (from.y === to.y) {
    const left = from.x < to.x;
    const startX = left ? from.x + from.w : from.x;
    const endX = left ? to.x : to.x + to.w;
    const cy = from.y + from.h / 2;
    return `M ${startX} ${cy} L ${endX} ${cy}`;
  }
  const startY = from.y + from.h;
  const midY = startY + FLOW_GAP_Y / 2;
  if (Math.abs(fromCx - toCx) < 1) return `M ${fromCx} ${startY} L ${toCx} ${to.y}`;
  return `M ${fromCx} ${startY} L ${fromCx} ${midY} L ${toCx} ${midY} L ${toCx} ${to.y}`;
}

function FlowchartFigure({ source }: { source: string }) {
  const layout = buildFlowLayout(source);
  if (layout == null) {
    return (
      <pre className="my-6 overflow-x-auto rounded-xl border border-fd-border bg-fd-muted/40 p-4 font-mono text-xs text-fd-muted-foreground">
        {source}
      </pre>
    );
  }
  const byId = new Map(layout.nodes.map((node) => [node.id, node]));

  return (
    <figure className="my-7 rounded-xl border border-fd-border bg-fd-card p-5 md:p-6">
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="mx-auto block h-auto w-full max-w-[680px]"
          role="img"
        >
          <defs>
            <marker
              id="cm-flow-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" className="fill-fd-muted-foreground" />
            </marker>
          </defs>

          {layout.edges.map((edge, index) => {
            const from = byId.get(edge.from);
            const to = byId.get(edge.to);
            if (from == null || to == null) return null;
            return (
              <path
                key={`${edge.from}-${edge.to}-${index}`}
                d={flowEdgePath(from, to)}
                fill="none"
                className="stroke-fd-muted-foreground"
                strokeWidth={edge.dashed ? 1 : 1.25}
                strokeDasharray={edge.dashed ? "4 4" : undefined}
                markerEnd="url(#cm-flow-arrow)"
              />
            );
          })}

          {layout.nodes.map((node) => (
            <g key={node.id} className="text-[12px]">
              <rect
                x={node.x}
                y={node.y}
                width={node.w}
                height={node.h}
                rx="8"
                className={
                  node.terminal
                    ? "fill-cm-accent-soft stroke-fd-primary/40"
                    : "fill-fd-muted/55 stroke-fd-border"
                }
              />
              <text
                x={node.x + node.w / 2}
                y={node.y + FLOW_BOX_PAD_Y + 11}
                textAnchor="middle"
                className={node.terminal ? "fill-fd-foreground font-medium" : "fill-fd-foreground"}
              >
                {node.lines.map((line, index) => (
                  <tspan key={line} x={node.x + node.w / 2} dy={index === 0 ? 0 : FLOW_LINE_H}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </figure>
  );
}

export function ReportDiagram({ source }: { source: string }) {
  const trimmed = source.trim();
  if (trimmed.startsWith("timeline")) return <TimelineFigure source={trimmed} />;
  if (trimmed.startsWith("quadrantChart")) return <QuadrantFigure source={trimmed} />;
  if (/^(flowchart|graph)\b/.test(trimmed)) return <FlowchartFigure source={trimmed} />;

  return (
    <pre className="my-6 overflow-x-auto rounded-xl border border-fd-border bg-fd-muted/40 p-4 font-mono text-xs text-fd-muted-foreground">
      {trimmed}
    </pre>
  );
}
