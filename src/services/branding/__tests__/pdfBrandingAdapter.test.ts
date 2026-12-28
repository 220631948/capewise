/**
 * ============================================================
 * FILE: src/services/branding/__tests__/pdfBrandingAdapter.test.ts
 * PURPOSE:
 *   Unit and integration tests for the shared PDF branding adapter and
 *   client-side PDF / printable report surfaces (pdfGenerator, PropertyPDFReport,
 *   DealMemoPDFReport, dossierPdfService, solarDossierPdfService).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import {
  CANONICAL_CAPEWISE_BRANDING,
  MAX_BRANDING_LOGO_BYTES,
  buildBrandedFilename,
  computeContrastRatio,
  computeRelativeLuminance,
  hexToRgbRatio,
  isBlockedBrandingIpAddress,
  isValidBrandingLogoUrl,
  resolveAccentColorHex,
  resolveContrastTextPalette,
  resolvePdfBranding,
  tryFetchLogoPngBytes,
  type DnsLookupAllFn,
} from '../pdfBrandingAdapter.ts';
import {
  buildComparisonDossierPdfBytes,
  buildPropertyPDFReportBytes,
} from '../../../utils/pdfGenerator.ts';
import { buildDossierPdfDocument, buildDossierPdfFromPayload } from '../../dossierPdfService.ts';
import {
  buildAssemblyPdf,
  buildRatesPdf,
  buildUdzPdf,
} from '../../proformaExportService.ts';
import { buildCadastreGisPdfBytes } from '../../cadastreExportService.ts';
import { FeasibilityDossierService } from '../../permitwise/FeasibilityDossierService.ts';
import { generateDossierPdf } from '../../solar/solarDossierPdfService.ts';
import { TwoBranchComparisonService } from '../../solar/twoBranchComparisonService.ts';
import { SolarFinancingEngine } from '../../solar/solarFinancingEngine.ts';
import { generateManifest } from '../../solar/solarManifestGenerator.ts';
import { assessPermissions } from '../../solar/solarPermissionsService.ts';

// Minimal valid 1x1 transparent PNG
const VALID_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_1X1_PNG_BYTES = new Uint8Array(Buffer.from(VALID_1X1_PNG_BASE64, 'base64'));
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_1X1_PNG_BASE64}`;

async function extractPdfTextSignals(pdfBytes: Uint8Array): Promise<string> {
  // Inspect uncompressed/metadata PDF strings and inflated page content streams via pdf-lib
  const doc = await PDFDocument.load(pdfBytes);
  const title = doc.getTitle() ?? '';
  const author = doc.getAuthor() ?? '';
  const subject = doc.getSubject() ?? '';
  const raw = Buffer.from(pdfBytes).toString('latin1');
  const streamChunks: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const contents = obj.getContents();
      let text = '';
      try {
        text = inflateSync(Buffer.from(contents)).toString('latin1');
      } catch {
        text = Buffer.from(contents).toString('latin1');
      }
      streamChunks.push(text);
      // Decode pdf-lib hex-encoded Tj operands like <43572d31>
      const hexDecoded = text.replace(/<([0-9A-Fa-f]{4,})>/g, (_, hex: string) => {
        try {
          return Buffer.from(hex, 'hex').toString('latin1');
        } catch {
          return '';
        }
      });
      streamChunks.push(hexDecoded);
    }
  }
  return `${title}\n${author}\n${subject}\n${raw}\n${streamChunks.join('\n')}`;
}

async function renderReactToDom(
  element: React.ReactElement,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/test',
  });
  const keys = [
    'window',
    'document',
    'HTMLElement',
    'Element',
    'Node',
    'Event',
    'MouseEvent',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;
  const saved: Record<string, unknown> = {};
  for (const k of keys) {
    saved[k] = (globalThis as Record<string, unknown>)[k];
  }
  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(element);
    });
    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const k of keys) {
      (globalThis as Record<string, unknown>)[k] = saved[k];
    }
    dom.window.close();
  }
}

describe('Shared PDF Branding Adapter', () => {
  it('resolves accent presets and custom hex colors accurately', () => {
    assert.equal(resolveAccentColorHex('teal'), '#0d9488');
    assert.equal(resolveAccentColorHex('emerald'), '#059669');
    assert.equal(resolveAccentColorHex('slate'), '#334155');
    assert.equal(resolveAccentColorHex('teal', '#1e3a8a'), '#1e3a8a');
    assert.equal(resolveAccentColorHex('unknown'), CANONICAL_CAPEWISE_BRANDING.primaryColorHex);
  });

  it('enforces Enterprise eligibility and falls back to canonical CapeWise for non-Enterprise tenants', () => {
    const enterpriseResolved = resolvePdfBranding(
      {
        agencyName: 'Pam Golding Properties',
        themeAccent: 'emerald',
        whiteLabeling: true,
        logoUrl: 'https://storage.example.com/logo.png',
        customDisclaimer: 'Confidential valuation brief.',
      },
      { enterpriseEligible: true }
    );
    assert.equal(enterpriseResolved.isWhiteLabeled, true);
    assert.equal(enterpriseResolved.displayName, 'Pam Golding Properties');
    assert.equal(enterpriseResolved.displayNameUpper, 'PAM GOLDING PROPERTIES');
    assert.equal(enterpriseResolved.badgeText, 'PG');
    assert.equal(enterpriseResolved.primaryColorHex, '#059669');
    assert.equal(enterpriseResolved.logoUrl, 'https://storage.example.com/logo.png');
    assert.equal(
      buildBrandedFilename(enterpriseResolved, 'ERF_1042_Report.pdf'),
      'Pam_Golding_Properties_ERF_1042_Report.pdf'
    );

    const nonEnterpriseResolved = resolvePdfBranding(
      {
        agencyName: 'Pam Golding Properties',
        themeAccent: 'emerald',
        whiteLabeling: true,
        logoUrl: 'https://storage.example.com/logo.png',
      },
      { enterpriseEligible: false }
    );
    assert.equal(nonEnterpriseResolved.isWhiteLabeled, false);
    assert.equal(nonEnterpriseResolved.displayName, CANONICAL_CAPEWISE_BRANDING.agencyName);
    assert.equal(nonEnterpriseResolved.logoUrl, undefined);
    assert.equal(nonEnterpriseResolved.customDisclaimer, undefined);
    assert.equal(
      buildBrandedFilename(nonEnterpriseResolved, 'ERF_1042_Report.pdf', {
        defaultFilename: 'CapeWise_ERF_1042_Report.pdf',
      }),
      'CapeWise_ERF_1042_Report.pdf'
    );
  });

  it('fetches valid PNG logos and falls back cleanly on network/CORS errors or non-PNG bytes', async () => {
    const fromDataUrl = await tryFetchLogoPngBytes(VALID_PNG_DATA_URL);
    assert.ok(fromDataUrl && fromDataUrl.byteLength === VALID_1X1_PNG_BYTES.byteLength);

    const failedFetch = await tryFetchLogoPngBytes('https://blocked.example.com/logo.png', {
      fetchImpl: (async () => {
        throw new Error('CORS blocked');
      }) as typeof fetch,
    });
    assert.equal(failedFetch, null);

    const nonPngFetch = await tryFetchLogoPngBytes('https://cdn.example.com/not-a-png.png', {
      fetchImpl: (async () => new Response('<html>not png</html>', { status: 200 })) as typeof fetch,
    });
    assert.equal(nonPngFetch, null);
  });

  it('pdfGenerator renders Enterprise white-label branding and falls back cleanly when logo fails', async () => {
    const branded = await buildPropertyPDFReportBytes({
      erfNumber: '1042',
      suburb: 'Sea Point',
      zoningCode: 'GR4',
      officialValue: 5_200_000,
      lngLat: [18.389, -33.918],
      areaSqm: 620,
      branding: {
        agencyName: 'Seeff Atlantic Valuers',
        primaryColorHex: '#1e3a8a',
        whiteLabeling: true,
        logoPngBytes: VALID_1X1_PNG_BYTES,
        customDisclaimer: 'Prepared exclusively for client review.',
      },
    });
    assert.equal(branded.filename, 'Seeff_Atlantic_Valuers_ERF_1042_Property_Report.pdf');
    const brandedSignals = await extractPdfTextSignals(branded.pdfBytes);
    assert.ok(brandedSignals.includes('Seeff Atlantic Valuers'));

    // Unreachable logo URL must NOT fail PDF generation
    const fallbackResult = await buildPropertyPDFReportBytes({
      erfNumber: '1042',
      suburb: 'Sea Point',
      zoningCode: 'GR4',
      officialValue: 5_200_000,
      lngLat: [18.389, -33.918],
      branding: {
        agencyName: 'Seeff Atlantic Valuers',
        primaryColorHex: '#1e3a8a',
        whiteLabeling: true,
        logoUrl: 'http://127.0.0.1:1/unreachable-logo.png',
      },
    });
    assert.ok(fallbackResult.pdfBytes.byteLength > 500);
    assert.equal(fallbackResult.filename, 'Seeff_Atlantic_Valuers_ERF_1042_Property_Report.pdf');

    // Non-Enterprise receives canonical CapeWise branding
    const standard = await buildPropertyPDFReportBytes({
      erfNumber: '1042',
      suburb: 'Sea Point',
      zoningCode: 'GR4',
      lngLat: [18.389, -33.918],
      branding: resolvePdfBranding(
        { agencyName: 'Blocked Agency', whiteLabeling: true },
        { enterpriseEligible: false }
      ),
    });
    assert.equal(standard.filename, 'CapeWise_ERF_1042_Property_Report.pdf');
    const standardSignals = await extractPdfTextSignals(standard.pdfBytes);
    assert.ok(standardSignals.includes('CapeWise Urban Property Intelligence'));
  });

  it('PropertyPDFReport replaces legacy SPATIAL ANALYTICA with canonical CapeWise or Enterprise branding', async () => {
    const { PropertyPDFReport } = await import('../../../components/report/PropertyPDFReport.tsx');

    // Default / Non-Enterprise must NEVER show SPATIAL ANALYTICA
    await renderReactToDom(
      React.createElement(PropertyPDFReport, {
        properties: { ERF_NO: '1042', SUBURB: 'Gardens', ZONING: 'SR1' },
        lngLat: [18.414, -33.936],
        layerId: 'parcels',
        branding: resolvePdfBranding(null, { enterpriseEligible: false }),
      }),
      async ({ container }) => {
        const text = container.textContent ?? '';
        assert.ok(!text.includes('SPATIAL ANALYTICA'), 'Legacy SPATIAL ANALYTICA header must be removed');
        assert.ok(text.includes('CAPEWISE URBAN PROPERTY INTELLIGENCE'));
        assert.equal(container.querySelector('img'), null);
      }
    );

    // Enterprise white-label renders agency name, logo, and custom disclaimer
    await renderReactToDom(
      React.createElement(PropertyPDFReport, {
        properties: { ERF_NO: '1042', SUBURB: 'Gardens', ZONING: 'SR1' },
        lngLat: [18.414, -33.936],
        layerId: 'parcels',
        branding: {
          agencyName: 'Rawson Commercial Valuations',
          primaryColorHex: '#0d9488',
          whiteLabeling: true,
          logoUrl: VALID_PNG_DATA_URL,
          customDisclaimer: 'Agency confidential advisory.',
        },
      }),
      async ({ container }) => {
        const text = container.textContent ?? '';
        assert.ok(!text.includes('SPATIAL ANALYTICA'));
        assert.ok(text.includes('RAWSON COMMERCIAL VALUATIONS'));
        assert.ok(text.includes('Agency confidential advisory.'));
        const img = container.querySelector('img');
        assert.ok(img, 'White-label logo img must render');
        assert.equal(img.getAttribute('src'), VALID_PNG_DATA_URL);
      }
    );
  });

  it('DealMemoPDFReport renders Enterprise branding and non-Enterprise CapeWise defaults', async () => {
    const { DealMemoPDFReport } = await import('../../../components/deals/dossier/DealMemoPDFReport.tsx');
    const deal: any = {
      id: 'deal-12345678',
      projectName: 'Kloof Street Mixed-Use',
      parcelId: 'ERF-1042',
      address: '42 Kloof Street, Gardens',
      value: 14_500_000,
      stage: 'underwriting',
      priority: 'high',
      zoning: 'GB1',
    };

    await renderReactToDom(
      React.createElement(DealMemoPDFReport, {
        deal,
        branding: {
          agencyName: 'Knight Frank Cape',
          primaryColorHex: '#059669',
          whiteLabeling: true,
          logoUrl: VALID_PNG_DATA_URL,
          customDisclaimer: 'Strictly private & confidential IC memo.',
        },
      }),
      async ({ container }) => {
        const text = container.textContent ?? '';
        assert.ok(text.includes('Knight Frank Cape'));
        assert.ok(text.includes('Strictly private & confidential IC memo.'));
        assert.ok(container.querySelector('img'));
      }
    );

    await renderReactToDom(
      React.createElement(DealMemoPDFReport, {
        deal,
        branding: resolvePdfBranding(null, { enterpriseEligible: false }),
      }),
      async ({ container }) => {
        const text = container.textContent ?? '';
        assert.ok(text.includes('CapeWise Urban Property Intelligence'));
        assert.equal(container.querySelector('img'), null);
      }
    );
  });

  it('dossierPdfService applies Enterprise branding while preserving seals and statutory notices', async () => {
    const payload = await FeasibilityDossierService.generateDossier(
      {
        id: 'ERF-1042',
        erfNumber: '1042',
        suburb: 'Sea Point',
        allotmentArea: 'Sea Point',
        areaSqm: 720,
        zoning: 'GR4',
        lastValuation: 6_500_000,
      },
      { profile: 'TIER_1_FACTUAL' }
    );

    const brandedBytes = await buildDossierPdfFromPayload(payload, {
      branding: {
        agencyName: 'Broll Valuation Advisory',
        primaryColorHex: '#1e3a8a',
        whiteLabeling: true,
        logoPngBytes: VALID_1X1_PNG_BYTES,
        customDisclaimer: 'Client-only feasibility brief.',
      },
    });
    const signals = await extractPdfTextSignals(brandedBytes);
    assert.ok(signals.includes('Broll Valuation Advisory'));
    assert.ok(signals.includes(payload.legalAndProvenance.shortCode));

    const docBytes = await buildDossierPdfDocument({
      erfNumber: '1042',
      suburb: 'Sea Point',
      coordinates: [18.389, -33.918],
      branding: {
        agencyName: 'Broll Valuation Advisory',
        whiteLabeling: true,
        logoUrl: 'http://127.0.0.1:1/unreachable.png',
      },
    });
    assert.ok(docBytes.byteLength > 1000);
  });

  it('solarDossierPdfService applies Enterprise branding and preserves deterministic SEALED hashes', async () => {
    const intervals = TwoBranchComparisonService.generateSyntheticAnnualSeries();
    const comparison = TwoBranchComparisonService.compareBranches({
      siteId: 'site-brand-1',
      intervals,
      pv: { systemCapacityKwp: 10, derateFactor: 0.85 },
      seed: 42,
    });
    const financing = SolarFinancingEngine.calculateFinancingMetrics({
      systemCapexZar: 180_000,
      year1SavingsZar: Math.max(0, comparison.coctBranch.causalSummary.totalSavingsZar),
      systemLifespanYears: 20,
    });
    const manifest = generateManifest({
      manifestId: 'manifest-brand-1',
      siteId: 'site-brand-1',
      coordinates: [18.4241, -33.9249],
      projectedCrs: 'EPSG:32734',
      createdAt: '2026-12-01T00:00:00.000Z',
      pvSystem: {
        capacityKwp: 10,
        azimuthDegrees: 180,
        tiltDegrees: 30,
        moduleAreaM2: 50,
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
      siteId: 'site-brand-1',
      suburb: 'Claremont',
      inverterCapacityKva: 10,
      mainCircuitBreakerRatingKva: 15,
      exportIntended: true,
      offGrid: false,
      heritageProtectionZone: false,
      distributor: comparison.coctBranch.tariffPlan.distributor,
    });
    const dossier: any = {
      dossierId: 'dossier-solar-brand-1',
      manifest,
      twoBranchComparison: comparison,
      financingMetrics: financing,
      permissionsChecklist: permissions,
      isSealed: true,
      generatedAt: '2026-12-01T00:00:00.000Z',
      provenance: 'MODELLED',
    };

    const branding = {
      agencyName: 'Helios Cape Advisory',
      primaryColorHex: '#059669',
      whiteLabeling: true,
      logoPngBytes: VALID_1X1_PNG_BYTES,
      customDisclaimer: 'Solar screening prepared by Helios Cape.',
    };

    const run1 = await generateDossierPdf(dossier, { tier: 'SEALED', branding });
    const run2 = await generateDossierPdf(dossier, { tier: 'SEALED', branding });

    assert.ok(run1.pdfBytes.byteLength > 1000);
    assert.ok(run1.sealRecord?.pdfBinarySha256);
    assert.equal(
      run1.sealRecord.pdfBinarySha256,
      run2.sealRecord.pdfBinarySha256,
      'Sealed branded solar dossier must remain deterministic'
    );
  });

  it('isValidBrandingLogoUrl rejects http:, credentials, IP literals, localhost, and oversized base64 URIs', () => {
    // Valid public HTTPS & bounded PNG data URI
    assert.equal(isValidBrandingLogoUrl('https://cdn.example.com/logo.png'), true);
    assert.equal(isValidBrandingLogoUrl(VALID_PNG_DATA_URL), true);

    // Reject plain HTTP, non-HTTP schemes, and embedded credentials
    assert.equal(isValidBrandingLogoUrl('http://cdn.example.com/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('javascript:alert(1)'), false);
    assert.equal(isValidBrandingLogoUrl('https://user:pass@cdn.example.com/logo.png'), false);

    // Reject IP literals, loopback, RFC1918, cloud metadata, and internal hostnames
    assert.equal(isValidBrandingLogoUrl('https://127.0.0.1/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('https://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isValidBrandingLogoUrl('https://10.0.0.1/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('https://172.16.0.1/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('https://192.168.1.10/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('https://[::1]/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('https://[fe80::1]/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('https://localhost/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('https://metadata.google.internal/logo.png'), false);

    // Reject oversized base64 PNG data URI exceeding MAX_BRANDING_LOGO_BYTES
    const oversizedBytes = Buffer.alloc(MAX_BRANDING_LOGO_BYTES + 16, 0x41);
    const oversizedDataUrl = `data:image/png;base64,${oversizedBytes.toString('base64')}`;
    assert.equal(isValidBrandingLogoUrl(oversizedDataUrl), false);

    // IP range classifier checks
    assert.equal(isBlockedBrandingIpAddress('127.0.0.1'), true);
    assert.equal(isBlockedBrandingIpAddress('169.254.169.254'), true);
    assert.equal(isBlockedBrandingIpAddress('10.20.30.40'), true);
    assert.equal(isBlockedBrandingIpAddress('172.16.0.1'), true);
    assert.equal(isBlockedBrandingIpAddress('172.31.255.254'), true);
    assert.equal(isBlockedBrandingIpAddress('192.168.0.1'), true);
    assert.equal(isBlockedBrandingIpAddress('::1'), true);
    assert.equal(isBlockedBrandingIpAddress('fe80::1'), true);
    assert.equal(isBlockedBrandingIpAddress('fc00::1'), true);
    assert.equal(isBlockedBrandingIpAddress('::ffff:169.254.169.254'), true);
    assert.equal(isBlockedBrandingIpAddress('::ffff:a9fe:a9fe'), true);
    assert.equal(isBlockedBrandingIpAddress('172.217.112.4'), false);
    assert.equal(isBlockedBrandingIpAddress('93.184.216.34'), false);
  });

  it('tryFetchLogoPngBytes blocks private/metadata DNS targets, 3xx redirects, and aborts oversized chunked streams', async () => {
    const blockedIps = [
      '127.0.0.1',
      '169.254.169.254',
      '10.0.0.5',
      '172.16.5.4',
      '192.168.1.50',
      '::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ];

    for (const ip of blockedIps) {
      let fetchCalled = false;
      const dnsLookup: DnsLookupAllFn = async () => [{ address: ip, family: ip.includes(':') ? 6 : 4 }];
      const result = await tryFetchLogoPngBytes('https://rebind.example.com/logo.png', {
        dnsLookup,
        fetchImpl: (async () => {
          fetchCalled = true;
          return new Response(VALID_1X1_PNG_BYTES, { status: 200 });
        }) as typeof fetch,
      });
      assert.equal(result, null, `Expected null when hostname resolves to ${ip}`);
      assert.equal(fetchCalled, false, `Must not call fetch when hostname resolves to ${ip}`);
    }

    const publicDns: DnsLookupAllFn = async () => [{ address: '93.184.216.34', family: 4 }];

    // Verify redirect: 'error' is passed and 3xx redirects are rejected
    let observedRedirectMode: RequestRedirect | undefined;
    const redirectResult = await tryFetchLogoPngBytes('https://cdn.example.com/redirect-logo.png', {
      dnsLookup: publicDns,
      fetchImpl: (async (_input, init) => {
        observedRedirectMode = init?.redirect;
        return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } });
      }) as typeof fetch,
    });
    assert.equal(observedRedirectMode, 'error');
    assert.equal(redirectResult, null);

    // Mock chunked HTTP response without Content-Length exceeding MAX_BRANDING_LOGO_BYTES
    const chunkSize = 80 * 1024; // 3 chunks = 240KB > 200KB
    let chunksPulled = 0;
    let streamCancelled = false;
    let signalAborted = false;

    const oversizedStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunksPulled += 1;
          const chunk = new Uint8Array(chunkSize);
          if (chunksPulled === 1) {
            chunk.set(VALID_1X1_PNG_BYTES, 0);
          }
          controller.enqueue(chunk);
          if (chunksPulled >= 10) {
            controller.close();
          }
        },
        cancel() {
          streamCancelled = true;
        },
      },
      { highWaterMark: 0 }
    );

    const chunkedResult = await tryFetchLogoPngBytes('https://cdn.example.com/chunked-huge.png', {
      dnsLookup: publicDns,
      fetchImpl: (async (_input, init) => {
        init?.signal?.addEventListener('abort', () => {
          signalAborted = true;
        });
        return new Response(oversizedStream, { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(chunkedResult, null, 'Oversized chunked response must return null');
    assert.equal(streamCancelled, true, 'Oversized chunked stream must be cancelled mid-stream');
    assert.equal(signalAborted, true, 'AbortController must abort on oversized chunked stream');
    assert.ok(chunksPulled <= 3, `Stream should abort at chunk 3, pulled ${chunksPulled}`);

    // Valid public HTTPS PNG succeeds via streaming reader
    const validResult = await tryFetchLogoPngBytes('https://cdn.example.com/valid.png', {
      dnsLookup: publicDns,
      fetchImpl: (async () =>
        new Response(VALID_1X1_PNG_BYTES, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        })) as typeof fetch,
    });
    assert.ok(validResult && validResult.byteLength === VALID_1X1_PNG_BYTES.byteLength);
  });

  it('comparison, proforma, and cadastre GIS PDF exporters render Enterprise branding when active', async () => {
    const enterpriseBranding = {
      agencyName: 'Atlantic Crest Valuations',
      primaryColorHex: '#059669', // rgb(0.020, 0.588, 0.412)
      whiteLabeling: true,
      logoPngBytes: VALID_1X1_PNG_BYTES,
    };
    const expectedRgbSignal = '0.588';

    // 1. Comparison Dossier PDF
    const comparisonDossier: Parameters<typeof buildComparisonDossierPdfBytes>[0] = {
      schemaVersion: '1.0.0',
      generatedAt: '2026-12-26T10:00:00.000Z',
      weights: { extent: 40, affordability: 30, evidence: 30 },
      statutoryDisclaimer: 'Indicative CoCT DMS 2015 schedule.',
      scores: [
        { id: 'p1', label: 'Erf 1042', rank: 1, total: 88, extent: 90, affordability: 85, evidence: 89, missing: [] },
      ],
      entries: [
        {
          id: 'p1',
          title: 'Erf 1042 Sea Point',
          erfNumber: '1042',
          address: '10 Main Rd',
          suburb: 'Sea Point',
          allotmentArea: 'Sea Point',
          extentM2: 650,
          valuationZar: 4_800_000,
          monthlyRatesZar: 2_500,
          totalMonthlyUtilityEstimateZar: 3_400,
          zoningCode: 'GR4',
          zoningCategory: 'General Residential',
          zoningName: 'GR4',
          dmsRules: {
            code: 'GR4',
            name: 'General Residential 4',
            category: 'General Residential',
            maxFloorFactor: 1.5,
            maxCoveragePct: 60,
            maxHeightM: 24,
            primaryUses: ['Flats'],
            consentUses: [],
            additionalUses: [],
            statutoryNotice: 'Indicative DMS 2015.',
          },
          center: { lng: 18.389, lat: -33.918 },
          provenance: {
            sourceId: 'coct-open-data',
            sourceName: 'CoCT Open Data',
            verificationStatus: 'verified',
            retrievedAt: '2026-12-26T00:00:00.000Z',
          },
        } as unknown as Parameters<typeof buildComparisonDossierPdfBytes>[0]['entries'][number],
      ],
    };
    const comparisonBytes = await buildComparisonDossierPdfBytes(comparisonDossier, {
      branding: enterpriseBranding,
    });
    const comparisonSignals = await extractPdfTextSignals(comparisonBytes);
    assert.ok(comparisonSignals.includes('ATLANTIC CREST VALUATIONS'));
    assert.ok(comparisonSignals.includes(expectedRgbSignal));

    // 2. Proforma PDFs (Assembly, Rates, UDZ)
    const assemblyBytes = await buildAssemblyPdf({
      parcels: [
        {
          id: '1',
          erfNumber: '1042',
          suburb: 'Sea Point',
          municipality: 'City of Cape Town',
          currentZoning: 'GR4',
          areaSqm: 650,
          currentValuationZar: 4_800_000,
          geometry: {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [18.388, -33.918],
                  [18.389, -33.918],
                  [18.389, -33.919],
                  [18.388, -33.919],
                  [18.388, -33.918],
                ],
              ],
            },
          },
        },
      ],
      combinedAreaSqm: 650,
      combinedPerimeterMeters: 110,
      asIsScenario: {
        id: 'as-is',
        name: 'As-Is Baseline',
        zoningCode: 'SR1',
        zoningName: 'Single Residential 1',
        far: 1.0,
        maxHeightMeters: 10,
        estimatedStoreys: 2,
        maxCoveragePercent: 50,
        groundFloorFootprintSqm: 325,
        permissibleGlaSqm: 650,
        estimatedResidentialUnits: 1,
        requiredParkingBays: 2,
        estimatedGdvZar: 8_000_000,
        monthlyRatesZar: 2_200,
        primaryUses: ['Dwelling house'],
        setbacks: { street: '3.5m', side: '3.0m', rear: '3.0m' },
      },
      proposedScenario: {
        id: 'proposed',
        name: 'Proposed GR4',
        zoningCode: 'GR4',
        zoningName: 'General Residential 4',
        far: 1.5,
        maxHeightMeters: 24,
        estimatedStoreys: 6,
        maxCoveragePercent: 60,
        groundFloorFootprintSqm: 390,
        permissibleGlaSqm: 975,
        estimatedResidentialUnits: 12,
        requiredParkingBays: 12,
        estimatedGdvZar: 22_000_000,
        monthlyRatesZar: 4_100,
        primaryUses: ['Flats'],
        setbacks: { street: '4.5m', side: '4.5m', rear: '4.5m' },
      },
      comparison: {
        glaDeltaSqm: 325,
        glaPercentageLift: 50,
        unitsDelta: 11,
        parkingDeltaBays: 10,
        gdvDeltaZar: 14_000_000,
        ratesDeltaZar: 1_900,
      },
      generatedAt: '2026-12-26T10:00:00.000Z',
      branding: enterpriseBranding,
    });
    const assemblySignals = await extractPdfTextSignals(assemblyBytes);
    assert.ok(assemblySignals.includes('ATLANTIC CREST VALUATIONS'));
    assert.ok(assemblySignals.includes(expectedRgbSignal));

    const ratesPayload: Parameters<typeof buildRatesPdf>[0] = {
      calculation: {
        taxYear: '2026/27',
        category: 'residential',
        marketValueZar: 5_000_000,
        exemptValueZar: 620_000,
        rateableValueZar: 4_380_000,
        rateFactor: 0.006344,
        monthlyRatesZar: 2_316,
        annualRatesZar: 27_787,
        rebateCapExceeded: false,
        utilitiesStatus: 'UNVERIFIED_EXCLUDED',
        totalFixedUtilitiesInclVatZar: null,
        disclaimers: ['Indicative estimate only.'],
      } as unknown as Parameters<typeof buildRatesPdf>[0]['calculation'],
      erfNumber: '1042',
      zoning: 'GR4',
      meterSizeMm: 20,
      includeFixedUtilities: false,
      annexure6FixedVerified: false,
      generatedAt: '2026-12-26T10:00:00.000Z',
      branding: enterpriseBranding,
    };
    const ratesBytes = await buildRatesPdf(ratesPayload);
    const ratesSignals = await extractPdfTextSignals(ratesBytes);
    assert.ok(ratesSignals.includes('ATLANTIC CREST VALUATIONS'));
    assert.ok(ratesSignals.includes(expectedRgbSignal));

    const udzPayload: Parameters<typeof buildUdzPdf>[0] = {
      amortization: {
        projectType: 'new_erection',
        acquisitionMode: 'direct_cost',
        rawExpenditureZar: 10_000_000,
        totalQualifyingCapexZar: 10_000_000,
        deemedQualifyingPercent: 100,
        marginalTaxRatePercent: 27,
        discountRatePercent: 10,
        totalTaxSavingsZar: 2_700_000,
        npvTaxSavingsZar: 1_850_000,
        statutoryReference: 'Income Tax Act Section 13quat',
        disclaimer: 'Advisory simulation only.',
        annualSchedule: [
          { year: 1, ratePercent: 20, writeOffZar: 2_000_000, taxSavingsZar: 540_000, cumulativeTaxSavingsZar: 540_000, discountedSavingsZar: 490_909 },
        ],
      } as unknown as Parameters<typeof buildUdzPdf>[0]['amortization'],
      erfNumber: '1042',
      suburb: 'Woodstock',
      generatedAt: '2026-12-26T10:00:00.000Z',
      branding: enterpriseBranding,
    };
    const udzBytes = await buildUdzPdf(udzPayload);
    const udzSignals = await extractPdfTextSignals(udzBytes);
    assert.ok(udzSignals.includes('ATLANTIC CREST VALUATIONS'));
    assert.ok(udzSignals.includes(expectedRgbSignal));

    // 3. Cadastre GIS PDF
    const cadastreBytes = await buildCadastreGisPdfBytes(
      [
        {
          id: 'p1',
          erfNumber: '1042',
          suburb: 'Sea Point',
          address: '10 Main Rd',
          municipality: 'City of Cape Town',
          allotmentArea: 'Sea Point',
          zoningCode: 'GR4',
          zoningDescription: 'General Residential 4',
          extentM2: 650,
          valuationZar: 4_800_000,
          center: { lng: 18.389, lat: -33.918 },
        },
      ],
      {
        mode: 'selected',
        tenantId: 'tenant-ent',
        dateStr: '2026-12-26',
        branding: enterpriseBranding,
      }
    );
    const cadastreSignals = await extractPdfTextSignals(cadastreBytes);
    assert.ok(cadastreSignals.includes('ATLANTIC CREST VALUATIONS'));
    assert.ok(cadastreSignals.includes(expectedRgbSignal));
  });

  it('computes WCAG 2.1 luminance and selects >= 4.5:1 contrast header inks for light, dark, and mid-tone hex colors', () => {
    // Boundary luminances
    assert.equal(computeRelativeLuminance({ r: 0, g: 0, b: 0 }), 0);
    assert.ok(Math.abs(computeRelativeLuminance({ r: 1, g: 1, b: 1 }) - 1) < 1e-6);
    assert.ok(
      Math.abs(computeContrastRatio({ r: 1, g: 1, b: 1 }, { r: 0, g: 0, b: 0 }) - 21) < 1e-6
    );

    // Light yellow #facc15 -> dark slate ink with >= 4.5:1 contrast
    const yellowBrand = resolvePdfBranding({
      agencyName: 'Sunshine Coast Valuers',
      primaryColorHex: '#facc15',
      whiteLabeling: true,
    });
    assert.ok(
      yellowBrand.headerTextRgb.r < 0.2 &&
        yellowBrand.headerTextRgb.g < 0.2 &&
        yellowBrand.headerTextRgb.b < 0.2,
      'Light #facc15 banner must select dark slate header text'
    );
    assert.ok(
      computeContrastRatio(yellowBrand.headerTextRgb, yellowBrand.primaryRgb) >= 4.5,
      'Light #facc15 header text must achieve >= 4.5:1 WCAG AA contrast'
    );
    assert.ok(
      computeContrastRatio(yellowBrand.darkHeaderTextRgb, yellowBrand.primaryDarkRgb) >= 4.5,
      'Light #facc15 Page 2 dark banner must achieve >= 4.5:1 WCAG AA contrast'
    );

    // Dark navy #1e3a8a -> white ink with >= 4.5:1 contrast
    const navyBrand = resolvePdfBranding({
      agencyName: 'Atlantic Navy Valuers',
      primaryColorHex: '#1e3a8a',
      whiteLabeling: true,
    });
    assert.deepEqual(navyBrand.headerTextRgb, { r: 1, g: 1, b: 1 });
    assert.deepEqual(navyBrand.darkHeaderTextRgb, { r: 1, g: 1, b: 1 });
    assert.ok(computeContrastRatio(navyBrand.headerTextRgb, navyBrand.primaryRgb) >= 4.5);

    // Sweep representative hex palette (including light, dark, saturated, and mid-tone colors)
    const testColors = [
      '#000000',
      '#0f172a',
      '#1e3a8a',
      '#0284c7',
      '#0d9488',
      '#059669',
      '#334155',
      '#7f1d1d',
      '#dc2626',
      '#f97316',
      '#facc15',
      '#fde047',
      '#22c55e',
      '#38bdf8',
      '#a855f7',
      '#ec4899',
      '#767676',
      '#808080',
      '#94a3b8',
      '#e2e8f0',
      '#ffffff',
    ];
    for (const hex of testColors) {
      const resolved = resolvePdfBranding({
        agencyName: 'Test Agency',
        primaryColorHex: hex,
        whiteLabeling: true,
      });
      const primaryRatio = computeContrastRatio(resolved.headerTextRgb, resolved.primaryRgb);
      const darkRatio = computeContrastRatio(resolved.darkHeaderTextRgb, resolved.primaryDarkRgb);
      assert.ok(
        primaryRatio >= 4.5,
        `Expected >= 4.5:1 contrast on primary ${hex}, got ${primaryRatio.toFixed(2)}:1`
      );
      assert.ok(
        darkRatio >= 4.5,
        `Expected >= 4.5:1 contrast on primaryDark of ${hex}, got ${darkRatio.toFixed(2)}:1`
      );
      // Direct helper parity
      const direct = resolveContrastTextPalette(hexToRgbRatio(hex));
      assert.deepEqual(direct.textRgb, resolved.headerTextRgb);
    }
  });
});
