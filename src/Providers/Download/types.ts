export interface DownloadMeta {
  httpStatus?: number;
  bodySize?: number;
}

/** Unified interface every download provider must implement. */
export interface DownloadAdapter {
  download(url: string, savePath: string, timeoutMs: number, signal?: AbortSignal): Promise<DownloadMeta | void>;
}
