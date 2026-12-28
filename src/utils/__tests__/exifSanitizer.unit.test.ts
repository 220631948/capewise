/**
 * ============================================================
 * FILE: src/utils/__tests__/exifSanitizer.unit.test.ts
 * PURPOSE:
 *   Unit tests for client-side EXIF/PII stripping, 10 MB size cap
 *   enforcement, and SHA-256 hashing in src/utils/exifSanitizer.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify APP1 (EXIF/XMP) and COM segments are stripped from JPEG bytes
 *   - Verify SOI/APP0/SOS/EOI structure is preserved
 *   - Verify SHA-256 digest matches Node crypto
 *   - Verify 10 MB uncompressed photo cap rejection
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for POPIA photo sanitization before upload/storage.
 *
 * KEY ELEMENTS:
 *   - stripJpegExifSegments, computeSha256Hex, sanitizeSurveyPhoto tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:crypto
 *   - ../exifSanitizer
 *
 * DATA FLOW:
 *   Input: Synthetic JPEG byte buffers with embedded EXIF APP1 PII
 *   Output: Assertions verifying PII removal, size cap, and SHA-256
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  stripJpegExifSegments,
  computeSha256Hex,
  sanitizeSurveyPhoto,
} from '../exifSanitizer.ts';
import { MAX_SURVEY_PHOTO_BYTES } from '../../services/surveyClient.ts';

function buildSyntheticJpegWithExif(): Uint8Array {
  // SOI
  const soi = Buffer.from([0xff, 0xd8]);
  // APP0 JFIF (length 16 = 0x0010, payload 14 bytes)
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]);
  // APP1 EXIF containing synthetic PII string
  const exifPayload = Buffer.from('Exif\0\0Owner=JohnDoe;Device=iPhone15;GPS=18.4241,-33.9249', 'utf8');
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(exifPayload.length + 2, 0);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), app1Len, exifPayload]);

  // COM comment containing synthetic PII
  const comPayload = Buffer.from('SecretFieldNotePII', 'utf8');
  const comLen = Buffer.alloc(2);
  comLen.writeUInt16BE(comPayload.length + 2, 0);
  const com = Buffer.concat([Buffer.from([0xff, 0xfe]), comLen, comPayload]);

  // SOS + minimal entropy-coded image data + EOI
  const sosAndImage = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0xaa, 0xbb, 0xcc, 0xdd,
    0xff, 0xd9,
  ]);

  return new Uint8Array(Buffer.concat([soi, app0, app1, com, sosAndImage]));
}

describe('exifSanitizer', () => {
  it('strips APP1 EXIF and COM segments while keeping JPEG structure intact', () => {
    const dirty = buildSyntheticJpegWithExif();
    assert.ok(Buffer.from(dirty).includes('JohnDoe'));
    assert.ok(Buffer.from(dirty).includes('SecretFieldNotePII'));

    const { cleaned, strippedSegments } = stripJpegExifSegments(dirty);
    const buf = Buffer.from(cleaned);

    assert.equal(strippedSegments, 2);
    assert.equal(buf[0], 0xff);
    assert.equal(buf[1], 0xd8);
    assert.equal(buf[buf.length - 2], 0xff);
    assert.equal(buf[buf.length - 1], 0xd9);
    assert.equal(buf.includes('JohnDoe'), false);
    assert.equal(buf.includes('SecretFieldNotePII'), false);
    assert.equal(buf.includes('JFIF'), true);
  });

  it('computes SHA-256 hex digest matching Node crypto', async () => {
    const sample = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const expected = crypto.createHash('sha256').update(sample).digest('hex');
    const actual = await computeSha256Hex(sample);
    assert.equal(actual, expected);
  });

  it('sanitizes a JPEG Blob, strips EXIF, and returns verified SHA-256 + base64', async () => {
    const dirty = buildSyntheticJpegWithExif();
    const blob = new Blob([dirty], { type: 'image/jpeg' });
    const result = await sanitizeSurveyPhoto(blob, {
      lng: 18.4241,
      lat: -33.9249,
      compassHeadingDeg: 90,
    });

    assert.equal(result.strippedSegments, 2);
    assert.equal(result.mimeType, 'image/jpeg');
    assert.ok(result.sizeBytes > 0 && result.sizeBytes < dirty.byteLength);

    const decoded = Buffer.from(result.dataBase64, 'base64');
    assert.equal(decoded.includes('JohnDoe'), false);
    const expectedSha = crypto.createHash('sha256').update(decoded).digest('hex');
    assert.equal(result.sha256Hash, expectedSha);
  });

  it('rejects photos exceeding the 10 MB uncompressed cap', async () => {
    const oversized = new Uint8Array(MAX_SURVEY_PHOTO_BYTES + 1);
    const blob = new Blob([oversized], { type: 'image/jpeg' });
    await assert.rejects(
      () => sanitizeSurveyPhoto(blob, { lng: 18.4241, lat: -33.9249 }),
      /10 MB/i
    );
  });
});
