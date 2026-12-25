/**
 * ============================================================
 * FILE: src/utils/__tests__/blobDownload.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared Blob download utility
 *   (src/utils/blobDownload.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify immediate object URL revocation by default and for non-positive delays
 *   - Verify deferred object URL revocation when revokeDelayMs > 0
 *   - Verify try/finally DOM removal and URL cleanup when anchor.click() throws
 *   - Verify compatibility with minimal anchor stubs used in regression tests
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite run via tsx --test and registered in package.json test:unit.
 *
 * KEY ELEMENTS:
 *   - downloadBlob
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:buffer
 *   - ../blobDownload.ts
 *
 * DATA FLOW:
 *   Input:
 *     Stubbed document, URL, and setTimeout globals with sample Blob payloads
 *   Output:
 *     Node test runner assertions verifying DOM and object URL lifecycle
 *
 * CHANGE NOTES:
 *   - Uses global URL without defining window to verify Node test compatibility.
 *
 * AI AGENT NOTES:
 *   - Always restore stubbed globals in finally blocks to avoid cross-test leaks.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { downloadBlob } from '../blobDownload.ts';

test('downloadBlob revokes object URL immediately by default and cleans up anchor', () => {
  const events: string[] = [];
  const attributes = new Map<string, string>();
  const anchor = {
    href: '',
    style: { display: '' },
    setAttribute(name: string, value: string) {
      attributes.set(name, value);
      events.push(`setAttribute:${name}=${value}`);
    },
    click() {
      events.push('click');
    },
  };

  const originalDocument = globalThis.document;
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;

  const createdBlobs: Blob[] = [];
  const revokedUrls: string[] = [];

  globalThis.document = {
    createElement(tag: string) {
      events.push(`createElement:${tag}`);
      return anchor;
    },
    body: {
      appendChild(node: unknown) {
        assert.equal(node, anchor);
        events.push('appendChild');
      },
      removeChild(node: unknown) {
        assert.equal(node, anchor);
        events.push('removeChild');
      },
    },
  } as unknown as Document;

  URL.createObjectURL = (blob: Blob) => {
    createdBlobs.push(blob);
    events.push('createObjectURL');
    return 'blob:test-immediate-1';
  };
  URL.revokeObjectURL = (url: string) => {
    revokedUrls.push(url);
    events.push(`revokeObjectURL:${url}`);
  };

  try {
    const blob = new Blob(['hello'], { type: 'text/plain' });
    downloadBlob(blob, 'sample.txt');

    assert.equal(createdBlobs.length, 1);
    assert.equal(createdBlobs[0], blob);
    assert.equal(anchor.href, 'blob:test-immediate-1');
    assert.equal(attributes.get('download'), 'sample.txt');
    assert.equal(anchor.style.display, 'none');
    assert.deepEqual(revokedUrls, ['blob:test-immediate-1']);
    assert.deepEqual(events, [
      'createObjectURL',
      'createElement:a',
      'setAttribute:download=sample.txt',
      'appendChild',
      'click',
      'removeChild',
      'revokeObjectURL:blob:test-immediate-1',
    ]);
  } finally {
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});

test('downloadBlob defers URL.revokeObjectURL when revokeDelayMs is positive', () => {
  const anchor = {
    href: '',
    style: { display: '' },
    setAttribute() {},
    click() {},
  };

  const originalDocument = globalThis.document;
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const originalSetTimeout = globalThis.setTimeout;

  const revokedUrls: string[] = [];
  const scheduled: Array<{ fn: () => void; delay: number }> = [];

  globalThis.document = {
    createElement: () => anchor,
    body: { appendChild() {}, removeChild() {} },
  } as unknown as Document;

  URL.createObjectURL = () => 'blob:test-deferred-1';
  URL.revokeObjectURL = (url: string) => {
    revokedUrls.push(url);
  };
  globalThis.setTimeout = ((fn: () => void, delay?: number) => {
    scheduled.push({ fn, delay: delay ?? 0 });
    return 0 as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;

  try {
    downloadBlob(new Blob(['data']), 'report.json', { revokeDelayMs: 1000 });

    assert.deepEqual(revokedUrls, []);
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].delay, 1000);

    scheduled[0].fn();
    assert.deepEqual(revokedUrls, ['blob:test-deferred-1']);
  } finally {
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    globalThis.setTimeout = originalSetTimeout;
  }
});

test('downloadBlob removes anchor and revokes object URL in finally when click() throws', () => {
  const events: string[] = [];
  const anchor = {
    href: '',
    style: { display: '' },
    setAttribute() {},
    click() {
      events.push('click-throw');
      throw new Error('simulated click failure');
    },
  };

  const originalDocument = globalThis.document;
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;

  globalThis.document = {
    createElement: () => anchor,
    body: {
      appendChild() {
        events.push('appendChild');
      },
      removeChild() {
        events.push('removeChild');
      },
    },
  } as unknown as Document;

  URL.createObjectURL = () => 'blob:test-error-1';
  URL.revokeObjectURL = (url: string) => {
    events.push(`revoke:${url}`);
  };

  try {
    assert.throws(
      () => downloadBlob(new Blob(['x']), 'broken.csv'),
      /simulated click failure/,
    );
    assert.deepEqual(events, [
      'appendChild',
      'click-throw',
      'removeChild',
      'revoke:blob:test-error-1',
    ]);
  } finally {
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});

test('downloadBlob works with minimal anchor stub and real Node URL.createObjectURL', async () => {
  // Mirrors the minimal stub in src/services/planning/capewise-quality.regression.test.ts
  let downloadAttr = '';
  const anchor = {
    href: '',
    style: { display: '' },
    setAttribute(name: string, value: string) {
      if (name === 'download') downloadAttr = value;
    },
    click() {},
  };

  const originalDocument = globalThis.document;
  const originalSetTimeout = globalThis.setTimeout;
  const scheduled: Array<() => void> = [];

  globalThis.document = {
    createElement: () => anchor,
    body: { appendChild() {}, removeChild() {} },
  } as unknown as Document;
  globalThis.setTimeout = ((fn: () => void) => {
    scheduled.push(fn);
    return 0 as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;

  try {
    const payload = JSON.stringify({ ok: true });
    downloadBlob(new Blob([payload], { type: 'application/json' }), 'stub-test.json', {
      revokeDelayMs: 1000,
    });

    assert.equal(downloadAttr, 'stub-test.json');
    assert.equal(anchor.style.display, 'none');
    const resolved = resolveObjectURL(anchor.href);
    assert.ok(resolved);
    assert.equal(await resolved.text(), payload);

    // Trigger deferred revocation and confirm URL is released
    assert.equal(scheduled.length, 1);
    scheduled[0]();
    assert.equal(resolveObjectURL(anchor.href), undefined);
  } finally {
    globalThis.document = originalDocument;
    globalThis.setTimeout = originalSetTimeout;
    if (anchor.href) URL.revokeObjectURL(anchor.href);
  }
});
