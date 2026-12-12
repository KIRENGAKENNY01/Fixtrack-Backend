import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  SaveFileInput,
  SavedFile,
  StorageService,
  StoredFileContent,
} from './storage.interface.js';

/** Directory (inside the configured root) that holds maintenance images. */
const IMAGE_DIRECTORY = 'maintenance-images';

/**
 * Keys this implementation can produce: `<uuid>.<ext>`. Validating on read
 * matters because the key comes from the database — a corrupted or tampered
 * row must not be able to escape the storage root.
 */
const SAFE_KEY_PATTERN = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;

@Injectable()
export class LocalStorageService implements StorageService {
  private readonly directory: string;

  constructor(configService: ConfigService) {
    const configured = configService.get<string>('STORAGE_LOCAL_ROOT') ?? 'storage';
    const root = isAbsolute(configured) ? configured : join(process.cwd(), configured);
    this.directory = join(root, IMAGE_DIRECTORY);
  }

  async save(input: SaveFileInput): Promise<SavedFile> {
    await mkdir(this.directory, { recursive: true });

    // The stored name is generated, never derived from the uploaded filename,
    // so the client cannot influence the path.
    const key = `${randomUUID()}.${input.extension}`;
    await writeFile(join(this.directory, key), input.data);

    return { key, size: input.data.byteLength };
  }

  async open(key: string): Promise<StoredFileContent | null> {
    if (!SAFE_KEY_PATTERN.test(key)) {
      return null;
    }

    const path = join(this.directory, key);

    try {
      const info = await stat(path);
      return { stream: createReadStream(path), size: info.size };
    } catch {
      return null;
    }
  }

  async remove(key: string): Promise<void> {
    if (!SAFE_KEY_PATTERN.test(key)) {
      return;
    }

    await rm(join(this.directory, key), { force: true });
  }
}
