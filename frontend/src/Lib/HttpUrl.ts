/** Matches the backend's service-address schema: a parseable http(s) URL ("localhost:8000" and ftp:// are not). */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
