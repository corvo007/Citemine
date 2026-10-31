import { createContext, useContext, useEffect, useRef, type RefObject } from "react";

/** One searchable text. Its element carries `data-find-key={key}` whenever it is rendered. */
export interface FindSegment {
  key: string;
  /** What the element renders, blocks joined with BLOCK_BREAK (match.ts `blocks`, `markdownPlainText`). */
  text: string;
  /** The rows and disclosures to open so the element renders, outermost first; empty when it always does. */
  path: readonly string[];
}

/** A region of the page the find bar searches, in display order. */
export interface FindSurface {
  id: string;
  order: number;
  root: RefObject<HTMLElement | null>;
  /**
   * Every searchable text, rendered or not (virtual rows, closed disclosures). Absent for a region
   * that renders all its text, which is then searched as rendered.
   */
  segments?: () => readonly FindSegment[];
}

/** Where the current match is: lists scroll its row in and disclosures on its path open. */
export interface FindTarget {
  key: string;
  path: readonly string[];
  /** A new value per navigation, so the same target can be revealed again. */
  seq: number;
}

export interface FindRegistry {
  register: (surface: () => FindSurface) => () => void;
  /** A surface's searchable content changed. */
  changed: () => void;
}

export const FindRegistryContext = createContext<FindRegistry | null>(null);
export const FindTargetContext = createContext<FindTarget | null>(null);

function sameDeps(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

/**
 * Make a region searchable while it is mounted. `deps` are everything `segments` reads (its data,
 * the translation function): its result is reused until one of them changes, and a change tells
 * the find bar to search again. A region searched as rendered is re-read on every page change anyway.
 */
export function useFindSurface(surface: FindSurface, deps: readonly unknown[] = []) {
  const registry = useContext(FindRegistryContext);
  const cache = useRef<{ deps: readonly unknown[]; value: readonly FindSegment[] } | null>(null);
  const revision = useRef({ deps, count: 0 });
  if (!sameDeps(revision.current.deps, deps)) revision.current = { deps, count: revision.current.count + 1 };
  const latest = useRef(surface);
  useEffect(() => {
    const read = surface.segments;
    latest.current = {
      ...surface,
      segments:
        read == null
          ? undefined
          : () => {
              if (cache.current == null || !sameDeps(cache.current.deps, deps)) cache.current = { deps, value: read() };
              return cache.current.value;
            },
    };
  });
  useEffect(() => registry?.register(() => latest.current), [registry, surface.id]);
  const count = revision.current.count;
  useEffect(() => registry?.changed(), [registry, count]);
}

export function useFindTarget(): FindTarget | null {
  return useContext(FindTargetContext);
}

/**
 * Run `reveal` once per navigation whose target passes `matches`, e.g. to open a disclosure or
 * scroll a virtual row in; a disclosure the user closes again stays closed until the next one.
 */
export function useFindReveal(matches: (target: FindTarget) => boolean, reveal: (target: FindTarget) => void) {
  const target = useFindTarget();
  const handled = useRef(0);
  const latest = useRef({ matches, reveal });
  useEffect(() => {
    latest.current = { matches, reveal };
  });
  useEffect(() => {
    if (target == null || target.seq === handled.current || !latest.current.matches(target)) return;
    handled.current = target.seq;
    latest.current.reveal(target);
  }, [target]);
}
