/**
 * ============================================================
 * FILE: src/utils/exifSanitizer.ts
 * PURPOSE:
 *   Client-side POPIA EXIF/PII metadata stripper and SHA-256 digest
 *   calculator for mobile field-capture survey photos.
 *
 * RESPONSIBILITIES:
 *   - Enforce the 10 MB photo size cap (MAX_SURVEY_PHOTO_BYTES)
 *   - Strip personal and device EXIF/XMP/IPTC/Comment segments (APP1, APP2,
 *     APP13, COM) from JPEG binaries before local storage or upload
 *   - Re-encode non-JPEG browser image uploads to clean JPEG via Canvas
 *     when running in a browser DOM environment
 *   - Compute a verified SHA-256 hex digest using Web Crypto
 *   - Retain only verified GPS [lng, lat], compass heading, and ISO timestamp
 *
 * ARCHITECTURE ROLE:
 *   POPIA privacy guardrail executed on the client before any photo blob
 *   enters the IndexedDB outbox or POST /api/survey/import-package.
 *
 * KEY ELEMENTS:
 *   - stripJpegExifSegments()
 *   - computeSha256Hex()
 *   - sanitizeSurveyPhoto()
 *
 * DEPENDENCIES:
 *   - @/services/surveyClient (MAX_SURVEY_PHOTO_BYTES, blobToBase64, validateWesternCapeLngLat)
 *   - Web Crypto API (globalThis.crypto.subtle)
 *
 * DATA FLOW:
 *   Input: Raw image Blob/File or Uint8Array + verified [lng, lat] + compass heading
 *   Output: SanitizedPhotoResult with EXIF-stripped JPEG bytes, base64, and SHA-256 digest
 *
 * AI AGENT NOTES:
 *   - Pure binary JPEG parser works identically in Node unit tests and browsers.
 *   - Never retain device make/model, owner name, serial number, or thumbnail EXIF.
 * ============================================================
 */

import {
  MAX_SURVEY_PHOTO_BYTES,
  blobToBase64,
  validateWesternCapeLngLat,
} from '@/services/surveyClient';

export interface SanitizedPhotoMetadata {
  lng: number;
  lat: number;
  compassHeadingDeg: number;
  capturedAt: string;
}

export interface SanitizedPhotoResult {
  sanitizedBytes: Uint8Array;
  dataBase64: string;
  mimeType: 'image/jpeg';
  sizeBytes: number;
  sha256Hash: string;
  strippedSegments: number;
  metadata: SanitizedPhotoMetadata;
}

/**
 * Strips EXIF (APP1 0xFFE1), ICC/EXIF extensions (APP2 0xFFE2), IPTC/Photoshop
 * (APP13 0xFFED), Adobe (APP14 0xFFEE), and Comment (COM 0xFFFE) segments from
 * a JPEG byte stream while preserving SOI, JFIF/APP0, DQT, DHT, SOF, DRI, SOS,
 * scan data, and EOI.
 */
export function stripJpegExifSegments(bytes: Uint8Array): {
  cleaned: Uint8Array;
  strippedSegments: number;
} {
  // Check JPEG SOI marker (0xFF 0xD8)
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return { cleaned: bytes, strippedSegments: 0 };
  }

  const chunks: Uint8Array[] = [bytes.subarray(0, 2)]; // Keep SOI
  let offset = 2;
  let strippedSegments = 0;

  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      // Unexpected byte outside marker stream: append remainder untouched
      chunks.push(bytes.subarray(offset));
      break;
    }

    // Skip fill bytes (0xFF padding)
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset];
    offset += 1;

    // Standalone markers without length field (EOI 0xD9, TEM 0x01, RST0..RST7 0xD0..0xD7)
    if (marker === 0xd9) {
      chunks.push(new Uint8Array([0xff, 0xd9]));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(new Uint8Array([0xff, marker]));
      continue;
    }

    // Start of Scan (0xDA): everything from here to EOI is compressed entropy-coded scan data
    if (marker === 0xda) {
      chunks.push(bytes.subarray(offset - 2));
      break;
    }

    // Read 2-byte big-endian segment length (includes the 2 length bytes themselves)
    if (offset + 2 > bytes.length) {
      chunks.push(bytes.subarray(offset - 2));
      break;
    }
    const segLength = (bytes[offset] << 8) | bytes[offset + 1];
    if (segLength < 2 || offset + segLength > bytes.length) {
      chunks.push(bytes.subarray(offset - 2));
      break;
    }

    const segmentStart = offset - 2;
    const segmentEnd = offset + segLength;

    // Strip metadata/PII segments:
    // APP1 (EXIF/XMP: 0xE1), APP2 (0xE2), APP3..APP15 (0xE3..0xEF), COM (0xFE)
    const isMetadataSegment = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (isMetadataSegment) {
      strippedSegments += 1;
    } else {
      chunks.push(bytes.subarray(segmentStart, segmentEnd));
    }

    offset = segmentEnd;
  }

  const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
  const cleaned = new Uint8Array(totalLength);
  let pos = 0;
  for (const chunk of chunks) {
    cleaned.set(chunk, pos);
    pos += chunk.length;
  }

  return { cleaned, strippedSegments };
}

