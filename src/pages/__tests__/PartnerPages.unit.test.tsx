/**
 * ============================================================
 * FILE: src/pages/__tests__/PartnerPages.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying that /partners, /partners/estate-agencies,
 *   /partners/conveyancers, and /partners/town-planners render unique
 *   useRouteMeta titles and descriptions, display canonical Team (R660)
 *   and Enterprise (R1,990) pricing from listPublicPlans(), and include
 *   getPopiaWarrantyNotice().
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { PartnersHubPage } from '@/pages/PartnersHubPage';
import { PartnerVerticalPage } from '@/pages/PartnerVerticalPage';
import { getPopiaWarrantyNotice } from '@/components/commercial/DossierTierComparisonTable';

async function renderPartnerRoute(
  path: string
): Promise<{ title: string; description: string; text: string }> {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="app"></div></body></html>', {
    url: `http://localhost${path}`,
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [path] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/partners',
              element: React.createElement(PartnersHubPage),
            }),
            React.createElement(Route, {
              path: '/partners/estate-agencies',
              element: React.createElement(PartnerVerticalPage, { vertical: 'estate-agencies' }),
            }),
            React.createElement(Route, {
              path: '/partners/conveyancers',
              element: React.createElement(PartnerVerticalPage, { vertical: 'conveyancers' }),
            }),
            React.createElement(Route, {
              path: '/partners/town-planners',
              element: React.createElement(PartnerVerticalPage, { vertical: 'town-planners' }),
            })
          )
        )
      );
    });

    const metaDesc =
      dom.window.document
        .querySelector('meta[name="description"]')
        ?.getAttribute('content') ?? '';
    return {
      title: dom.window.document.title,
      description: metaDesc,
      text: container.textContent ?? '',
    };
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Partner routes', () => {
  it('renders unique titles, descriptions, canonical ZAR pricing, and POPIA notice across all four routes', async () => {
    const routes = [
      { path: '/partners', expectedSnippet: 'Estate Agencies' },
      { path: '/partners/estate-agencies', expectedSnippet: 'PPRA Section 67' },
      { path: '/partners/conveyancers', expectedSnippet: 'SHA-256' },
      { path: '/partners/town-planners', expectedSnippet: 'ArcGIS REST' },
    ] as const;

    const seenTitles = new Set<string>();
    const seenDescriptions = new Set<string>();
    const popiaNotice = getPopiaWarrantyNotice();

    for (const route of routes) {
      const rendered = await renderPartnerRoute(route.path);
      assert.ok(rendered.title.length > 10, `${route.path} must set a non-empty document.title`);
      assert.ok(
        rendered.description.length > 20,
        `${route.path} must set a non-empty meta description`
      );
      assert.ok(!seenTitles.has(rendered.title), `Duplicate title on ${route.path}`);
      assert.ok(
        !seenDescriptions.has(rendered.description),
        `Duplicate description on ${route.path}`
      );
      seenTitles.add(rendered.title);
      seenDescriptions.add(rendered.description);

      assert.ok(
        rendered.text.includes(route.expectedSnippet),
        `${route.path} must render vertical-specific copy "${route.expectedSnippet}"`
      );
      assert.ok(rendered.text.includes('R660'), `${route.path} must display Team R660 pricing`);
      assert.ok(
        rendered.text.includes('R1,990'),
        `${route.path} must display Enterprise R1,990 pricing`
      );
      assert.ok(
        rendered.text.includes(popiaNotice),
        `${route.path} must render WD-STAT-01 POPIA warranty notice`
      );
    }
  });
});
