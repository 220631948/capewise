/**
 * ============================================================
 * FILE: src/components/__tests__/ariaStateControls.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying WCAG 2.2 SC 4.1.2 in-place ARIA state attributes
 *   (aria-expanded, aria-controls, aria-pressed, role="switch", aria-checked)
 *   across the 10 core workspace components.
 *
 * RESPONSIBILITIES:
 *   - Verify interactive DOM state transitions for AmenityCategoryCard,
 *     NeighborhoodProfile, FutureValuationMLPanel, and UnifiedIntelligenceRail.
 *   - Verify required ARIA state attribute contracts across all 10 audited
 *     workspace files (LayerPanel, UnifiedIntelligenceRail, LeftDiscoveryRail,
 *     OmniSearchPalette, DealsPage, WatchlistsPage, TenantSettingsPage,
 *     AmenityCategory, NeighborhoodProfile, FutureValuationMLPanel).
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite under src/components/__tests__/ executed by node:test.
 *
 * KEY ELEMENTS:
 *   - Interactive JSDOM tests for disclosure and toggle controls
 *   - Static contract assertions for all 10 target files
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - AmenityCategoryCard, NeighborhoodProfile, FutureValuationMLPanel,
 *     UnifiedIntelligenceRail
 *
 * DATA FLOW:
 *   Input:  Rendered component trees in JSDOM + source files
 *   Output: Test assertions verifying live ARIA state exposure
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Bind MutationObserver in setupDom() and defer Radix-backed component
 *     imports until after JSDOM setup so @radix-ui/utils evaluates canUseDOM=true.
 *   - 2026-12-26: Updated LayerPanel switch contract assertions to verify shared
 *     Radix Switch primitive usage (`checked={showProjectPulse}` /
 *     `checked={showSuburbChoropleth}`) and added JSDOM Switch `role="switch"` /
 *     `aria-checked` test after LayerPanel migrated from custom pill buttons.
 *   - 2026-12-26: Initial creation covering in-place ARIA state attributes.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import { ALLOWED_RADII, DEFAULT_RADIUS, type CategorySummary } from '@/types/neighborhood';
import type { AgentStreamEvent } from '@/agent-core/types';

function setupDom(): {
  container: HTMLDivElement;
  cleanup: () => void;
} {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const win = dom.window;

  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    HTMLFormElement: globalThis.HTMLFormElement,
    HTMLInputElement: globalThis.HTMLInputElement,
    Element: globalThis.Element,
    Node: globalThis.Node,
    SVGElement: globalThis.SVGElement,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    MutationObserver: globalThis.MutationObserver,
    ResizeObserver: globalThis.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
  };

  Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: win.document, configurable: true });
  Object.defineProperty(globalThis, 'HTMLElement', { value: win.HTMLElement, configurable: true });
  Object.defineProperty(globalThis, 'HTMLFormElement', { value: win.HTMLFormElement, configurable: true });
  Object.defineProperty(globalThis, 'HTMLInputElement', { value: win.HTMLInputElement, configurable: true });
  Object.defineProperty(globalThis, 'Element', { value: win.Element, configurable: true });
  Object.defineProperty(globalThis, 'Node', { value: win.Node, configurable: true });
  Object.defineProperty(globalThis, 'SVGElement', { value: win.SVGElement, configurable: true });
  Object.defineProperty(globalThis, 'Event', { value: win.Event, configurable: true });
  Object.defineProperty(globalThis, 'CustomEvent', { value: win.CustomEvent, configurable: true });
  Object.defineProperty(globalThis, 'MutationObserver', { value: win.MutationObserver, configurable: true });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', {
    value: MockResizeObserver,
    configurable: true,
  });

  const container = win.document.getElementById('root') as HTMLDivElement;

  return {
    container,
    cleanup: () => {
      dom.window.close();
      Object.defineProperty(globalThis, 'window', { value: prev.window, configurable: true });
      Object.defineProperty(globalThis, 'document', { value: prev.document, configurable: true });
      Object.defineProperty(globalThis, 'HTMLElement', { value: prev.HTMLElement, configurable: true });
      Object.defineProperty(globalThis, 'HTMLFormElement', { value: prev.HTMLFormElement, configurable: true });
      Object.defineProperty(globalThis, 'HTMLInputElement', { value: prev.HTMLInputElement, configurable: true });
      Object.defineProperty(globalThis, 'Element', { value: prev.Element, configurable: true });
      Object.defineProperty(globalThis, 'Node', { value: prev.Node, configurable: true });
      Object.defineProperty(globalThis, 'SVGElement', { value: prev.SVGElement, configurable: true });
      Object.defineProperty(globalThis, 'Event', { value: prev.Event, configurable: true });
      Object.defineProperty(globalThis, 'CustomEvent', { value: prev.CustomEvent, configurable: true });
      Object.defineProperty(globalThis, 'MutationObserver', { value: prev.MutationObserver, configurable: true });
      Object.defineProperty(globalThis, 'ResizeObserver', { value: prev.ResizeObserver, configurable: true });
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    },
  };
}

describe('In-place ARIA state attributes (WCAG 2.2 SC 4.1.2)', () => {
  let domEnv: ReturnType<typeof setupDom> | null = null;
  let unmountRoot: (() => void) | null = null;

  beforeEach(() => {
    domEnv = setupDom();
    useAgentScratchpadStore.getState().clearScratchpad();
    useOverlayRegistry.setState({ activeMajorOverlay: 'none' });
  });

  afterEach(async () => {
    if (unmountRoot) {
      await act(async () => {
        unmountRoot?.();
      });
      unmountRoot = null;
    }
    domEnv?.cleanup();
    domEnv = null;
  });

  async function renderElement(element: React.ReactElement): Promise<HTMLDivElement> {
    assert(domEnv, 'DOM environment must be initialized');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(domEnv.container);
    unmountRoot = () => root.unmount();
    await act(async () => {
      root.render(element);
    });
    return domEnv.container;
  }

  it('AmenityCategoryCard toggles aria-expanded and links aria-controls to expanded list', async () => {
    const place = {
      id: 'school-1',
      name: 'Table View Primary',
      category: 'education' as const,
      location: [18.49, -33.82] as [number, number],
      straightLineDistanceMeters: 350,
      routeDistanceMeters: null,
      routeDurationMinutes: null,
      source: 'fixture' as const,
      tier: 1 as const,
      fetchedAt: '2026-12-26T10:00:00.000Z',
    };
    const summary: CategorySummary = {
      category: 'education',
      label: 'Education',
      count: 1,
      nearestPlace: place,
      nearestStraightLineDistanceMeters: 350,
      routeDistanceMeters: null,
      places: [place],
    };

    const { AmenityCategoryCard } = await import('@/components/neighborhood/AmenityCategory');
    const container = await renderElement(
      React.createElement(AmenityCategoryCard, { summary, defaultExpanded: false })
    );

    const headerButton = container.querySelector('button[aria-controls="amenity-category-places-education"]');
    assert(headerButton, 'Expected category header button with aria-controls');
    assert.equal(headerButton.getAttribute('aria-expanded'), 'false');
    assert.equal(container.querySelector('#amenity-category-places-education'), null);

    await act(async () => {
      headerButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    });

    assert.equal(headerButton.getAttribute('aria-expanded'), 'true');
    assert(
      container.querySelector('#amenity-category-places-education'),
      'Expected controlled place list container to exist when expanded'
    );
  });

  it('NeighborhoodProfile updates aria-pressed on radius selector buttons', async () => {
    const { NeighborhoodProfile } = await import('@/components/neighborhood/NeighborhoodProfile');
    const container = await renderElement(
      React.createElement(NeighborhoodProfile, {
        feature: {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: { ERF_NUMBER: '1234', OFC_SBRB_NAME: 'Cape Town' },
        },
      })
    );

    const buttons = Array.from(container.querySelectorAll('button[aria-pressed]'));
    assert.equal(buttons.length, ALLOWED_RADII.length, 'Expected aria-pressed on every radius button');

    const formatRadius = (rad: number) => (rad >= 1000 ? `${rad / 1000} km` : `${rad} m`);
    const defaultBtn = buttons.find((b) => b.textContent?.trim() === formatRadius(DEFAULT_RADIUS));
    const alternateRadius = ALLOWED_RADII.find((rad) => rad !== DEFAULT_RADIUS)!;
    const altBtn = buttons.find((b) => b.textContent?.trim() === formatRadius(alternateRadius));

    assert(defaultBtn && altBtn, 'Expected default and alternate radius buttons');
    assert.equal(defaultBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(altBtn.getAttribute('aria-pressed'), 'false');

    await act(async () => {
      altBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    });

    assert.equal(altBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(defaultBtn.getAttribute('aria-pressed'), 'false');
  });

  it('FutureValuationMLPanel updates aria-pressed on model, horizon, and scenario selectors', async () => {
    const { FutureValuationMLPanel } = await import('@/components/property/FutureValuationMLPanel');
    const container = await renderElement(
      React.createElement(FutureValuationMLPanel, {
        currentValuation: 3_500_000,
        suburb: 'Sea Point',
        zoning: 'GR4',
      })
    );

    const findBtn = (label: string) =>
      Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes(label)
      );

    const ensembleBtn = findBtn('Spatial Ensemble');
    const xgbBtn = findBtn('XGBoost Cadastre');
    const horizon5Btn = findBtn('5 Yr');
    const horizon10Btn = findBtn('10 Yr');
    const baseScenarioBtn = findBtn('Baseline Trend');
    const todScenarioBtn = findBtn('Infra & Transit TOD');

    assert(ensembleBtn && xgbBtn && horizon5Btn && horizon10Btn && baseScenarioBtn && todScenarioBtn);

    assert.equal(ensembleBtn.getAttribute('type'), 'button');
    assert.equal(ensembleBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(xgbBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(horizon5Btn.getAttribute('aria-pressed'), 'true');
    assert.equal(horizon10Btn.getAttribute('aria-pressed'), 'false');
    assert.equal(baseScenarioBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(todScenarioBtn.getAttribute('aria-pressed'), 'false');

    await act(async () => {
      xgbBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      horizon10Btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      todScenarioBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    });

    assert.equal(ensembleBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(xgbBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(horizon5Btn.getAttribute('aria-pressed'), 'false');
    assert.equal(horizon10Btn.getAttribute('aria-pressed'), 'true');
    assert.equal(baseScenarioBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(todScenarioBtn.getAttribute('aria-pressed'), 'true');
  });

  it('UnifiedIntelligenceRail toggles aria-expanded and aria-controls on all 3 accordion headers', async () => {
    const origFetch = globalThis.fetch;
    const now = '2026-12-26T10:00:00.000Z';
    const frames: Array<{ id: number; event: AgentStreamEvent }> = [
      {
        id: 1,
        event: {
          type: 'run_start',
          runId: 'run-aria-1',
          traceId: 'trace-aria-1',
          timestamp: now,
          plan: {
            intent: 'parcel_due_diligence',
            query: 'Check zoning',
            steps: [
              {
                stepId: 's1',
                toolName: 'zoning_lookup',
                input: {},
                rationale: 'Inspect zoning',
              },
            ],
          },
        },
      },
      {
        id: 2,
        event: {
          type: 'evidence_captured',
          runId: 'run-aria-1',
          stepId: 's1',
          timestamp: now,
          evidence: {
            id: 'ev-1',
            toolName: 'zoning_lookup',
            source: 'CoCT Open Data',
            sourceUrl: 'https://odp-cctegis.opendata.arcgis.com/',
            capturedAt: now,
            geometryType: 'polygon',
            tier: 1,
            confidence: 'high',
            assertions: ['Zoned GR4'],
          },
        },
      },
      {
        id: 3,
        event: {
          type: 'done',
          runId: 'run-aria-1',
          timestamp: now,
          result: {
            traceId: 'trace-aria-1',
            plan: { intent: 'parcel_due_diligence', query: 'Check zoning', steps: [] },
            stepResults: [],
            answer: 'Parcel is zoned GR4.',
            evidence: [
              {
                id: 'ev-1',
                toolName: 'zoning_lookup',
                source: 'CoCT Open Data',
                sourceUrl: 'https://odp-cctegis.opendata.arcgis.com/',
                capturedAt: now,
                geometryType: 'polygon',
                tier: 1,
                confidence: 'high',
                assertions: ['Zoned GR4'],
              },
            ],
            totalCostCent: 5,
            converged: true,
            badges: [],
          },
        },
      },
    ];

    globalThis.fetch = (async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const frame of frames) {
            controller.enqueue(
              new TextEncoder().encode(
                `id: ${frame.id}\nevent: ${frame.event.type}\ndata: ${JSON.stringify(frame.event)}\n\n`
              )
            );
          }
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof fetch;

    try {
      const { UnifiedIntelligenceRail } = await import('@/components/agent/UnifiedIntelligenceRail');
      const container = await renderElement(
        React.createElement(UnifiedIntelligenceRail, {
          isOpen: true,
          onClose: () => {},
          viewportCenter: [18.4241, -33.9249],
        })
      );

      // Click the first preset query button to populate steps, evidence, and answer
      const presetButton = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Full planning due diligence')
      );
      assert(presetButton, 'Expected a preset query button');

      await act(async () => {
        presetButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 40));
      });

      const panelIds = [
        'intelligence-rail-steps-panel',
        'intelligence-rail-evidence-panel',
        'intelligence-rail-answer-panel',
      ];

      for (const panelId of panelIds) {
        const btn = container.querySelector(`button[aria-controls="${panelId}"]`);
        assert(btn, `Expected accordion button with aria-controls="${panelId}"`);
        assert.equal(btn.getAttribute('aria-expanded'), 'true', `${panelId} should start expanded`);
        assert(container.querySelector(`#${panelId}`), `${panelId} container should be in DOM`);

        await act(async () => {
          btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        });

        assert.equal(btn.getAttribute('aria-expanded'), 'false', `${panelId} should collapse on click`);
        assert.equal(container.querySelector(`#${panelId}`), null, `${panelId} container should unmount when collapsed`);
      }
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('Switch primitive exposes role="switch" and updates aria-checked on toggle', async () => {
    const { Switch } = await import('@/components/ui/Switch');
    const SwitchHarness = () => {
      const [checked, setChecked] = React.useState(false);
      return React.createElement(Switch, {
        id: 'test-switch',
        checked,
        onCheckedChange: setChecked,
        'aria-label': 'Toggle Spatial Project Pulse',
      });
    };

    const container = await renderElement(React.createElement(SwitchHarness));
    const sw = container.querySelector('button[role="switch"]');
    assert(sw, 'Expected Switch to render a button with role="switch"');
    assert.equal(sw.getAttribute('aria-checked'), 'false');

    await act(async () => {
      sw.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    });
    assert.equal(sw.getAttribute('aria-checked'), 'true');
  });

  it('verifies required ARIA state attribute contracts across all 10 target files', () => {
    const read = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

    const layerPanel = read('src/components/map/LayerPanel.tsx');
    assert(layerPanel.includes('aria-expanded={!collapsedSections.activeLayers}'));
    assert(layerPanel.includes('aria-controls="layer-panel-section-active-layers"'));
    assert(layerPanel.includes('aria-expanded={!collapsedSections.municipalityFilter}'));
    assert(layerPanel.includes('aria-controls="layer-panel-section-municipality-filter"'));
    assert(layerPanel.includes('aria-expanded={!collapsedSections.basemaps}'));
    assert(layerPanel.includes('aria-controls="layer-panel-section-basemaps"'));
    assert(layerPanel.includes('aria-expanded={isOpen}'));
    assert(layerPanel.includes('aria-controls="layer-panel-body"'));
    assert(layerPanel.includes('from "@/components/ui/Switch"'));
    assert(layerPanel.includes('checked={showProjectPulse}'));
    assert(layerPanel.includes('checked={showSuburbChoropleth}'));
    assert(layerPanel.includes('aria-pressed={Boolean(isActive)}'));
    assert(layerPanel.includes('aria-pressed={isActive}'));
    assert(layerPanel.includes("aria-pressed={baseMap === 'roadmap'}"));
    assert(layerPanel.includes("aria-pressed={baseMap === 'terrain'}"));
    assert(layerPanel.includes("aria-pressed={baseMap === 'hybrid'}"));
    assert(layerPanel.includes("aria-pressed={baseMap === 'satellite'}"));
    assert(layerPanel.includes('aria-pressed={mapTheme === t.id}'));

    const leftRail = read('src/components/map/rail/LeftDiscoveryRail.tsx');
    assert(leftRail.includes('aria-expanded={isExpanded}'));
    assert(leftRail.includes('aria-controls="left-discovery-rail-drawer"'));
    assert(leftRail.includes('id="left-discovery-rail-drawer"'));

    const omniSearch = read('src/components/search/OmniSearchPalette.tsx');
    for (const mode of ['all', 'pages', 'address', 'places', 'ai', 'layers']) {
      assert(
        omniSearch.includes(`aria-pressed={filterMode === '${mode}'}`),
        `Expected OmniSearchPalette to bind aria-pressed for mode '${mode}'`
      );
    }

    const dealsPage = read('src/pages/app/DealsPage.tsx');
    assert(dealsPage.includes("aria-pressed={selectedStageFilter === 'ALL'}"));
    assert(dealsPage.includes('aria-pressed={selectedStageFilter === stg.id}'));

    const watchlistsPage = read('src/pages/app/WatchlistsPage.tsx');
    assert(watchlistsPage.includes('aria-pressed={Boolean(wl.alertsEnabled)}'));

    const tenantSettingsPage = read('src/pages/app/TenantSettingsPage.tsx');
    assert(tenantSettingsPage.includes('aria-pressed={Boolean(key.isVisible)}'));
  });
});
