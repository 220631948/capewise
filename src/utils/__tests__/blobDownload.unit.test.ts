/**
 * ============================================================
 * FILE: src/utils/__tests__/blobDownload.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/utils/blobDownload.ts verifying hidden anchor DOM
 *   attachment, try/finally cleanup when click() throws, minimal anchor stub
 *   compatibility, and 1000ms deferred object URL revocation.
 *
 * RESPONSIBILITIES:
 *   - Verify URL.createObjectURL(blob) is used and assigned to anchor.href
 *   - Verify setAttribute('download', filename) and style.display = 'none'
 *   - Verify document.body.appendChild -> click() -> removeChild ordering
 *   - Verify anchor removal and 1000ms deferred revocation still run if click() throws
 *   - Verify URL.revokeObjectURL is deferred by 1000ms and not called synchronously
 *   - Verify compatibility with minimal anchor stubs and real Node URL.createObjectURL
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed via tsx --test and registered in package.json test:unit.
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
 *     Stubbed document, URL.createObjectURL/revokeObjectURL, and setTimeout
 *   Output:
 *     Assertions on DOM lifecycle, error cleanup, and deferred revocation timing
 *
 * CHANGE NOTES:
 *   - Uses stubbed setTimeout so tests assert the exact 1000ms delay without
 *     leaving open timers in the Node test runner.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.document, URL.createObjectURL, URL.revokeObjectURL,
 *     and globalThis.setTimeout in finally blocks to avoid cross-test pollution.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { downloadBlob, downloadPdfBytes } from '../blobDownload.ts';

interface StubAnchor {
  href: string;
  style: { display: string };
  attributes: Record<string, string>;
  setAttribute: (name: string, value: string) => void;
  click: () => void;
}

interface ScheduledTimer {
  callback: () => void;
  delay: number | undefined;
}

function withDownloadEnv(
  options: { clickShouldThrow?: boolean },
  fn: (env: {
    anchor: StubAnchor;
    events: string[];
    createdBlobs: Blob[];
    revokedUrls: string[];
    timers: ScheduledTimer[];
  }) => void,
): void {
  const originalDocument = globalThis.document;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const originalSetTimeout = globalThis.setTimeout;

  const events: string[] = [];
  const createdBlobs: Blob[] = [];
  const revokedUrls: string[] = [];
  const timers: ScheduledTimer[] = [];

  const anchor: StubAnchor = {
    href: '',
    style: { display: '' },
    attributes: {},
    setAttribute(name: string, value: string) {
      this.attributes[name] = value;
      events.push(`setAttribute:${name}=${value}`);
    },
    click() {
      events.push('click');
      if (options.clickShouldThrow) {
        throw new Error('simulated click failure');
      }
    },
  };

  URL.createObjectURL = ((obj: Blob | MediaSource) => {
    createdBlobs.push(obj as Blob);
    events.push('createObjectURL');
    return 'blob:capewise-test-1';
  }) as typeof URL.createObjectURL;

  URL.revokeObjectURL = ((url: string) => {
    revokedUrls.push(url);
    events.push(`revokeObjectURL:${url}`);
  }) as typeof URL.revokeObjectURL;

  globalThis.setTimeout = ((callback: (...args: unknown[]) => void, delay?: number) => {
    timers.push({ callback: () => callback(), delay });
    events.push(`setTimeout:${delay}`);
    return 1 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;

  globalThis.document = {
    createElement(tag: string) {
      events.push(`createElement:${tag}`);
      return anchor;
    },
    body: {
      appendChild(node: unknown) {
        assert.equal(node, anchor);
        events.push('appendChild');
        return node;
      },
      removeChild(node: unknown) {
        assert.equal(node, anchor);
        events.push('removeChild');
        return node;
      },
    },
  } as unknown as Document;

  try {
    fn({ anchor, events, createdBlobs, revokedUrls, timers });
  } finally {
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    globalThis.setTimeout = originalSetTimeout;
  }
}

test('downloadBlob attaches hidden anchor, clicks, removes it, and defers URL revocation by 1000ms', () => {
  withDownloadEnv({}, ({ anchor, events, createdBlobs, revokedUrls, timers }) => {
    const blob = new Blob(['erf,value\n1,1000000'], { type: 'text/csv;charset=utf-8;' });

    downloadBlob(blob, 'capewise_export.csv');

    assert.equal(createdBlobs.length, 1);
    assert.equal(createdBlobs[0], blob);
    assert.equal(anchor.href, 'blob:capewise-test-1');
    assert.equal(anchor.attributes.download, 'capewise_export.csv');
    assert.equal(anchor.style.display, 'none');

    assert.deepEqual(events, [
      'createObjectURL',
      'createElement:a',
      'setAttribute:download=capewise_export.csv',
      'appendChild',
      'click',
      'removeChild',
      'setTimeout:1000',
    ]);

    assert.deepEqual(revokedUrls, []);
    assert.equal(timers.length, 1);
    assert.equal(timers[0].delay, 1000);

    timers[0].callback();
    assert.deepEqual(revokedUrls, ['blob:capewise-test-1']);
  });
});

test('downloadBlob removes anchor and schedules 1000ms revocation in finally when click() throws', () => {
  withDownloadEnv({ clickShouldThrow: true }, ({ anchor, events, revokedUrls, timers }) => {
    const blob = new Blob(['{}'], { type: 'application/json' });

    assert.throws(() => {
      downloadBlob(blob, 'failed_click.json');
    }, /simulated click failure/);

    assert.equal(anchor.style.display, 'none');
    assert.equal(anchor.attributes.download, 'failed_click.json');
    assert.deepEqual(events, [
      'createObjectURL',
      'createElement:a',
      'setAttribute:download=failed_click.json',
      'appendChild',
      'click',
      'removeChild',
      'setTimeout:1000',
    ]);

    assert.deepEqual(revokedUrls, []);
    assert.equal(timers.length, 1);
    assert.equal(timers[0].delay, 1000);

    timers[0].callback();
    assert.deepEqual(revokedUrls, ['blob:capewise-test-1']);
  });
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
  const scheduled: Array<{ fn: () => void; delay: number | undefined }> = [];

  globalThis.document = {
    createElement: () => anchor,
    body: { appendChild() {}, removeChild() {} },
  } as unknown as Document;
  globalThis.setTimeout = ((fn: () => void, delay?: number) => {
    scheduled.push({ fn, delay });
    return 0 as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;

  try {
    const payload = JSON.stringify({ ok: true });
    downloadBlob(new Blob([payload], { type: 'application/json' }), 'stub-test.json');

    assert.equal(downloadAttr, 'stub-test.json');
    assert.equal(anchor.style.display, 'none');
    const resolved = resolveObjectURL(anchor.href);
    assert.ok(resolved);
    assert.equal(await resolved.text(), payload);

    // Trigger deferred revocation and confirm URL is released
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].delay, 1000);
    scheduled[0].fn();
    assert.equal(resolveObjectURL(anchor.href), undefined);
  } finally {
    globalThis.document = originalDocument;
    globalThis.setTimeout = originalSetTimeout;
    if (anchor.href) URL.revokeObjectURL(anchor.href);
  }
});

test('downloadPdfBytes wraps PDF bytes (including subarray views) and defers URL revocation by 1000ms', async () => {
  const createdBlobsCapture: Blob[] = [];

  withDownloadEnv({}, ({ anchor, events, createdBlobs, revokedUrls, timers }) => {
    const backing = new Uint8Array([0x00, 0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0xff]);
    const pdfSlice = backing.subarray(1, 9); // "%PDF-1.7"

    downloadPdfBytes(pdfSlice, 'capewise-heritage-screening-erf-1423.pdf');

    assert.equal(createdBlobs.length, 1);
    createdBlobsCapture.push(createdBlobs[0]);
    assert.equal(createdBlobs[0].type, 'application/pdf');
    assert.equal(anchor.attributes.download, 'capewise-heritage-screening-erf-1423.pdf');
    assert.equal(anchor.style.display, 'none');
    assert.deepEqual(events, [
      'createObjectURL',
      'createElement:a',
      'setAttribute:download=capewise-heritage-screening-erf-1423.pdf',
      'appendChild',
      'click',
      'removeChild',
      'setTimeout:1000',
    ]);
    assert.deepEqual(revokedUrls, [], 'URL.revokeObjectURL must not be called synchronously');
    assert.equal(timers.length, 1);
    assert.equal(timers[0].delay, 1000);

    timers[0].callback();
    assert.deepEqual(revokedUrls, ['blob:capewise-test-1']);
  });

  assert.equal(createdBlobsCapture.length, 1);
  assert.equal(await createdBlobsCapture[0].text(), '%PDF-1.7');
});
