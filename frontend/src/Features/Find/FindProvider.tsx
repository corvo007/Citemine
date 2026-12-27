import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { isDesktopApp } from "@/Lib/Platform";
import {
  FindRegistryContext,
  FindTargetContext,
  type FindRegistry,
  type FindSegment,
  type FindSurface,
  type FindTarget,
} from "./Context";
import { foldText, normalizeQuery, occurrences, renderedCount, renderedRanges } from "./Match";
import { scrollRangeIntoView } from "./Scroll";
import { FindBar } from "./FindBar";

interface Match {
  surface: string;
  /** The segment's key, or RENDERED for a surface searched as rendered (its root is the element). */
  key: string;
  occurrence: number;
  path: readonly string[];
}

const RENDERED = "";
/**
 * How long a reveal may take to put its element in place: a card opening, a virtual list scrolling
 * its row in and measuring (Virtuoso keeps correcting for up to 1.2 s). Time, not frames: a loaded
 * page draws few frames.
 */
const REVEAL_MS = 4000;
/** Frames a revealed element may take to render (a virtual list drawing the rows it scrolled to). */
const UNRENDERED_FRAMES = 3;
/** Frames the placed match is kept in view while the list settles around it. */
const PLACED_FRAMES = 10;
/** The page may stream; matches and highlights follow its changes at most this often. */
const DOM_SETTLE_MS = 150;
/** On the text holding the current match, which index.css then shows unclamped. */
const OPEN = "data-find-open";
/** On the document while matches are highlighted: index.css holds decorative animations still. */
const HIGHLIGHTING = "data-find-highlights";

/** Segment texts are folded once per content, not on every keystroke. */
const foldedSegments = new WeakMap<FindSegment, string>();
function foldedText(segment: FindSegment): string {
  let folded = foldedSegments.get(segment);
  if (folded == null) {
    folded = foldText(segment.text);
    foldedSegments.set(segment, folded);
  }
  return folded;
}

/**
 * Page find: ⌘F / Ctrl+F opens a find bar over the regions the page registered (useFindSurface),
 * including the rows a virtual list has not rendered and the disclosures not yet open. Pressed again
 * in the bar, or on a page with nothing registered, it is the browser's own find; the desktop app
 * has none, so there the bar stays.
 */
export function FindProvider({ children }: { children: ReactNode }) {
  const surfaces = useRef(new Map<symbol, () => FindSurface | null>());
  const [version, setVersion] = useState(0);
  const [showRequest, setShowRequest] = useState(0);
  const registry = useMemo<FindRegistry>(() => {
    const bump = () => setVersion((value) => value + 1);
    return {
      register(surface) {
        const token = Symbol("find-surface");
        surfaces.current.set(token, surface);
        bump();
        return () => {
          surfaces.current.delete(token);
          bump();
        };
      },
      changed: bump,
      showCurrent: () => setShowRequest((value) => value + 1),
    };
  }, []);
  const [target, setTarget] = useState<FindTarget | null>(null);
  return (
    <FindRegistryContext.Provider value={registry}>
      <FindTargetContext.Provider value={target}>
        {children}
        <FindController surfaces={surfaces} version={version} showRequest={showRequest} setTarget={setTarget} />
      </FindTargetContext.Provider>
    </FindRegistryContext.Provider>
  );
}

