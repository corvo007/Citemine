import { useEffect, useState, type ReactNode } from "react";
import { authHeaders, getStoredAuthToken } from "@/Lib/Api/Base";
import { ApiError, readPayload } from "@/Lib/Api/Client";
import { isAbortLike, readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { useAuthStore } from "@/Stores/AuthStore";

/**
 * Open a PDF served by the backend. Without a Bearer token (local same-origin mode), standard links
 * work directly; with a token (remote / separated frontend), fetch with Authorization and open a blob
 * URL so the token never appears in URLs, logs, or cookies.
 */
/** The opened tab says why the PDF did not come: closed silently, the click seemed to do nothing. */
function showPdfFailure(popup: Window | null, detail: UiMessage): void {
  const text = messageText({ key: "papers.pdfOpenFailed", values: { detail } });
  console.warn(text);
  if (popup == null || popup.closed) return;
  popup.document.title = text;
  popup.document.body.textContent = text;
}

export async function openAuthenticatedPdf(href: string, pageNum?: number | null): Promise<void> {
  const hash = pageNum != null ? `#page=${pageNum}` : "";
  if (getStoredAuthToken().length === 0) {
    window.open(`${href}${hash}`, "_blank", "noopener,noreferrer");
    return;
  }
  const popup = window.open("", "_blank");
  try {
    const response = await fetch(href, { headers: authHeaders() });
    if (response.status === 401) {
      popup?.close();
      useAuthStore.getState().requireAuth();
      return;
    }
    if (!response.ok) {
      showPdfFailure(popup, new ApiError(response.status, await readPayload(response)).displayMessage);
      return;
    }
    const blob = await response.blob();
    const blobUrl = URL.createObjectURL(blob);
    const target = `${blobUrl}${hash}`;
    if (popup != null) popup.location.href = target;
    else window.open(target, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  } catch (err) {
    showPdfFailure(popup, readError(err));
  }
}

export function AuthenticatedPdfLink({
  href,
  pageNum,
  className,
  children,
}: {
  href: string;
  pageNum?: number | null;
  className?: string;
  children: ReactNode;
}) {
  const fullHref = `${href}${pageNum != null ? `#page=${pageNum}` : ""}`;
  return (
    <a
      href={fullHref}
      target="_blank"
      rel="noreferrer"
      className={className}
      onClick={(event) => {
        if (getStoredAuthToken().length === 0) return;
        event.preventDefault();
        void openAuthenticatedPdf(href, pageNum);
      }}
    >
      {children}
    </a>
  );
}

/**
 * Render an image from the backend. Direct `src` when no Bearer token is configured; authenticated
 * fetch → object URL when a token is active.
 */
export function AuthenticatedImage({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const token = getStoredAuthToken();
  const [resolvedSrc, setResolvedSrc] = useState<string>(() => (token.length > 0 ? "" : src));

  useEffect(() => {
    if (token.length === 0 || src.length === 0) {
      setResolvedSrc(src);
      return;
    }
    const controller = new AbortController();
    let objectUrl: string | null = null;
    void fetch(src, { headers: authHeaders(token), signal: controller.signal })
      .then((response) => {
        if (response.status === 401) {
          useAuthStore.getState().requireAuth();
          return null;
        }
        if (!response.ok) {
          console.warn(`Could not load the image: HTTP ${response.status}`, src);
          return null;
        }
        return response.blob();
      })
      .then((blob) => {
        if (blob == null || controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setResolvedSrc(objectUrl);
      })
      .catch((err: unknown) => {
        if (!isAbortLike(err)) console.warn("Could not load the image", src, err);
      });
    return () => {
      controller.abort();
      if (objectUrl != null) URL.revokeObjectURL(objectUrl);
    };
  }, [src, token]);

  if (resolvedSrc.length === 0) return null;
  return <img src={resolvedSrc} alt={alt} className={className} />;
}
