/**
 * ============================================================
 * FILE: src/server/routes/licenceComplianceGates.test.ts
 * PURPOSE:
 *   Unit and HTTP behavioural tests verifying fail-closed server-only
 *   environment flag gating for blocked/unverified third-party datasets
 *   (DATA-016 PVGIS, DATA-018 Google Solar, DATA-028 WCG Provincial Cadastre,
 *   and keyless non-commercial Open-Meteo) and truthful licence labels.
 *
 * RESPONSIBILITIES:
 *   - Verify compliance flag helpers default to false when unset or non-'true'
 *   - Verify GET /api/solar/screening and POST /api/solar/reports/dossier return
 *     HTTP 503 with code 'LICENCE_FEATURE_DISABLED' and zero upstream fetches
 *   - Verify PVGIS TMY SARAH2 is labelled 'restricted (review required)' in
 *     solar report manifests and rendered PDF dossiers (never 'open-data')
 *   - Verify POST /api/maps/solar gate and geminiRoutes fetchGoogleSolar fail
 *     closed when ENABLE_GOOGLE_SOLAR_ROUTES is unset
 *   - Verify GET /api/cct-cadastre?upstream=provincial returns 503 with zero
 *     upstream fetches while CoCT parcels/zoning continue working
 *   - Verify GET /api/context/weather returns 503 with zero fetches, and
 *     GET /api/context/air-quality skips Open-Meteo while preserving OpenAQ
 *     measured station lookups when OPENAQ_API_KEY is configured
 *   - Verify /api/proxy allowlist and server.ts startup hydration gate
 *     gis.westerncape.gov.za, api.open-meteo.com, and air-quality-api.open-meteo.com
 *   - Verify OpenMeteoWeatherProvider fails closed and emits no CC BY 4.0 claim
 *   - Verify envAirQualityTool omits air-quality-api.open-meteo.com from egress
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe unit/HTTP suite under npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:http, node:path, node:zlib
 *   - express, express-rate-limit, pdf-lib
 *   - src/config/complianceFlags.ts
 *   - src/services/solar/screeningTileService.ts
 *   - src/services/solar/solarReportHandlers.ts
 *   - src/services/solar/solarDossierPdfService.ts
 *   - src/server/routes/cctCadastreProxyRoute.ts
 *   - src/server/routes/contextRoutes.ts
 *   - src/server/routes/geminiRoutes.ts
 *   - src/server/http/proxyCoordinator.ts
 *   - src/services/geospatialProviders/OpenMeteoWeatherProvider.ts
 *   - src/agent-core/tools/envAirQuality.ts
 * ============================================================
 */

import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { rateLimit } from 'express-rate-limit';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import {
  COMPLIANCE_FLAG_NAMES,
  LICENCE_FEATURE_DISABLED_CODE,
  isPvgisSolarRoutesEnabled,
  isGoogleSolarRoutesEnabled,
  isWcgProvincialCadastreEnabled,
  isOpenMeteoNonCommercialEnabled,
} from '../../config/complianceFlags.ts';
import {
  clearScreeningMetricsCache,
  handleGetScreeningMetricsRequest,
} from '../../services/solar/screeningTileService.ts';
import { createSolarDossierHandler } from '../../services/solar/solarReportHandlers.ts';
import { generateDossierPdf } from '../../services/solar/solarDossierPdfService.ts';
import { generateManifest } from '../../services/solar/solarManifestGenerator.ts';
import { TwoBranchComparisonService } from '../../services/solar/twoBranchComparisonService.ts';
import { SolarFinancingEngine } from '../../services/solar/solarFinancingEngine.ts';
import { assessPermissions } from '../../services/solar/solarPermissionsService.ts';
import { createCctCadastreProxyHandler } from './cctCadastreProxyRoute.ts';
import { createWeatherHandler, createAirQualityHandler } from './contextRoutes.ts';
import { createGeminiHandler } from './geminiRoutes.ts';
import { validateProxyTargetUrl } from '../http/proxyCoordinator.ts';
import { OpenMeteoWeatherProvider } from '../../services/geospatialProviders/OpenMeteoWeatherProvider.ts';
import { envAirQualityTool } from '../../agent-core/tools/envAirQuality.ts';

