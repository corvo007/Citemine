import { useEffect, useState } from "react";

const DEMO_MODE_KEY = "citemine.demoMode";
const DEMO_MODE_CHANGE_EVENT = "citemine:demo-mode-change";

export function isDemoMode(): boolean {
  return window.localStorage.getItem(DEMO_MODE_KEY) === "1";
}

export function setDemoMode(enabled: boolean): void {
  if (enabled) window.localStorage.setItem(DEMO_MODE_KEY, "1");
  else window.localStorage.removeItem(DEMO_MODE_KEY);
  window.dispatchEvent(new Event(DEMO_MODE_CHANGE_EVENT));
}

export function clearDemoMode(): void {
  setDemoMode(false);
}

export function useDemoMode(): boolean {
  const [demoMode, setDemoModeState] = useState(() => isDemoMode());

  useEffect(() => {
    const update = () => setDemoModeState(isDemoMode());
    window.addEventListener(DEMO_MODE_CHANGE_EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(DEMO_MODE_CHANGE_EVENT, update);
      window.removeEventListener("storage", update);
    };
  }, []);

  return demoMode;
}
