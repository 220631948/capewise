/**
 * ============================================================================
 * FILE: src/components/suburb/__tests__/SuburbTable.unit.test.tsx
 * PURPOSE:
 *   Smoke tests for SuburbTable component using React's server renderer.
 *   Verifies the component renders without crashing and displays suburb data.
 *
 * RESPONSIBILITIES:
 *   - Test SuburbTable renders without crashing
 *   - Test suburb rows display correct data
 *
 * DEPENDENCIES:
 *   - react
 *   - react-dom/server
 *   - @/components/suburb/SuburbTable
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added interactive jsdom tests for search focus retention across
 *     loading/fetching/empty/error transitions, server-driven off-page query
 *     rendering, in-place retry via onRetry, and per-row Compare toggle behavior
 *     at MAX_COMPARE_ITEMS.
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 * ============================================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { SuburbTable } from '../SuburbTable';
import { CompareProvider, MAX_COMPARE_ITEMS, useCompareState } from '@/contexts/CompareContext';

const mockSuburbs = [
  {
    suburb: 'Camps Bay',
    medianValueZar: 15000000,
    zarPerSqm: 30000,
    propertyCount: 50,
    valueChangePct: 12.5,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
  {
    suburb: 'Green Point',
    medianValueZar: 8000000,
    zarPerSqm: 25000,
    propertyCount: 30,
    valueChangePct: 8.2,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
  {
    suburb: 'Sea Point',
    medianValueZar: 12000000,
    zarPerSqm: 28000,
    propertyCount: 40,
    valueChangePct: 10.1,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
];

const defaultProps = {
  suburbs: mockSuburbs,
  isLoading: false,
  error: null,
  sortBy: 'medianValueZar' as const,
  sortDir: 'desc' as const,
  onSort: () => {},
  searchQuery: '',
  onSearchChange: () => {},
};

// Verify SuburbTable renders without crashing and displays suburb data
const html = renderToStaticMarkup(<SuburbTable {...defaultProps} />);
if (!html.includes('Camps Bay')) throw new Error('Camps Bay not rendered');
if (!html.includes('Green Point')) throw new Error('Green Point not rendered');
if (!html.includes('Sea Point')) throw new Error('Sea Point not rendered');
if (!html.includes('50')) throw new Error('Property count 50 not rendered');
if (!html.includes('30')) throw new Error('Property count 30 not rendered');
if (!html.includes('40')) throw new Error('Property count 40 not rendered');

// Verify accessible table caption and semantic sortable headers (WCAG 2.2 SC 1.3.1, 2.1.1 & 4.1.2)
if (!html.includes('<caption class="mt-4 text-sm text-surface-600 sr-only">Cape Town suburb valuation comparison</caption>') && !html.includes('Cape Town suburb valuation comparison</caption>')) {
  throw new Error('Main SuburbTable must render an accessible sr-only caption');
}
if (!html.includes('aria-sort="descending"')) {
  throw new Error('Active sorted header must expose aria-sort="descending"');
}
if (!html.includes('aria-sort="none"')) {
  throw new Error('Inactive sortable headers must expose aria-sort="none"');
}
if (!html.includes('<th scope="col"')) {
  throw new Error('Sortable headers must render <th scope="col">');
}
if (!html.includes('<button type="button"')) {
  throw new Error('Sortable headers must contain native <button type="button"> triggers');
}

// Verify loading skeleton table renders an accessible caption and scope="col" on all 5 headers
const loadingHtml = renderToStaticMarkup(<SuburbTable {...defaultProps} isLoading={true} />);
if (!loadingHtml.includes('Loading suburb valuation comparison</caption>')) {
  throw new Error('Loading SuburbTable must render an accessible caption');
}
const loadingScopedHeaders = loadingHtml.match(/<th scope="col"/g) ?? [];
if (loadingScopedHeaders.length !== 5) {
  throw new Error(`Loading SuburbTable must render 5 <th scope="col"> headers, found ${loadingScopedHeaders.length}`);
}

// Verify profile links and per-row map actions
if (!html.includes('/app/areas/camps-bay')) {
  throw new Error('Camps Bay row must link to /app/areas/camps-bay');
}
if (!html.includes('/app/areas/green-point')) {
  throw new Error('Green Point row must link to /app/areas/green-point');
}
if (!html.includes('/app/areas/sea-point')) {
  throw new Error('Sea Point row must link to /app/areas/sea-point');
}
if (!html.includes('/app/map?allotmentArea=Camps%20Bay')) {
  throw new Error('Camps Bay row must include /app/map?allotmentArea=Camps%20Bay map action');
}
if (!html.includes('View on map')) {
  throw new Error('SuburbRow must render visible View on map action label');
}

async function withSuburbTableDom(
  fn: (ctx: {
    doc: Document;
    win: JSDOM['window'];
    act: typeof React.act;
    render: (el: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/suburbs',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await fn({
      doc: dom.window.document,
      win: dom.window,
      act,
      render: async (el) => {
        await act(async () => {
          root.render(el);
        });
      },
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLInputElement = prev.HTMLInputElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    dom.window.close();
  }
}

describe('SuburbTable interactive contracts', () => {
  it('keeps the search input mounted and focused across loading, fetching, empty, and error states without client-side filtering', async () => {
    await withSuburbTableDom(async ({ doc, render }) => {
      await render(<SuburbTable {...defaultProps} isInitialLoading={false} isFetching={false} />);

      const searchInput = doc.querySelector('input[type="search"]') as HTMLInputElement | null;
      assert.ok(searchInput, 'Search input must be mounted');
      searchInput.focus();
      assert.equal(doc.activeElement, searchInput, 'Search input should hold focus');

      // Off-page search query before 300ms fetch resolves: previous rows stay visible, no false empty state
      await render(
        <SuburbTable
          {...defaultProps}
          searchQuery="Claremont"
          isInitialLoading={false}
          isFetching={true}
        />,
      );
      assert.equal(doc.activeElement, searchInput, 'Focus must stay on search input while fetching');
      assert.ok(doc.body.textContent?.includes('Camps Bay'), 'Previous server rows remain visible while fetching');
      assert.ok(!doc.body.textContent?.includes('No suburbs match'), 'Must not flash false empty state');
      assert.ok(doc.body.textContent?.includes('Updating...'), 'Shows subtle fetching indicator');

      // Empty server result
      await render(
        <SuburbTable
          {...defaultProps}
          suburbs={[]}
          searchQuery="NonExistentSuburb"
          isInitialLoading={false}
          isFetching={false}
        />,
      );
      assert.equal(doc.activeElement, searchInput, 'Focus must stay on search input on empty results');
      assert.ok(doc.body.textContent?.includes('No suburbs match "NonExistentSuburb".'));

      // Error state
      await render(
        <SuburbTable
          {...defaultProps}
          searchQuery="Claremont"
          isInitialLoading={false}
          isFetching={false}
          error="Failed to load suburbs (HTTP 502)"
        />,
      );
      assert.equal(doc.activeElement, searchInput, 'Focus must stay on search input on error state');
      assert.ok(doc.body.textContent?.includes('Failed to load suburb data'));

      // Initial loading state
      await render(
        <SuburbTable
          {...defaultProps}
          suburbs={[]}
          isLoading={true}
          isInitialLoading={true}
          isFetching={true}
          error={null}
        />,
      );
      assert.equal(doc.activeElement, searchInput, 'Focus must stay on search input on initial loading state');
    });
  });

  it('calls onRetry in place when clicking Retry without invoking window.location.reload', async () => {
    await withSuburbTableDom(async ({ doc, act, render }) => {
      let retryCount = 0;
      await render(
        <SuburbTable
          {...defaultProps}
          error="Failed to load suburbs (HTTP 504)"
          onRetry={() => {
            retryCount += 1;
          }}
        />,
      );

      const retryBtn = Array.from(doc.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Retry'),
      );
      assert.ok(retryBtn, 'Retry button must render in error state');
      assert.ok(retryBtn.className.includes('min-h-[44px]'), 'Retry button must meet 44px touch target');

      await act(async () => {
        retryBtn.click();
      });

      assert.equal(retryCount, 1, 'Clicking Retry must invoke onRetry callback');
    });
  });

  it('toggles hydrated GV2025 suburbs into CompareContext and disables adding beyond MAX_COMPARE_ITEMS', async () => {
    await withSuburbTableDom(async ({ doc, act, render }) => {
      const fiveSuburbs = [
        ...mockSuburbs,
        {
          suburb: 'Claremont',
          medianValueZar: 4500000,
          zarPerSqm: 22000,
          propertyCount: 80,
          valueChangePct: 7.4,
          provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
        },
        {
          suburb: 'Rondebosch',
          medianValueZar: 5200000,
          zarPerSqm: 24000,
          propertyCount: 65,
          valueChangePct: 9.0,
          provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
        },
      ];

      let latestCompare: ReturnType<typeof useCompareState> | null = null;
      const Observer: React.FC = () => {
        latestCompare = useCompareState();
        return null;
      };

      await render(
        <CompareProvider autoHydrate={false}>
          <Observer />
          <SuburbTable
            {...defaultProps}
            suburbs={fiveSuburbs}
            source="City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)"
          />
        </CompareProvider>,
      );

      const getCompareBtn = (name: string) =>
        doc.querySelector(
          `button[aria-label*="Add ${name} to compare"], button[aria-label*="Remove ${name} from compare"], button[aria-label*="cannot add ${name}"]`,
        ) as HTMLButtonElement | null;

      // Select first 4 suburbs (MAX_COMPARE_ITEMS)
      for (const name of ['Camps Bay', 'Green Point', 'Sea Point', 'Claremont']) {
        const btn = getCompareBtn(name);
        assert.ok(btn, `Compare button for ${name} must exist`);
        assert.equal(btn.disabled, false);
        assert.ok(btn.className.includes('min-h-[44px]'), 'Compare button must meet 44px touch target');
        await act(async () => {
          btn.click();
        });
      }

      assert.equal(latestCompare?.compareItems.length, MAX_COMPARE_ITEMS);
      const campsBayItem = latestCompare?.compareItems.find((i) => i.id === 'camps-bay');
      assert.ok(campsBayItem, 'Camps Bay must be added using toAreaSlug id');
      assert.equal(campsBayItem.type, 'area');
      assert.equal(campsBayItem.data?.municipality, 'City of Cape Town');
      assert.equal(campsBayItem.data?.medianValueZar, 15000000);
      assert.equal(campsBayItem.data?.marketValuation, 15000000);
      assert.equal(campsBayItem.data?.valuationZar, 15000000);
      assert.equal(campsBayItem.data?.zarPerSqm, 30000);
      assert.equal(campsBayItem.data?.propertyCount, 50);
      assert.equal(campsBayItem.data?.valueChangePct, 12.5);
      assert.equal(campsBayItem.data?.provenance?.sourceId, 'coct-valuations-suburbs-gv2025');

      // 5th suburb button must be disabled when compare tray is full
      const rondeboschBtn = getCompareBtn('Rondebosch');
      assert.ok(rondeboschBtn, '5th suburb compare button must exist');
      assert.equal(rondeboschBtn.disabled, true, 'Compare button must be disabled at MAX_COMPARE_ITEMS');
      assert.ok(
        rondeboschBtn.getAttribute('aria-label')?.includes('Compare limit reached'),
        'Disabled compare button must explain limit in aria-label',
      );

      // Selected suburb button remains enabled to toggle off
      const campsBayBtn = getCompareBtn('Camps Bay');
      assert.ok(campsBayBtn);
      assert.equal(campsBayBtn.disabled, false);
      assert.equal(campsBayBtn.getAttribute('aria-pressed'), 'true');
      await act(async () => {
        campsBayBtn.click();
      });

      assert.equal(latestCompare?.compareItems.length, MAX_COMPARE_ITEMS - 1);
      assert.equal(getCompareBtn('Rondebosch')?.disabled, false, '5th suburb re-enables after removing an item');
    });
  });
});

export { defaultProps };
