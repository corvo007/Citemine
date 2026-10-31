import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  FindRegistryContext,
  FindTargetContext,
  type FindRegistry,
  type FindSurface,
  type FindTarget,
} from "./context";
import { foldText, normalizeQuery, occurrences, renderedCount, renderedRanges } from "./match";
import { FindBar } from "./FindBar";

interface Match {
  surface: string;
  /** The segment's key, or RENDERED for a surface searched as rendered (its root is the element). */
  key: string;
  occurrence: number;
  path: readonly string[];
}

const RENDERED = "";
/** How long a reveal may take to render its element: a virtual list scrolling, a card opening. */
const REVEAL_FRAMES = 90;
/** The page may stream; matches and highlights follow its changes at most this often. */
const DOM_SETTLE_MS = 150;

/**
 * Page find: ⌘F / Ctrl+F opens a find bar over the regions the page registered (useFindSurface),
 * including the rows a virtual list has not rendered and the disclosures not yet open. Pressed again
 * in the bar, or on a page with nothing registered, it is the browser's own find.
 */
export function FindProvider({ children }: { children: ReactNode }) {
  const surfaces = useRef(new Map<symbol, () => FindSurface>());
  const [version, setVersion] = useState(0);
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
    };
  }, []);
  const [target, setTarget] = useState<FindTarget | null>(null);
  return (
    <FindRegistryContext.Provider value={registry}>
      <FindTargetContext.Provider value={target}>
        {children}
        <FindController surfaces={surfaces} version={version} setTarget={setTarget} />
      </FindTargetContext.Provider>
    </FindRegistryContext.Provider>
  );
}

function FindController({
  surfaces,
  version,
  setTarget,
}: {
  surfaces: RefObject<Map<symbol, () => FindSurface>>;
  version: number;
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
  const seq = useRef(0);
  const folded = normalizeQuery(query);

  const listSurfaces = useCallback(
    () => [...surfaces.current.values()].map((get) => get()).sort((a, b) => a.order - b.order),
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
        occurrences(foldText(segment.text), folded).map((_, occurrence) => ({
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
    // A re-render may have replaced the current match's text nodes: find it again where it is.
    const match = currentRef.current;
    if (currentRange.current?.startContainer.isConnected !== true && match != null) {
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

  // Reveal the current match: its row scrolls in and its disclosures open (useFindReveal), then its
  // element shows the match unclamped and centred.
  useEffect(() => {
    const match = currentRef.current;
    currentRange.current = null;
    if (match == null) {
      setTarget(null);
      return;
    }
    seq.current += 1;
    setTarget({ key: match.key, path: match.path, seq: seq.current });
    let frame = 0;
    let frames = 0;
    let unclamped: Element | null = null;
    const settle = () => {
      const element = elementOf(match);
      if (element == null) {
        if (++frames < REVEAL_FRAMES) frame = requestAnimationFrame(settle);
        return;
      }
      if (match.key !== RENDERED) {
        element.setAttribute("data-find-open", "");
        unclamped = element;
      }
      // One frame for the unclamped layout before measuring where the match is.
      frame = requestAnimationFrame(() => {
        const ranges = renderedRanges(element, folded);
        const range = ranges[Math.min(match.occurrence, ranges.length - 1)] ?? null;
        currentRange.current = range;
        range?.startContainer.parentElement?.scrollIntoView?.({ block: "center", inline: "nearest" });
        paint();
      });
    };
    frame = requestAnimationFrame(settle);
    return () => {
      cancelAnimationFrame(frame);
      unclamped?.removeAttribute("data-find-open");
    };
    // currentId names the match; `folded` is part of what it points at.
  }, [currentId, elementOf, folded, paint, setTarget]);

  useEffect(() => {
    paint();
  }, [domVersion, found, paint]);

  const close = useCallback(() => {
    setOpen(false);
    setTarget(null);
  }, [setTarget]);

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
        // Nothing registered here, or pressed again in the bar: the browser's own find.
        if (surfaces.current.size === 0) return;
        if (open && document.activeElement === inputRef.current) {
          close();
          return;
        }
        event.preventDefault();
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
  return (
    <FindBar
      inputRef={inputRef}
      query={query}
      onQueryChange={setQuery}
      current={found.matches.length === 0 ? 0 : found.index + 1}
      total={found.matches.length}
      searching={folded.length > 0}
      onStep={step}
      onClose={close}
      layoutKey={version}
    />
  );
}
