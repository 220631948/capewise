/**
 * ============================================================
 * FILE: src/components/map/selection/__tests__/SelectionWorkbench.cancellation.unit.test.tsx
 * PURPOSE:
 *   Verifies SelectionWorkbench's async location-query lifecycle:
 *   - Discards superseded / out-of-order worker responses by request ID so
 *     older responses never overwrite `outcome` or trigger `onApply`
 *   - Reuses a verified Preview outcome on Apply without re-querying the worker
 *   - Sends the feature snapshot once per refresh (not per Preview/Apply click)
 *   - Terminates the worker cleanly on unmount
 *
 * RUN:
 *   npx tsx --test src/components/map/selection/__tests__/SelectionWorkbench.cancellation.unit.test.tsx
 * ============================================================
 */

import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  LocationQueryClient,
  LocationQueryWorkerRequest,
  LocationQueryWorkerResult,
} from '@/services/locationQueryWorkerClient';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const g = globalThis as unknown as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    KeyboardEvent: g.KeyboardEvent,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    HTMLSelectElement: g.HTMLSelectElement,
    HTMLInputElement: g.HTMLInputElement,
    SVGElement: g.SVGElement,
    DocumentFragment: g.DocumentFragment,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.SVGElement = dom.window.SVGElement;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

function makePoint(id: string, lng: number, lat: number): GeoJSON.Feature {
  return {
    type: 'Feature',
    id,
    properties: { ERF_NO: id, SUBURB: 'Sea Point' },
    geometry: { type: 'Point', coordinates: [lng, lat] },
  };
}

interface DeferredRequest {
  params: LocationQueryWorkerRequest;
  resolve: (result: LocationQueryWorkerResult) => void;
}

function createControlledClient() {
  let snapshotCount = 0;
  let terminateCount = 0;
  const requests: DeferredRequest[] = [];

  const client: LocationQueryClient = {
    setSnapshot: () => {
      snapshotCount += 1;
      return snapshotCount;
    },
    query: (params) =>
      new Promise<LocationQueryWorkerResult>((resolve) => {
        requests.push({ params, resolve });
      }),
    terminate: () => {
      terminateCount += 1;
    },
  };

  return {
    client,
    requests,
    getSnapshotCount: () => snapshotCount,
    getTerminateCount: () => terminateCount,
  };
}

function clickButtonByText(container: HTMLElement, text: string): void {
  const buttons = Array.from(container.querySelectorAll('button'));
  const target = buttons.find((btn) => btn.textContent?.trim().includes(text));
  assert.ok(target, `Expected button containing "${text}"`);
  target.click();
}

function switchToLocationTab(container: HTMLElement): void {
  const triggers = Array.from(container.querySelectorAll('[role="tab"]')) as HTMLElement[];
  const locationTab = triggers.find((el) => el.textContent?.includes('By location'));
  assert.ok(locationTab, 'Expected "By location" tab trigger');
  // Radix Tabs responds to mouseDown / click / pointerDown
  locationTab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
  locationTab.click();
}

describe('SelectionWorkbench async worker lifecycle & cancellation', () => {
  it('discards an older worker response arriving after a newer request without overwriting outcome or calling onApply', async () => {
    const env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { SelectionWorkbench } = await import('../SelectionWorkbench');
    const controlled = createControlledClient();
    const appliedCalls: Array<{ action: string; ids: string[] }> = [];

    const source = makePoint('SRC-1', 18.42, -33.92);
    const featA = makePoint('ERF-A', 18.421, -33.921);
    const featB = makePoint('ERF-B', 18.422, -33.922);
    const featC = makePoint('ERF-C', 18.423, -33.923);
    const allFeatures = [source, featA, featB, featC];

    const root = createRoot(env.container);
    try {
      await act(async () => {
        root.render(
          <SelectionWorkbench
            getFeatures={() => allFeatures}
            sourceFeatures={[source]}
            selectedCount={1}
            onApply={(action, features) => {
              appliedCalls.push({
                action,
                ids: features.map((f) => String((f.properties as Record<string, unknown>).ERF_NO)),
              });
            }}
            onClear={() => {}}
            onClose={() => {}}
            createLocationClient={() => controlled.client}
          />
        );
      });

      assert.equal(controlled.getSnapshotCount(), 1, 'snapshot should be synced once on open');

      // Switch to Location tab
      await act(async () => {
        switchToLocationTab(env.container);
      });

      // Dispatch Request #1 via Apply (slow worker response)
      await act(async () => {
        clickButtonByText(env.container, 'Apply');
      });
      assert.equal(controlled.requests.length, 1);
      assert.match(env.container.textContent ?? '', /Running location query/);

      // Before Request #1 resolves, user changes relation -> supersedes Request #1
      const relationSelect = env.container.querySelector('#location-relation') as HTMLSelectElement;
      assert.ok(relationSelect, 'Expected #location-relation select');
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          env.dom.window.HTMLSelectElement.prototype,
          'value'
        )?.set;
        setter?.call(relationSelect, 'within');
        relationSelect.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      });

      // Dispatch Request #2 via Preview
      await act(async () => {
        clickButtonByText(env.container, 'Preview');
      });
      assert.equal(controlled.requests.length, 2);
      assert.equal(controlled.requests[1].params.relation, 'within');

      // Resolve Request #2 FIRST with [featB]
      await act(async () => {
        controlled.requests[1].resolve({
          features: [featB],
          totalCount: allFeatures.length,
          relation: 'within',
          error: null,
        });
      });

      assert.match(env.container.textContent ?? '', /1 of 4 features match/);
      assert.equal(appliedCalls.length, 0, 'Preview must not trigger onApply');

      // Now stale Request #1 (which was an Apply!) resolves LATE with [featA, featC]
      await act(async () => {
        controlled.requests[0].resolve({
          features: [featA, featC],
          totalCount: allFeatures.length,
          relation: 'intersects',
          error: null,
        });
      });

      // Stale Request #1 MUST NOT overwrite outcome or trigger onApply!
      assert.match(
        env.container.textContent ?? '',
        /1 of 4 features match/,
        'stale response must not overwrite latest outcome'
      );
      assert.equal(
        appliedCalls.length,
        0,
        'stale Apply response must not trigger onApply after being superseded'
      );

      // Clicking Apply now with unchanged parameters reuses the verified Preview without a 3rd worker call
      await act(async () => {
        clickButtonByText(env.container, 'Apply');
      });
      assert.equal(
        controlled.requests.length,
        2,
        'Apply should reuse verified cached Preview without re-querying worker'
      );
      assert.deepEqual(appliedCalls, [{ action: 'new', ids: ['ERF-B'] }]);
      assert.equal(controlled.getSnapshotCount(), 1, 'snapshot must not be resent on Preview/Apply');

      // Unmount terminates the worker cleanly
      await act(async () => {
        root.unmount();
      });
      assert.equal(controlled.getTerminateCount(), 1, 'unmount must terminate worker once');
    } finally {
      env.cleanup();
    }
  });
});
