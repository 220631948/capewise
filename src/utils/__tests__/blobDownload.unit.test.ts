/**
 * ============================================================
 * FILE: src/utils/__tests__/blobDownload.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/utils/blobDownload.ts verifying hidden anchor DOM
 *   attachment, try/finally cleanup when click() throws, and 1000ms
 *   deferred object URL revocation.
 *
 * RESPONSIBILITIES:
 *   - Verify URL.createObjectURL(blob) is used and assigned to anchor.href
 *   - Verify setAttribute('download', filename) and style.display = 'none'
 *   - Verify document.body.appendChild -> click() -> removeChild ordering
 *   - Verify anchor removal and 1000ms deferred revocation still run if click() throws
 *   - Verify URL.revokeObjectURL is deferred by 1000ms and not called synchronously
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed via tsx --test and registered in package.json test:unit.
 *
 * KEY ELEMENTS:
 *   - downloadBlob
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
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
import { downloadBlob } from '../blobDownload.ts';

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
