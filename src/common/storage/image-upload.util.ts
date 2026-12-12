import { BadRequestException } from '@nestjs/common';
import { basename } from 'node:path';

/** Hard limits applied by both multer and the services. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES_PER_UPLOAD = 5;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Accepted image types with their extension and a signature check. Checking
 * the first bytes stops a renamed non-image (or a script) being stored as
 * `image/png` merely because the client said so.
 */
const IMAGE_TYPES = {
  'image/jpeg': {
    extension: 'jpg',
    matches: (data: Buffer) =>
      data.length > 2 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff,
  },
  'image/png': {
    extension: 'png',
    matches: (data: Buffer) =>
      data.length >= PNG_SIGNATURE.length &&
      data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE),
  },
  'image/webp': {
    extension: 'webp',
    matches: (data: Buffer) =>
      data.length > 11 &&
      data.toString('latin1', 0, 4) === 'RIFF' &&
      data.toString('latin1', 8, 12) === 'WEBP',
  },
} as const;

export type AllowedImageMimeType = keyof typeof IMAGE_TYPES;

export const ALLOWED_IMAGE_MIME_TYPES = Object.keys(
  IMAGE_TYPES,
) as AllowedImageMimeType[];

export function isAllowedImageMimeType(
  mimeType: string,
): mimeType is AllowedImageMimeType {
  return Object.prototype.hasOwnProperty.call(IMAGE_TYPES, mimeType);
}

/** The subset of multer's file object this module relies on. */
export interface UploadedImageFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface ValidatedImageFile {
  mimeType: AllowedImageMimeType;
  extension: string;
  originalFilename: string;
  data: Buffer;
}

/** Strips any path component and control characters from a client filename. */
export function safeFileName(originalname: string): string {
  const name = Array.from(basename(originalname.replace(/\\/g, '/')))
    .filter((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f && character !== '"';
    })
    .join('')
    .trim();

  return (name === '' ? 'image' : name).slice(0, 255);
}

/**
 * Validates the whole upload before anything is written: count, size, declared
 * MIME type and the actual file signature.
 */
export function assertUploadedImages(
  files: readonly UploadedImageFile[] | undefined,
): ValidatedImageFile[] {
  if (!files || files.length === 0) {
    throw new BadRequestException('At least one image is required');
  }

  if (files.length > MAX_IMAGES_PER_UPLOAD) {
    throw new BadRequestException(
      `At most ${MAX_IMAGES_PER_UPLOAD} images can be attached at once`,
    );
  }

  return files.map((file) => {
    if (!isAllowedImageMimeType(file.mimetype)) {
      throw new BadRequestException(
        `Unsupported image type: ${file.mimetype}. Allowed: ${ALLOWED_IMAGE_MIME_TYPES.join(', ')}`,
      );
    }

    if (!file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('An uploaded image is empty');
    }

    if (file.buffer.length > MAX_IMAGE_BYTES) {
      throw new BadRequestException(
        `Each image must be at most ${MAX_IMAGE_BYTES / (1024 * 1024)} MB`,
      );
    }

    const type = IMAGE_TYPES[file.mimetype];

    if (!type.matches(file.buffer)) {
      throw new BadRequestException(
        `The content of "${file.originalname}" is not a valid ${file.mimetype}`,
      );
    }

    return {
      mimeType: file.mimetype,
      extension: type.extension,
      originalFilename: safeFileName(file.originalname),
      data: file.buffer,
    };
  });
}
