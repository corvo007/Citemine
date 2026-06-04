export function isDemoMode(): boolean {
  return window.localStorage.getItem("citemine.demoMode") === "1";
}
