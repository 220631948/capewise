/**
 * ============================================================
 * FILE: src/server/survey/surveyPhotoSanitizer.ts
 * PURPOSE:
 *   Magic-byte image signature validation and asynchronous EXIF/GPS-stripping
 *   JPEG re-encoding for QField offline survey photos (POPIA Section 14 & 19).
 *
 * RESPONSIBILITIES:
 *   - Validate raw photo buffers against JPEG, PNG, and WebP magic-byte signatures.
 *   - Reject non-image, empty, or corrupt binary payloads with SurveyPhotoValidationError.
 *   - Re-encode validated photos asynchronously via sharp into stripped JPEG buffers
 *     (auto-orienting before removing all EXIF, GPS, XMP, and IPTC metadata).
 *   - Compute SHA-256 digests over the sanitized JPEG bytes.
 *
 * ARCHITECTURE ROLE:
 *   Sanitization gate invoked by POST /api/survey/import-package before any
 *   survey photo reaches Azure Blob Storage.
 *
 * KEY ELEMENTS:
 *   - SurveyPhotoValidationError
 *   - detectImageMimeFromMagicBytes(buffer)
 *   - sanitizeSurveyPhoto(rawBuffer)
 *
 * DEPENDENCIES:
 *   - crypto (webcrypto.subtle.digest)
 *   - sharp (asynchronous libvips worker-thread re-encoding)
 *
 * AI AGENT NOTES:
 *   - Never call .keepMetadata() or .withMetadata() on sharp output; default
 *     behavior strips EXIF, GPS, XMP, and IPTC segments.
 *   - Keep all image decoding/re-encoding asynchronous to preserve event-loop responsiveness.
 * ============================================================
 */

import crypto from 'crypto';
import sharp from 'sharp';

export const DEFAULT_MAX_PHOTO_UNCOMPRESSED_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTO_INPUT_PIXELS = 25_000_000;

export type SupportedSurveyPhotoMime = 'image/jpeg' | 'image/png' | 'image/webp';

const MIME_TO_SHARP_FORMAT: Record<SupportedSurveyPhotoMime, 'jpeg' | 'png' | 'webp'> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export interface SanitizedSurveyPhoto {
  buffer: Buffer;
  sha256Hash: string;
  sourceMime: SupportedSurveyPhotoMime;
}

export class SurveyPhotoValidationError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'SurveyPhotoValidationError';
  }
}

/**
 * Inspect leading magic bytes to verify the payload is a supported image format
 * (JPEG, PNG, or WebP). Returns null for unrecognized or truncated inputs.
 */
export function detectImageMimeFromMagicBytes(buffer: Buffer): SupportedSurveyPhotoMime | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 3) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Validate magic bytes and asynchronously re-encode a survey photo to a clean
 * JPEG buffer with all EXIF, GPS, XMP, and IPTC metadata stripped.
 */
export async function sanitizeSurveyPhoto(
  rawBuffer: Buffer,
  maxUncompressedBytes: number = DEFAULT_MAX_PHOTO_UNCOMPRESSED_BYTES
): Promise<SanitizedSurveyPhoto> {
  if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length === 0) {
    throw new SurveyPhotoValidationError('Survey photo payload is empty.');
  }

  if (rawBuffer.length > maxUncompressedBytes) {
    throw new SurveyPhotoValidationError(
      `Photo entry exceeds maximum allowed uncompressed size (${maxUncompressedBytes} bytes).`
    );
  }

  const sourceMime = detectImageMimeFromMagicBytes(rawBuffer);
  if (!sourceMime) {
    throw new SurveyPhotoValidationError(
      'Invalid survey photo format: only valid JPEG, PNG, and WebP images are accepted.'
    );
  }

  try {
    const metadata = await sharp(rawBuffer, {
      failOn: 'error',
      limitInputPixels: MAX_PHOTO_INPUT_PIXELS,
    }).metadata();

    if (
      metadata.format !== MIME_TO_SHARP_FORMAT[sourceMime] ||
      !metadata.width ||
      !metadata.height ||
      metadata.width <= 0 ||
      metadata.height <= 0
    ) {
      throw new SurveyPhotoValidationError(
        'Survey photo header does not match a valid JPEG, PNG, or WebP image.'
      );
    }

    // Auto-orient using EXIF orientation and flatten alpha before re-encoding;
    // sharp strips all EXIF/GPS/XMP/IPTC metadata by default when withMetadata/keepMetadata is omitted.
    const sanitizedBuffer = await sharp(rawBuffer, {
      failOn: 'error',
      limitInputPixels: MAX_PHOTO_INPUT_PIXELS,
    })
      .rotate()
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: 85 })
      .toBuffer();

    if (!sanitizedBuffer || sanitizedBuffer.length === 0) {
      throw new SurveyPhotoValidationError('Failed to re-encode survey photo.');
    }

    const digest = await crypto.webcrypto.subtle.digest('SHA-256', sanitizedBuffer);
    const sha256Hash = Buffer.from(digest).toString('hex');

    return {
      buffer: sanitizedBuffer,
      sha256Hash,
      sourceMime,
    };
  } catch (err: unknown) {
    if (err instanceof SurveyPhotoValidationError) {
      throw err;
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new SurveyPhotoValidationError(`Corrupt or unreadable survey photo: ${detail}`);
  }
}
