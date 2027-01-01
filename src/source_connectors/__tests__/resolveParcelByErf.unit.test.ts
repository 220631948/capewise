/**
 * ============================================================
 * FILE: src/source_connectors/__tests__/resolveParcelByErf.unit.test.ts
 * PURPOSE:
 *   Unit and contract tests for `resolveParcelByErf`, `parseParcelFeature`,
 *   `compileRezoningSummaryText`, and statutory page truthfulness invariants
 *   across ValuationAppealsPage, RezoningWizard, and HeritagePage.
 *
 * RESPONSIBILITIES:
 *   - Verify `resolveParcelByErf` awaits `searchCCTParcels`, reads `features[0]`,
 *     and normalizes both Tier-2 fixtures and live ArcGIS `PARCEL_OUT_FIELDS`
 *   - Verify Null Island [0, 0] geometries are rejected safely
 *   - Verify live ArcGIS records preserve `valuationZar: null` instead of fabricating values
 *   - Verify `compileRezoningSummaryText` produces a complete plain-text advisory brief
 *   - Verify `RezoningWizard`, `HeritagePage`, and `ValuationAppealsPage` contracts
 *
 * ARCHITECTURE ROLE:
 *   Regression gate under `npm run test:unit` protecting live Erf resolution
 *   and statutory workflow honesty.
 *
 * KEY ELEMENTS:
 *   - parseParcelFeature, resolveParcelByErf
 *   - compileRezoningSummaryText, calculateStatutoryBulk
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/source_connectors/cctOpenDataClient
 *   - @/pages/planning/RezoningWizard
 *   - @/services/ZoningEnvelopeMassingService
 *
 * DATA FLOW:
 *   Input: synthetic GeoJSON FeatureCollections (Tier-2 and live ArcGIS) and wizard state
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created to verify resolveParcelByErf, plain-text rezoning export,
 *     removal of fabricated heritage lineage, and Lab sidebar migration.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
} from '@/fixtures/cadastreDemoFixtures';
import {
  getLiveErfRecord,
  getLiveErfRecordById,
  resolveParcelByErf,
  searchCCTParcels,
  type ResolvedStatutoryParcel,
} from '@/source_connectors/cctOpenDataClient';
import {
  useResolvedStatutoryParcel,
  type StatutoryResolutionTrigger,
  type UseResolvedStatutoryParcelReturn,
} from '@/hooks/useResolvedStatutoryParcel';
import { useToast } from '@/components/ui/useToast';
import {
  compileRezoningSummaryText,
  type WizardState,
} from '@/pages/planning/RezoningWizard';
import { calculateStatutoryBulk } from '@/services/ZoningEnvelopeMassingService';

const REPO_ROOT = path.resolve(process.cwd());

describe('resolveParcelByErf & statutory parcel resolution', () => {
  it('parses a live ArcGIS PARCEL_OUT_FIELDS feature with verified provenance and null valuation', async () => {
    const liveCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 987654,
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.412, -33.922],
                [18.413, -33.922],
                [18.413, -33.921],
                [18.412, -33.921],
                [18.412, -33.922],
              ],
            ],
          },
          properties: {
            OBJECTID: 987654,
            SG26_CODE: 'C0160007000142300000',
            SL_LAND_PRCL_KEY: 55123,
            ADR_NO: 42,
            ADR_NO_SFX: 'A',
            STR_NAME: 'WALE',
            LU_STR_NAME_TYPE: 'STREET',
            OFC_SBRB_NAME: 'BO-KAAP',
            ALT_NAME: 'CAPE TOWN',
            WARD_NAME: 'Ward 77',
            PRTY_NMBR: '1423',
            ZONING: 'Single Residential 1 (SR1)',
            Shape__Area: 312.7,
          },
        },
      ],
    };

    const resolved = await resolveParcelByErf('1423', {
      tier2Store: [],
      searchFn: async () => liveCollection,
    });

    assert.ok(resolved, 'Expected live ArcGIS feature to resolve');
    assert.equal(resolved.parcelId, 'cct-987654');
    assert.equal(resolved.erfNumber, '1423');
    assert.equal(resolved.sg26Code, 'C0160007000142300000');
    assert.equal(resolved.suburb, 'BO-KAAP');
    assert.equal(resolved.address, '42A WALE STREET, BO-KAAP');
    assert.equal(resolved.zoningCode, 'SR1');
    assert.equal(resolved.zoningDescription, 'Single Residential 1 (SR1)');
    assert.equal(resolved.extentM2, 10260);
    assert.equal(
      resolved.municipalValuationZar,
      null,
      'Live ArcGIS FeatureServer has no valuation fields',
    );
    assert.ok(resolved.center, 'Expected valid WGS84 centroid');
    assert.ok(resolved.center.lng > 18.4 && resolved.center.lng < 18.5);
    assert.ok(resolved.center.lat < -33.9 && resolved.center.lat > -34.0);
    assert.equal(resolved.provenance, 'live-cadastre');
    assert.equal(resolved.isDemoFixture, false);
  });

  it('parses an explicitly injected Tier-2 fixture store with DEMO_FIXTURE_CADASTRE provenance and returns null by default', async () => {
    const defaultResult = await resolveParcelByErf('1029', {
      searchFn: async () => ({ type: 'FeatureCollection', features: [] }),
    });
    assert.equal(
      defaultResult,
      null,
      'Production default resolveParcelByErf must not fall back to CADASTRE_PARCELS_STORE',
    );

    const resolved = await resolveParcelByErf('1029', {
      tier2Store: CADASTRE_PARCELS_STORE,
      searchFn: async () => ({ type: 'FeatureCollection', features: [] }),
    });
    assert.ok(resolved, 'Expected explicitly injected Tier-2 fixture Erf 1029 to resolve');
    assert.equal(resolved.erfNumber, '1029');
    assert.equal(resolved.suburb, 'Cafda Village, Retreat');
    assert.equal(resolved.zoningCode, 'SR1');
    assert.equal(resolved.extentM2, 495);
    assert.equal(resolved.municipalValuationZar, 1450000);
    assert.equal(resolved.provenance, CADASTRE_PARCELS_STORE_PROVENANCE);
    assert.equal(resolved.isDemoFixture, true);
  });

  it('live connector functions never return CADASTRE_PARCELS_STORE fixtures on upstream misses', async () => {
    const prevFetch = globalThis.fetch;
    const prevApiBase = process.env.API_BASE_URL;
    process.env.API_BASE_URL = 'http://localhost:3000';
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      const searchResult = await searchCCTParcels('Retreat');
      assert.deepEqual(
        searchResult.features,
        [],
        'searchCCTParcels must not short-circuit with CADASTRE_PARCELS_STORE fixtures',
      );

      const coordsResult = await getLiveErfRecord(18.4720, -34.0580);
      assert.equal(
        coordsResult,
        null,
        'getLiveErfRecord must not hijack map clicks near demo fixture coordinates',
      );

      const byIdResult = await getLiveErfRecordById('1029');
      assert.equal(
        byIdResult,
        null,
        'getLiveErfRecordById must not return CADASTRE_PARCELS_STORE or synthetic fallback records',
      );
    } finally {
      globalThis.fetch = prevFetch;
      if (prevApiBase === undefined) {
        delete process.env.API_BASE_URL;
      } else {
        process.env.API_BASE_URL = prevApiBase;
      }
    }
  });

  it('returns null for empty input or empty FeatureCollection', async () => {
    assert.equal(await resolveParcelByErf('   '), null);
    const empty = await resolveParcelByErf('99999999', {
      tier2Store: [],
      searchFn: async () => ({ type: 'FeatureCollection', features: [] }),
    });
    assert.equal(empty, null);
  });

  it('rejects Null Island [0, 0] geometry centroids safely', async () => {
    const resolved = await resolveParcelByErf('777', {
      tier2Store: [],
      searchFn: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 777,
            geometry: { type: 'Point', coordinates: [0, 0] },
            properties: {
              OBJECTID: 777,
              PRTY_NMBR: '777',
              OFC_SBRB_NAME: 'SEA POINT',
              ZONING: 'GR4',
              Shape__Area: 420,
            },
          },
        ],
      }),
    });
    assert.equal(resolved, null, 'Null Island [0,0] must be rejected');
  });
});

describe('Statutory tool honesty & export contracts', () => {
  it('compiles a complete plain-text rezoning & departure summary without project-save claims', () => {
    const wizardState: WizardState = {
      erfNumber: '2415',
      parcelId: 'erf-2415',
      suburb: 'Claremont',
      extentM2: 650,
      currentZoning: 'SR1',
      proposedZoning: 'GR2',
      proposedCoveragePercent: 60,
      proposedHeightMeters: 12.0,
      proposedFar: 1.0,
      proposedParkingBays: 4,
      streetSetbackMeters: 3.5,
      commonBoundarySetbackMeters: 1.5,
      coordinates: [18.465, -33.981],
      parcelProvenance: 'live-cadastre',
      splumaAlignment: {
        spatialJustice: 'Infill near transit.',
        sustainability: 'Reduces sprawl.',
        efficiency: 'Uses existing bulk infrastructure.',
        resilience: 'Permeable surfaces.',
        goodAdministration: 'Follows MPBL Section 82.',
      },
    };
    const currentBulk = calculateStatutoryBulk({ parcelAreaM2: 650, zoningCode: 'SR1' });
    const proposedBulk = calculateStatutoryBulk({ parcelAreaM2: 650, zoningCode: 'GR2' });

    const text = compileRezoningSummaryText(wizardState, currentBulk, proposedBulk);
    assert.ok(text.includes('Erf Number:      2415'));
    assert.ok(text.includes('Claremont'));
    assert.ok(text.includes('SR1'));
    assert.ok(text.includes('GR2'));
    assert.ok(text.includes('SPLUMA ACT 16 OF 2013'));
    assert.ok(text.includes('STATUTORY ADVISORY'));
    assert.ok(!text.includes('stored in project'));
  });

  it('enforces shared parcel resolution, live heritage screening, and honest persistence across statutory pages', () => {
    const wizardSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/planning/RezoningWizard.tsx'),
      'utf8',
    );
    const heritageSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/app/HeritagePage.tsx'),
      'utf8',
    );
    const appealsSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/app/ValuationAppealsPage.tsx'),
      'utf8',
    );

    // RezoningWizard uses shared useResolvedStatutoryParcel, real persistence, and vector PDF export (no fake toast)
    assert.ok(wizardSrc.includes('useResolvedStatutoryParcel'));
    assert.ok(wizardSrc.includes('saveStatutoryDossier'));
    assert.ok(wizardSrc.includes('buildStatutorySummaryPdf'));
    assert.equal(wizardSrc.includes('Application parameters stored in project'), false);

    // HeritagePage uses shared useResolvedStatutoryParcel + live HPOZ screening with zero fabricated lineage metadata
    assert.ok(heritageSrc.includes('useResolvedStatutoryParcel'));
    assert.ok(heritageSrc.includes('fetchLiveHeritageScreening'));
    assert.equal(heritageSrc.includes('cct-ehm-cadastre-overlay-2025'), false);
    assert.equal(heritageSrc.includes('cct-hpoz-gazetted-2019'), false);
    assert.equal(heritageSrc.includes('verifiedAt'), false);

    // ValuationAppealsPage uses shared useResolvedStatutoryParcel and never fabricates missing roll valuation
    assert.ok(appealsSrc.includes('useResolvedStatutoryParcel'));
    assert.equal(appealsSrc.includes('results && results.length > 0'), false);
    assert.ok(appealsSrc.includes('municipalValuationZar'));

    // All three statutory PDF export paths delegate to downloadPdfBytes (backed by downloadBlob)
    const appealServiceSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/services/valuationAppealService.ts'),
      'utf8',
    );
    assert.ok(heritageSrc.includes('downloadPdfBytes'));
    assert.ok(wizardSrc.includes('downloadPdfBytes'));
    assert.ok(appealServiceSrc.includes('downloadPdfBytes'));
    assert.equal(heritageSrc.includes('triggerPdfDownload'), false);
    assert.equal(wizardSrc.includes('triggerPdfDownload'), false);

    // HeritagePage must not invoke runHeritageScreening twice across onResolved + handleScreenErf
    const handleScreenMatch = heritageSrc.match(/const handleScreenErf = [\s\S]*?^\s*};/m);
    assert.ok(handleScreenMatch, 'Expected handleScreenErf handler in HeritagePage');
    assert.equal(
      handleScreenMatch[0].includes('runHeritageScreening'),
      false,
      'handleScreenErf must delegate to resolveErf without calling runHeritageScreening a second time',
    );
  });

  it('forbids direct URL.revokeObjectURL calls in any page under src/pages/app/ or src/pages/planning/', () => {
    const collectSourceFiles = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '__tests__') continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...collectSourceFiles(fullPath));
        } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
          files.push(fullPath);
        }
      }
      return files;
    };

    const pageDirs = [
      path.join(REPO_ROOT, 'src/pages/app'),
      path.join(REPO_ROOT, 'src/pages/planning'),
    ];
    const offenders: string[] = [];
    for (const dir of pageDirs) {
      for (const file of collectSourceFiles(dir)) {
        const src = fs.readFileSync(file, 'utf8');
        if (src.includes('URL.revokeObjectURL')) {
          offenders.push(path.relative(REPO_ROOT, file));
        }
      }
    }

    assert.deepEqual(
      offenders,
      [],
      `Statutory and app pages must use downloadBlob/downloadPdfBytes instead of direct URL.revokeObjectURL: ${offenders.join(', ')}`,
    );
  });
});

function setupHookDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/heritage',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  (globalThis as unknown as { window: unknown }).window = dom.window;
  (globalThis as unknown as { document: unknown }).document = dom.window.document;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as unknown as { window: unknown }).window = prevWindow;
      (globalThis as unknown as { document: unknown }).document = prevDocument;
    },
  };
}

const SAMPLE_RESOLVED_PARCEL: ResolvedStatutoryParcel = {
  parcelId: 'cct-987654',
  erfNumber: '1423',
  sg26Code: 'C0160007000142300000',
  suburb: 'BO-KAAP',
  municipality: 'City of Cape Town',
  address: '42A WALE STREET, BO-KAAP',
  zoningCode: 'SR1',
  zoningDescription: 'Single Residential 1 (SR1)',
  extentM2: 313,
  municipalValuationZar: null,
  coordinates: [18.4125, -33.9215],
  center: { lng: 18.4125, lat: -33.9215 },
  provenance: 'live-cadastre',
  isDemoFixture: false,
  sourceLabel: 'City of Cape Town ArcGIS Live Cadastre',
};

describe('useResolvedStatutoryParcel shared controller', () => {
  it('runs async post-resolution handler once per explicit submit and emits success toast only on completion', async () => {
    const { container, cleanup } = setupHookDom();
    const root = createRoot(container);

    const triggers: StatutoryResolutionTrigger[] = [];
    let screeningCalls = 0;
    let latestController!: UseResolvedStatutoryParcelReturn;
    let latestToasts: Array<{ title?: React.ReactNode; variant?: string | null }> = [];
    let dismissAll!: () => void;

    function Harness() {
      const { toasts, dismiss } = useToast();
      latestToasts = toasts;
      dismissAll = () => dismiss();
      latestController = useResolvedStatutoryParcel({
        defaultErf: '1423',
        autoResolveDefault: false,
        resolveParcelFn: async () => SAMPLE_RESOLVED_PARCEL,
        onResolved: async (_resolved, { trigger }) => {
          screeningCalls += 1;
          triggers.push(trigger);
          await Promise.resolve();
        },
        toasts: {
          success: (resolved, { trigger }) =>
            trigger === 'manual'
              ? {
                  title: 'Heritage Screening Complete',
                  description: `Evaluated Erf ${resolved.erfNumber}.`,
                }
              : null,
          error: (msg) => ({
            title: 'Heritage Screening Failed',
            description: msg,
          }),
        },
      });
      return React.createElement('div', null, latestController.isLoading ? 'loading' : 'idle');
    }

    try {
      await act(async () => {
        root.render(React.createElement(MemoryRouter, { initialEntries: ['/app/heritage'] }, React.createElement(Harness)));
      });
      await act(async () => {
        dismissAll();
      });

      let result: ResolvedStatutoryParcel | null = null;
      await act(async () => {
        result = await latestController.resolveErf('1423');
      });

      assert.ok(result, 'Expected resolved parcel on successful screening');
      assert.equal(screeningCalls, 1, 'Async onResolved handler must run exactly once on manual submit');
      assert.deepEqual(triggers, ['manual']);
      assert.equal(latestController.isLoading, false);
      assert.equal(latestController.error, null);
      assert.equal(latestToasts.length, 1);
      assert.equal(latestToasts[0].title, 'Heritage Screening Complete');
      assert.equal(latestToasts[0].variant, 'default');
    } finally {
      await act(async () => {
        dismissAll?.();
        root.unmount();
      });
      cleanup();
    }
  });

  it('suppresses success toast and emits only destructive error toast when post-resolution screening fails', async () => {
    const { container, cleanup } = setupHookDom();
    const root = createRoot(container);

    let screeningCalls = 0;
    let latestController!: UseResolvedStatutoryParcelReturn;
    let latestToasts: Array<{ title?: React.ReactNode; variant?: string | null }> = [];
    let dismissAll!: () => void;

    function Harness() {
      const { toasts, dismiss } = useToast();
      latestToasts = toasts;
      dismissAll = () => dismiss();
      latestController = useResolvedStatutoryParcel({
        defaultErf: '1423',
        autoResolveDefault: false,
        resolveParcelFn: async () => SAMPLE_RESOLVED_PARCEL,
        onResolved: async () => {
          screeningCalls += 1;
          throw new Error('HPOZ service unavailable');
        },
        toasts: {
          success: (resolved, { trigger }) =>
            trigger === 'manual'
              ? {
                  title: 'Heritage Screening Complete',
                  description: `Evaluated Erf ${resolved.erfNumber}.`,
                }
              : null,
          error: (msg) => ({
            title: 'Heritage Screening Failed',
            description: msg,
          }),
        },
      });
      return React.createElement('div', null, latestController.error || 'ok');
    }

    try {
      await act(async () => {
        root.render(React.createElement(MemoryRouter, { initialEntries: ['/app/heritage'] }, React.createElement(Harness)));
      });
      await act(async () => {
        dismissAll();
      });

      let result: ResolvedStatutoryParcel | null = SAMPLE_RESOLVED_PARCEL;
      await act(async () => {
        result = await latestController.resolveErf('1423');
      });

      assert.equal(result, null, 'Failed post-resolution action must return null');
      assert.equal(screeningCalls, 1, 'Failed async onResolved handler must still run exactly once');
      assert.equal(latestController.error, 'HPOZ service unavailable');
      assert.equal(latestToasts.length, 1, 'Only a single destructive toast must be emitted on failure');
      assert.equal(latestToasts[0].title, 'Heritage Screening Failed');
      assert.equal(latestToasts[0].variant, 'destructive');
      assert.equal(
        latestToasts.some((t) => t.title === 'Heritage Screening Complete'),
        false,
        'Success toast must be suppressed when post-resolution screening fails',
      );
    } finally {
      await act(async () => {
        dismissAll?.();
        root.unmount();
      });
      cleanup();
    }
  });

  it('distinguishes automatic ?erf= load resolution from manual submit triggers', async () => {
    const { container, cleanup } = setupHookDom();
    const root = createRoot(container);

    const triggers: StatutoryResolutionTrigger[] = [];
    let latestController!: UseResolvedStatutoryParcelReturn;
    let latestToasts: Array<{ title?: React.ReactNode; variant?: string | null }> = [];
    let dismissAll!: () => void;

    function Harness() {
      const { toasts, dismiss } = useToast();
      latestToasts = toasts;
      dismissAll = () => dismiss();
      latestController = useResolvedStatutoryParcel({
        defaultErf: '1423',
        autoResolveDefault: false,
        resolveParcelFn: async () => SAMPLE_RESOLVED_PARCEL,
        onResolved: async (_resolved, { trigger }) => {
          triggers.push(trigger);
        },
        toasts: {
          success: (resolved, { trigger }) =>
            trigger === 'manual'
              ? {
                  title: 'Heritage Screening Complete',
                  description: `Evaluated Erf ${resolved.erfNumber}.`,
                }
              : null,
        },
      });
      return React.createElement('div', null, latestController.parcel?.erfNumber ?? 'none');
    }

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/heritage?erf=1423'] },
            React.createElement(Harness),
          ),
        );
      });

      assert.deepEqual(triggers, ['auto']);
      assert.equal(latestToasts.length, 0, 'Auto-load must not emit manual-only success toast');

      await act(async () => {
        await latestController.resolveErf('1423');
      });

      assert.deepEqual(triggers, ['auto', 'manual']);
      assert.equal(latestToasts.length, 1);
      assert.equal(latestToasts[0].title, 'Heritage Screening Complete');
    } finally {
      await act(async () => {
        dismissAll?.();
        root.unmount();
      });
      cleanup();
    }
  });
});
