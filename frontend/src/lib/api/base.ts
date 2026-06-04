export function resolveApiBase(): string {
  const explicit = import.meta.env.VITE_API_BASE;
  if (typeof explicit === "string" && explicit.length > 0) return explicit.replace(/\/$/, "");

  if (typeof window === "undefined") return "http://127.0.0.1:3000";
  if (window.location.protocol === "file:") return "http://127.0.0.1:3000";

  return "";
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${resolveApiBase()}${normalized}`;
}
