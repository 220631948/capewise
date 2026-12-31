/**
 * ============================================================
 * FILE: src/components/suburb/__tests__/SuburbStressAndRadarPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SuburbStressAndRadarPanel verifying:
 *   - Stress 360 renders live GV2025 medians and GV Delta values alongside
 *     neutral UNSCORED badges (never warning-styled MODERATE/ELEVATED tags)
 *     and notes in the footer that C3 and arrears stress scoring awaits live joins.
 *   - Acquisition Radar displays a prominent fail-closed unavailable banner when
 *     dataStatus === 'upstream-unavailable', with zero invented precinct rows,
 *     Spare MVA values, or City Disposal badges.
 *   - Zero occurrences of misspelled `13quad` remain in SuburbStressAndRadarPanel.tsx.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial authoring for fail-closed Acquisition Radar and UNSCORED stress tier.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { ACQUISITION_RADAR_DISCLAIMER } from '@/services/planning/acquisitionRadarService';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

async function withPanelDom(
  fn: (ctx: { doc: Document; click: (el: Element | null) => Promise<void> }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/suburbs',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    fetch: g.fetch,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  g.fetch = async (input: string | URL) => {
    const url = String(input);
    if (url.includes('/api/suburbs/stress')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            rows: [
              {
                suburb: 'CLAREMONT',
                propertyCount: 2500,
                gv2022MedianZar: 2_000_000,
                gv2025MedianZar: 2_500_000,
                gvDeltaPct: 25.0,
                c3OpenCount: null,
                c3Per100Properties: null,
                waterUsageIndex: null,
                arrearsSharePct: null,
                stressScore: null,
                stressTier: 'UNSCORED',
                suppressed: false,
                suppressionReason: null,
                industrialQuarantined: false,
                provenance: 'live-arcgis-valuation-roll',
              },
            ],
            totalAvailable: 1,
            returnedCount: 1,
            quarantinedCount: 0,
            suppressedCount: 0,
            minSampleFloor: 200,
            suppressionThreshold: 5,
            provenance: 'live-arcgis-valuation-roll',
            unavailableReason: null,
            retrievedAt: '2026-12-31T00:00:00.000Z',
            attribution: 'City of Cape Town Open Data Portal',
          },
        }),
      } as Response;
    }

    if (url.includes('/api/planning/acquisition-radar/preview')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            items: [],
            totalMatched: 0,
            truncatedForPublic: false,
            maxPerSuburb: 3,
            dataStatus: 'upstream-unavailable',
            disclaimer: ACQUISITION_RADAR_DISCLAIMER,
            retrievedAt: '2026-12-31T00:00:00.000Z',
          },
        }),
      } as Response;
    }

    return { ok: false, status: 404, json: async () => ({}) } as Response;
  };

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { SuburbStressAndRadarPanel } = await import('../SuburbStressAndRadarPanel');

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(ReactMod.createElement(SuburbStressAndRadarPanel));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await fn({
      doc: dom.window.document,
      click: async (el) => {
        assert.ok(el, 'Expected element to exist before clicking');
        await act(async () => {
          (el as HTMLElement).click();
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
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.MouseEvent = prev.MouseEvent;
    g.fetch = prev.fetch;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    dom.window.close();
  }
}

describe('SuburbStressAndRadarPanel', () => {
  it('renders neutral UNSCORED badges on Stress 360 and fail-closed unavailable banner on Acquisition Radar', async () => {
    await withPanelDom(async ({ doc, click }) => {
      // Stress 360 tab (default)
      const text = doc.body.textContent ?? '';
      assert.ok(text.includes('CLAREMONT'));
      assert.ok(text.includes('+25.0%'));
      assert.ok(text.includes('UNSCORED'));
      assert.ok(text.includes('C3 service request and municipal arrears stress scoring awaits live joins'));

      const badges = Array.from(doc.querySelectorAll('span')).filter(
        (el) => el.textContent?.trim() === 'UNSCORED',
      );
      assert.equal(badges.length, 1);
      assert.ok(badges[0].className.includes('bg-muted'));
      assert.ok(badges[0].className.includes('text-fg-secondary'));
      assert.equal(badges[0].className.includes('text-state-warning'), false);
      assert.equal(badges[0].className.includes('text-state-error'), false);

      // Switch to Acquisition Radar tab
      const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((btn) =>
        btn.textContent?.includes('Acquisition Radar'),
      );
      assert.ok(radarTab, 'Expected Acquisition Radar tab button');
      await click(radarTab);

      const statusBanner = doc.querySelector('[role="status"]');
      assert.ok(statusBanner, 'Expected fail-closed unavailable status banner');
      assert.ok(statusBanner.textContent?.includes('Acquisition Radar is currently unavailable'));
      assert.ok(statusBanner.textContent?.includes('SARS Section 13quat UDZ'));

      const radarText = doc.body.textContent ?? '';
      assert.equal(radarText.includes('Spare MVA'), false);
      assert.equal(radarText.includes('City Disposal'), false);
      assert.equal(radarText.includes('Salt River / Woodstock Mixed-Use Corridor'), false);
      assert.equal(doc.querySelector('table[aria-label="Acquisition and disposal radar opportunities"]'), null);
    });
  });

  it('contains zero occurrences of misspelled 13quad in SuburbStressAndRadarPanel.tsx', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src/components/suburb/SuburbStressAndRadarPanel.tsx'),
      'utf8',
    );
    assert.equal(src.includes('13quad'), false);
    assert.equal(src.includes('SARS Section 13quat UDZ'), true);
  });
});
