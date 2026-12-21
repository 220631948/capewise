/**
 * ============================================================
 * FILE: src/components/solar/__tests__/InsightsTab.unit.test.tsx
 * PURPOSE:
 *   Unit tests for InsightsTab verifying removal of internal ticket IDs
 *   (FEAT-COMM-001, P0-B), enabled Request Entitlement button for
 *   non-entitled users, routing to /pilot?intent=single_dossier&source=solar_sealed_report,
 *   and unchanged Plain Report button availability.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';

function LocationProbe() {
  const loc = useLocation();
  return React.createElement(
    'div',
    { 'data-testid': 'location-probe' },
    `${loc.pathname}${loc.search}`
  );
}

async function withInsightsDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/solar',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(
    dom.window
  );
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { InsightsTab } = await import('@/components/solar/InsightsTab');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/solar'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/app/solar',
              element: React.createElement(InsightsTab),
            }),
            React.createElement(Route, {
              path: '/pilot',
              element: React.createElement(LocationProbe),
            })
          )
        )
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('InsightsTab', () => {
  it('omits internal ticket IDs (FEAT-COMM-001, P0-B) and routes Request Entitlement to /pilot', async () => {
    await withInsightsDom(async ({ dom, container }) => {
      const initialText = container.textContent ?? '';
      assert.ok(
        !initialText.includes('FEAT-COMM-001'),
        'initial notice must not expose FEAT-COMM-001'
      );
      assert.ok(!initialText.includes('P0-B'), 'initial notice must not expose P0-B');
      assert.ok(
        initialText.includes('Sealed reports require entitlement'),
        'must show plain user-facing notice'
      );

      // Run assessment to unlock Results / Trends / Reports tabs
      const runButton = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Run Assessment')
      );
      assert.ok(runButton, 'Run Assessment button must render');

      await act(async () => {
        runButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1650));
      });

      // Switch to Reports tab
      const reportsTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
        b.textContent?.includes('Reports')
      ) as HTMLButtonElement | undefined;
      assert.ok(reportsTab, 'Reports tab trigger must render after assessment completes');

      await act(async () => {
        reportsTab.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      const reportsText = container.textContent ?? '';
      assert.ok(
        !reportsText.includes('FEAT-COMM-001'),
        'Reports tab must not expose FEAT-COMM-001'
      );
      assert.ok(!reportsText.includes('P0-B'), 'Reports tab must not expose P0-B');

      const plainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Download Plain Report')
      );
      const sealedBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Request Entitlement')
      );

      assert.ok(plainBtn && !plainBtn.disabled, 'Plain Report button must remain enabled');
      assert.ok(sealedBtn, 'Request Entitlement button must render when non-entitled');
      assert.strictEqual(
        sealedBtn.disabled,
        false,
        'Request Entitlement button must NOT be disabled when non-entitled'
      );

      await act(async () => {
        sealedBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      const probe = container.querySelector('[data-testid="location-probe"]');
      assert.strictEqual(
        probe?.textContent,
        '/pilot?intent=single_dossier&source=solar_sealed_report',
        'Request Entitlement must route to /pilot with single_dossier intent and solar_sealed_report source'
      );
    });
  });
});
