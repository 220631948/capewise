/**
 * ============================================================
 * FILE: src/components/map/rail/__tests__/UnifiedMapAgentProtocol.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying the unified map-agent protocol and consolidated AI rail:
 *   - SpatialCommandBar filter mapping (`mapSpatialQueryToMapFilters`) and
 *     analytical query escalation detection (`isAnalyticalSpatialQuery`).
 *   - Deterministic `feature.properties.id` stamping (`stampScratchpadFeatures`)
 *     and bidirectional evidence highlighting in UnifiedIntelligenceRail.
 *   - Relative containment (`h-full w-full`, no `fixed` escape) and Save to
 *     Workspace callback wiring through MapRightRail -> UnifiedIntelligenceRail.
 *   - Persistent mounting of UnifiedIntelligenceRail and MarketChatPanel across
 *     tab switches in MapRightRail using CSS + aria-hidden without unmounting.
 *   - Typed map actions (`dispatchMapAction` / `clearPendingMapAction`) on
 *     useAgentScratchpadStore.
 *
 * RESPONSIBILITIES:
 *   - Test pure bridge helpers and store actions directly.
 *   - Mount UnifiedIntelligenceRail and MapRightRail in JSDOM to verify DOM
 *     containment, tab persistence, SSE feature stamping, and Save to Workspace.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executed by `tsx --test` and `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - spatialQueryBridge unit tests
 *   - agentScratchpadStore typed map action tests
 *   - UnifiedIntelligenceRail feature ID stamping & Save to Workspace tests
 *   - MapRightRail persistent tab mounting & exclusivity tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - @/pages/app/map/spatialQueryBridge
 *   - @/store/agentScratchpadStore, @/store/overlayRegistryStore
 *   - @/components/agent/UnifiedIntelligenceRail
 *   - @/components/map/rail/MapRightRail
 *
 * DATA FLOW:
 *   Input: SpatialQueryFilters, mocked SSE streams, simulated tab/button clicks.
 *   Output: Assertions on filter payloads, scratchpad store features, DOM state.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for unified map-agent protocol and AI rail.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { Feature, FeatureCollection } from 'geojson';
import {
  mapSpatialQueryToMapFilters,
  isAnalyticalSpatialQuery,
  stampScratchpadFeatures,
} from '@/pages/app/map/spatialQueryBridge';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import { UnifiedIntelligenceRail } from '@/components/agent/UnifiedIntelligenceRail';
import { MapRightRail, type RightRailTab } from '@/components/map/rail/MapRightRail';
import type { AgentStreamEvent } from '@/agent-core/types';

function makeSseResponse(frames: Array<{ id: number; event: AgentStreamEvent }>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(
          encoder.encode(`id: ${frame.id}\nevent: ${frame.event.type}\ndata: ${JSON.stringify(frame.event)}\n\n`)
        );
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevHTMLInputElement = globalThis.HTMLInputElement;
  const prevEvent = globalThis.Event;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  if (!dom.window.HTMLElement.prototype.scrollIntoView) {
    dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  }

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).HTMLInputElement = dom.window.HTMLInputElement;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).HTMLInputElement = prevHTMLInputElement;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

beforeEach(() => {
  useAgentScratchpadStore.getState().clearScratchpad();
  useAgentScratchpadStore.getState().clearPendingMapAction();
  useOverlayRegistry.getState().setActiveMajorOverlay('none');
});

describe('spatialQueryBridge helpers', () => {
  it('maps all SpatialQueryFilters fields into MapFilters without dropping fields', () => {
    const mapped = mapSpatialQueryToMapFilters({
      municipality: 'Cape Town',
      zoning: ['GB5', 'MU2', 'GB5'],
      priceMin: 1_000_000,
      priceMax: 5_000_000,
      propertyExtentsMin: 400,
      propertyExtentsMax: 2500,
      keyword: 'Sea Point',
      withinProject: true,
    });

    assert.equal(mapped.hasStructuredFilters, true);
    assert.deepEqual(mapped.locations, ['City of Cape Town']);
    assert.deepEqual(mapped.filters.locations, ['City of Cape Town']);
    assert.deepEqual(mapped.filters.zoning, ['GB5', 'MU2']);
    assert.deepEqual(mapped.filters.zonings, ['GB5', 'MU2']);
    assert.equal(mapped.filters.priceMin, 1_000_000);
    assert.equal(mapped.filters.priceMax, 5_000_000);
    assert.equal(mapped.filters.areaMin, 400);
    assert.equal(mapped.filters.areaMax, 2500);
    assert.deepEqual(mapped.filters.features, ['Sea Point']);
  });

  it('does not treat a standalone withinProject toggle as a structured filter replacement', () => {
    const mapped = mapSpatialQueryToMapFilters({ withinProject: true });
    assert.equal(mapped.hasStructuredFilters, false);
    assert.deepEqual(mapped.locations, []);
  });

  it('distinguishes analytical GIS queries from simple structured parcel filters', () => {
    assert.equal(isAnalyticalSpatialQuery('500m buffer around Cape Town Station with land parcels'), true);
    assert.equal(isAnalyticalSpatialQuery('Run heritage HPOZ & Section 34 check here'), true);
    assert.equal(isAnalyticalSpatialQuery('Full planning due diligence & flood risk'), true);
    assert.equal(isAnalyticalSpatialQuery('Commercial properties under R5000000 in Cape Town'), false);
  });

  it('stamps properties.id and evidenceId onto GeoJSON features lacking an id', () => {
    const raw: Feature[] = [
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
        properties: { name: 'Cape Town Station' },
      },
    ];
    const stamped = stampScratchpadFeatures(raw, {
      evidenceId: 'ev-101',
      stepId: 'step-1',
      toolName: 'spatial_buffer',
    });

    assert.equal(stamped.length, 1);
    assert.equal(stamped[0].properties?.id, 'ev-101');
    assert.equal(stamped[0].properties?.evidenceId, 'ev-101');
    assert.equal(stamped[0].properties?.stepId, 'step-1');
    assert.equal(stamped[0].properties?.toolName, 'spatial_buffer');
    assert.equal(stamped[0].properties?.name, 'Cape Town Station');
  });
});

describe('agentScratchpadStore typed map actions', () => {
  it('queues and clears typed buffer/highlight/layers actions', () => {
    useAgentScratchpadStore.getState().dispatchMapAction({
      type: 'highlight',
      lng: 18.4241,
      lat: -33.9249,
      label: 'Cape Town CBD',
    });
    assert.deepEqual(useAgentScratchpadStore.getState().pendingMapAction, {
      type: 'highlight',
      lng: 18.4241,
      lat: -33.9249,
      label: 'Cape Town CBD',
    });

    useAgentScratchpadStore.getState().clearPendingMapAction();
    assert.equal(useAgentScratchpadStore.getState().pendingMapAction, null);
  });
});

describe('UnifiedIntelligenceRail containment, ID stamping, and Save to Workspace', () => {
  it('uses relative full-height sizing (no fixed positioning), stamps feature.properties.id, and invokes onSaveToWorkspace', async () => {
    const originalFetch = globalThis.fetch;
    const now = '2026-12-28T10:00:00.000Z';

    globalThis.fetch = (async () =>
      makeSseResponse([
        {
          id: 1,
          event: {
            type: 'run_start',
            runId: 'run-stamp-1',
            traceId: 'trace-1',
            timestamp: now,
            plan: {
              intent: 'parcels_in_buffer',
              query: '500m buffer around Cape Town Station',
              steps: [
                {
                  stepId: 'step-buf',
                  toolName: 'spatial_buffer',
                  input: {},
                  rationale: 'Generate 500m catchment polygon',
                },
              ],
            },
          },
        },
        {
          id: 2,
          event: {
            type: 'evidence_captured',
            runId: 'run-stamp-1',
            stepId: 'step-buf',
            timestamp: now,
            evidence: {
              id: 'ev-buffer-42',
              source: 'Computed Buffer',
              sourceUrl: '',
              toolName: 'spatial_buffer',
              capturedAt: now,
              geometryType: 'polygon',
              confidence: 'high',
              tier: 0,
              assertions: ['Generated 500m buffer polygon'],
            },
          },
        },
        {
          id: 3,
          event: {
            type: 'step_complete',
            runId: 'run-stamp-1',
            stepId: 'step-buf',
            toolName: 'spatial_buffer',
            ok: true,
            durationMs: 42,
            evidenceCount: 1,
            timestamp: now,
            result: {
              content: [
                {
                  type: 'json',
                  data: {
                    type: 'Feature',
                    geometry: {
                      type: 'Polygon',
                      coordinates: [
                        [
                          [18.42, -33.92],
                          [18.43, -33.92],
                          [18.43, -33.93],
                          [18.42, -33.93],
                          [18.42, -33.92],
                        ],
                      ],
                    },
                    properties: { radiusMeters: 500 },
                  },
                },
              ],
              evidence: [
                {
                  id: 'ev-buffer-42',
                  source: 'Computed Buffer',
                  sourceUrl: '',
                  toolName: 'spatial_buffer',
                  capturedAt: now,
                  geometryType: 'polygon',
                  confidence: 'high',
                  tier: 0,
                  assertions: ['Generated 500m buffer polygon'],
                },
              ],
            },
          },
        },
        {
          id: 4,
          event: {
            type: 'done',
            runId: 'run-stamp-1',
            timestamp: now,
            result: {
              traceId: 'trace-1',
              plan: { intent: 'parcels_in_buffer', query: '500m buffer around Cape Town Station', steps: [] },
              stepResults: [],
              answer: 'Completed 500m buffer analysis.',
              evidence: [],
              totalCostCent: 0,
              converged: true,
              badges: [],
            },
          },
        },
      ])) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        let savedPayload: { fc: FeatureCollection; title: string } | null = null;

        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            embeddedInRail: true,
            onClose: () => {},
            initialQuery: '500m buffer around Cape Town Station',
            onSaveToWorkspace: (fc, title) => {
              savedPayload = { fc, title };
            },
          })
        );

        const aside = container.querySelector('aside');
        assert.ok(aside, 'UnifiedIntelligenceRail aside should render');
        assert.ok(
          aside.className.includes('h-full') && aside.className.includes('w-full'),
          'UnifiedIntelligenceRail must fill its parent container with h-full w-full'
        );
        assert.equal(
          aside.className.includes('fixed'),
          false,
          'UnifiedIntelligenceRail must not use fixed positioning that escapes MapRightRail'
        );

        const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.trim() === 'Run'
        );
        assert.ok(runBtn);

        await act(async () => {
          runBtn.click();
          await new Promise((r) => setTimeout(r, 40));
        });

        const storedFeatures = useAgentScratchpadStore.getState().features.features;
        assert.equal(storedFeatures.length, 1);
        assert.equal(
          storedFeatures[0].properties?.id,
          'ev-buffer-42',
          'Scratchpad feature must carry evidence.id on properties.id for MapLibre highlight matching'
        );

        // Bidirectional highlight: store update highlights evidence card
        await act(async () => {
          useAgentScratchpadStore.getState().setActiveEvidenceId('ev-buffer-42');
        });
        const evidenceCard = container.querySelector('[data-evidence-id="ev-buffer-42"]');
        assert.ok(evidenceCard, 'Evidence card must expose data-evidence-id');
        assert.ok(
          evidenceCard.className.includes('ring-primary-500/40'),
          'Evidence card must highlight when activeEvidenceId matches'
        );

        // Save to Workspace button renders and passes stamped FeatureCollection
        const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Save to Workspace')
        );
        assert.ok(saveBtn, 'Save to Workspace button must render when onSaveToWorkspace is provided');
        assert.equal(saveBtn.disabled, false);

        await act(async () => {
          saveBtn.click();
        });
        assert.ok(savedPayload, 'onSaveToWorkspace callback must be invoked');
        assert.equal((savedPayload as { fc: FeatureCollection; title: string }).fc.features.length, 1);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('MapRightRail tab state persistence and exclusivity', () => {
  it('keeps both GIS Agent and Market Chat mounted with aria-hidden across tab switches', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const savedCalls: number[] = [];
      let closeCount = 0;

      const Harness: React.FC<{ initialTab?: RightRailTab }> = ({ initialTab = 'agent' }) => {
        const [tab, setTab] = React.useState<RightRailTab>(initialTab);
        return React.createElement(MapRightRail, {
          activeTab: tab,
          onTabChange: setTab,
          showGisAgent: true,
          showMarketChat: true,
          onClose: () => {
            closeCount += 1;
          },
          activeLayers: ['cadastre'],
          getVisibleFeatures: () => [],
          onSaveToWorkspace: (fc) => {
            savedCalls.push(fc.features.length);
          },
          viewportStats: {
            center: [18.4241, -33.9249],
            zoom: 14,
            visibleBounds: [
              [18.35, -34.0],
              [18.5, -33.85],
            ],
            activeLayers: ['cadastre'],
            message: 'ok',
          },
        });
      };

      await mount(React.createElement(Harness));
      // Allow lazy children to resolve
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      const agentPanel = container.querySelector('#right-rail-panel-agent');
      const chatPanel = container.querySelector('#right-rail-panel-chat');
      assert.ok(agentPanel && chatPanel, 'Both tabpanels must remain mounted while MapRightRail is open');
      assert.equal(agentPanel.getAttribute('aria-hidden'), 'false');
      assert.equal(chatPanel.getAttribute('aria-hidden'), 'true');

      // Type a query into the GIS Agent input
      const agentInput = agentPanel.querySelector('input[aria-label="Spatial analysis query"]') as HTMLInputElement;
      assert.ok(agentInput, 'UnifiedIntelligenceRail input should be mounted inside agent tabpanel');
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
        setter?.call(agentInput, 'Check heritage overlays in Gardens');
        agentInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
      assert.equal(agentInput.value, 'Check heritage overlays in Gardens');

      // Switch to Market Chat tab
      const chatTabBtn = container.querySelector('#right-rail-tab-chat') as HTMLButtonElement;
      assert.ok(chatTabBtn);
      await act(async () => {
        chatTabBtn.click();
      });

      assert.equal(agentPanel.getAttribute('aria-hidden'), 'true');
      assert.equal(chatPanel.getAttribute('aria-hidden'), 'false');

      // Switch back to GIS Agent tab — state must be preserved because panel never unmounted
      const agentTabBtn = container.querySelector('#right-rail-tab-agent') as HTMLButtonElement;
      assert.ok(agentTabBtn);
      await act(async () => {
        agentTabBtn.click();
      });

      const agentInputAfter = container.querySelector(
        '#right-rail-panel-agent input[aria-label="Spatial analysis query"]'
      ) as HTMLInputElement;
      assert.equal(
        agentInputAfter.value,
        'Check heritage overlays in Gardens',
        'Switching tabs must preserve GIS Agent state without unmounting'
      );

      // Exclusivity with Suitability Studio
      await act(async () => {
        useOverlayRegistry.getState().requestHudExclusiveExpand('suitability-studio');
      });
      assert.equal(closeCount, 1, 'Suitability Studio exclusive expand must close MapRightRail');
    });
  });
});