const realFetch = globalThis.fetch;
const FLAG_KEYS = [
  COMPLIANCE_FLAG_NAMES.PVGIS_SOLAR_ROUTES,
  COMPLIANCE_FLAG_NAMES.GOOGLE_SOLAR_ROUTES,
  COMPLIANCE_FLAG_NAMES.WCG_PROVINCIAL_CADASTRE,
  COMPLIANCE_FLAG_NAMES.OPEN_METEO_NONCOMMERCIAL,
  'OPENAQ_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_MAPS_PLATFORM_KEY',
] as const;

const savedEnv = new Map<string, string | undefined>();

function saveAndClearFlags(): void {
  for (const key of FLAG_KEYS) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
}

function restoreFlags(): void {
  for (const key of FLAG_KEYS) {
    const prev = savedEnv.get(key);
    if (prev === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = prev;
    }
  }
  savedEnv.clear();
}

function getUrlHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isOpenMeteoHost(hostname: string): boolean {
  return hostname === 'open-meteo.com' || hostname.endsWith('.open-meteo.com');
}

function createMockRes(): {
  res: ExpressResponse;
  captured: { status: number; body: Record<string, unknown> | null };
} {
  const captured: { status: number; body: Record<string, unknown> | null } = {
    status: 200,
    body: null,
  };
  const res = {
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      captured.body = payload;
      return this;
    },
    setHeader() {
      return this;
    },
  } as unknown as ExpressResponse;
  return { res, captured };
}

function extractDecompressedPdfText(doc: PDFDocument): string {
  const chunks: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const rawBytes = obj.getContents();
      let decoded: string;
      try {
        decoded = zlib.inflateSync(rawBytes).toString('latin1');
      } catch {
        decoded = Buffer.from(rawBytes).toString('latin1');
      }
      chunks.push(decoded);
      for (const match of decoded.matchAll(/<([0-9A-Fa-f]+)>/g)) {
        if (match[1].length >= 2 && match[1].length % 2 === 0) {
          chunks.push(Buffer.from(match[1], 'hex').toString('latin1'));
        }
      }
    }
  }
  return chunks.join('\n');
}

