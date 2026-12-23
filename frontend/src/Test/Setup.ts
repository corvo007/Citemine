import "@testing-library/jest-dom/vitest";
import "@/Test/SystemLanguage";
import "@/Lib/I18n";

// jsdom has no layout, so nothing ever resizes; components only need the constructor to exist.
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};

// Nor hit-testing: no element or text is ever under a point.
document.elementFromPoint ??= () => null;
document.caretRangeFromPoint ??= () => null;
