/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ComparePage.responsiveHeader.unit.test.tsx
 * PURPOSE:
 *   Unit test verifying ComparePage renders a responsive wrapping header
 *   for Back, Export Dossier, Copy Link, and Clear All when compare items
 *   are populated, preventing horizontal clipping on 390px mobile viewports.
 *
 * HARNESS: jsdom + React createRoot + MemoryRouter + CompareProvider (node:test).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ComparePage } from '../ComparePage';
import { AuthProvider } from '@/contexts/AuthContext';
import { CompareProvider, COMPARE_STORAGE_KEY } from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/compare',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevEvent = (globalThis as Record<string, unknown>).Event;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const render = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, render });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('ComparePage responsive header layout', () => {
  it('wraps header title and action group with flex-wrap when compare items are populated', async () => {
    await withDom(async ({ dom, container, render }) => {
      dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);

      const mockFetcher = async (id: string) => ({
        id: `wcgp-${id}`,
        erfNumber: id,
        suburb: 'Sea Point',
        municipality: 'City of Cape Town',
        center: { lng: 18.385, lat: -33.918 },
        geometry: { type: 'Point' as const, coordinates: [18.385, -33.918] as [number, number] },
        zoning: 'GR4',
        zoningCategory: 'General Residential',
        marketValuation: 6_500_000,
        extentM2: 840,
        provenance: {
          sourceId: 'cct-cadastre',
          sourceName: 'City of Cape Town Open Data',
          retrievalTimestamp: '2026-12-30T10:00:00.000Z',
          verificationStatus: 'verified-source-record' as const,
        },
      });

      await render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(
              CompareProvider,
              { fetcher: mockFetcher, autoHydrate: true },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/app/compare?erfs=cct-101,cct-202'] },
                React.createElement(
                  Routes,
                  null,
                  React.createElement(Route, {
                    path: '/app/compare',
                    element: React.createElement(ComparePage),
                  }),
                ),
              ),
            ),
          ),
        ),
      );

      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      const header = container.querySelector('header');
      assert.ok(header, 'ComparePage must render a <header>');

      const headerRow = header.querySelector('.justify-between');
      assert.ok(headerRow, 'Header must render a justify-between flex row');
      assert.ok(
        headerRow.className.includes('flex-wrap'),
        'Header row must use flex-wrap so actions wrap on 390px viewports',
      );

      const exportBtn = header.querySelector('button[aria-label="Export underwriting dossier"]');
      const copyBtn = header.querySelector('button[aria-label="Copy comparison link"]');
      const clearBtn = Array.from(header.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Clear All'),
      );
      const backBtn = Array.from(header.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Back'),
      );

      assert.ok(backBtn, 'Back button must render in header');
      assert.ok(exportBtn, 'Export Dossier button must render in header');
      assert.ok(copyBtn, 'Copy Link button must render in header');
      assert.ok(clearBtn, 'Clear All button must render in header');

      const actionsGroup = exportBtn.parentElement;
      assert.ok(actionsGroup, 'Action buttons must share a parent container');
      assert.ok(
        actionsGroup.className.includes('flex-wrap'),
        'Action group must use flex-wrap so Export Dossier, Copy Link, and Clear All stay inside 390px',
      );
    });
  });
});
