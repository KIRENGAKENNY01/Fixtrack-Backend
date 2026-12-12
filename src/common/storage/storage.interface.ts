import type { Readable } from 'node:stream';

/** Injection token for the storage provider used by uploaded files. */
export const STORAGE_SERVICE = Symbol('StorageService');

export interface SaveFileInput {
  data: Buffer;
  /** Extension without the dot, already validated by the caller. */
  extension: string;
}

export interface SavedFile {
  /** Provider-side opaque key. Never a URL, never a filesystem path. */
  key: string;
  size: number;
}

export interface StoredFileContent {
  stream: Readable;
  size: number;
}

/**
 * Binary storage boundary. Module 2 ships a local-disk implementation; an S3
 * or GCS provider is a drop-in replacement because business code only ever
 * sees keys, sizes and a readable stream.
 */
export interface StorageService {
  save(input: SaveFileInput): Promise<SavedFile>;
  /** Resolves `null` when the object is gone, so callers can answer 404. */
  open(key: string): Promise<StoredFileContent | null>;
  remove(key: string): Promise<void>;
}
