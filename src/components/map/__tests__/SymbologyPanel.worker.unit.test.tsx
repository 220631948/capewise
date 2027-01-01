/**
 * ============================================================
 * FILE: src/components/map/__tests__/SymbologyPanel.worker.unit.test.tsx
 * PURPOSE:
 *   Component tests for `SymbologyPanel` verifying that visual-only edits
 *   update immediately without dispatching to the classification Web Worker,
 *   while classification edits (`classCount`) debounce worker requests,
 *   preserve concurrent visual edits, commit the latest breaks, and
 *   terminate the worker on unmount.
 *
 * RESPONSIBILITIES:
 *   - Assert `fillOpacity`, `outlineWidth`, `outlineColour`, and `reverseColours`
 *     post zero messages to the classification worker
 *   - Assert rapid `classCount` slider drags debounce to a single worker request
 *   - Assert visual edits made while classification is in flight are not
 *     overwritten when the worker commits `breaks`
 *   - Assert the worker terminates cleanly when `SymbologyPanel` unmounts
 *
 * HARNESS: jsdom + React 19 createRoot + act + mocked global Worker.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Web Worker classification offload verification.
 *   - 2026-12-31: Switched debounce verification from real-clock sleep() to
 *     node:test mock timers (setTimeout) so rapid classCount drag assertions
 *     cannot flake when parallel CI workers preempt the event loop for >120ms.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { LayerSymbologyConfig } from '../SymbologyPanel';
import { ClassificationMethod } from '@/services/classificationService';
import {
  handleClassificationWorkerMessage,
  type ClassificationWorkerRequest,
  type ClassificationWorkerResponse,
} from '@/workers/classificationWorker';

class TrackingWorker {
  public static instances: TrackingWorker[] = [];
  public posted: ClassificationWorkerRequest[] = [];
  public terminated = false;
  public onmessage: ((event: MessageEvent<ClassificationWorkerResponse>) => void) | null = null;
  public onerror: ((event: Event | ErrorEvent) => void) | null = null;

  constructor(_url: string | URL, _options?: WorkerOptions) {
    TrackingWorker.instances.push(this);
  }

  postMessage(message: ClassificationWorkerRequest): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  flushLatest(): void {
    const req = this.posted[this.posted.length - 1];
    if (!req) return;
    handleClassificationWorkerMessage(req, (resp) => {
      this.onmessage?.({ data: resp } as MessageEvent<ClassificationWorkerResponse>);
    });
  }
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const proto = Object.getOwnPropertyDescriptor(input.ownerDocument.defaultView!.HTMLInputElement.prototype, 'value');
  proto?.set?.call(input, value);
  input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input', { bubbles: true }));
  input.dispatchEvent(new input.ownerDocument.defaultView!.Event('change', { bubbles: true }));
}

async function withDom(fn: (dom: JSDOM, mount: (el: React.ReactElement) => Promise<void>, unmount: () => Promise<void>) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    Node: g.Node,
    Element: g.Element,
    DocumentFragment: g.DocumentFragment,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
    MutationObserver: g.MutationObserver,
    Worker: g.Worker,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.MutationObserver = dom.window.MutationObserver;
  g.Worker = TrackingWorker;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  TrackingWorker.instances = [];

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const mount = async (el: React.ReactElement) => {
    await act(async () => {
      root.render(el);
    });
  };
  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
  };

  try {
    await fn(dom, mount, unmount);
  } finally {
    await unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLFormElement = prev.HTMLFormElement;
    g.Node = prev.Node;
    g.Element = prev.Element;
    g.DocumentFragment = prev.DocumentFragment;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
    g.MutationObserver = prev.MutationObserver;
    g.Worker = prev.Worker;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    dom.window.close();
  }
}

describe('SymbologyPanel Web Worker integration', () => {
  const sampleValues = Array.from({ length: 500 }, (_, i) => (i + 1) * 10);
  const fields = [{ name: 'extent', type: 'number', alias: 'Extent (m²)' }];
  const initialConfig: LayerSymbologyConfig = {
    rendererType: 'graduated_colours',
    valueField: 'extent',
    graduatedColoursConfig: {
      field: 'extent',
      method: ClassificationMethod.NATURAL_BREAKS,
      classCount: 5,
      colourScheme: 'CapeWiseBlues',
      reverseColours: false,
      fillOpacity: 0.4,
      outlineOpacity: 1,
      outlineWidth: 1,
      outlineColour: '#ffffff',
      unitLabel: 'm²',
    },
  };

  it('posts zero worker messages for visual-only controls and debounces classCount drags', async (t) => {
    const emittedConfigs: LayerSymbologyConfig[] = [];

    await withDom(async (dom, mount, unmount) => {
      const { SymbologyPanel } = await import('../SymbologyPanel');
      await mount(
        React.createElement(SymbologyPanel, {
          layerId: 'erf_boundaries',
          fields,
          config: initialConfig,
          sampleValues,
          onConfigChange: (cfg) => emittedConfigs.push(cfg),
        })
      );

      t.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        const rangeInputs = Array.from(
          dom.window.document.querySelectorAll('input[type="range"]')
        ) as HTMLInputElement[];
        // In Graduated Colours tab: [0] = classCount (2..10), [1] = fillOpacity (0..1), [2] = outlineWidth (0..3)
        assert.equal(rangeInputs.length, 3, 'expected 3 range sliders in Graduated Colours tab');
        const [classCountSlider, fillOpacitySlider, outlineWidthSlider] = rangeInputs;

        const reverseCheckbox = dom.window.document.querySelector<HTMLElement>('[role="checkbox"]');
        const outlineColorInput = dom.window.document.querySelector<HTMLInputElement>('input[type="color"]');
        assert.ok(reverseCheckbox, 'expected reverseColours checkbox');
        assert.ok(outlineColorInput, 'expected outlineColour input');

        // 1. Drag visual-only controls: fillOpacity, outlineWidth, outlineColour, reverseColours
        await act(async () => {
          setNativeInputValue(fillOpacitySlider, '0.75');
          setNativeInputValue(outlineWidthSlider, '2');
          setNativeInputValue(outlineColorInput, '#112233');
          reverseCheckbox.click();
        });

        await act(async () => {
          t.mock.timers.tick(160);
        });

        assert.equal(
          TrackingWorker.instances.length,
          0,
          'visual-only controls must not spawn or message the classification worker'
        );
        const afterVisual = emittedConfigs[emittedConfigs.length - 1];
        assert.equal(afterVisual.graduatedColoursConfig?.fillOpacity, 0.75);
        assert.equal(afterVisual.graduatedColoursConfig?.outlineWidth, 2);
        assert.equal(afterVisual.graduatedColoursConfig?.outlineColour, '#112233');
        assert.equal(afterVisual.graduatedColoursConfig?.reverseColours, true);

        // 2. Rapidly drag classCount slider: 6 -> 7 -> 8
        await act(async () => {
          setNativeInputValue(classCountSlider, '6');
          setNativeInputValue(classCountSlider, '7');
          setNativeInputValue(classCountSlider, '8');
        });

        // Immediately after drag, worker has not been dispatched yet (debounced)
        assert.equal(
          TrackingWorker.instances.reduce((sum, w) => sum + w.posted.length, 0),
          0,
          'rapid classCount drags should be debounced'
        );

        // Advance virtual clock across the debounce window (120ms)
        await act(async () => {
          t.mock.timers.tick(160);
        });

        assert.equal(TrackingWorker.instances.length, 1, 'should spawn one classification worker');
        const worker = TrackingWorker.instances[0];
        assert.equal(worker.posted.length, 1, 'debounced drag must dispatch exactly one worker message');
        assert.equal(worker.posted[0].classCount, 8);
        assert.equal(worker.posted[0].method, ClassificationMethod.NATURAL_BREAKS);

        // 3. While worker is in flight, drag fillOpacity again (must not be overwritten on commit)
        await act(async () => {
          setNativeInputValue(fillOpacitySlider, '0.9');
        });

        // 4. Worker finishes and posts back breaks for classCount=8
        await act(async () => {
          worker.flushLatest();
        });

        const finalConfig = emittedConfigs[emittedConfigs.length - 1];
        assert.equal(finalConfig.graduatedColoursConfig?.classCount, 8);
        assert.equal(
          finalConfig.graduatedColoursConfig?.fillOpacity,
          0.9,
          'visual edit made while worker was in flight must be preserved'
        );
        assert.equal(
          finalConfig.graduatedColoursConfig?.breaks?.length,
          8,
          'latest breaks must be persisted to config'
        );
        assert.ok(
          finalConfig.graduatedColoursConfig!.breaks!.every((b) => Number.isFinite(b)),
          'persisted breaks must be finite'
        );

        // 5. Unmount must terminate the worker cleanly
        assert.equal(worker.terminated, false);
        await unmount();
        assert.equal(worker.terminated, true, 'SymbologyPanel unmount must terminate worker');
      } finally {
        t.mock.timers.reset();
      }
    });
  });
});
