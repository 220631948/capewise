/**
 * ============================================================
 * FILE: src/hooks/__tests__/usePlanningWorkspace.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying AbortController cancellation, URL query parameter
 *   synchronization (?suburb= and ?erf=), and working Retry recovery in
 *   src/hooks/usePlanningWorkspace.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify initial workspace fetch reads ?suburb= and ?erf= from URL
 *   - Verify changing suburb/erf updates URL query params and aborts stale requests
 *   - Verify retry() re-issues the request preserving suburb & erfId and clears errors
 *
 * ARCHITECTURE ROLE:
 *   Client hook regression suite auto-discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 + MemoryRouter hook harness
 *   - Deferred fetch mocks inspecting AbortSignal state
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../usePlanningWorkspace
 *
 * DATA FLOW:
 *   Input: initial URL query params, setSuburb/setErfId/retry calls, deferred fetch responses
 *   Output: assertions on workspace state, error recovery, AbortSignal.aborted, and URL params
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation for unified planning workspace hook.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { MemoryRouter, useLocation } from 'react-router';
import type { PlanningWorkspaceResponse } from '@/types/planning';
import type { UsePlanningWorkspaceResult } from '../usePlanningWorkspace';

after(async () => {
  try {
    const [{ terminate }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('@/lib/firebase'),
    ]);
    if (db) await terminate(db);
  } catch {
    // Firestore was not initialized or already terminated
  }
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeWorkspaceFixture(suburb: string, erfId?: string | null): PlanningWorkspaceResponse {
  const baseProv = {
    source: 'Test Source',
    custodian: 'Test Custodian',
    lastUpdated: '2026-12-27',
    version: '1.0',
    availability: 'live' as const,
  };
  return {
    success: true,
    suburb,
    suburbStats: null,
    center: [18.389, -33.916],
    activeParcel: erfId
      ? {
          id: `cct-${erfId}`,
          erfNumber: erfId,
          allotmentArea: suburb,
          address: `Erf ${erfId}, ${suburb}`,
          suburb,
          zoning: 'GR2',
          areaSqm: 650,
          center: { lng: 18.389, lat: -33.916 },
          status: 'live',
        }
      : null,
    commercialClearanceApproved: false,
    generatedAt: '2026-12-27T12:00:00.000Z',
    tenantId: 'tenant-alpha',
    studios: {
      observatory: { metrics: [], provenance: baseProv },
      housing: { scores: [], provenance: baseProv },
      infrastructure: {
        result: {
          id: 'sc-1',
          input: {
            scenarioName: 'Baseline',
            targetSuburbOrDistrict: suburb,
            projectedNewUnits: 120,
            projectedNewPopulation: 372,
            targetDensityUnitsPerHa: 45,
            implementationYear: 2028,
          },
          baseline: {
            existingPopulation: 12000,
            existingUnits: 4000,
            existingWaterKlDay: 1800,
            existingPowerMva: 14,
          },
          projected: {
            waterDailyDemandKilolitres: 56,
            waterBaselineComparisonDeltaPct: 3.1,
            sanitationDailyEffluentKilolitres: 45,
            sanitationBaselineDeltaPct: 3.1,
            peakElectricityDemandMva: 0.42,
            solidWasteWeeklyTonnes: 1.8,
            requiredSchoolClassrooms: 2,
            requiredPrimaryHealthCareHoursWeekly: 18,
            bottlenecksIdentified: [],
          },
          differenceSummary: 'Baseline scenario.',
          confidenceScore: 0.78,
          generatedAt: '2026-12-27T12:00:00.000Z',
          tenantId: 'tenant-alpha',
        },
        provenance: baseProv,
      },
      accessibility: { profile: null, provenance: baseProv },
      change: { observations: [], provenance: baseProv },
      hotspots: { clusters: [], provenance: { ...baseProv, availability: 'gated' } },
      climate: { profile: null, provenance: { ...baseProv, availability: 'gated' } },
      community: { submissions: [], provenance: { ...baseProv, availability: 'empty' } },
      screening: { assessment: null, provenance: { ...baseProv, availability: 'empty' } },
      reports: { provenance: baseProv },
      taxUdz: { provenance: baseProv },
    },
    agentActivities: [],
  };
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/planning',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'HTMLElement',
    'Element',
    'Node',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

async function mountWorkspaceHook(
  container: HTMLElement,
  initialEntry: string,
  fetchImpl: typeof fetch,
) {
  const [{ createRoot }, { usePlanningWorkspace }] = await Promise.all([
    import('react-dom/client'),
    import('../usePlanningWorkspace'),
  ]);

  let hookRef!: UsePlanningWorkspaceResult;
  let currentSearch = '';

  function Harness() {
    const loc = useLocation();
    currentSearch = loc.search;
    hookRef = usePlanningWorkspace({
      getIdToken: async () => 'test-bearer-token',
      fetchImpl,
    });
    return null;
  }

  let root!: Root;
  await act(async () => {
    root = createRoot(container);
    root.render(
      React.createElement(
        MemoryRouter,
        { initialEntries: [initialEntry] },
        React.createElement(Harness),
      ),
    );
  });

  return {
    get state() {
      return hookRef;
    },
    get search() {
      return currentSearch;
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

test('usePlanningWorkspace hydrates from ?suburb= and ?erf=, aborts stale requests on change, and syncs URL', async () => {
  const dom = setupDom();
  try {
    const calls: Array<{ url: string; signal?: AbortSignal; authHeader: string | null }> = [];
    const first = createDeferred<Response>();
    const second = createDeferred<Response>();

    const fetchImpl: typeof fetch = (input, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        signal: init?.signal ?? undefined,
        authHeader: headers.get('Authorization'),
      });
      return calls.length === 1 ? first.promise : second.promise;
    };

    const harness = await mountWorkspaceHook(
      dom.container,
      '/app/planning?suburb=Sea+Point&erf=12345',
      fetchImpl,
    );

    assert.equal(calls.length, 1);
    assert(calls[0].url.includes('suburb=Sea+Point'));
    assert(calls[0].url.includes('erfId=12345'));
    assert.equal(calls[0].authHeader, 'Bearer test-bearer-token');
    assert.equal(calls[0].signal?.aborted, false);

    // Switch suburb while first request is still in flight
    await act(async () => {
      harness.state.setSuburb('Bellville');
    });

    assert.equal(calls[0].signal?.aborted, true, 'Stale request must be aborted on suburb change');
    assert.equal(calls.length, 2);
    assert(calls[1].url.includes('suburb=Bellville'));
    assert(harness.search.includes('suburb=Bellville'));

    // Resolve second request
    await act(async () => {
      second.resolve(
        new Response(JSON.stringify(makeWorkspaceFixture('Bellville', '12345')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await second.promise;
    });

    assert.equal(harness.state.workspace?.suburb, 'Bellville');
    assert.equal(harness.state.error, null);
    assert.equal(harness.state.isLoading, false);

    await harness.unmount();
  } finally {
    dom.cleanup();
  }
});

test('usePlanningWorkspace retry() re-issues request preserving suburb and erfId and recovers from error', async () => {
  const dom = setupDom();
  try {
    const urls: string[] = [];
    let attempt = 0;

    const fetchImpl: typeof fetch = async (input) => {
      urls.push(String(input));
      attempt += 1;
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: 'Upstream temporarily unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(makeWorkspaceFixture('Claremont', '8842')), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const harness = await mountWorkspaceHook(
      dom.container,
      '/app/planning?suburb=Claremont&erf=8842',
      fetchImpl,
    );

    assert.equal(urls.length, 1);
    assert.equal(harness.state.error, 'Upstream temporarily unavailable');
    assert.equal(harness.state.workspace, null);

    await act(async () => {
      harness.state.retry();
    });

    assert.equal(urls.length, 2);
    assert.equal(urls[1], urls[0], 'Retry must preserve suburb and erfId query params');
    assert.equal(harness.state.error, null);
    assert.equal(harness.state.workspace?.suburb, 'Claremont');
    assert.equal(harness.state.workspace?.activeParcel?.erfNumber, '8842');

    await harness.unmount();
  } finally {
    dom.cleanup();
  }
});

test('usePlanningWorkspace changing infraUnits calls only GET /api/planning/infrastructure-scenario and patches studios.infrastructure', async () => {
  const dom = setupDom();
  try {
    const [{ createRoot }, { usePlanningWorkspace }] = await Promise.all([
      import('react-dom/client'),
      import('../usePlanningWorkspace'),
    ]);

    const calls: Array<{ url: string; signal?: AbortSignal; authHeader: string | null }> = [];
    const scenarioFirst = createDeferred<Response>();
    const scenarioSecond = createDeferred<Response>();
    let scenarioCallIndex = 0;

    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        signal: init?.signal ?? undefined,
        authHeader: headers.get('Authorization'),
      });
      if (url.startsWith('/api/planning/workspace')) {
        return new Response(JSON.stringify(makeWorkspaceFixture('Sea Point', '12345')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      scenarioCallIndex += 1;
      return scenarioCallIndex === 1 ? scenarioFirst.promise : scenarioSecond.promise;
    };

    let hookRef!: UsePlanningWorkspaceResult;
    let setUnitsFn!: (units: number) => void;

    function Harness() {
      const [units, setUnits] = React.useState(120);
      setUnitsFn = setUnits;
      hookRef = usePlanningWorkspace({
        infraUnits: units,
        getIdToken: async () => 'test-bearer-token',
        fetchImpl,
      });
      return null;
    }

    let root!: Root;
    await act(async () => {
      root = createRoot(dom.container);
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/planning?suburb=Sea+Point&erf=12345'] },
          React.createElement(Harness),
        ),
      );
    });

    assert.equal(calls.length, 1);
    assert(calls[0].url.startsWith('/api/planning/workspace?'));
    assert.equal(hookRef.workspace?.studios.infrastructure.result.input.projectedNewUnits, 120);
    const originalObservatory = hookRef.workspace?.studios.observatory;

    // First infraUnits update -> calls only /api/planning/infrastructure-scenario
    await act(async () => {
      setUnitsFn(250);
    });

    assert.equal(calls.length, 2);
    assert(calls[1].url.startsWith('/api/planning/infrastructure-scenario?'));
    assert(calls[1].url.includes('suburb=Sea+Point'));
    assert(calls[1].url.includes('infraUnits=250'));
    assert.equal(calls[1].authHeader, 'Bearer test-bearer-token');

    // Second infraUnits update while first scenario is in flight -> aborts first scenario
    await act(async () => {
      setUnitsFn(400);
    });

    assert.equal(calls[1].signal?.aborted, true, 'Stale scenario request must be aborted');
    assert.equal(calls.length, 3);
    assert(calls[2].url.startsWith('/api/planning/infrastructure-scenario?'));
    assert(calls[2].url.includes('infraUnits=400'));

    const updatedFixture = makeWorkspaceFixture('Sea Point', '12345').studios.infrastructure;
    updatedFixture.result.id = 'sc-400';
    updatedFixture.result.input.projectedNewUnits = 400;
    updatedFixture.result.differenceSummary = 'Updated 400-unit scenario.';

    await act(async () => {
      scenarioSecond.resolve(
        new Response(
          JSON.stringify({
            success: true,
            suburb: 'Sea Point',
            generatedAt: '2026-12-27T12:05:00.000Z',
            tenantId: 'tenant-alpha',
            result: updatedFixture.result,
            provenance: updatedFixture.provenance,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await scenarioSecond.promise;
    });

    // Zero additional calls to /api/planning/workspace
    const workspaceCalls = calls.filter((c) => c.url.startsWith('/api/planning/workspace'));
    assert.equal(workspaceCalls.length, 1);
    assert.equal(hookRef.workspace?.studios.infrastructure.result.id, 'sc-400');
    assert.equal(hookRef.workspace?.studios.infrastructure.result.input.projectedNewUnits, 400);
    assert.strictEqual(
      hookRef.workspace?.studios.observatory,
      originalObservatory,
      'Other studios must remain untouched',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    dom.cleanup();
  }
});
