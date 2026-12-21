/**
 * ============================================================
 * FILE: src/utils/__tests__/mapsDiagnostics.unit.test.ts
 * PURPOSE:
 *   Unit tests for mapsDiagnostics subscription/timer safety and effect-driven
 *   useDebouncedValue lifecycle safety, ensuring zero callbacks fire synchronously
 *   before mount or after unmount / unsubscribe.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  MapsDiagnostics,
  subscribeMapsDiagnostics,
  cancelPendingDiagnosticDispatch,
  resetMapsDiagnosticMonitorForTests,
} from '../mapsDiagnostics';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevSessionStorage = (globalThis as Record<string, unknown>).sessionStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).sessionStorage = dom.window.sessionStorage;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore() {
      resetMapsDiagnosticMonitorForTests();
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).sessionStorage = prevSessionStorage;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    },
  };
}

test('1. subscribeMapsDiagnostics does not fire synchronously and ignores events after unsubscribe', async () => {
  const env = setupDom();
  try {
    let callCount = 0;
    const unsubscribe = subscribeMapsDiagnostics(() => {
      callCount += 1;
    });

    // Must not fire synchronously on subscribe
    assert.strictEqual(callCount, 0);

    // Must fire while subscribed
    env.dom.window.dispatchEvent(
      new env.dom.window.CustomEvent('maps-diagnostic-update', { detail: { code: 'TEST' } })
    );
    assert.strictEqual(callCount, 1);

    // Unsubscribe and queue another diagnostic event; must never notify unmounted subscriber
    unsubscribe();
    MapsDiagnostics.addEvent({
      type: 'info',
      category: 'session',
      code: 'POST_UNMOUNT',
      message: 'Should not reach unsubscribed listener',
      origin: 'http://localhost',
    });
    env.dom.window.dispatchEvent(new env.dom.window.CustomEvent('maps-diagnostic-update'));
    await new Promise((r) => setTimeout(r, 200));

    assert.strictEqual(callCount, 1);
  } finally {
    env.restore();
  }
});

test('2. cancelPendingDiagnosticDispatch cancels queued dispatch before delivery', async () => {
  const env = setupDom();
  try {
    let calls = 0;
    const unsubscribe = subscribeMapsDiagnostics(() => {
      calls += 1;
    });

    MapsDiagnostics.addEvent({
      type: 'warning',
      category: 'session',
      code: 'QUEUED_EVT',
      message: 'Pending dispatch',
      origin: 'http://localhost',
    });

    cancelPendingDiagnosticDispatch();
    await new Promise((r) => setTimeout(r, 220));
    unsubscribe();

    assert.strictEqual(calls, 0);
  } finally {
    env.restore();
  }
});

test('3. useDebouncedValue schedules timers only in useEffect and cleans up on unmount with zero React console errors', async () => {
  const env = setupDom();
  const prevConsoleError = console.error;
  const reactErrors: string[] = [];
  console.error = (...args: unknown[]) => {
    const msg = args.map((a) => String(a)).join(' ');
    if (msg.includes('mounted') || msg.includes('state update')) {
      reactErrors.push(msg);
    }
    prevConsoleError(...args);
  };

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  function Probe({ payload }: { payload: { zoom: number } }) {
    const debounced = useDebouncedValue(payload, 50);
    return React.createElement('span', null, String(debounced.zoom));
  }

  try {
    // Render with changing inline objects and unmount before the 50ms timer fires
    await act(async () => {
      root.render(React.createElement(Probe, { payload: { zoom: 11 } }));
    });
    await act(async () => {
      root.render(React.createElement(Probe, { payload: { zoom: 12 } }));
    });
    await act(async () => {
      root.unmount();
    });

    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(
      reactErrors.length,
      0,
      `Unexpected React mount/unmount errors: ${reactErrors.join(' | ')}`
    );
  } finally {
    console.error = prevConsoleError;
    env.restore();
  }
});
