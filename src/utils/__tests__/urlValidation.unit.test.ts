/**
 * ============================================================
 * FILE: src/utils/__tests__/urlValidation.unit.test.ts
 * PURPOSE:
 *   Unit tests for shared parsed-URL validation helpers, Azure Blob
 *   Storage URL routing/path derivation, and annotation image
 *   sanitization.
 *
 * RESPONSIBILITIES:
 *   - Verify hostname suffix matching rejects lookalike hosts and
 *     path/query spoofing for Azure Blob Storage and Google APIs
 *   - Verify sanitizeAnnotationImageUrl enforces HTTPS and trusted
 *     storage hosts while rejecting relative, same-origin, and
 *     dangerous scheme URLs
 *   - Verify azureStorageProvider.toBlobPath and getDownloadUrl route
 *     only genuine *.blob.core.windows.net URLs through Azure SAS
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite auto-discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - isAzureBlobStorageUrl tests
 *   - isGoogleApisUrl tests
 *   - sanitizeAnnotationImageUrl tests
 *   - toBlobPath and azureStorageProvider.getDownloadUrl tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/utils/urlValidation
 *   - @/lib/storage/azureStorageProvider
 *
 * DATA FLOW:
 *   Input:  Valid and adversarial URL strings
 *   Output: Strict boolean/string/null and storage routing assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added to verify fixes for CodeQL alerts #107, #117,
 *     #118, and #670.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (mock globalThis.fetch).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isAzureBlobStorageUrl,
  isGoogleApisUrl,
  sanitizeAnnotationImageUrl,
} from '@/utils/urlValidation';
import {
  azureStorageProvider,
  toBlobPath,
} from '@/lib/storage/azureStorageProvider';

test('isAzureBlobStorageUrl accepts genuine *.blob.core.windows.net HTTP(S) URLs', () => {
  assert.strictEqual(
    isAzureBlobStorageUrl('https://capewisestorage.blob.core.windows.net/app-uploads/users/u1/img.png'),
    true,
  );
  assert.strictEqual(
    isAzureBlobStorageUrl('https://CAPEWISE.BLOB.CORE.WINDOWS.NET/app-uploads/users/u1/img.png?sv=2023-11-03&sig=abc'),
    true,
  );
  assert.strictEqual(
    isAzureBlobStorageUrl('http://devstore.blob.core.windows.net/app-uploads/users/u1/img.png'),
    true,
  );
});

test('isAzureBlobStorageUrl rejects lookalike hosts, query/path spoofing, relative paths, and non-HTTP(S) schemes', () => {
  const rejected = [
    '',
    '   ',
    'users/u1/annotations/photo.png',
    '/app-uploads/users/u1/photo.png',
    'https://blob.core.windows.net/app-uploads/users/u1/img.png',
    'https://.blob.core.windows.net/app-uploads/users/u1/img.png',
    'https://a..blob.core.windows.net/app-uploads/users/u1/img.png',
    'https://evilblob.core.windows.net/app-uploads/users/u1/img.png',
    'https://evil.example/capewise.blob.core.windows.net/users/u1/img.png',
    'https://evil.example/?next=https://capewise.blob.core.windows.net/users/u1/img.png',
    'https://firebasestorage.googleapis.com/v0/b/capewise/o/users%2Fu1%2Fimg.png?alt=media',
    'javascript:alert("blob.core.windows.net")',
    'data:text/plain,capewise.blob.core.windows.net',
    'not a valid url',
  ];

  for (const candidate of rejected) {
    assert.strictEqual(
      isAzureBlobStorageUrl(candidate),
      false,
      `expected isAzureBlobStorageUrl(${JSON.stringify(candidate)}) to be false`,
    );
  }
});

test('isGoogleApisUrl accepts googleapis.com and subdomains', () => {
  assert.strictEqual(isGoogleApisUrl('https://googleapis.com/maps'), true);
  assert.strictEqual(isGoogleApisUrl('https://maps.googleapis.com/maps/api/js?key=abc'), true);
  assert.strictEqual(isGoogleApisUrl('https://tile.googleapis.com/v1/2d-tiles/12/2000/1300'), true);
  assert.strictEqual(isGoogleApisUrl('https://MAPS.GOOGLEAPIS.COM/maps/api/js', 'http://localhost'), true);
});

test('isGoogleApisUrl rejects lookalike hosts, query/path spoofing, relative paths, and non-HTTP(S) schemes', () => {
  const rejected = [
    '',
    '   ',
    'https://evilgoogleapis.com/maps/api/js',
    'https://maps.googleapis.com.evil.example/js',
    'https://evil.example/maps.googleapis.com/api/js',
    'https://evil.example/?target=https://maps.googleapis.com/api/js',
    '/api/proxy?target=maps.googleapis.com',
    '/googleapis.com/maps',
    'javascript:void("googleapis.com")',
    'ftp://maps.googleapis.com/file',
    'http://[::1',
  ];

  for (const candidate of rejected) {
    assert.strictEqual(
      isGoogleApisUrl(candidate, 'https://capewise.web.app'),
      false,
      `expected isGoogleApisUrl(${JSON.stringify(candidate)}) to be false`,
    );
  }
});

test('sanitizeAnnotationImageUrl accepts trusted HTTPS storage hosts and returns canonical URLs', () => {
  const firebaseUrl =
    'https://firebasestorage.googleapis.com/v0/b/capewise-app.appspot.com/o/users%2Fu1%2Fannotations%2Fphoto.png?alt=media&token=abc';
  assert.strictEqual(sanitizeAnnotationImageUrl(`  ${firebaseUrl}  `), firebaseUrl);

  const gcsUrl = 'https://storage.googleapis.com/capewise-bucket/users/u1/photo.jpg';
  assert.strictEqual(sanitizeAnnotationImageUrl(gcsUrl), gcsUrl);

  const azureUrl = 'https://capewisestorage.blob.core.windows.net/app-uploads/users/u1/annotations/photo.png?sv=2023-11-03';
  assert.strictEqual(sanitizeAnnotationImageUrl(azureUrl), azureUrl);
});

test('sanitizeAnnotationImageUrl rejects non-HTTPS, relative, same-origin, lookalike, spoofed, and third-party URLs', () => {
  const rejected: Array<string | null | undefined> = [
    null,
    undefined,
    '',
    '   ',
    '/images/local.png',
    './relative.png',
    '//firebasestorage.googleapis.com/v0/b/capewise/o/photo.png',
    'http://firebasestorage.googleapis.com/v0/b/capewise/o/photo.png',
    'http://storage.googleapis.com/capewise/photo.png',
    'http://capewise.blob.core.windows.net/app-uploads/users/u1/photo.png',
    'javascript:alert(1)',
    'data:image/svg+xml,<svg onload=alert(1)>',
    'blob:https://capewise.web.app/1234',
    'https://capewise.web.app/api/health',
    'https://evil.example/tracker.png',
    'https://evil.example/?url=https://firebasestorage.googleapis.com/o/photo.png',
    'https://evil.example/capewise.blob.core.windows.net/app-uploads/photo.png',
    'https://evilblob.core.windows.net/app-uploads/users/u1/photo.png',
    'https://blob.core.windows.net/app-uploads/users/u1/photo.png',
    'https://firebasestorage.googleapis.com.evil.example/photo.png',
    'https://maps.googleapis.com/maps/api/staticmap',
    'https://user:pass@storage.googleapis.com/capewise/photo.png',
    'not-a-url',
  ];

  for (const candidate of rejected) {
    assert.strictEqual(
      sanitizeAnnotationImageUrl(candidate),
      null,
      `expected sanitizeAnnotationImageUrl(${JSON.stringify(candidate)}) to return null`,
    );
  }
});

test('toBlobPath extracts blob paths from parsed.pathname and ignores query strings', () => {
  assert.strictEqual(
    toBlobPath('https://capewise.blob.core.windows.net/app-uploads/users/u1/annotations/site%20photo.png?sv=2023&sig=xyz', 'app-uploads'),
    'users/u1/annotations/site photo.png',
  );
  assert.strictEqual(
    toBlobPath('https://capewise.blob.core.windows.net/custom-container/users/u1/doc.pdf?sig=123', 'app-uploads'),
    'users/u1/doc.pdf',
  );
  assert.strictEqual(
    toBlobPath('users/u1/annotations/raw.png?ignored=1', 'app-uploads'),
    'users/u1/annotations/raw.png',
  );
  // Query-string spoofing of /users/ must not match pathname
  assert.throws(
    () => toBlobPath('https://capewise.blob.core.windows.net/other/file.png?next=/users/u1/evil.png', 'app-uploads'),
    /Cannot derive Azure blob path/,
  );
});

test('azureStorageProvider.getDownloadUrl routes only genuine Azure Blob URLs to SAS and passes through non-Azure URLs', async () => {
  const originalFetch = globalThis.fetch;
  const sasCalls: Array<{ url: string; body: unknown }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    sasCalls.push({ url, body });
    return new Response(
      JSON.stringify({
        blobUrl: 'https://capewise.blob.core.windows.net/app-uploads/users/u1/a.png?sig=signed',
        blobPath: 'users/u1/a.png',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  const tokenOpts = { getIdToken: async () => 'fake-id-token' };

  try {
    // 1. Legacy Firebase Storage URL passes through without calling SAS
    const legacyFirebase = 'https://firebasestorage.googleapis.com/v0/b/capewise/o/users%2Fu1%2Fa.png?alt=media';
    const resolvedFirebase = await azureStorageProvider.getDownloadUrl(legacyFirebase, tokenOpts);
    assert.strictEqual(resolvedFirebase, legacyFirebase);
    assert.strictEqual(sasCalls.length, 0);

    // 2. Query/path spoofed URL containing blob.core.windows.net must NOT trigger Azure SAS
    const spoofed = 'https://evil.example/app-uploads/users/u1/a.png?host=capewise.blob.core.windows.net';
    const resolvedSpoofed = await azureStorageProvider.getDownloadUrl(spoofed, tokenOpts);
    assert.strictEqual(resolvedSpoofed, spoofed);
    assert.strictEqual(sasCalls.length, 0);

    // 3. Lookalike host evilblob.core.windows.net must NOT trigger Azure SAS
    const lookalike = 'https://evilblob.core.windows.net/app-uploads/users/u1/a.png';
    const resolvedLookalike = await azureStorageProvider.getDownloadUrl(lookalike, tokenOpts);
    assert.strictEqual(resolvedLookalike, lookalike);
    assert.strictEqual(sasCalls.length, 0);

    // 4. Genuine Azure Blob Storage URL mints a read SAS with derived blobPath
    const azureUrl = 'https://capewise.blob.core.windows.net/app-uploads/users/u1/a.png';
    const resolvedAzure = await azureStorageProvider.getDownloadUrl(azureUrl, tokenOpts);
    assert.strictEqual(
      resolvedAzure,
      'https://capewise.blob.core.windows.net/app-uploads/users/u1/a.png?sig=signed',
    );
    assert.strictEqual(sasCalls.length, 1);
    assert.deepStrictEqual(sasCalls[0].body, {
      blobPath: 'users/u1/a.png',
      operation: 'read',
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
