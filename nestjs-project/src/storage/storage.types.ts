export interface UploadedPart {
  partNumber: number;
  etag: string;
  size: number;
}

export interface CompletedPart {
  partNumber: number;
  etag: string;
}

export interface PresignGetOptions {
  ttlSeconds: number;
  /** Overrides the response `Content-Type` (signed `response-content-type`). */
  contentType?: string;
  /** When set, the response is served as an attachment with this file name. */
  downloadFileName?: string;
}
