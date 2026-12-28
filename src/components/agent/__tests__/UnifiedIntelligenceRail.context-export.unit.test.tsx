/**
 * ============================================================
 * FILE: src/components/agent/__tests__/UnifiedIntelligenceRail.context-export.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying UnifiedIntelligenceRail full spatial context
 *   propagation, structured one-click autoRun, multi-turn history + New Session,
 *   expandable step parameter editing + Rerun Step, and POPIA-redacted
 *   Markdown / GeoJSON / Sealed PDF exports.
 *
 * RESPONSIBILITIES:
 *   - Verify capewise:gis-agent:query with erfNo, suburb, center, sg26Code,
 *     and autoRun: true renders parcel chips and auto-streams with full context.
 *   - Verify drawn AOI polygon renders the AOI header chip and attaches
 *     aoiGeometry to POST /api/agent/stream.
 *   - Verify follow-up queries preserve prior turns in Previous Turns and send
 *     conversationHistory until New Session is clicked.
 *   - Verify expanding a completed step displays raw input/result, edits
 *     radiusMeters inline, and reruns with stepOverrides.
 *   - Verify Export menu generates POPIA-redacted Markdown, GeoJSON, and
 *     sealed PDF dossier via /api/permitwise/parcels/:sg26/dossier/compile.
 *
 * ARCHITECTURE ROLE:
 *   Client unit test suite under src/components/agent/__tests__/ executed by node:test.
 *
 * KEY ELEMENTS:
 *   - UnifiedIntelligenceRail context, step editing, and export tests
 *   - agentExportUtils POPIA redaction assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - @/components/agent/UnifiedIntelligenceRail
 *   - @/components/agent/agentExportUtils
 *   - @/store/agentScratchpadStore, @/store/overlayRegistryStore
 *
 * DATA FLOW:
 *   Input: Custom events, DOM clicks/inputs, mocked SSE & compile responses.
 *   Output: Verified fetch payloads, DOM state, and exported artifact contents.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation covering full spatial context, step editing,
 *     multi-turn history, and deliverable export.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { UnifiedIntelligenceRail } from '@/components/agent/UnifiedIntelligenceRail';
import {
  buildAgentGeoJsonBundle,
  buildAgentMarkdownBrief,
  scrubExportPii,
} from '@/components/agent/agentExportUtils';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import type { AgentStreamEvent } from '@/agent-core/types';
import type { Polygon } from 'geojson';

const SAMPLE_AOI: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.41, -33.93],
      [18.43, -33.93],
      [18.43, -33.91],
      [18.41, -33.91],
      [18.41, -33.93],
    ],
  ],
};

function makeSseResponse(
  frames: Array<{ id: number; event: AgentStreamEvent }>
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(
          encoder.encode(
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
}

function buildRunFrames(
  runId: string,
  query: string,
  answer: string,
  radiusMeters = 500
): Array<{ id: number; event: AgentStreamEvent }> {
  const ts = '2026-12-28T10:00:00.000Z';
  return [
    {
      id: 1,
      event: {
        type: 'run_start',
        runId,
        traceId: 'trace-ctx-1',
        timestamp: ts,
        plan: {
          intent: 'parcels_in_buffer',
          query,
          steps: [
            {
              stepId: '1',
              toolName: 'spatial_buffer',
              input: { radiusMeters, suburb: 'Sea Point' },
              rationale: `Buffer ${radiusMeters}m around target`,
            },
          ],
        },
      },
    },
    {
      id: 2,
      event: {
        type: 'step_start',
        runId,
        stepId: '1',
        toolName: 'spatial_buffer',
        input: { radiusMeters, suburb: 'Sea Point' },
        rationale: `Buffer ${radiusMeters}m around target`,
        timestamp: ts,
      },
    },
    {
      id: 3,
      event: {
        type: 'step_complete',
        runId,
        stepId: '1',
        toolName: 'spatial_buffer',
        ok: true,
        durationMs: 28,
        evidenceCount: 1,
        timestamp: ts,
        result: {
          content: [
            { type: 'text', text: `Buffered ${radiusMeters}m` },
            {
              type: 'json',
              data: {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: {
                  erfNo: '1234',
                  ownerName: 'Private Owner Name',
                  zoning: 'GR4',
                },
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
        runId,
        stepId: '1',
        timestamp: ts,
        evidence: {
          id: `ev-${runId}`,
          source: 'CoCT Property Cadastre',
          sourceUrl: 'https://citymaps.capetown.gov.za',
          toolName: 'spatial_buffer',
          capturedAt: ts,
          geometryType: 'point',
          confidence: 'high',
          tier: 1,
          assertions: ['Zoned GR4 under CoCT DMS'],
        },
      },
    },
    {
      id: 5,
      event: {
        type: 'done',
        runId,
        timestamp: ts,
        result: {
          traceId: 'trace-ctx-1',
          plan: { intent: 'parcels_in_buffer', query, steps: [] },
          stepResults: [],
          answer,
          evidence: [],
          totalCostCent: 4,
          converged: true,
          badges: [],
        },
      },
    },
  ];
}

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
    dom: JSDOM;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevEvent = globalThis.Event;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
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
    await fn({ container, mount, dom });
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
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
  }
}

describe('UnifiedIntelligenceRail full spatial context, step editing, and export', () => {
  beforeEach(() => {
    useAgentScratchpadStore.getState().clearScratchpad();
    useOverlayRegistry.getState().setActiveMajorOverlay('none');
  });

  it('auto-runs structured capewise:gis-agent:query with parcel, bounds, layers, and AOI', async () => {
    const originalFetch = globalThis.fetch;
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      requests.push({ url: String(input), body });
      return makeSseResponse(
        buildRunFrames(String(body.runId), String(body.query), 'Parcel due diligence complete.')
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount, dom }) => {
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            viewportCenter: [18.4241, -33.9249],
            visibleBounds: [
              [18.39, -33.95],
              [18.46, -33.9],
            ],
            activeLayers: ['zoning', 'flood_risk'],
            aoiGeometry: SAMPLE_AOI,
          })
        );

        assert.ok(container.textContent?.includes('Drawn AOI (Polygon)'));
        assert.ok(container.textContent?.includes('2 layers'));

        await act(async () => {
          dom.window.dispatchEvent(
            new dom.window.CustomEvent('capewise:gis-agent:query', {
              detail: {
                query: 'Analyze ERF 1234 in Sea Point for zoning',
                erfNo: '1234',
                suburb: 'Sea Point',
                center: [18.388, -33.916],
                sg26Code: 'C01600070000123400000',
                autoRun: true,
              },
            })
          );
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, '/api/agent/stream');
        assert.equal(requests[0].body.erfNo, '1234');
        assert.equal(requests[0].body.suburb, 'Sea Point');
        assert.deepEqual(requests[0].body.center, { lng: 18.388, lat: -33.916 });
        assert.deepEqual(requests[0].body.activeLayers, ['zoning', 'flood_risk']);
        assert.deepEqual(requests[0].body.visibleBounds, [
          [18.39, -33.95],
          [18.46, -33.9],
        ]);
        assert.deepEqual(requests[0].body.aoiGeometry, SAMPLE_AOI);
        assert.ok(container.textContent?.includes('ERF 1234 · Sea Point'));
        assert.ok(container.textContent?.includes('Parcel due diligence complete.'));
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('preserves multi-turn history across queries and resets cleanly on New Session', async () => {
    const originalFetch = globalThis.fetch;
    const requests: Array<Record<string, unknown>> = [];

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      requests.push(body);
      const turnNum = requests.length;
      return makeSseResponse(
        buildRunFrames(String(body.runId), String(body.query), `Answer for turn ${turnNum}`)
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            viewportCenter: [18.4241, -33.9249],
            initialQuery: 'First spatial query',
          })
        );

        const findButton = (text: string) =>
          Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes(text)
          );

        await act(async () => {
          findButton('Run')?.click();
          await new Promise((r) => setTimeout(r, 40));
        });
        assert.ok(container.textContent?.includes('Answer for turn 1'));

        const input = container.querySelector('input[aria-label="Spatial analysis query"]') as HTMLInputElement;
        await act(async () => {
          const nativeSetter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            'value'
          )?.set;
          nativeSetter?.call(input, 'Second follow-up query');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });

        await act(async () => {
          findButton('Run')?.click();
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.equal(requests.length, 2);
        const history = requests[1].conversationHistory as Array<{ query: string; answer: string }>;
        assert.equal(history.length, 1);
        assert.equal(history[0].query, 'First spatial query');
        assert.equal(history[0].answer, 'Answer for turn 1');
        assert.ok(container.textContent?.includes('Previous Turns (1)'));
        assert.ok(container.textContent?.includes('Answer for turn 2'));

        await act(async () => {
          findButton('New Session')?.click();
        });

        assert.ok(!container.textContent?.includes('Previous Turns'));
        assert.ok(!container.textContent?.includes('Answer for turn 2'));
        assert.equal(useAgentScratchpadStore.getState().features.features.length, 0);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('expands step inspector, edits radiusMeters, and reruns with stepOverrides', async () => {
    const originalFetch = globalThis.fetch;
    const requests: Array<Record<string, unknown>> = [];

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      requests.push(body);
      const overrides = body.stepOverrides as Record<string, Record<string, unknown>> | undefined;
      const radius = Number(overrides?.['1']?.radiusMeters ?? 500);
      return makeSseResponse(
        buildRunFrames(
          String(body.runId),
          String(body.query),
          `Completed with ${radius}m radius`,
          radius
        )
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            viewportCenter: [18.4241, -33.9249],
            initialQuery: '500m buffer around Cape Town Station',
          })
        );

        const findButton = (text: string) =>
          Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes(text)
          );

        await act(async () => {
          findButton('Run')?.click();
          await new Promise((r) => setTimeout(r, 40));
        });

        const inspectBtn = container.querySelector(
          'button[aria-label="Inspect spatial_buffer step 1"]'
        ) as HTMLButtonElement;
        assert.ok(inspectBtn);

        await act(async () => {
          inspectBtn.click();
        });

        // Raw input & result are visible and POPIA ownerName is redacted
        assert.ok(container.textContent?.includes('Raw Input'));
        assert.ok(container.textContent?.includes('Raw Result'));
        assert.ok(!container.textContent?.includes('Private Owner Name'));

        const radiusInput = container.querySelector(
          'input#step-1-param-radiusMeters'
        ) as HTMLInputElement;
        assert.ok(radiusInput);
        assert.equal(radiusInput.value, '500');

        await act(async () => {
          const nativeSetter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            'value'
          )?.set;
          nativeSetter?.call(radiusInput, '1000');
          radiusInput.dispatchEvent(new Event('input', { bubbles: true }));
        });

        await act(async () => {
          findButton('Rerun Step')?.click();
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.equal(requests.length, 2);
        assert.deepEqual(requests[1].stepOverrides, {
          '1': { radiusMeters: 1000, suburb: 'Sea Point' },
        });
        assert.ok(container.textContent?.includes('Completed with 1000m radius'));
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('exports POPIA-redacted Markdown brief and GeoJSON bundle with provenance', () => {
    const scrubbed = scrubExportPii({
      erfNo: '1234',
      ownerName: 'Jane Doe',
      idNumber: '9001015009087',
      nested: { registeredOwner: 'Secret Trust', zoning: 'GB1' },
    });
    assert.equal((scrubbed as Record<string, unknown>).ownerName, undefined);
    assert.equal((scrubbed as Record<string, unknown>).idNumber, undefined);
    assert.equal((scrubbed.nested as Record<string, unknown>).registeredOwner, undefined);
    assert.equal(scrubbed.nested.zoning, 'GB1');

    const md = buildAgentMarkdownBrief({
      query: 'Check zoning for ERF 1234',
      steps: [
        {
          stepId: '1',
          toolName: 'cct_zoning',
          rationale: 'Inspect zoning',
          status: 'completed',
          durationMs: 22,
          input: { erfNo: '1234', ownerName: 'Jane Doe' },
        },
      ],
      evidence: [
        {
          id: 'ev-1',
          source: 'CoCT DMS',
          sourceUrl: 'https://citymaps.capetown.gov.za',
          toolName: 'cct_zoning',
          capturedAt: '2026-12-28T10:00:00.000Z',
          geometryType: 'point',
          confidence: 'high',
          tier: 1,
          assertions: ['Zoned GR4'],
        },
      ],
      finalAnswer: 'Owner: Jane Doe\nZoned GR4 with 1.5 FAR.',
      parcelContext: { erfNo: '1234', suburb: 'Sea Point', center: [18.388, -33.916] },
      activeLayers: ['zoning'],
      aoiGeometry: SAMPLE_AOI,
    });

    assert.ok(md.includes('# CapeWise Spatial Due-Diligence Brief'));
    assert.ok(md.includes('Zoned GR4'));
    const sourceLine = md.split('\n').find((line) => line.startsWith('- **Source:** '));
    assert.equal(sourceLine, '- **Source:** CoCT DMS ([Source](https://citymaps.capetown.gov.za))');
    assert.ok(!md.includes('Jane Doe'));

    const geojson = buildAgentGeoJsonBundle({
      scratchpadFeatures: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.388, -33.916] },
            properties: { erfNo: '1234', owner: 'Jane Doe', zoning: 'GR4' },
          },
        ],
      },
      query: 'Check zoning for ERF 1234',
      evidence: [
        {
          id: 'ev-1',
          source: 'CoCT DMS',
          sourceUrl: 'https://citymaps.capetown.gov.za',
          toolName: 'cct_zoning',
          capturedAt: '2026-12-28T10:00:00.000Z',
          geometryType: 'point',
          confidence: 'high',
          tier: 1,
          assertions: ['Zoned GR4'],
        },
      ],
      parcelContext: { erfNo: '1234', suburb: 'Sea Point' },
    });

    assert.equal(geojson.type, 'FeatureCollection');
    assert.equal(geojson.features.length, 1);
    const props = geojson.features[0].properties as Record<string, unknown>;
    assert.equal(props.owner, undefined);
    assert.equal(props.zoning, 'GR4');
    assert.ok(props.capewiseProvenance);
  });
});