async function withExpressServer(
  configure: (app: express.Express) => void,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  configure(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('Licence compliance fail-closed env flags & label hygiene', () => {
  beforeEach(() => {
    saveAndClearFlags();
    clearScreeningMetricsCache();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    restoreFlags();
  });

  test('complianceFlags helpers default to false and require exact "true"', () => {
    assert.equal(isPvgisSolarRoutesEnabled({}), false);
    assert.equal(isGoogleSolarRoutesEnabled({}), false);
    assert.equal(isWcgProvincialCadastreEnabled({}), false);
    assert.equal(isOpenMeteoNonCommercialEnabled({}), false);

    assert.equal(isPvgisSolarRoutesEnabled({ ENABLE_PVGIS_SOLAR_ROUTES: '1' }), false);
    assert.equal(isPvgisSolarRoutesEnabled({ ENABLE_PVGIS_SOLAR_ROUTES: 'TRUE' }), false);
    assert.equal(isPvgisSolarRoutesEnabled({ ENABLE_PVGIS_SOLAR_ROUTES: 'false' }), false);

    assert.equal(isPvgisSolarRoutesEnabled({ ENABLE_PVGIS_SOLAR_ROUTES: 'true' }), true);
    assert.equal(isGoogleSolarRoutesEnabled({ ENABLE_GOOGLE_SOLAR_ROUTES: 'true' }), true);
    assert.equal(isWcgProvincialCadastreEnabled({ ENABLE_WCG_PROVINCIAL_CADASTRE: 'true' }), true);
    assert.equal(isOpenMeteoNonCommercialEnabled({ ENABLE_OPEN_METEO_NONCOMMERCIAL: 'true' }), true);
  });

  test('GET /api/solar/screening returns 503 LICENCE_FEATURE_DISABLED with zero fetches when unset', async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('upstream fetch must not run when ENABLE_PVGIS_SOLAR_ROUTES is unset');
    }) as typeof fetch;

    const { res, captured } = createMockRes();
    await handleGetScreeningMetricsRequest({ query: {} } as unknown as ExpressRequest, res);

    assert.equal(captured.status, 503);
    assert.equal(captured.body?.status, 'unavailable');
    assert.equal(captured.body?.code, LICENCE_FEATURE_DISABLED_CODE);
    assert.equal(captured.body?.flag, COMPLIANCE_FLAG_NAMES.PVGIS_SOLAR_ROUTES);
    assert.equal(fetchCalls, 0);
  });

  test('POST /api/solar/reports/dossier returns 503 LICENCE_FEATURE_DISABLED when unset and labels PVGIS as restricted when enabled', async () => {
    const handler = createSolarDossierHandler({
      errorHandler: (res, err) => res.status(500).json({ error: String(err) }),
    });

    const disabled = createMockRes();
    await handler(
      { body: { siteId: 'site-1', pv: { systemCapacityKwp: 5.0 }, tier: 'PLAIN' }, query: {} },
      disabled.res,
    );
    assert.equal(disabled.captured.status, 503);
    assert.equal(disabled.captured.body?.code, LICENCE_FEATURE_DISABLED_CODE);
    assert.equal(disabled.captured.body?.flag, COMPLIANCE_FLAG_NAMES.PVGIS_SOLAR_ROUTES);

    // When explicitly enabled in non-commercial environment, generated PDF must never label PVGIS as open-data
    process.env.ENABLE_PVGIS_SOLAR_ROUTES = 'true';
    const enabled = createMockRes();
    await handler(
      { body: { siteId: 'site-2', pv: { systemCapacityKwp: 5.0 }, tier: 'PLAIN' }, query: {} },
      enabled.res,
    );
    assert.equal(enabled.captured.status, 200);
    const pdfBytes = Buffer.from(String(enabled.captured.body?.pdfBase64 ?? ''), 'base64');
    const loadedDoc = await PDFDocument.load(pdfBytes);
    const pdfText = extractDecompressedPdfText(loadedDoc);
    assert.ok(pdfText.includes('PVGIS TMY SARAH2'), 'PDF should list PVGIS TMY SARAH2');
    assert.ok(
      pdfText.includes('restricted (review required)'),
      'PDF must label PVGIS TMY SARAH2 as restricted (review required)',
    );
    assert.ok(!pdfText.includes('open-data'), 'PDF must not claim PVGIS TMY SARAH2 is open-data');
  });

  test('solarDossierPdfService normalizes legacy PVGIS TMY SARAH2 open-data manifests to restricted (review required)', async () => {
    const manifest = generateManifest({
      manifestId: 'manifest-legacy-1',
      siteId: 'site-legacy-1',
      coordinates: [18.4241, -33.9249],
      projectedCrs: 'EPSG:32734',
      createdAt: '2026-12-29T00:00:00.000Z',
      pvSystem: {
        capacityKwp: 5,
        azimuthDegrees: 180,
        tiltDegrees: 30,
        moduleAreaM2: 25,
        provenance: 'USER_AUTHORED',
      },
      weatherSource: {
        datasetRange: '2005-2020',
        solarRadiationKwhM2Year: 1950,
        sourceHash: 'sha256:pvgis-tmy-sarah2-2005-2020',
      },
      tariffsApplied: {
        coctTariffPlanId: 'coct-domestic-2025',
        eskomTariffPlanId: 'eskom-homepower-2025',
        effectiveFiscalYear: 'FY2024/2025',
        discrepancyFlagged: false,
      },
      simulationHash: 'a'.repeat(64),
      datasetLicences: [
        { dataset: 'PVGIS TMY SARAH2', licenceType: 'open-data', attributionRequired: true },
      ],
    });

    const comparison = TwoBranchComparisonService.compareBranches({
      siteId: 'site-legacy-1',
      intervals: TwoBranchComparisonService.generateSyntheticAnnualSeries(),
      pv: { systemCapacityKwp: 5, derateFactor: 0.85 },
      seed: 42,
    });
    const financing = SolarFinancingEngine.calculateFinancingMetrics({
      systemCapexZar: 120000,
      year1SavingsZar: Math.max(0, comparison.coctBranch.causalSummary.totalSavingsZar),
      systemLifespanYears: 20,
    });
    const permissions = assessPermissions({
      siteId: 'site-legacy-1',
      suburb: 'unknown',
      inverterCapacityKva: 5,
      mainCircuitBreakerRatingKva: 13.8,
      exportIntended: true,
      offGrid: false,
      heritageProtectionZone: false,
      distributor: comparison.coctBranch.tariffPlan.distributor,
    });

    const result = await generateDossierPdf(
      {
        dossierId: 'dossier-legacy-1',
        manifest,
        twoBranchComparison: comparison,
        financingMetrics: financing,
        permissionsChecklist: permissions,
        isSealed: false,
        generatedAt: '2026-12-29T00:00:00.000Z',
        provenance: 'MODELLED',
      },
      { tier: 'PLAIN' },
    );

    const doc = await PDFDocument.load(result.pdfBytes);
    const pdfText = extractDecompressedPdfText(doc);
    assert.ok(pdfText.includes('restricted (review required)'));
    assert.ok(!pdfText.includes('open-data'));
  });

  test('GET /api/cct-cadastre?upstream=provincial returns 503 with zero fetches while parcels works', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      requestedUrls.push(String(input));
      return new globalThis.Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    await withExpressServer(
      (app) => {
        app.get(
          ['/api/cct-cadastre', '/api/cct-cadastre/*splat'],
          createCctCadastreProxyHandler({ fetchImpl: mockFetch }),
        );
      },
      async (baseUrl) => {
        const provRes = await realFetch(
          `${baseUrl}/api/cct-cadastre/query?upstream=provincial&where=1%3D1&f=json`,
        );
        assert.equal(provRes.status, 503);
        const provBody = (await provRes.json()) as Record<string, unknown>;
        assert.equal(provBody.code, LICENCE_FEATURE_DISABLED_CODE);
        assert.equal(provBody.flag, COMPLIANCE_FLAG_NAMES.WCG_PROVINCIAL_CADASTRE);
        assert.equal(requestedUrls.length, 0, 'provincial upstream must make zero upstream fetches');

        const parcelsRes = await realFetch(
          `${baseUrl}/api/cct-cadastre/query?upstream=parcels&where=1%3D1&f=json`,
        );
        assert.equal(parcelsRes.status, 200);
        assert.equal(requestedUrls.length, 1, 'CoCT parcels upstream must remain unaffected');
        assert.equal(getUrlHostname(requestedUrls[0]), 'services6.arcgis.com');
      },
    );
  });

  test('GET /api/context/weather returns 503 with zero fetches when ENABLE_OPEN_METEO_NONCOMMERCIAL is unset', async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('Open-Meteo weather fetch must not execute when flag is unset');
    }) as typeof fetch;

    await withExpressServer(
      (app) => {
        app.get('/api/context/weather', createWeatherHandler());
      },
      async (baseUrl) => {
        const res = await realFetch(`${baseUrl}/api/context/weather?lat=-33.92&lon=18.42`);
        assert.equal(res.status, 503);
        const body = (await res.json()) as Record<string, unknown>;
        assert.equal(body.status, 'unavailable');
        assert.equal(body.code, LICENCE_FEATURE_DISABLED_CODE);
        assert.equal(body.flag, COMPLIANCE_FLAG_NAMES.OPEN_METEO_NONCOMMERCIAL);
        assert.equal(fetchCalls, 0);
      },
    );
  });

  test('GET /api/context/air-quality skips Open-Meteo when unset and still returns OpenAQ measured data when OPENAQ_API_KEY is set', async () => {
    process.env.OPENAQ_API_KEY = 'test-openaq-key';
    const fetchedUrls: string[] = [];
    const nowIso = new Date().toISOString();

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchedUrls.push(url);
      if (isOpenMeteoHost(getUrlHostname(url))) {
        throw new Error('Open-Meteo air-quality must not be called when ENABLE_OPEN_METEO_NONCOMMERCIAL is unset');
      }
      if (url.includes('/v3/locations?')) {
        return new globalThis.Response(
          JSON.stringify({
            results: [
              {
                id: 'openaq-cpt-1',
                name: 'Cape Town CBD',
                coordinates: { latitude: -33.92, longitude: 18.42 },
                sensors: [
                  {
                    id: 101,
                    parameter: { name: 'pm25', units: 'µg/m³' },
                  },
                ],
                datetimeLast: { utc: nowIso },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new globalThis.Response(
        JSON.stringify({
          results: [
            {
              sensorsId: 101,
              value: 9.4,
              datetime: { utc: nowIso },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    await withExpressServer(
      (app) => {
        app.get('/api/context/air-quality', createAirQualityHandler());
      },
      async (baseUrl) => {
        const res = await realFetch(`${baseUrl}/api/context/air-quality?lat=-33.92&lon=18.42`);
        assert.equal(res.status, 200);
        const body = (await res.json()) as {
          status?: string;
          current?: unknown;
          measured?: { stationId?: string; parameters?: { pm25?: number } };
          evidenceBadge?: { source?: string };
        };
        assert.equal(body.status, 'available');
        assert.equal(body.current, null);
        assert.equal(body.measured?.stationId, 'openaq-cpt-1');
        assert.equal(body.measured?.parameters?.pm25, 9.4);
        assert.equal(body.evidenceBadge?.source, 'open-aq-measured');
        assert.ok(fetchedUrls.every((u) => !isOpenMeteoHost(getUrlHostname(u))));
        assert.equal(fetchedUrls.length, 2);
      },
    );
  });

  test('geminiRoutes areaSummary skips Google Solar and Open-Meteo fetches when both flags are unset', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-maps-key';
    const fetchedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const host = getUrlHostname(url);
      fetchedUrls.push(url);
      if (host === 'solar.googleapis.com' || host === 'air-quality-api.open-meteo.com') {
        throw new Error(`Gated upstream must not be called: ${url}`);
      }
      if (url.includes('/Property/FeatureServer/0/query')) {
        return new globalThis.Response(
          JSON.stringify({ features: [{ properties: { PRTY_NMBR: '1042', OFC_SBRB_NAME: 'RETREAT', WARD_NAME: 'Ward 71' } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/Zoning/FeatureServer/0/query')) {
        return new globalThis.Response(
          JSON.stringify({ features: [{ properties: { INT_ZONE_CODE: 'SR1' } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (host === 'overpass-api.de') {
        return new globalThis.Response(JSON.stringify({ elements: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new globalThis.Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: 'Grounded summary.',
                      highlights: ['CoCT zoning SR1'],
                      risks: [],
                      opportunities: [],
                      confidence: 'medium',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const fakeDocs = new Map<string, Record<string, unknown>>();
    const fakeDb = {
      collection: (col: string) => ({
        doc: (id: string) => ({
          get: async () => {
            const key = `${col}/${id}`;
            return { exists: fakeDocs.has(key), data: () => fakeDocs.get(key) };
          },
          set: async (data: Record<string, unknown>) => {
            fakeDocs.set(`${col}/${id}`, data);
          },
          update: async (data: Record<string, unknown>) => {
            const key = `${col}/${id}`;
            fakeDocs.set(key, { ...(fakeDocs.get(key) ?? {}), ...data });
          },
        }),
      }),
    };
    const stubAdminApp = {
      auth: () => ({
        verifyIdToken: async () => ({
          uid: 'user-1',
          email: 'user@example.com',
          tenantId: 'tenant-1',
          role: 'standard_user',
        }),
      }),
    };

    const geminiTestLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 1000,
      standardHeaders: false,
      legacyHeaders: false,
      validate: { trustProxy: false, forwardedHeader: false },
    });

    type GeminiHandlerDeps = NonNullable<Parameters<typeof createGeminiHandler>[0]>;

    await withExpressServer(
      (app) => {
        app.post(
          '/api/gemini',
          geminiTestLimiter,
          createGeminiHandler({
            getAdminAuth: () => stubAdminApp.auth() as unknown as ReturnType<NonNullable<GeminiHandlerDeps['getAdminAuth']>>,
            getAdminApp: () => stubAdminApp as unknown as ReturnType<NonNullable<GeminiHandlerDeps['getAdminApp']>>,
            getDb: () => fakeDb as unknown as ReturnType<NonNullable<GeminiHandlerDeps['getDb']>>,
          }),
        );
      },
      async (baseUrl) => {
        const res = await realFetch(`${baseUrl}/api/gemini`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
          body: JSON.stringify({
            action: 'areaSummary',
            payload: {
              references: {
                center: [18.4241, -33.9249],
                erfNumber: '1042',
              },
            },
          }),
        });
        assert.equal(res.status, 200);
        const savedEntries = [...fakeDocs.entries()].filter(([k]) => k.startsWith('areaSummaries/'));
        assert.equal(savedEntries.length, 1, 'areaSummary must cache one evidencePack doc');
        const evidencePack = savedEntries[0][1].evidencePack as {
          environmental?: {
            solar?: { status?: string; code?: string };
            airQuality?: { status?: string };
          };
        };
        assert.equal(evidencePack?.environmental?.solar?.status, 'unavailable');
        assert.equal(evidencePack?.environmental?.solar?.code, LICENCE_FEATURE_DISABLED_CODE);
        assert.equal(evidencePack?.environmental?.airQuality?.status, 'unavailable');
        assert.ok(fetchedUrls.every((u) => getUrlHostname(u) !== 'solar.googleapis.com'));
        assert.ok(fetchedUrls.every((u) => getUrlHostname(u) !== 'air-quality-api.open-meteo.com'));
      },
    );
  });

  test('OpenMeteoWeatherProvider fails closed and emits no CC BY 4.0 claims', async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('OpenMeteoWeatherProvider must not fetch when flag is unset');
    }) as typeof fetch;

    const provider = new OpenMeteoWeatherProvider();
    assert.ok(!provider.defaultAttribution.includes('CC BY 4.0'));
    assert.ok(
      provider.defaultAttribution.includes('Open-Meteo Non-Commercial API (commercial licence required)'),
    );

    const layers = await provider.discoverLayers();
    assert.equal(
      layers[0].metadata.license,
      'Open-Meteo Non-Commercial API (commercial licence required)',
    );
    assert.equal(layers[0].isConfigured, false);

    const health = await provider.checkHealth();
    assert.equal(health.status, 'offline');
    assert.equal(fetchCalls, 0);

    await assert.rejects(
      () => provider.getObservation(18.4241, -33.9249),
      new RegExp(LICENCE_FEATURE_DISABLED_CODE),
    );
    assert.equal(fetchCalls, 0);
  });

  test('envAirQualityTool omits air-quality-api.open-meteo.com from egress by default', async () => {
    assert.deepEqual(envAirQualityTool.egress, ['api.openaq.org']);
    const result = await envAirQualityTool.handler(
      { center: [18.4241, -33.9249] },
      { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr1', budgetRemainingCent: 100 },
    );
    assert.equal(result.evidence?.[0]?.source, 'open-aq-measured');

    process.env.ENABLE_OPEN_METEO_NONCOMMERCIAL = 'true';
    assert.deepEqual(envAirQualityTool.egress, ['air-quality-api.open-meteo.com', 'api.openaq.org']);
  });

  test('server.ts gates /api/proxy blocked hosts, POST /api/maps/solar, and WCG startup hydration', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

    // /api/proxy allowlist must conditionally gate WCG and Open-Meteo hosts
    const allowlistMatch = serverSrc.match(/const allowedDomains = new Set\(\[([\s\S]*?)\]\);/);
    assert.ok(allowlistMatch, 'server.ts must define allowedDomains Set');
    const allowlistBody = allowlistMatch[1];
    assert.ok(
      allowlistBody.includes("isWcgProvincialCadastreEnabled() ? ['gis.westerncape.gov.za'] : []"),
      'gis.westerncape.gov.za must be gated by isWcgProvincialCadastreEnabled()',
    );
    assert.ok(
      allowlistBody.includes("isOpenMeteoNonCommercialEnabled()") &&
        allowlistBody.includes("'api.open-meteo.com'") &&
        allowlistBody.includes("'air-quality-api.open-meteo.com'"),
      'Open-Meteo hosts must be gated by isOpenMeteoNonCommercialEnabled()',
    );

    // With default flags unset, validateProxyTargetUrl rejects all three gated hosts
    const defaultAllowed = new Set<string>(['services6.arcgis.com', 'api.openaq.org']);
    for (const blockedUrl of [
      'https://gis.westerncape.gov.za/server2/rest/services',
      'https://api.open-meteo.com/v1/forecast?latitude=-33.92&longitude=18.42',
      'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=-33.92&longitude=18.42',
    ]) {
      const check = validateProxyTargetUrl(blockedUrl, defaultAllowed);
      assert.equal(check.ok, false, `Expected /api/proxy to reject ${blockedUrl}`);
    }

    // POST /api/maps/solar must check isGoogleSolarRoutesEnabled() before _api_cache and buildSolarInsightsUrl
    const mapsSolarIdx = serverSrc.indexOf("app.post('/api/maps/solar'");
    assert.ok(mapsSolarIdx > 0);
    const mapsSolarSlice = serverSrc.slice(mapsSolarIdx, mapsSolarIdx + 2500);
    const gateIdx = mapsSolarSlice.indexOf('isGoogleSolarRoutesEnabled()');
    const cacheIdx = mapsSolarSlice.indexOf('_api_cache');
    const insightsIdx = mapsSolarSlice.indexOf('buildSolarInsightsUrl(');
    assert.ok(gateIdx > 0, 'POST /api/maps/solar must gate on isGoogleSolarRoutesEnabled()');
    assert.ok(gateIdx < cacheIdx, 'Google Solar gate must run before Firestore _api_cache reads');
    assert.ok(gateIdx < insightsIdx, 'Google Solar gate must run before buildSolarInsightsUrl');

    // WCG startup hydration must be guarded by isWcgProvincialCadastreEnabled()
    const hydrationIdx = serverSrc.indexOf('SG_PlanningCadastre/MapServer/2/query');
    assert.ok(hydrationIdx > 0);
    const hydrationPrefix = serverSrc.slice(Math.max(0, hydrationIdx - 350), hydrationIdx);
    assert.ok(
      hydrationPrefix.includes('if (isWcgProvincialCadastreEnabled())'),
      'WCG startup hydration must be gated by isWcgProvincialCadastreEnabled()',
    );
  });
});
