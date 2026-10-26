import "@testing-library/jest-dom/vitest";
import "@/lib/i18n";

// jsdom has no layout, so nothing ever resizes; components only need the constructor to exist.
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};
