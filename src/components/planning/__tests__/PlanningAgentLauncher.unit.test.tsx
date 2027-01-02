/**
 * ============================================================
 * FILE: src/components/planning/__tests__/PlanningAgentLauncher.unit.test.tsx
 * PURPOSE:
 *   JSDOM unit tests for PlanningAgentLauncher verifying unification on
 *   POST /api/agent/stream and POST /api/agent/stream/cancel, removal of
 *   disabled deferred tool buttons, prop synchronization on parcel/suburb
 *   changes, Null-Island [0,0] rejection, structured tool card rendering,
 *   real evidence cards, scratchpad GeoJSON dispatch, map handoff, and
 *   in-flight cancellation.
 *
 * RESPONSIBILITIES:
 *   - Verify zero disabled deferred tool buttons and all 31 REGISTERED_TOOL_NAMES
 *   - Verify prop sync updates coordinates, erfNo, and suburb sent to /api/agent/stream
 *   - Verify Null Island [0,0] blocks dispatch before fetch
 *   - Verify SSE streaming populates AgentToolCardRenderer, EvidenceItem cards,
 *     useAgentScratchpadStore, and typed MapNavigationState handoff
 *   - Verify cancellation aborts the stream and calls POST /api/agent/stream/cancel
 *
 * ARCHITECTURE ROLE:
 *   Offline JSDOM component test for Planning Studio Intelligence Launcher.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../PlanningAgentLauncher.tsx
 *   - ../../../agent-core/tools/toolNames.ts
 *   - ../../../store/agentScratchpadStore.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for PlanningAgentLauncher verification.
 *   - 2027-01-01: Migrated tests to verify unified /api/agent/stream & /cancel
 *     launcher, prop sync, tool cards, scratchpad GeoJSON, and map handoff.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PlanningAgentActivity } from '../../../types/planning.ts';
import type { MapNavigationState } from '../../../lib/mapNavigationState.ts';
import { REGISTERED_TOOL_NAMES } from '../../../agent-core/tools/toolNames.ts';
import { useAgentScratchpadStore } from '../../../store/agentScratchpadStore.ts';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let dom: JSDOM;
let container: HTMLDivElement;
let root: Root;

function installDom(): void {
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/app/planning',
  });
  globalThis.window = dom.window as unknown as Window & typeof globalThis;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.Element = dom.window.Element;
  globalThis.Event = dom.window.Event;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.SVGElement = dom.window.SVGElement;
  container = dom.window.document.getElementById('root') as HTMLDivElement;
  root = createRoot(container);
  useAgentScratchpadStore.getState().clearScratchpad();
}

function teardownDom(): void {
  if (root) {
    act(() => {
      root.unmount();
    });
  }
  dom?.window.close();
  useAgentScratchpadStore.getState().clearScratchpad();
}

function makeSseResponse(events: Array<{ id: number; event: Record<string, unknown> }>): Response {
  const encoder = new TextEncoder();
  const payload = events
    .map(
      ({ id, event }) =>
        `id: ${id}\nevent: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`,
    )
    .join('');
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('PlanningAgentLauncher', () => {
  beforeEach(() => {
    installDom();
  });

  afterEach(() => {
    teardownDom();
  });

  it('streams via POST /api/agent/stream with zero disabled deferred tools, renders tool & evidence cards, populates scratchpad, and hands off to /app/map', async () => {
    const { PlanningAgentLauncher } = await import('../PlanningAgentLauncher.tsx');

    const recorded: PlanningAgentActivity[] = [];
    const navHandoffs: MapNavigationState[] = [];
    const fetchCalls: Array<{ url: string; body: Record<string, unknown> | null }> = [];

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      fetchCalls.push({
        url,
        body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      });

      const bufferPolygon = {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [18.46, -33.98],
              [18.47, -33.98],
              [18.47, -33.97],
              [18.46, -33.97],
              [18.46, -33.98],
            ],
          ],
        },
        properties: { radiusMeters: 500 },
      };

      return makeSseResponse([
        {
          id: 1,
          event: {
            type: 'run_start',
            runId: 'run-1',
            timestamp: '2027-01-01T10:00:00.000Z',
            plan: {
              intent: 'parcel_due_diligence',
              query: 'Run full planning due diligence',
              plannerFallback: {
                code: 'MISSING_API_KEY',
                reason: 'Deterministic rule planner used in offline mode',
              },
              steps: [
                {
                  stepId: 's1',
                  toolName: 'spatial_buffer',
                  input: { center: [18.465, -33.98], radiusMeters: 500 },
                  rationale: 'Compute 500m spatial buffer around active parcel',
                },
                {
                  stepId: 's2',
                  toolName: 'flood_risk',
                  input: { center: [18.465, -33.98] },
                  rationale: 'Screen parcel flood hazard exposure',
                },
              ],
            },
          },
        },
        {
          id: 2,
          event: {
            type: 'step_complete',
            runId: 'run-1',
            stepId: 's1',
            toolName: 'spatial_buffer',
            ok: true,
            durationMs: 42,
            evidenceCount: 1,
            result: {
              content: [{ type: 'json', data: bufferPolygon }],
              evidence: [],
            },
          },
        },
        {
          id: 3,
          event: {
            type: 'step_complete',
            runId: 'run-1',
            stepId: 's2',
            toolName: 'flood_risk',
            ok: true,
            durationMs: 55,
            evidenceCount: 1,
            result: {
              content: [
                {
                  type: 'json',
                  data: {
                    verdict: 'BUFFER_PROXIMITY',
                    floodVulnerabilityIndex: 'Moderate',
                    nearestDistanceMeters: 310,
                    nearestHazardName: 'Liesbeek River Floodplain',
                    allHazards: [
                      {
                        zoneId: 'liesbeek-100yr',
                        zoneName: 'Liesbeek River Floodplain',
                        category: 'riverine',
                        distanceMeters: 310,
                      },
                    ],
                    statutoryNotice:
                      'Advisory flood pre-screen only; subject to formal City of Cape Town stormwater assessment.',
                    citations: ['CoCT Floodplain & River Corridor Management Policy'],
                    recommendations: ['Confirm 1:100yr floodline with CoCT Catchment Planning.'],
                  },
                },
              ],
              evidence: [],
            },
          },
        },
        {
          id: 4,
          event: {
            type: 'evidence_captured',
            runId: 'run-1',
            evidence: {
              id: 'ev-flood-1',
              source: 'CoCT Catchment & Floodplain Registry',
              sourceUrl: 'https://odp-cctegis.opendata.arcgis.com/',
              toolName: 'flood_risk',
              capturedAt: '2027-01-01T10:00:01.000Z',
              geometryType: 'point',
              confidence: 'high',
              tier: 1,
              assertions: ['Moderate floodplain exposure near Liesbeek River catchment.'],
            },
          },
        },
        {
          id: 5,
          event: {
            type: 'done',
            runId: 'run-1',
            result: {
              traceId: 'trace-1',
              plan: {
                intent: 'parcel_due_diligence',
                query: 'Run full planning due diligence',
                steps: [],
              },
              stepResults: [],
              answer:
                '**Claremont Erf 4512**: Moderate flood screening near Liesbeek River. Subject to formal CoCT submission.',
              evidence: [],
              totalCostCent: 0,
              converged: true,
              badges: [],
            },
          },
        },
      ]);
    }) as typeof fetch;

    await act(async () => {
      root.render(
        React.createElement(PlanningAgentLauncher, {
          activities: recorded,
          selectedGeography: 'Claremont',
          activeParcelCenter: [18.465, -33.98],
          activeErfLabel: 'Erf 4512 (Claremont)',
          onOpenOnMap: (state) => navHandoffs.push(state),
          onActivityRecorded: (entry) => {
            recorded.unshift(entry);
          },
          fetchImpl: mockFetch,
        }),
      );
    });

    // Zero disabled deferred tools exist
    const deferredGroup = container.querySelector('[aria-label="Deferred planning tools"]');
    assert.equal(deferredGroup, null, 'Deferred tools group must not be rendered');
    const disabledUnavailable = Array.from(container.querySelectorAll('button')).filter(
      (b) => b.disabled && /Unavailable/i.test(b.textContent ?? ''),
    );
    assert.equal(disabledUnavailable.length, 0, 'Zero disabled Unavailable tool buttons allowed');
    assert.match(
      container.textContent ?? '',
      new RegExp(`${REGISTERED_TOOL_NAMES.size} active tools`),
    );

    // Click preset button to trigger /api/agent/stream
    const presetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Parcel Due Diligence & Flood Risk'),
    );
    assert.ok(presetBtn, 'Preset button must exist');

    await act(async () => {
      presetBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, '/api/agent/stream');
    assert.equal(fetchCalls[0].body?.mode, 'run');
    assert.deepEqual(fetchCalls[0].body?.center, { lng: 18.465, lat: -33.98 });
    assert.equal(fetchCalls[0].body?.suburb, 'Claremont');
    assert.equal(fetchCalls[0].body?.erfNo, '4512');

    // Planner fallback notice rendered
    assert.match(container.textContent ?? '', /Planner Fallback Active/);
    assert.match(container.textContent ?? '', /MISSING_API_KEY/);

    // Structured tool card rendered via AgentToolCardRenderer (no raw JSON dump)
    const toolCardsContainer = container.querySelector('[data-testid="planning-agent-tool-cards"]');
    assert.ok(toolCardsContainer, 'Structured tool cards container must render');
    assert.match(toolCardsContainer.textContent ?? '', /Flood & Coastal Hazard Pre-Screen/);
    assert.match(toolCardsContainer.textContent ?? '', /310 m/);

    // Real evidence card rendered (never dummy Derived evidence)
    const evidenceBox = container.querySelector('[data-testid="planning-agent-evidence"]');
    assert.ok(evidenceBox, 'Evidence container must render');
    assert.match(evidenceBox.textContent ?? '', /CoCT Catchment & Floodplain Registry/);

    // Advisory answer + statutory disclaimer rendered
    const outputBox = container.querySelector('[data-testid="planning-agent-output"]');
    assert.ok(outputBox, 'Synthesized advisory output box must render');
    assert.match(outputBox.textContent ?? '', /Claremont Erf 4512/);
    assert.match(outputBox.textContent ?? '', /does not constitute municipal approval/i);

    // Scratchpad store populated with extracted GeoJSON feature
    const scratchpad = useAgentScratchpadStore.getState();
    assert.equal(scratchpad.features.features.length, 1);
    assert.equal(scratchpad.features.features[0].geometry.type, 'Polygon');

    // Map handoff button invokes onOpenOnMap with typed camera handoff
    const mapBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Open Overlay on Map'),
    );
    assert.ok(mapBtn, 'Open Overlay on Map button must render');
    await act(async () => {
      mapBtn.click();
    });
    assert.equal(navHandoffs.length, 1);
    assert.equal(navHandoffs[0].mapHandoff?.mode, 'camera');
    if (navHandoffs[0].mapHandoff?.mode === 'camera') {
      assert.deepEqual(navHandoffs[0].mapHandoff.center, [18.465, -33.98]);
    }

    // Activity recorded
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].status, 'success');
    assert.match(recorded[0].toolInvoked, /spatial_buffer/);
  });

  it('synchronizes activeParcelCenter, activeErfLabel, and selectedGeography props into stream payload when parcel changes', async () => {
    const { PlanningAgentLauncher } = await import('../PlanningAgentLauncher.tsx');

    const fetchCalls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({
        url: String(input),
        body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
      });
      return makeSseResponse([
        {
          id: 1,
          event: {
            type: 'done',
            runId: 'run-sync',
            result: {
              traceId: 't-sync',
              plan: { intent: 'zoning_at_point', query: 'q', steps: [] },
              stepResults: [],
              answer: 'Synced advisory summary.',
              evidence: [],
              totalCostCent: 0,
              converged: true,
              badges: [],
            },
          },
        },
      ]);
    }) as typeof fetch;

    await act(async () => {
      root.render(
        React.createElement(PlanningAgentLauncher, {
          activities: [],
          selectedGeography: 'Claremont',
          activeParcelCenter: [18.465, -33.98],
          activeErfLabel: 'Erf 1001 (Claremont)',
          fetchImpl: mockFetch,
        }),
      );
    });

    // Switch parcel and suburb via updated props
    await act(async () => {
      root.render(
        React.createElement(PlanningAgentLauncher, {
          activities: [],
          selectedGeography: 'Sea Point',
          activeParcelCenter: [18.3892, -33.9165],
          activeErfLabel: 'Erf 8842 (Sea Point)',
          fetchImpl: mockFetch,
        }),
      );
    });

    const lngInput = container.querySelector(
      'input[aria-label="Parcel Longitude"]',
    ) as HTMLInputElement | null;
    const latInput = container.querySelector(
      'input[aria-label="Parcel Latitude"]',
    ) as HTMLInputElement | null;
    const subjectInput = container.querySelector(
      'input[aria-label="Active Subject"]',
    ) as HTMLInputElement | null;

    assert.equal(lngInput?.value, '18.3892');
    assert.equal(latInput?.value, '-33.9165');
    assert.equal(subjectInput?.value, 'Erf 8842 (Sea Point)');

    const presetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('500m Spatial Buffer & Parcels'),
    );
    assert.ok(presetBtn);
    await act(async () => {
      presetBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.equal(fetchCalls.length, 1);
    assert.deepEqual(fetchCalls[0].body?.center, { lng: 18.3892, lat: -33.9165 });
    assert.equal(fetchCalls[0].body?.suburb, 'Sea Point');
    assert.equal(fetchCalls[0].body?.erfNo, '8842');
  });

  it('blocks Null Island [0,0] coordinates before calling /api/agent/stream', async () => {
    const { PlanningAgentLauncher } = await import('../PlanningAgentLauncher.tsx');

    let fetchCount = 0;
    const mockFetch = (async () => {
      fetchCount += 1;
      return makeSseResponse([]);
    }) as typeof fetch;

    await act(async () => {
      root.render(
        React.createElement(PlanningAgentLauncher, {
          activities: [],
          selectedGeography: 'Claremont',
          activeParcelCenter: [0, 0],
          fetchImpl: mockFetch,
        }),
      );
    });

    const presetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('500m Spatial Buffer & Parcels'),
    );
    assert.ok(presetBtn);

    await act(async () => {
      presetBtn.click();
    });

    assert.equal(fetchCount, 0, 'Null Island [0,0] must not dispatch fetch');
    const alert = container.querySelector('[role="alert"]');
    assert.ok(alert);
    assert.match(alert.textContent ?? '', /Null Island/i);
  });

  it('cancels an in-flight stream via POST /api/agent/stream/cancel and updates UI status cleanly', async () => {
    const { PlanningAgentLauncher } = await import('../PlanningAgentLauncher.tsx');

    const fetchCalls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    let aborted = false;

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsedBody = init?.body
        ? (JSON.parse(String(init.body)) as Record<string, unknown>)
        : null;
      fetchCalls.push({ url, body: parsedBody });

      if (url === '/api/agent/stream/cancel') {
        return new Response(JSON.stringify({ ok: true, status: 'canceled' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // Return an open stream that stays pending until aborted
      const stream = new ReadableStream<Uint8Array>({
        start() {
          init?.signal?.addEventListener('abort', () => {
            aborted = true;
          });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof fetch;

    await act(async () => {
      root.render(
        React.createElement(PlanningAgentLauncher, {
          activities: [],
          selectedGeography: 'Claremont',
          activeParcelCenter: [18.465, -33.98],
          fetchImpl: mockFetch,
        }),
      );
    });

    const presetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Parcel Due Diligence & Flood Risk'),
    );
    assert.ok(presetBtn);

    await act(async () => {
      presetBtn.click();
      await new Promise((r) => setTimeout(r, 10));
    });

    const cancelBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Cancel Run'),
    );
    assert.ok(cancelBtn, 'Cancel Run button must appear while streaming');

    await act(async () => {
      cancelBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.equal(aborted, true, 'AbortController must abort in-flight stream');
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[0].url, '/api/agent/stream');
    assert.equal(fetchCalls[1].url, '/api/agent/stream/cancel');
    assert.equal(fetchCalls[1].body?.runId, fetchCalls[0].body?.runId);

    const section = container.querySelector('section[aria-label="Planning agent activity"]');
    assert.equal(section?.getAttribute('data-run-status'), 'canceled');
    assert.match(container.textContent ?? '', /canceled by planner/i);
  });
});
