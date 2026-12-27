/**
 * ============================================================
 * FILE: src/server/http/brandingLogoFetch.test.ts
 * PURPOSE:
 *   Unit and integration tests for server-side SSRF protections on tenant
 *   branding logo URLs and server PDF generation routes (planning dossier,
 *   valuation appeal packet, and solar dossier).
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { Server } from 'node:http';
import express from 'express';
import { PDFDocument } from 'pdf-lib';
import { isPrivateIpAddress } from './proxyCoordinator.ts';
import {
  createSafeServerLogoFetch,
  isDisallowedBrandingHostname,
  isSafeServerBrandingLogoUrl,
} from './brandingLogoFetch.ts';
import {
  embedBrandingLogoInPdf,
  resolvePdfBranding,
  tryFetchLogoPngBytes,
} from '../../services/branding/pdfBrandingAdapter.ts';
import { createSaveTenantBrandingHandler } from '../routes/tenantBrandingRoutes.ts';
import { createPlanningDossierHandler } from '../routes/planningDossierRoutes.ts';
import { createValuationAppealPacketHandler } from '../routes/valuationAppealPacket.ts';
import { createSolarDossierHandler } from '../../services/solar/solarReportHandlers.ts';
import { generateDossierPdf } from '../../services/solar/solarDossierPdfService.ts';
import { TwoBranchComparisonService } from '../../services/solar/twoBranchComparisonService.ts';
import { SolarFinancingEngine } from '../../services/solar/solarFinancingEngine.ts';
import { generateManifest } from '../../services/solar/solarManifestGenerator.ts';
import { assessPermissions } from '../../services/solar/solarPermissionsService.ts';
import type { SolarScreeningDossier } from '../../types/solarReport.ts';
import type { SolarDossierPdfOptions } from '../../services/solar/solarDossierPdfService.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';

const VALID_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_1X1_PNG_BYTES = new Uint8Array(Buffer.from(VALID_1X1_PNG_BASE64, 'base64'));

const openServers: Server[] = [];

after(() => {
  for (const s of openServers) {
    s.close();
  }
});

function createInMemoryEnterpriseDb(seedBranding?: Record<string, unknown>) {
  const tenants = new Map<string, Record<string, unknown>>([
    ['tenant-ssrf', { name: 'Test Enterprise Agency', tier: 'enterprise' }],
  ]);
  const subscriptions = new Map<string, Record<string, unknown>>([
    ['tenant-ssrf', { tenantId: 'tenant-ssrf', planId: 'enterprise', status: 'active' }],
  ]);
  const branding = new Map<string, Record<string, unknown>>();
  if (seedBranding) {
    branding.set('tenant-ssrf:branding', seedBranding);
  }

  return {
    collection(name: string) {
      if (name === 'subscriptions') {
        return {
          doc(id: string) {
            return {
              async get() {
                const data = subscriptions.get(id);
                return { exists: Boolean(data), data: () => data };
              },
              async set() {},
            };
          },
        };
      }
      if (name === 'report_seals') {
        return {
          doc() {
            return { async set() {} };
          },
          where() {
            return { get: async () => ({ docs: [] }) };
          },
        };
      }
      if (name === 'tenants') {
        return {
          doc(tenantId: string) {
            return {
              async get() {
                const data = tenants.get(tenantId);
                return { exists: Boolean(data), data: () => data };
              },
              async set(patch: Record<string, unknown>, opts?: { merge?: boolean }) {
                const prev = opts?.merge ? tenants.get(tenantId) ?? {} : {};
                tenants.set(tenantId, { ...prev, ...patch });
              },
              collection(sub: string) {
                if (sub === 'settings') {
                  return {
                    doc(settingId: string) {
                      const key = `${tenantId}:${settingId}`;
                      return {
                        async get() {
                          const data = branding.get(key);
                          return { exists: Boolean(data), data: () => data };
                        },
                        async set(patch: Record<string, unknown>, opts?: { merge?: boolean }) {
                          const prev = opts?.merge ? branding.get(key) ?? {} : {};
                          branding.set(key, { ...prev, ...patch });
                        },
                      };
                    },
                  };
                }
                return { doc: () => ({ get: async () => ({ exists: false }), set: async () => {} }) };
              },
            };
          },
        };
      }
      return { doc: () => ({ get: async () => ({ exists: false }), set: async () => {} }) };
    },
    _state: { tenants, subscriptions, branding },
  };
}

describe('Hardened isPrivateIpAddress (IPv4 & IPv6)', () => {
  it('blocks loopback, RFC1918, link-local, CGNAT, unspecified, and reserved IPv4 addresses', () => {
    const blockedIpv4 = [
      '0.0.0.0',
      '0.1.2.3',
      '10.0.0.1',
      '10.255.255.255',
      '100.64.0.1',
      '100.127.255.254',
      '127.0.0.1',
      '127.0.0.2',
      '127.255.255.254',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.0.1',
      '192.168.255.254',
      '224.0.0.1',
      '240.0.0.1',
      '255.255.255.255',
    ];
    for (const ip of blockedIpv4) {
      assert.equal(isPrivateIpAddress(ip, 4), true, `Expected ${ip} to be blocked`);
    }

    const publicIpv4 = ['1.1.1.1', '8.8.8.8', '93.184.216.34', '100.63.255.255', '100.128.0.1', '172.15.255.255', '172.32.0.1'];
    for (const ip of publicIpv4) {
      assert.equal(isPrivateIpAddress(ip, 4), false, `Expected ${ip} to be allowed`);
    }
  });

  it('blocks loopback, unspecified, ULA, link-local, and IPv4-mapped IPv6 addresses', () => {
    const blockedIpv6 = [
      '::',
      '0:0:0:0:0:0:0:0',
      '::1',
      '0:0:0:0:0:0:0:1',
      '[::1]',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1',
      'fe80::1%eth0',
      'febf::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::ffff:169.254.169.254',
      '::ffff:a9fe:a9fe',
      '::ffff:10.0.0.1',
      '::ffff:192.168.1.1',
      '0:0:0:0:0:ffff:127.0.0.1',
    ];
    for (const ip of blockedIpv6) {
      assert.equal(isPrivateIpAddress(ip, 6), true, `Expected ${ip} to be blocked`);
    }

    const publicIpv6 = ['2606:2800:220:1:248:1893:25c8:1946', '2001:4860:4860::8888', '::ffff:93.184.216.34'];
    for (const ip of publicIpv6) {
      assert.equal(isPrivateIpAddress(ip, 6), false, `Expected ${ip} to be allowed`);
    }
  });
});

describe('Server Branding Logo URL Validation & SSRF-Safe Fetch', () => {
  it('rejects non-HTTPS, private IP literals, localhost/.internal, credentials, and non-443 ports', () => {
    assert.equal(isDisallowedBrandingHostname('localhost'), true);
    assert.equal(isDisallowedBrandingHostname('localhost.'), true);
    assert.equal(isDisallowedBrandingHostname('app.localhost'), true);
    assert.equal(isDisallowedBrandingHostname('metadata.google.internal'), true);
    assert.equal(isDisallowedBrandingHostname('127.0.0.1'), true);
    assert.equal(isDisallowedBrandingHostname('[::1]'), true);
    assert.equal(isDisallowedBrandingHostname('cdn.example.com'), false);

    const rejected = [
      'http://cdn.example.com/logo.png',
      'http://127.0.0.1:8080/redirect-logo',
      'https://127.0.0.1/logo.png',
      'https://127.0.0.2/logo.png',
      'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.5/logo.png',
      'https://192.168.1.10/logo.png',
      'https://[::1]/logo.png',
      'https://[::ffff:127.0.0.1]/logo.png',
      'https://[fd00::1]/logo.png',
      'https://[fe80::1]/logo.png',
      'https://localhost/logo.png',
      'https://foo.localhost/logo.png',
      'https://metadata.google.internal/logo.png',
      'https://user:pass@cdn.example.com/logo.png',
      'https://cdn.example.com:8443/logo.png',
      'javascript:alert(1)',
    ];
    for (const url of rejected) {
      assert.equal(isSafeServerBrandingLogoUrl(url), false, `Expected ${url} to be rejected`);
    }

    const accepted = [
      'https://cdn.example.com/logo.png',
      'https://cdn.example.com:443/logo.png',
      `data:image/png;base64,${VALID_1X1_PNG_BASE64}`,
    ];
    for (const url of accepted) {
      assert.equal(isSafeServerBrandingLogoUrl(url), true, `Expected ${url} to be accepted`);
    }
  });

  it('blocks DNS resolution to private IPv4/IPv6, mixed records, DNS failures, and 3xx redirects', async () => {
    let fetchCalls = 0;
    const trackingFetch = (async () => {
      fetchCalls += 1;
      return new Response(VALID_1X1_PNG_BYTES, { status: 200 });
    }) as typeof fetch;

    // 1. Private IPv4 DNS answer
    const privateV4Fetch = createSafeServerLogoFetch({
      lookupAll: async () => [{ address: '127.0.0.1', family: 4 }],
      fetchImpl: trackingFetch,
    });
    assert.equal(
      await tryFetchLogoPngBytes('https://evil.example.com/logo.png', { fetchImpl: privateV4Fetch }),
      null
    );

    // 2. Mixed public + private DNS answers must fail closed
    const mixedFetch = createSafeServerLogoFetch({
      lookupAll: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '::ffff:169.254.169.254', family: 6 },
      ],
      fetchImpl: trackingFetch,
    });
    assert.equal(
      await tryFetchLogoPngBytes('https://dual.example.com/logo.png', { fetchImpl: mixedFetch }),
      null
    );

    // 3. Empty DNS result fails closed
    const emptyDnsFetch = createSafeServerLogoFetch({
      lookupAll: async () => [],
      fetchImpl: trackingFetch,
    });
    assert.equal(
      await tryFetchLogoPngBytes('https://empty.example.com/logo.png', { fetchImpl: emptyDnsFetch }),
      null
    );

    // 4. DNS error fails closed
    const errorDnsFetch = createSafeServerLogoFetch({
      lookupAll: async () => {
        throw new Error('ENOTFOUND');
      },
      fetchImpl: trackingFetch,
    });
    assert.equal(
      await tryFetchLogoPngBytes('https://nxdomain.example.com/logo.png', { fetchImpl: errorDnsFetch }),
      null
    );

    assert.equal(fetchCalls, 0, 'Underlying fetch must never be called when DNS check fails');

    // 5. Redirect response (302) is rejected and redirect: 'manual' is passed
    let observedRedirectMode: RequestRedirect | undefined;
    const redirectFetch = createSafeServerLogoFetch({
      lookupAll: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: (async (_input: string | URL | Request, init?: RequestInit) => {
        observedRedirectMode = init?.redirect;
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1/internal-canary-target' },
        });
      }) as typeof fetch,
    });
    assert.equal(
      await tryFetchLogoPngBytes('https://redirect.example.com/logo.png', { fetchImpl: redirectFetch }),
      null
    );
    assert.equal(observedRedirectMode, 'manual');
  });

  it('embeds valid public HTTPS PNG logos cleanly into PDFDocument', async () => {
    const safeFetch = createSafeServerLogoFetch({
      lookupAll: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: (async () =>
        new Response(VALID_1X1_PNG_BYTES, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        })) as typeof fetch,
    });

    const pdfDoc = await PDFDocument.create();
    const branding = resolvePdfBranding({
      agencyName: 'Public CDN Agency',
      whiteLabeling: true,
      logoUrl: 'https://cdn.example.com/logo.png',
    });

    const embedded = await embedBrandingLogoInPdf(pdfDoc, branding, {
      maxWidth: 36,
      maxHeight: 36,
      fetchImpl: safeFetch,
    });
    assert.ok(embedded, 'Valid public HTTPS PNG logo should embed cleanly');
    assert.ok(embedded.width > 0 && embedded.height > 0);
  });

  it('does not fetch a rejected logo URL twice in generateDossierPdf', async () => {
    let fetchCount = 0;
    const countingFetch = (async () => {
      fetchCount += 1;
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const intervals = TwoBranchComparisonService.generateSyntheticAnnualSeries();
    const comparison = TwoBranchComparisonService.compareBranches({
      siteId: 'site-dedup-1',
      intervals,
      pv: { systemCapacityKwp: 5, derateFactor: 0.85 },
      seed: 42,
    });
    const financing = SolarFinancingEngine.calculateFinancingMetrics({
      systemCapexZar: 120_000,
      year1SavingsZar: Math.max(0, comparison.coctBranch.causalSummary.totalSavingsZar),
      systemLifespanYears: 20,
    });
    const manifest = generateManifest({
      manifestId: 'manifest-dedup-1',
      siteId: 'site-dedup-1',
      coordinates: [18.4241, -33.9249],
      projectedCrs: 'EPSG:32734',
      createdAt: '2026-12-01T00:00:00.000Z',
      pvSystem: {
        capacityKwp: 5,
        azimuthDegrees: 180,
        tiltDegrees: 30,
        moduleAreaM2: 25,
        provenance: 'USER_AUTHORED',
      },
      weatherSource: {
        datasetRange: '2005-2020',
        solarRadiationKwhM2Year: 1850,
        sourceHash: 'sha256:test',
      },
      tariffsApplied: {
        coctTariffPlanId: comparison.coctBranch.tariffPlan.id,
        eskomTariffPlanId: comparison.eskomBranch.tariffPlan.id,
        effectiveFiscalYear: comparison.coctBranch.tariffPlan.effectiveFiscalYear,
        discrepancyFlagged: false,
      },
      simulationHash: 'abc123',
      datasetLicences: [{ dataset: 'PVGIS', licenceType: 'open-data', attributionRequired: true }],
    });
    const permissions = assessPermissions({
      siteId: 'site-dedup-1',
      suburb: 'Claremont',
      inverterCapacityKva: 5,
      mainCircuitBreakerRatingKva: 15,
      exportIntended: true,
      offGrid: false,
      heritageProtectionZone: false,
      distributor: comparison.coctBranch.tariffPlan.distributor,
    });

    const dossierInput: SolarScreeningDossier = {
      dossierId: 'dossier-dedup-1',
      manifest,
      twoBranchComparison: comparison,
      financingMetrics: financing,
      permissionsChecklist: permissions,
      isSealed: false,
      generatedAt: '2026-12-01T00:00:00.000Z',
      provenance: 'MODELLED',
    };
    const result = await generateDossierPdf(dossierInput, {
      tier: 'PLAIN',
      branding: {
        agencyName: 'Dedup Agency',
        whiteLabeling: true,
        logoUrl: 'https://cdn.example.com/missing-logo.png',
      },
      logoFetchImpl: countingFetch,
    });

    assert.ok(result.pdfBytes.byteLength > 1000);
    assert.equal(fetchCount, 1, 'Rejected logo URL must only be fetched once, not retried in embedBrandingLogoInPdf');
  });

  it('local SSRF proof flow: blocks loopback URL on save and produces zero requests across all server PDF routes even when pre-seeded', async () => {
    const receivedRequests: string[] = [];
    const canaryServer = http.createServer((req, res) => {
      receivedRequests.push(`${req.method} ${req.url}`);
      if (req.url === '/redirect-logo') {
        res.writeHead(302, { Location: '/internal-canary-target' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(VALID_1X1_PNG_BYTES);
    });

    await new Promise<void>((resolve) => canaryServer.listen(0, '127.0.0.1', () => resolve()));
    openServers.push(canaryServer);
    const canaryAddr = canaryServer.address();
    if (!canaryAddr || typeof canaryAddr === 'string') throw new Error('No canary port');
    const internalPort = canaryAddr.port;
    const loopbackRedirectUrl = `http://127.0.0.1:${internalPort}/redirect-logo`;

    const db = createInMemoryEnterpriseDb();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as unknown as Record<string, unknown>).auth = {
        identity: {
          uid: 'admin-ssrf',
          tenantId: 'tenant-ssrf',
          role: 'tenant_admin',
          isSuperAdmin: false,
        },
        decodedToken: { uid: 'admin-ssrf' },
      };
      next();
    });

    const clampInt = (v: unknown, def: number, min: number, max: number) => {
      const n = v === undefined ? def : Number(v);
      if (!Number.isFinite(n)) return def;
      return Math.min(max, Math.max(min, Math.floor(n)));
    };
    const planningError = (
      res: { status: (code: number) => { json: (payload: unknown) => void } },
      err: { status?: number; message?: string; code?: string } | undefined
    ) => {
      res.status(err?.status || 500).json({
        success: false,
        error: err?.message || 'Error',
        code: err?.code || 'ERROR',
      });
    };

    app.put('/api/tenants/branding', createSaveTenantBrandingHandler({ getDb: () => db, sanitizeAgentText }));
    app.post(
      '/api/solar/reports/dossier',
      createSolarDossierHandler({
        getSealStoreDb: () => db as unknown as NonNullable<SolarDossierPdfOptions['sealStoreDb']>,
        errorHandler: planningError,
      })
    );
    app.post(
      '/api/planning/dossier/generate',
      createPlanningDossierHandler({
        getDb: () => db,
        sanitizeAgentText,
        clampInt,
        planningError,
        resolvePlanningTenant: async () => ({ tenantId: 'tenant-ssrf' }),
        verificationLedger: new Map(),
      })
    );
    app.post(
      '/api/valuation/appeal/generate-packet',
      createValuationAppealPacketHandler({
        getDb: () => db,
        sanitizeAgentText,
        clampInt,
        planningError,
      })
    );

    const apiServer = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    openServers.push(apiServer);
    const apiAddr = apiServer.address();
    if (!apiAddr || typeof apiAddr === 'string') throw new Error('No API port');
    const apiBase = `http://127.0.0.1:${apiAddr.port}`;

    // Step 1: PUT /api/tenants/branding must reject the loopback redirect URL with 400
    const saveRes = await fetch(`${apiBase}/api/tenants/branding`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agencyName: 'Test Enterprise Agency',
        whiteLabeling: true,
        logoUrl: loopbackRedirectUrl,
      }),
    });
    assert.equal(saveRes.status, 400);
    assert.equal(((await saveRes.json()) as { code?: string }).code, 'INVALID_LOGO_URL');

    // Step 2: Pre-seed Firestore directly with loopback/localhost URLs (defense-in-depth check)
    for (const seededUrl of [
      loopbackRedirectUrl,
      `https://127.0.0.1/redirect-logo`,
      `https://localhost/redirect-logo`,
    ]) {
      db._state.branding.set('tenant-ssrf:branding', {
        tenantId: 'tenant-ssrf',
        agencyName: 'Test Enterprise Agency',
        primaryColorHex: '#059669',
        whiteLabeling: true,
        logoUrl: seededUrl,
        updatedAt: new Date().toISOString(),
      });

      const solarRes = await fetch(`${apiBase}/api/solar/reports/dossier`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          tier: 'PLAIN',
          siteId: 'test-site-1',
          pv: { systemCapacityKwp: 5 },
        }),
      });
      assert.equal(solarRes.status, 200);
      const solarJson = (await solarRes.json()) as { pdfBase64: string };
      assert.ok(Buffer.from(solarJson.pdfBase64, 'base64').toString('latin1').startsWith('%PDF-'));

      const planningRes = await fetch(`${apiBase}/api/planning/dossier/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ erfNumber: '1042', suburb: 'Retreat', zoningCode: 'SR1' }),
      });
      assert.equal(planningRes.status, 200);
      const planningJson = (await planningRes.json()) as { pdfBase64: string };
      assert.ok(Buffer.from(planningJson.pdfBase64, 'base64').toString('latin1').startsWith('%PDF-'));

      const valuationRes = await fetch(`${apiBase}/api/valuation/appeal/generate-packet`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ erfNumber: '1042', suburb: 'Retreat' }),
      });
      assert.equal(valuationRes.status, 200);
      const valuationJson = (await valuationRes.json()) as { pdfBase64: string };
      assert.ok(Buffer.from(valuationJson.pdfBase64, 'base64').toString('latin1').startsWith('%PDF-'));
    }

    assert.equal(
      receivedRequests.length,
      0,
      `Expected zero requests to loopback canary listener, got: ${JSON.stringify(receivedRequests)}`
    );
  });
});
