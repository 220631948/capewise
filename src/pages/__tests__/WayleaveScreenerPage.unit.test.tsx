/**
 * ============================================================
 * FILE: src/pages/__tests__/WayleaveScreenerPage.unit.test.tsx
 * PURPOSE:
 *   Unit and interactive JSDOM tests for the public /wayleave-screener
 *   B2B acquisition funnel and CorridorWayleavePanel B2B upgrade card.
 *
 * RESPONSIBILITIES:
 *   - Verify /wayleave-screener route registration in src/App.tsx under
 *     AppRouteShell and in PUBLIC_TOOL_ROUTE_TABLE
 *   - Verify validateCorridorLineString and parseCorridorCoordinatesInput
 *     error handling (Null Island, <2 vertices, out-of-bounds, invalid JSON)
 *   - Verify preset screening renders aggregate trench length, homes passed,
 *     four conflict layer badges, CORRIDOR_WAYLEAVE_DISCLAIMER, and blurred
 *     itemized conflict/BoQ teaser
 *   - Verify fail-closed 'unverified' rendering when upstream layers fail
 *   - Verify inline work-email submission to POST /api/leads/interest with
 *     sanitized source="wayleave-screener", trench length, and conflict count
 *     metadata, plus truthful loading, success, and error states
 *   - Verify CorridorWayleavePanel renders Team, Enterprise, and credit-pack
 *     pricing from planCatalog.ts with prefilled /pilot and /pricing links
 *   - Verify COCT_COMMERCIAL_CLEARANCE_APPROVED and WD_STAT_01_NO_PI_CLEARED
 *     remain false
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, react-dom/server, react-router, jsdom
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { WayleaveScreenerPage } from '@/pages/WayleaveScreenerPage';
import { CorridorWayleavePanel } from '@/components/map/corridor/CorridorWayleavePanel';
import { PUBLIC_TOOL_ROUTE_TABLE } from '@/config/appRouteTable';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  WAYLEAVE_UNSCREENED_COVERAGE_GAPS,
  validateCorridorLineString,
  type CorridorWayleaveScreeningResult,
} from '@/services/corridor/corridorWayleaveService';
import { PLAN_CATALOG, listCreditPacks } from '@/services/billing/planCatalog';
import { formatZar } from '@/utils/formatters';
import {
  buildWayleaveLeadPayload,
  parseCorridorCoordinatesInput,
} from '@/utils/wayleaveScreenerHelpers';

const REPO_ROOT = path.resolve(process.cwd());

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createCorridorMockFetch(options: {
  failUpstreamLayers?: boolean;
  truncateRailwayZeroOverlap?: boolean;
  leadResponseStatus?: number;
  leadErrorMessage?: string;
  onLeadRequest?: (url: string, body: Record<string, unknown>) => void;
}) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input.toString();
    const url = decodeURIComponent(rawUrl);

    if (rawUrl.includes('/api/leads/interest')) {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      options.onLeadRequest?.(rawUrl, body);
      const status = options.leadResponseStatus ?? 200;
      if (status >= 400) {
        return makeJsonResponse(
          { success: false, error: options.leadErrorMessage ?? 'Lead store unavailable.' },
          status,
        );
      }
      return makeJsonResponse({ success: true, id: 'lead-wayleave-1' }, 200);
    }

    if (options.failUpstreamLayers) {
      return makeJsonResponse({ error: 'Service unavailable' }, 503);
    }

    // Address points (ODP_SPLIT_6/1)
    if (url.includes('ODP_SPLIT_6') && url.includes('/1/query')) {
      return makeJsonResponse({
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', geometry: { type: 'Point', coordinates: [18.47002, -33.961] }, properties: { OBJECTID: 1 } },
          { type: 'Feature', geometry: { type: 'Point', coordinates: [18.46998, -33.9645] }, properties: { OBJECTID: 2 } },
          { type: 'Feature', geometry: { type: 'Point', coordinates: [18.47001, -33.968] }, properties: { OBJECTID: 3 } },
        ],
      });
    }

    // Road centerline (ODP_SPLIT_6/8)
    if (url.includes('ODP_SPLIT_6') && url.includes('/8/query')) {
      return makeJsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [
                [18.47, -33.96],
                [18.47, -33.969],
              ],
            },
            properties: { STR_NAME: 'Main Road' },
          },
        ],
      });
    }

    // Railway (ODP_SPLIT_12/5) — truncated zero-overlap or conflict intersecting centerline
    if (url.includes('ODP_SPLIT_12') && url.includes('/5/query')) {
      if (options.truncateRailwayZeroOverlap) {
        return makeJsonResponse({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [],
        });
      }
      return makeJsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [
                [18.4695, -33.9645],
                [18.4705, -33.9645],
              ],
            },
            properties: { LINE_NAME: 'Southern Line Crossing' },
          },
        ],
      });
    }

    // Wetlands, Heritage, Substations — clear
    return makeJsonResponse({ type: 'FeatureCollection', features: [] });
  };
}

function setNativeValue(
  dom: JSDOM,
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): void {
  const proto =
    el.tagName === 'TEXTAREA'
      ? dom.window.HTMLTextAreaElement.prototype
      : dom.window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

async function withWayleaveDom(
  fetchImpl: typeof fetch,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/wayleave-screener',
  });

  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    fetch: g.fetch,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.fetch = fetchImpl;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/wayleave-screener'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/wayleave-screener',
              element: React.createElement(WayleaveScreenerPage),
            }),
          ),
        ),
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = saved.window;
    g.document = saved.document;
    g.fetch = saved.fetch;
    g.IS_REACT_ACT_ENVIRONMENT = saved.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
}

describe('WayleaveScreenerPage — routing, compliance flags & validation', () => {
  it('registers /wayleave-screener in src/App.tsx under AppRouteShell and in PUBLIC_TOOL_ROUTE_TABLE', () => {
    const appSource = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    const publicToolsBlock = appSource.match(
      /<Route element=\{<AppRouteShell \/>\}>([\s\S]*?)<\/Route>/,
    );
    assert.ok(publicToolsBlock, 'App.tsx must define the public tools <Route element={<AppRouteShell />}> block');
    assert.ok(
      publicToolsBlock[1].includes('path="/wayleave-screener"'),
      'App.tsx must mount /wayleave-screener under AppRouteShell',
    );

    const tableEntry = PUBLIC_TOOL_ROUTE_TABLE.find((entry) => entry.fullPath === '/wayleave-screener');
    assert.ok(tableEntry, 'PUBLIC_TOOL_ROUTE_TABLE must include /wayleave-screener');
    assert.strictEqual(tableEntry.guard, 'public');
    assert.strictEqual(tableEntry.disposition, 'nav');
  });

  it('keeps commercial clearance and PI compliance flags set to false', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
  });

  it('validates pasted EPSG:4326 LineStrings and surfaces validateCorridorLineString errors', () => {
    // Rejects Null-Island [0, 0]
    assert.throws(
      () => parseCorridorCoordinatesInput('18.4700, -33.9600\n0, 0'),
      /Null-Island/i,
    );
    assert.throws(
      () => validateCorridorLineString([[18.47, -33.96], [0, 0]]),
      /Null-Island/i,
    );
    // Rejects < 2 vertices
    assert.throws(
      () => parseCorridorCoordinatesInput('18.4700, -33.9600'),
      /at least 2/i,
    );
    // Rejects out-of-bounds EPSG:4326
    assert.throws(
      () => parseCorridorCoordinatesInput('[[18.47, -33.96], [220, -33.97]]'),
      /EPSG:4326/i,
    );
    // Rejects malformed JSON
    assert.throws(
      () => parseCorridorCoordinatesInput('{not valid json'),
      /Invalid JSON/i,
    );
    // Accepts GeoJSON LineString
    const parsed = parseCorridorCoordinatesInput(
      JSON.stringify({
        type: 'LineString',
        coordinates: [
          [18.47, -33.96],
          [18.47, -33.969],
        ],
      }),
    );
    assert.deepStrictEqual(parsed, [
      [18.47, -33.96],
      [18.47, -33.969],
    ]);
  });
});

describe('WayleaveScreenerPage — interactive screening, fail-closed unverified & B2B lead gate', () => {
  it('screens a preset corridor, renders free summary + blurred teaser, and posts sanitized lead metadata to /api/leads/interest', async () => {
    const leadCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = createCorridorMockFetch({
      onLeadRequest: (url, body) => leadCalls.push({ url, body }),
    });

    await withWayleaveDom(mockFetch, async ({ dom, container }) => {
      assert.ok(
        container.textContent?.includes(CORRIDOR_WAYLEAVE_DISCLAIMER),
        'CORRIDOR_WAYLEAVE_DISCLAIMER must be displayed on /wayleave-screener',
      );
      assert.ok(
        container.querySelector('a[href="/app/map"]'),
        'WayleaveScreenerPage must link to /app/map for interactive polyline drawing',
      );

      // Run screen using default preset
      const runBtn = container.querySelector('[data-testid="run-wayleave-screen-btn"]') as HTMLButtonElement | null;
      assert.ok(runBtn, 'Run Wayleave Screen button must render');

      await act(async () => {
        runBtn.click();
      });

      // Verify free aggregate summary & four conflict badges
      const trenchMetric = container.querySelector('[data-testid="metric-trench-length"]');
      const homesMetric = container.querySelector('[data-testid="metric-homes-passed"]');
      assert.ok(trenchMetric?.textContent?.includes('m'), 'Geodesic trench length must render');
      assert.strictEqual(homesMetric?.textContent?.trim(), '3', 'Aggregate homes passed must render');

      for (const key of [
        'railway',
        'wetlands',
        'floodLinesAndRiskAreas',
        'heritage',
        'electricitySubstations',
      ]) {
        assert.ok(
          container.querySelector(`[data-testid="conflict-layer-${key}"]`),
          `Conflict layer badge for ${key} must render`,
        );
      }
      assert.ok(
        container.querySelector('[data-testid="conflict-layer-railway"]')?.textContent?.includes('Conflict (1)'),
        'Railway conflict count must render',
      );
      // Heritage outside mapped ODP_SPLIT_3/3 must render No mapped overlap, never green Clear
      const heritageCardText =
        container.querySelector('[data-testid="conflict-layer-heritage"]')?.textContent ?? '';
      assert.ok(
        heritageCardText.includes('No mapped overlap'),
        'Heritage outside mapped HPOZ must display No mapped overlap',
      );
      assert.ok(
        !heritageCardText.includes('Clear'),
        'Heritage outside mapped HPOZ must never display Clear',
      );
      // Statutory triggers & unscreened coverage disclosure must render
      assert.ok(
        container.querySelector('[data-testid="statutory-trigger-nhra-s38-1-a"]'),
        'Preset > 300 m must render NHRA Section 38(1)(a) trigger',
      );
      const unscreenedText =
        container.querySelector('[data-testid="unscreened-coverage-section"]')?.textContent ?? '';
      assert.ok(
        unscreenedText.includes('Underground Municipal Utilities') &&
          unscreenedText.includes('SANRAL'),
        'Unscreened utilities and non-municipal road authorities must render',
      );

      // Itemized markers & BoQ section must be blurred prior to lead submission
      const teaser = container.querySelector('[data-testid="blurred-teaser-content"]');
      assert.strictEqual(teaser?.getAttribute('data-blurred'), 'true');
      assert.ok(teaser?.className.includes('blur-sm'), 'Teaser must be blurred before lead submission');

      // Submit inline work-email lead form
      const emailInput = container.querySelector('#wayleave-lead-email') as HTMLInputElement | null;
      const noteInput = container.querySelector('#wayleave-lead-note') as HTMLInputElement | null;
      const leadSubmitBtn = container.querySelector('[data-testid="wayleave-lead-submit-btn"]') as HTMLButtonElement | null;
      assert.ok(emailInput && noteInput && leadSubmitBtn, 'Inline lead form controls must render');

      await act(async () => {
        setNativeValue(dom, emailInput, 'engineering@capefibre.co.za');
        setNativeValue(dom, noteInput, '15-seat civil team screening 4 corridors');
      });

      await act(async () => {
        leadSubmitBtn.click();
      });

      assert.strictEqual(leadCalls.length, 1, 'Submitting work email must POST once to /api/leads/interest');
      assert.strictEqual(leadCalls[0].url, '/api/leads/interest');
      assert.strictEqual(leadCalls[0].body.source, 'wayleave-screener');
      assert.strictEqual(leadCalls[0].body.email, 'engineering@capefibre.co.za');
      assert.strictEqual(leadCalls[0].body.conflictCount, 1);
      assert.ok(
        typeof leadCalls[0].body.trenchLengthMeters === 'number' &&
          (leadCalls[0].body.trenchLengthMeters as number) > 900,
        'Payload must include geodesic trenchLengthMeters metadata',
      );
      assert.ok(
        String(leadCalls[0].body.note).includes('Conflict layers: 1/5'),
        'Sanitized lead note must include conflict count metadata',
      );
      assert.strictEqual(leadCalls[0].body.statutoryTriggerCount, 1);
      assert.ok(
        String(leadCalls[0].body.note).includes('Statutory triggers: 1'),
        'Sanitized lead note must include statutory trigger count',
      );

      // Verify truthful confirmation state and unblurred teaser
      const successBanner = container.querySelector('[data-testid="lead-success-banner"]');
      assert.ok(successBanner, 'Lead success confirmation must render');
      assert.ok(
        successBanner.textContent?.includes('No payment has been taken'),
        'Confirmation copy must stay truthful without checkout or SLA claims',
      );
      assert.strictEqual(
        container.querySelector('[data-testid="blurred-teaser-content"]')?.getAttribute('data-blurred'),
        'false',
        'Itemized teaser must unblur after successful lead submission',
      );
    });
  });

  it('preserves fail-closed unverified statuses when upstream layers fail and surfaces lead submission errors truthfully', async () => {
    const mockFetch = createCorridorMockFetch({
      failUpstreamLayers: true,
      leadResponseStatus: 503,
      leadErrorMessage: 'Lead capture is temporarily unavailable.',
    });

    await withWayleaveDom(mockFetch, async ({ dom, container }) => {
      const runBtn = container.querySelector('[data-testid="run-wayleave-screen-btn"]') as HTMLButtonElement | null;
      assert.ok(runBtn);

      await act(async () => {
        runBtn.click();
      });

      assert.ok(
        container.querySelector('[data-testid="metric-homes-passed-unverified"]')?.textContent?.includes('Unverified'),
        'Failed address layer must render Unverified',
      );

      for (const key of [
        'railway',
        'wetlands',
        'floodLinesAndRiskAreas',
        'heritage',
        'electricitySubstations',
      ]) {
        const layerText = container.querySelector(`[data-testid="conflict-layer-${key}"]`)?.textContent ?? '';
        assert.ok(layerText.includes('Unverified'), `${key} must render fail-closed Unverified status`);
        assert.ok(!layerText.includes('Clear'), `${key} must never render Clear when upstream fails`);
      }

      // Attempt lead submission when backend returns 503
      const emailInput = container.querySelector('#wayleave-lead-email') as HTMLInputElement | null;
      const leadSubmitBtn = container.querySelector('[data-testid="wayleave-lead-submit-btn"]') as HTMLButtonElement | null;
      assert.ok(emailInput && leadSubmitBtn);

      await act(async () => {
        setNativeValue(dom, emailInput, 'ops@civilcontractor.co.za');
      });
      await act(async () => {
        leadSubmitBtn.click();
      });

      const errorBanner = container.querySelector('[data-testid="lead-error-banner"]');
      assert.ok(
        errorBanner?.textContent?.includes('Lead capture is temporarily unavailable.'),
        'Error banner must surface server failure truthfully',
      );
      assert.strictEqual(
        container.querySelector('[data-testid="blurred-teaser-content"]')?.getAttribute('data-blurred'),
        'true',
        'Teaser must remain blurred when lead submission fails',
      );
    });
  });

  it('fails closed on truncated zero-overlap layers and counts them in UI and buildWayleaveLeadPayload', async () => {
    const leadCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = createCorridorMockFetch({
      truncateRailwayZeroOverlap: true,
      onLeadRequest: (url, body) => leadCalls.push({ url, body }),
    });

    await withWayleaveDom(mockFetch, async ({ dom, container }) => {
      const runBtn = container.querySelector('[data-testid="run-wayleave-screen-btn"]') as HTMLButtonElement | null;
      assert.ok(runBtn);

      await act(async () => {
        runBtn.click();
      });

      const partialBadge = container.querySelector('[data-testid="partial-verification-badge"]');
      assert.ok(
        partialBadge?.textContent?.includes('1 conflict layer incomplete'),
        `Partial verification badge must report 1 incomplete conflict layer, got: ${partialBadge?.textContent}`,
      );
      const conflictSubtext =
        container.querySelector('[data-testid="metric-conflict-subtext"]')?.textContent ?? '';
      assert.ok(
        conflictSubtext.includes('1 layer(s) incomplete'),
        `Conflict subtext must report incomplete layer, got: ${conflictSubtext}`,
      );
      assert.ok(
        !container.textContent?.includes('No conflicts detected in verified layers'),
        'Truncated zero-overlap screen must never display "No conflicts detected in verified layers"',
      );

      // Submit lead and verify truncated layer is counted in unverifiedLayerCount + partial coverage note
      const emailInput = container.querySelector('#wayleave-lead-email') as HTMLInputElement | null;
      const leadSubmitBtn = container.querySelector('[data-testid="wayleave-lead-submit-btn"]') as HTMLButtonElement | null;
      assert.ok(emailInput && leadSubmitBtn);

      await act(async () => {
        setNativeValue(dom, emailInput, 'civil@capefibre.co.za');
      });
      await act(async () => {
        leadSubmitBtn.click();
      });

      assert.strictEqual(leadCalls.length, 1);
      assert.strictEqual(leadCalls[0].body.unverifiedLayerCount, 1);
      assert.strictEqual(leadCalls[0].body.truncatedLayerCount, 1);
      assert.strictEqual(leadCalls[0].body.statutoryTriggerCount, 1);
      assert.ok(
        String(leadCalls[0].body.note).includes('Partial coverage: 1 incomplete (1 truncated)'),
        `Lead note must include partial coverage summary, got: ${String(leadCalls[0].body.note)}`,
      );
      assert.ok(String(leadCalls[0].body.note).length <= 600);
    });
  });

  it('displays validation error when Null-Island coordinates are submitted in the textarea', async () => {
    const mockFetch = createCorridorMockFetch({});
    await withWayleaveDom(mockFetch, async ({ dom, container }) => {
      const textarea = container.querySelector('#wayleave-coordinates-input') as HTMLTextAreaElement | null;
      const runBtn = container.querySelector('[data-testid="run-wayleave-screen-btn"]') as HTMLButtonElement | null;
      assert.ok(textarea && runBtn);

      await act(async () => {
        setNativeValue(dom, textarea, '18.4700, -33.9600\n0, 0');
      });
      await act(async () => {
        runBtn.click();
      });

      const errEl = container.querySelector('[data-testid="wayleave-screening-error"]');
      assert.ok(errEl?.textContent?.includes('Null-Island'), 'Validation error must surface in alert banner');
    });
  });
});

describe('CorridorWayleavePanel — B2B upgrade card backed by planCatalog.ts', () => {
  it('displays Team, Enterprise, and prepaid credit packs from planCatalog.ts with /pilot and /pricing links', () => {
    const stubResult: CorridorWayleaveScreeningResult = {
      corridorName: 'Main Rd Feeder',
      geometry: {
        coordinates: [
          [18.47, -33.96],
          [18.47, -33.969],
        ],
        halfWidthMeters: 15,
        trenchLengthMeters: 1001,
        trenchLengthKm: 1.001,
        lineFeature: {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: [
              [18.47, -33.96],
              [18.47, -33.969],
            ],
          },
        },
        bufferFeature: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Polygon', coordinates: [] },
        },
        bbox: [18.469, -33.97, 18.471, -33.959],
      },
      homesPassedCount: 42,
      homesPassedPerKm: 42,
      homesPassedStatus: 'verified',
      homesPassedError: null,
      roadSegmentCount: 3,
      roadStatus: 'verified',
      roadError: null,
      conflicts: [
        {
          key: 'heritage',
          label: 'Heritage Protection',
          datasetName: 'CoCT Heritage Overlay (ODP_SPLIT_3/3)',
          datasetUrl: 'https://example.invalid/heritage',
          status: 'advisory',
          truncated: false,
          overlapCount: 0,
          nearestDistanceMeters: null,
          markers: [],
          retrievedAt: '2026-12-31T00:00:00.000Z',
          errorReason: null,
          advisoryNote: 'No mapped HPOZ overlap; NHRA applies province-wide (never heritage-clear)',
        },
      ],
      conflictMarkers: [],
      hasAnyConflict: false,
      hasUnverifiedLayers: false,
      incompleteLayerCount: 0,
      truncatedLayerCount: 0,
      unverifiedLayerCount: 0,
      statutoryTriggers: [
        {
          id: 'nhra-s38-1-a',
          statute: 'NHRA Section 38(1)(a)',
          authority: 'Heritage Western Cape (HWC)',
          status: 'triggered',
          title: 'NHRA Section 38(1)(a) — Linear Development > 300 m',
          summary:
            'Corridor length (1,001 m) exceeds the 300 m statutory threshold for linear developments. Submit a Notice of Intent to Develop (NID) to Heritage Western Cape before construction.',
          thresholdMeters: 300,
          measuredMeters: 1001,
        },
      ],
      unscreenedCoverage: WAYLEAVE_UNSCREENED_COVERAGE_GAPS,
      retrievedAt: '2026-12-31T00:00:00.000Z',
      disclaimer: CORRIDOR_WAYLEAVE_DISCLAIMER,
    };

    const leadPayload = buildWayleaveLeadPayload({
      email: 'ops@capefibre.co.za',
      intent: 'team_workspace',
      userNote: 'x'.repeat(500),
      result: {
        ...stubResult,
        incompleteLayerCount: 2,
        truncatedLayerCount: 1,
        unverifiedLayerCount: 1,
      },
    });
    assert.strictEqual(leadPayload.unverifiedLayerCount, 2);
    assert.strictEqual(leadPayload.truncatedLayerCount, 1);
    assert.strictEqual(leadPayload.statutoryTriggerCount, 1);
    assert.ok(leadPayload.note.length <= 600, 'Lead note must remain <= 600 characters');

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(CorridorWayleavePanel, {
          coordinates: stubResult.geometry.coordinates,
          halfWidthMeters: 15,
          onHalfWidthChange: () => {},
          isDrawingLine: false,
          onStartDrawLine: () => {},
          isScreening: false,
          screeningError: null,
          result: stubResult,
          onRescreen: () => {},
          onClear: () => {},
          onClose: () => {},
        }),
      ),
    );

    const teamPrice = formatZar(PLAN_CATALOG.team.monthlyPriceZar, { spaceAfterSymbol: false });
    const enterprisePrice = formatZar(PLAN_CATALOG.enterprise.monthlyPriceZar, {
      spaceAfterSymbol: false,
    });

    assert.ok(html.includes(PLAN_CATALOG.team.name), 'Must display Team plan name');
    assert.ok(html.includes(teamPrice), `Must display Team price (${teamPrice}) from planCatalog`);
    assert.ok(html.includes(PLAN_CATALOG.enterprise.name), 'Must display Enterprise plan name');
    assert.ok(
      html.includes(enterprisePrice),
      `Must display Enterprise price (${enterprisePrice}) from planCatalog`,
    );

    for (const pack of listCreditPacks()) {
      const packPrice = formatZar(pack.priceZar, { spaceAfterSymbol: false });
      assert.ok(html.includes(pack.name), `Must display credit pack ${pack.name}`);
      assert.ok(html.includes(packPrice), `Must display credit pack price ${packPrice}`);
    }

    assert.ok(html.includes('/pilot?intent=team_workspace'), 'Must link to /pilot with prefilled intent');
    assert.ok(html.includes('source=map-corridor-panel'), 'Must include sanitized source param on /pilot link');
    assert.ok(html.includes('href="/pricing"'), 'Must link to /pricing');
    assert.ok(html.includes(CORRIDOR_WAYLEAVE_DISCLAIMER), 'Must display CORRIDOR_WAYLEAVE_DISCLAIMER');
    assert.ok(html.includes('No mapped overlap'), 'Must render heritage advisory badge instead of Clear');
    assert.ok(html.includes('NHRA Section 38(1)(a)'), 'Must render statutory triggers in CorridorWayleavePanel');
    assert.ok(
      html.includes('Underground Municipal Utilities') && html.includes('SANRAL'),
      'Must render unscreened utilities and road authorities in CorridorWayleavePanel',
    );
  });
});
