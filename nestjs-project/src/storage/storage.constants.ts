export const STORAGE_CLIENTS = {
  /** Talks to the storage through the internal (Compose network) endpoint. */
  INTERNAL: Symbol('STORAGE_INTERNAL_S3_CLIENT'),
  /** Only signs URLs handed to clients — built on the public endpoint. */
  PUBLIC: Symbol('STORAGE_PUBLIC_S3_CLIENT'),
} as const;

export const BUCKET_BOOTSTRAP = {
  MAX_ATTEMPTS: 10,
  RETRY_DELAY_MS: 1000,
} as const;

export const LIST_PARTS_PAGE_SIZE = 1000;