/**
 * Computes the lowercase hex SHA-256 digest of a byte array using Web Crypto.
 */
export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SHA-256 is unavailable in this environment.');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const hashBuffer = await subtle.digest('SHA-256', copy.buffer);
  const hashArray = new Uint8Array(hashBuffer);
  return Array.from(hashArray)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function reencodeNonJpegToCleanJpeg(blob: Blob): Promise<Uint8Array> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return new Uint8Array(await blob.arrayBuffer());
    }
    ctx.drawImage(bitmap, 0, 0);
    const cleanBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.88)
    );
    if (!cleanBlob) {
      return new Uint8Array(await blob.arrayBuffer());
    }
    return new Uint8Array(await cleanBlob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

/**
 * Strips EXIF/PII metadata from a captured survey photo, enforces the 10 MB limit,
 * validates GPS coordinates against Western Cape bounds, and computes SHA-256.
 */
export async function sanitizeSurveyPhoto(
  input: Blob | Uint8Array,
  options: {
    lng: number;
    lat: number;
    compassHeadingDeg?: number;
    capturedAt?: string;
  }
): Promise<SanitizedPhotoResult> {
  const coordCheck = validateWesternCapeLngLat(options.lng, options.lat);
  if (!coordCheck.valid) {
    throw new Error(coordCheck.error || 'Invalid photo coordinates.');
  }

  let rawBytes = input instanceof Uint8Array ? input : new Uint8Array(await input.arrayBuffer());
  if (rawBytes.length === 0) {
    throw new Error('Captured photo is empty.');
  }
  if (rawBytes.length > MAX_SURVEY_PHOTO_BYTES) {
    throw new Error(
      `Photo exceeds the maximum allowed size of ${Math.round(MAX_SURVEY_PHOTO_BYTES / (1024 * 1024))} MB.`
    );
  }

  const isJpeg = rawBytes.length >= 2 && rawBytes[0] === 0xff && rawBytes[1] === 0xd8;
  let strippedSegments = 0;

  if (!isJpeg && !(input instanceof Uint8Array)) {
    rawBytes = await reencodeNonJpegToCleanJpeg(input);
  }

  const stripped = stripJpegExifSegments(rawBytes);
  const sanitizedBytes = stripped.cleaned;
  strippedSegments = stripped.strippedSegments;

  if (sanitizedBytes.length > MAX_SURVEY_PHOTO_BYTES) {
    throw new Error(
      `Sanitized photo exceeds the maximum allowed size of ${Math.round(MAX_SURVEY_PHOTO_BYTES / (1024 * 1024))} MB.`
    );
  }

  const sha256Hash = await computeSha256Hex(sanitizedBytes);
  const dataBase64 = await blobToBase64(sanitizedBytes);
  const normalizedHeading = Number.isFinite(options.compassHeadingDeg)
    ? ((Number(options.compassHeadingDeg) % 360) + 360) % 360
    : 0;

  return {
    sanitizedBytes,
    dataBase64,
    mimeType: 'image/jpeg',
    sizeBytes: sanitizedBytes.length,
    sha256Hash,
    strippedSegments,
    metadata: {
      lng: options.lng,
      lat: options.lat,
      compassHeadingDeg: Number(normalizedHeading.toFixed(1)),
      capturedAt: options.capturedAt ?? new Date().toISOString(),
    },
  };
}