function FindController({
  surfaces,
  version,
  showRequest,
  setTarget,
}: {
  surfaces: RefObject<Map<symbol, () => FindSurface | null>>;
  version: number;
  showRequest: number;
  setTarget: (target: FindTarget | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [domVersion, setDomVersion] = useState(0);
  const [found, setFound] = useState<{ query: string; matches: Match[]; index: number }>({
    query: "",
    matches: [],
    index: 0,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const currentRange = useRef<Range | null>(null);
  /** The match whose element carries OPEN, once its reveal reached it. */
  const openMatch = useRef<Match | null>(null);
  /** Where focus was before the bar took it; it goes back there when the bar closes. */
  const returnFocus = useRef<HTMLElement | null>(null);
  const seq = useRef(0);
  const folded = normalizeQuery(query);

  const listSurfaces = useCallback(
    () =>
      [...surfaces.current.values()]
        .flatMap((get) => get() ?? [])
        .sort((a, b) => a.order - b.order),
    [surfaces],
  );

  // Matches over everything searchable, rendered or not; the current one stays put while the page changes.
  useEffect(() => {
    if (!open || folded.length === 0) {
      setFound((previous) =>
        previous.matches.length === 0 && previous.query === folded
          ? previous
          : { query: folded, matches: [], index: 0 },
      );
      return;
    }
    const matches = listSurfaces().flatMap((surface): Match[] => {
      if (surface.segments == null) {
        const root = surface.root.current;
        const count = root == null ? 0 : renderedCount(root, folded);
        return Array.from({ length: count }, (_, occurrence) => ({
          surface: surface.id,
          key: RENDERED,
          occurrence,
          path: [],
        }));
      }
      return surface.segments().flatMap((segment) =>
        occurrences(foldedText(segment), folded).map((_, occurrence) => ({
          surface: surface.id,
          key: segment.key,
          occurrence,
          path: segment.path,
        })),
      );
    });
    setFound((previous) => {
      if (previous.query !== folded) return { query: folded, matches, index: 0 };
      const before = previous.matches[previous.index];
      const kept =
        before == null
          ? -1
          : matches.findIndex(
              (match) =>
                match.surface === before.surface && match.key === before.key && match.occurrence === before.occurrence,
            );
      return {
        query: folded,
        matches,
        index: kept >= 0 ? kept : Math.min(previous.index, Math.max(0, matches.length - 1)),
      };
    });
  }, [domVersion, folded, listSurfaces, open, version]);

  // While open, follow the page: streaming text, virtual rows mounting, a disclosure opening.
  useEffect(() => {
    if (!open) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      if (timer != null) return;
      timer = setTimeout(() => {
        timer = undefined;
        setDomVersion((value) => value + 1);
      }, DOM_SETTLE_MS);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [open]);

  /** The element rendering a match's segment, once rendered. */
  const elementOf = useCallback(
    (match: Match): Element | null => {
      const root = listSurfaces().find((surface) => surface.id === match.surface)?.root.current ?? null;
      if (root == null || match.key === RENDERED) return root;
      return root.querySelector(`[data-find-key="${match.key.replace(/["\\]/gu, "\\$&")}"]`);
    },
    [listSurfaces],
  );
  const currentRef = useRef<Match | null>(null);

  const paint = useCallback(() => {
    // A virtual row that remounted rendered its text clamped again.
    const opened = openMatch.current;
    if (opened != null) elementOf(opened)?.setAttribute(OPEN, "");
    const highlights = typeof CSS === "undefined" ? undefined : CSS.highlights;
    if (highlights == null) return;
    if (!open || folded.length === 0) {
      highlights.delete("find-match");
      highlights.delete("find-current");
      return;
    }
    const ranges = listSurfaces().flatMap((surface) => {
      const root = surface.root.current;
      if (root == null) return [];
      if (surface.segments == null) return renderedRanges(root, folded);
      const keys = new Set(surface.segments().map((segment) => segment.key));
      return [...root.querySelectorAll("[data-find-key]")]
        .filter((element) => keys.has(element.getAttribute("data-find-key") ?? ""))
        .flatMap((element) => renderedRanges(element, folded));
    });
    highlights.set("find-match", new Highlight(...ranges));
    // A re-render may have replaced the current match's text nodes, and a range over removed nodes
    // collapses onto what is left: find it again where it is.
    const match = currentRef.current;
    const stale = currentRange.current;
    if (match != null && (stale == null || stale.collapsed || !stale.startContainer.isConnected)) {
      const element = elementOf(match);
      const again = element == null ? [] : renderedRanges(element, folded);
      currentRange.current = again[Math.min(match.occurrence, again.length - 1)] ?? null;
    }
    const current = currentRange.current;
    if (current != null) highlights.set("find-current", new Highlight(current));
    else highlights.delete("find-current");
  }, [elementOf, folded, listSurfaces, open]);

  const current = found.matches[found.index] ?? null;
  const currentId = current == null ? null : `${current.surface}\n${current.key}\n${current.occurrence}`;
  useEffect(() => {
    currentRef.current = current;
  });

  // Reveal the current match: its row scrolls in and its disclosures open (useFindReveal); once they
  // are done, its element shows the match unclamped and the match itself is scrolled to the middle.
  useEffect(() => {
    // Closing clears the matches a render later: nothing is revealed after the bar is gone.
    const match = open ? currentRef.current : null;
    currentRange.current = null;
    if (match == null) {
      setTarget(null);
      return;
    }
    const holds = new Set<symbol>();
    const hold = () => {
      const token = Symbol("find-hold");
      holds.add(token);
      return () => {
        holds.delete(token);
      };
    };
    const reveal = () => {
      seq.current += 1;
      setTarget({ key: match.key, path: match.path, seq: seq.current, hold });
    };
    reveal();
    const deadline = performance.now() + REVEAL_MS;
    let frame = 0;
    let first = true;
    let unrendered = 0;
    // Revealed, yet not rendered, or gone again once found: the list moved after its reveal looked
    // where it was (the previous match's row closing, that match's scroll still settling, its own
    // rows measured late). It is revealed again.
    const revealAgain = () => {
      unrendered = 0;
      first = true;
      reveal();
      frame = requestAnimationFrame(settle);
    };
    const settle = () => {
      const late = performance.now() > deadline;
      // The first frame lets the reveals run and take their holds.
      const element = !first && (holds.size === 0 || late) ? elementOf(match) : null;
      const waited = !first && holds.size === 0;
      first = false;
      if (element == null) {
        if (late) return;
        if (waited && ++unrendered > UNRENDERED_FRAMES) revealAgain();
        else frame = requestAnimationFrame(settle);
        return;
      }
      if (match.key !== RENDERED) {
        openMatch.current = match;
        element.setAttribute(OPEN, "");
      }
      // One frame for the unclamped layout before measuring where the match is.
      frame = requestAnimationFrame(() => {
        const shown = elementOf(match);
        if (shown == null) {
          if (performance.now() <= deadline) revealAgain();
          return;
        }
        const ranges = renderedRanges(shown, folded);
        const range = ranges[Math.min(match.occurrence, ranges.length - 1)] ?? null;
        currentRange.current = range;
        if (range != null) scrollRangeIntoView(range);
        paint();
        if (range != null) frame = requestAnimationFrame(() => keep(PLACED_FRAMES));
      });
    };
    // A list still adjusting to the unclamped text it measured (WebKit: correcting its scroll for the
    // row that grew) can move the match away again: for a few frames it is put back.
    const keep = (frames: number) => {
      const range = currentRange.current;
      if (range == null) return;
      if (!range.startContainer.isConnected) {
        if (performance.now() <= deadline) revealAgain();
        return;
      }
      scrollRangeIntoView(range);
      if (frames > 1) frame = requestAnimationFrame(() => keep(frames - 1));
    };
    frame = requestAnimationFrame(settle);
    return () => {
      cancelAnimationFrame(frame);
      openMatch.current = null;
      for (const element of document.querySelectorAll(`[${OPEN}]`)) element.removeAttribute(OPEN);
    };
    // currentId names the match, and `folded` is part of what it points at; showRequest asks for the
    // same match again.
  }, [currentId, elementOf, folded, open, paint, setTarget, showRequest]);

  useEffect(() => {
    paint();
  }, [domVersion, found, paint]);

  // Highlights repaint on every style change in Chromium, so while they are shown the page's
  // decorative animations hold still (index.css).
  const highlighting = open && folded.length > 0;
  useEffect(() => {
    if (!highlighting) return;
    document.documentElement.setAttribute(HIGHLIGHTING, "");
    return () => document.documentElement.removeAttribute(HIGHLIGHTING);
  }, [highlighting]);

  const close = useCallback(() => {
    setOpen(false);
    setTarget(null);
    const back = returnFocus.current;
    returnFocus.current = null;
    if (back?.isConnected === true) back.focus({ preventScroll: true });
  }, [setTarget]);

  // A page with nothing to search (another route) leaves ⌘F to the browser, and the bar goes with it.
  useEffect(() => {
    if (open && surfaces.current.size === 0) close();
  }, [close, open, surfaces, version]);

  const step = useCallback((delta: number) => {
    setFound((previous) => {
      const count = previous.matches.length;
      return count === 0 ? previous : { ...previous, index: (previous.index + delta + count) % count };
    });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && !event.altKey && !event.shiftKey && key === "f") {
        // Nothing registered here: the browser's own find.
        if (surfaces.current.size === 0) return;
        const input = inputRef.current;
        if (open && input != null && document.activeElement === input) {
          // Pressed again in the bar: the browser's own find. The desktop app has none; the bar stays.
          if (!isDesktopApp()) {
            close();
            return;
          }
          event.preventDefault();
          input.select();
          return;
        }
        event.preventDefault();
        const active = document.activeElement;
        const inBar = input?.closest('[role="search"]')?.contains(active) === true;
        if (active instanceof HTMLElement && active !== document.body && !inBar) returnFocus.current = active;
        setOpen(true);
        requestAnimationFrame(() => inputRef.current?.select());
        return;
      }
      if (open && mod && !event.altKey && key === "g") {
        event.preventDefault();
        step(event.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, open, step, surfaces]);

  useEffect(() => {
    if (!open) paint();
  }, [open, paint]);

  if (!open) return null;
  // Until matching has caught up with what was typed, no count rather than a stale "no results".
  const settled = found.query === folded;
  return (
    <FindBar
      inputRef={inputRef}
      query={query}
      onQueryChange={setQuery}
      current={settled && found.matches.length > 0 ? found.index + 1 : 0}
      total={settled ? found.matches.length : 0}
      searching={settled && folded.length > 0}
      onStep={step}
      onClose={close}
      layoutKey={version}
    />
  );
}
