/**
 * ============================================================
 * FILE: src/server/utils/surveyPhotoSanitizer.ts
 * PURPOSE:
 *   Validates magic bytes and re-encodes QField survey photos into
 *   clean, metadata-free JPEG buffers for POPIA Section 14 and 19
 *   compliance (stripping EXIF, GPS, IPTC, ICC profile, and XMP).
 *
 * RESPONSIBILITIES:
 *   - Verify magic bytes for JPEG, PNG, and WebP payloads
 *   - Reject non-image, truncated, corrupt, oversized, or pixel-bomb payloads
 *   - Auto-orient pixels according to EXIF orientation and re-encode to
 *     clean JPEG bytes with all metadata segments stripped
 *   - Compute SHA-256 hash over the sanitized JPEG output buffer
 *
 * ARCHITECTURE ROLE:
 *   Security and privacy boundary invoked by POST /api/survey/import-package
 *   before any photo bytes are written to tenant storage.
 *
 * KEY ELEMENTS:
 *   - detectSupportedImageFormat(buffer)
 *   - sanitizeSurveyPhoto(rawBuffer, maxUncompressedBytes)
 *   - SurveyPhotoValidationError
 *
 * DEPENDENCIES:
 *   - sharp, crypto
 *
 * AI AGENT NOTES:
 *   - Uses sharp asynchronously on libuv worker threads so concurrent
 *     Express requests remain non-blocking.
 *   - Never call .withMetadata() or .keepMetadata() on the output pipeline.
 * ============================================================
 */

import crypto from 'crypto';
import sharp from 'sharp';

export type SupportedSurveyPhotoFormat = 'jpeg' | 'png' | 'webp';

export const DEFAULT_MAX_PHOTO_UNCOMPRESSED_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTO_INPUT_PIXELS = 25_000_000;
const SANITIZED_JPEG_QUALITY = 85;

export class SurveyPhotoValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SurveyPhotoValidationError';
  }
}

/**
 * Inspect the leading magic bytes of a raw buffer and return its verified
 * image format ('jpeg', 'png', or 'webp'), or null if unsupported/invalid.
 */
export function detectSupportedImageFormat(buffer: Buffer): SupportedSurveyPhotoFormat | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 3) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg';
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
    return 'png';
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
    return 'webp';
  }

  return null;
}

export interface SanitizedSurveyPhotoResult {
  buffer: Buffer;
  sha256Hash: string;
  sourceFormat: SupportedSurveyPhotoFormat;
}

/**
 * Validate magic bytes, decode with decompression-bomb protection, auto-orient
 * pixels, and re-encode into a stripped JPEG buffer with zero EXIF, GPS, IPTC,
 * ICC profile, or XMP metadata.
 */
export async function sanitizeSurveyPhoto(
  rawBuffer: Buffer,
  maxUncompressedBytes: number = DEFAULT_MAX_PHOTO_UNCOMPRESSED_BYTES
): Promise<SanitizedSurveyPhotoResult> {
  if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length === 0) {
    throw new SurveyPhotoValidationError('Survey photo payload is empty.');
  }

  if (rawBuffer.length > maxUncompressedBytes) {
    throw new SurveyPhotoValidationError(
      `Photo entry exceeds maximum allowed uncompressed size (${maxUncompressedBytes} bytes).`
    );
  }

  const detectedFormat = detectSupportedImageFormat(rawBuffer);
  if (!detectedFormat) {
    throw new SurveyPhotoValidationError(
      'Unsupported survey photo format. Only verified JPEG, PNG, and WebP images are accepted.'
    );
  }

  try {
    const metadata = await sharp(rawBuffer, {
      failOn: 'error',
      limitInputPixels: MAX_PHOTO_INPUT_PIXELS,
    }).metadata();

    if (
      metadata.format !== detectedFormat ||
      !metadata.width ||
      !metadata.height ||
      metadata.width <= 0 ||
      metadata.height <= 0
    ) {
      throw new SurveyPhotoValidationError(
        'Survey photo header does not match a valid JPEG, PNG, or WebP image.'
      );
    }

    // Re-encode pixels into a clean JPEG buffer. Calling .rotate() applies any
    // EXIF orientation transform to pixels before omitting all metadata segments
    // (EXIF, GPS, IPTC, ICC profile, XMP, and comments).
    const sanitizedBuffer = await sharp(rawBuffer, {
      failOn: 'error',
      limitInputPixels: MAX_PHOTO_INPUT_PIXELS,
    })
      .rotate()
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: SANITIZED_JPEG_QUALITY })
      .toBuffer();

    if (sanitizedBuffer.length === 0 || detectSupportedImageFormat(sanitizedBuffer) !== 'jpeg') {
      throw new SurveyPhotoValidationError('Failed to produce a valid sanitized JPEG image.');
    }

    const sha256Hash = crypto.createHash('sha256').update(sanitizedBuffer).digest('hex');

    return {
      buffer: sanitizedBuffer,
      sha256Hash,
      sourceFormat: detectedFormat,
    };
  } catch (err: unknown) {
    if (err instanceof SurveyPhotoValidationError) {
      throw err;
    }
    const reason = err instanceof Error ? err.message : 'image decoding failed';
    throw new SurveyPhotoValidationError(`Invalid or corrupt survey photo: ${reason}`);
  }
}
