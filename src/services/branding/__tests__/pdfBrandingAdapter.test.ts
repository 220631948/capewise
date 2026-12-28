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
  isManagedBrandingLogoPath,
  isValidBrandingLogoUrl,
  resolveAccentColorHex,
  resolveContrastTextPalette,
  resolvePdfBranding,
  tryFetchLogoPngBytes,
} from '../pdfBrandingAdapter.ts';
import {
  buildComparisonDossierPdfBytes,
  buildPropertyPDFReportBytes,
} from '../../../utils/pdfGenerator.ts';
import {
  buildAssemblyPdf,
  buildRatesPdf,
  buildUdzPdf,
} from '../../proformaExportService.ts';
import { buildCadastreGisPdfBytes } from '../../cadastreExportService.ts';
import { buildDossierPdfDocument, buildDossierPdfFromPayload } from '../../dossierPdfService.ts';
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
    const managedPath = 'branding-logos/tenant-ent/logo-1.png';
    const enterpriseResolved = resolvePdfBranding(
      {
        agencyName: 'Pam Golding Properties',
        themeAccent: 'emerald',
        whiteLabeling: true,
        logoUrl: managedPath,
        customDisclaimer: 'Confidential valuation brief.',
      },
      { enterpriseEligible: true }
    );
    assert.equal(enterpriseResolved.isWhiteLabeled, true);
    assert.equal(enterpriseResolved.displayName, 'Pam Golding Properties');
    assert.equal(enterpriseResolved.displayNameUpper, 'PAM GOLDING PROPERTIES');
    assert.equal(enterpriseResolved.badgeText, 'PG');
    assert.equal(enterpriseResolved.primaryColorHex, '#059669');
    assert.equal(enterpriseResolved.logoUrl, managedPath);
    assert.equal(enterpriseResolved.logoAssetPath, managedPath);
    assert.equal(
      buildBrandedFilename(enterpriseResolved, 'ERF_1042_Report.pdf'),
      'Pam_Golding_Properties_ERF_1042_Report.pdf'
    );

    const nonEnterpriseResolved = resolvePdfBranding(
      {
        agencyName: 'Pam Golding Properties',
        themeAccent: 'emerald',
        whiteLabeling: true,
        logoUrl: managedPath,
      },
      { enterpriseEligible: false }
    );
    assert.equal(nonEnterpriseResolved.isWhiteLabeled, false);
    assert.equal(nonEnterpriseResolved.displayName, CANONICAL_CAPEWISE_BRANDING.agencyName);
    assert.equal(nonEnterpriseResolved.logoUrl, undefined);
    assert.equal(nonEnterpriseResolved.logoAssetPath, undefined);
    assert.equal(nonEnterpriseResolved.customDisclaimer, undefined);
    assert.equal(
      buildBrandedFilename(nonEnterpriseResolved, 'ERF_1042_Report.pdf', {
        defaultFilename: 'CapeWise_ERF_1042_Report.pdf',
      }),
      'CapeWise_ERF_1042_Report.pdf'
    );
  });

  it('rejects external HTTP/HTTPS URLs, internal IPs, traversal paths, and oversized base64 data URIs', () => {
    assert.equal(isValidBrandingLogoUrl('https://storage.example.com/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('http://example.com/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('http://127.0.0.1:8080/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('http://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isValidBrandingLogoUrl('javascript:alert(1)'), false);
    assert.equal(isValidBrandingLogoUrl('branding-logos/../other/logo.png'), false);
    assert.equal(isValidBrandingLogoUrl('branding-logos/tenant-1/logo.svg'), false);
    assert.equal(isManagedBrandingLogoPath('branding-logos/tenant-1/logo-123.png'), true);
    assert.equal(isValidBrandingLogoUrl('branding-logos/tenant-1/logo-123.png'), true);
    assert.equal(isValidBrandingLogoUrl(VALID_PNG_DATA_URL), true);

    const oversizedBase64 = Buffer.alloc(MAX_BRANDING_LOGO_BYTES + 16, 0x41).toString('base64');
    assert.equal(
      isValidBrandingLogoUrl(`data:image/png;base64,${oversizedBase64}`),
      false,
      'Oversized base64 PNG data URI must be rejected'
    );
  });

  it('loads valid PNG logos from capped data URLs or managed storage with zero outbound HTTP requests', async () => {
    const prevFetch = globalThis.fetch;
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      throw new Error('Outbound HTTP fetch must never be called by tryFetchLogoPngBytes');
    }) as typeof fetch;

    try {
      const fromDataUrl = await tryFetchLogoPngBytes(VALID_PNG_DATA_URL);
      assert.ok(fromDataUrl && fromDataUrl.byteLength === VALID_1X1_PNG_BYTES.byteLength);

      const externalResult = await tryFetchLogoPngBytes('https://cdn.example.com/logo.png');
      assert.equal(externalResult, null);

      const metadataIpResult = await tryFetchLogoPngBytes('http://169.254.169.254/latest/meta-data/');
      assert.equal(metadataIpResult, null);

      const managedResult = await tryFetchLogoPngBytes('branding-logos/tenant-ent/logo-1.png', {
        loadManagedLogo: async (assetPath) => {
          assert.equal(assetPath, 'branding-logos/tenant-ent/logo-1.png');
          return VALID_1X1_PNG_BYTES;
        },
      });
      assert.ok(managedResult && managedResult.byteLength === VALID_1X1_PNG_BYTES.byteLength);

      const invalidManagedBytes = await tryFetchLogoPngBytes('branding-logos/tenant-ent/bad.png', {
        loadManagedLogo: async () => new Uint8Array(Buffer.from('<html>not png</html>')),
      });
      assert.equal(invalidManagedBytes, null);

      assert.equal(fetchCalled, false, 'tryFetchLogoPngBytes must perform zero outbound HTTP requests');
    } finally {
      globalThis.fetch = prevFetch;
    }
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

  it('comparison, proforma, and cadastre GIS PDFs render Enterprise branding and retain CapeWise defaults for non-Enterprise', async () => {
    const enterpriseBranding = {
      agencyName: 'Atlantic Prime Valuers',
      primaryColorHex: '#059669',
      whiteLabeling: true,
      logoPngBytes: VALID_1X1_PNG_BYTES,
      customDisclaimer: 'Prepared exclusively by Atlantic Prime Valuers.',
    };
    const nonEnterpriseBranding = resolvePdfBranding(enterpriseBranding, {
      enterpriseEligible: false,
    });

    // 1. Comparison Dossier PDF
    const sampleComparison = {
      schemaVersion: '1.0',
      generatedAt: '2026-12-28T00:00:00.000Z',
      weights: { extent: 40, affordability: 30, evidence: 30 },
      entries: [
        {
          id: 'p-1',
          erfNumber: '1042',
          suburb: 'Sea Point',
          address: '42 Beach Rd, Sea Point',
          zoningCode: 'GR4',
          extentSqm: 620,
          valuationZar: 5_200_000,
          monthlyRatesZar: 2_800,
          dmsRules: { maxFloorFactor: 1.5, maxCoveragePct: 60, maxHeightM: 24, primaryUses: ['Flats'], consentUses: [] },
          provenance: {
            sourceName: 'CoCT ODP',
            verificationStatus: 'verified',
            retrievedAt: '2026-12-28T00:00:00.000Z',
          },
        },
      ],
      scores: [
        { id: 'p-1', label: 'Erf 1042', rank: 1, total: 88, extent: 90, affordability: 85, evidence: 90, missing: [] },
      ],
    } as unknown as Parameters<typeof buildComparisonDossierPdfBytes>[0];
    const brandedComparison = await buildComparisonDossierPdfBytes(sampleComparison, {
      branding: enterpriseBranding,
    });
    const brandedCompSignals = await extractPdfTextSignals(brandedComparison);
    assert.ok(brandedCompSignals.includes('ATLANTIC PRIME VALUERS - MULTI-PARCEL UNDERWRITING DOSSIER'));
    assert.ok(!brandedCompSignals.includes('CAPEWISE GIS - MULTI-PARCEL UNDERWRITING DOSSIER'));

    const defaultComparison = await buildComparisonDossierPdfBytes(sampleComparison, {
      branding: nonEnterpriseBranding,
    });
    const defaultCompSignals = await extractPdfTextSignals(defaultComparison);
    assert.ok(defaultCompSignals.includes('CAPEWISE GIS - MULTI-PARCEL UNDERWRITING DOSSIER'));

    // 2. Proforma Export PDFs (Assembly, Rates, UDZ)
    const sampleAssembly = {
      parcels: [
        { erfNumber: '1042', suburb: 'Sea Point', currentZoning: 'GR4', areaSqm: 620, currentValuationZar: 5_200_000 },
      ],
      combinedAreaSqm: 620,
      combinedPerimeterMeters: 100,
      asIsScenario: {
        zoningCode: 'GR4',
        zoningName: 'General Residential 4',
        far: 1.5,
        maxHeightMeters: 24,
        estimatedStoreys: 7,
        maxCoveragePercent: 60,
        permissibleGlaSqm: 930,
        estimatedResidentialUnits: 12,
        requiredParkingBays: 15,
        estimatedGdvZar: 28_000_000,
        monthlyRatesZar: 2_800,
      },
      proposedScenario: {
        zoningCode: 'MU2',
        zoningName: 'Mixed Use 2',
        far: 4.0,
        maxHeightMeters: 25,
        estimatedStoreys: 8,
        maxCoveragePercent: 100,
        permissibleGlaSqm: 2_480,
        estimatedResidentialUnits: 30,
        requiredParkingBays: 30,
        estimatedGdvZar: 68_000_000,
        monthlyRatesZar: 5_400,
      },
      comparison: {
        glaDeltaSqm: 1_550,
        glaPercentageLift: 167,
        unitsDelta: 18,
        parkingDeltaBays: 15,
        gdvDeltaZar: 40_000_000,
        ratesDeltaZar: 2_600,
      },
      generatedAt: '2026-12-28T00:00:00.000Z',
    } as unknown as Parameters<typeof buildAssemblyPdf>[0];
    const brandedAssembly = await buildAssemblyPdf({
      ...sampleAssembly,
      branding: enterpriseBranding,
    });
    const brandedAssemblySignals = await extractPdfTextSignals(brandedAssembly);
    assert.ok(brandedAssemblySignals.includes('ATLANTIC PRIME VALUERS SITE ASSEMBLY DOSSIER'));
    assert.ok(!brandedAssemblySignals.includes('CAPEWISE SITE ASSEMBLY DOSSIER'));

    const defaultAssembly = await buildAssemblyPdf({
      ...sampleAssembly,
      branding: nonEnterpriseBranding,
    });
    const defaultAssemblySignals = await extractPdfTextSignals(defaultAssembly);
    assert.ok(defaultAssemblySignals.includes('CAPEWISE SITE ASSEMBLY DOSSIER'));

    const sampleRates = {
      calculation: {
        taxYear: '2026/27',
        category: 'residential',
        marketValueZar: 5_200_000,
        exemptValueZar: 450_000,
        rebateCapExceeded: false,
        rateableValueZar: 4_750_000,
        rateFactor: 0.006344,
        monthlyRatesZar: 2_511,
        annualRatesZar: 30_134,
        utilitiesStatus: 'UNVERIFIED',
        disclaimers: ['Indicative estimate only.'],
      },
      erfNumber: '1042',
      zoning: 'GR4',
      meterSizeMm: 20,
      includeFixedUtilities: false,
      annexure6FixedVerified: false,
      generatedAt: '2026-12-28T00:00:00.000Z',
    } as unknown as Parameters<typeof buildRatesPdf>[0];
    const brandedRates = await buildRatesPdf({
      ...sampleRates,
      branding: enterpriseBranding,
    });
    const brandedRatesSignals = await extractPdfTextSignals(brandedRates);
    assert.ok(brandedRatesSignals.includes('ATLANTIC PRIME VALUERS MUNICIPAL RATES ESTIMATE'));
    assert.ok(!brandedRatesSignals.includes('CAPEWISE MUNICIPAL RATES ESTIMATE'));

    const sampleUdz = {
      amortization: {
        projectType: 'new_erection',
        acquisitionMode: 'developer_new',
        rawExpenditureZar: 10_000_000,
        totalQualifyingCapexZar: 10_000_000,
        deemedQualifyingPercent: 100,
        marginalTaxRatePercent: 27,
        discountRatePercent: 10,
        totalTaxSavingsZar: 2_700_000,
        npvTaxSavingsZar: 1_900_000,
        annualSchedule: [
          { year: 1, ratePercent: 20, writeOffZar: 2_000_000, taxSavingsZar: 540_000, cumulativeTaxSavingsZar: 540_000, discountedSavingsZar: 490_909 },
        ],
        statutoryReference: 'Income Tax Act Section 13quat',
        disclaimer: 'Consult a registered tax practitioner.',
      },
      erfNumber: '1042',
      suburb: 'Woodstock',
      generatedAt: '2026-12-28T00:00:00.000Z',
    } as unknown as Parameters<typeof buildUdzPdf>[0];
    const brandedUdz = await buildUdzPdf({
      ...sampleUdz,
      branding: enterpriseBranding,
    });
    const brandedUdzSignals = await extractPdfTextSignals(brandedUdz);
    assert.ok(brandedUdzSignals.includes('ATLANTIC PRIME VALUERS SARS SECTION 13QUAT UDZ TAX REPORT'));
    assert.ok(!brandedUdzSignals.includes('CAPEWISE SARS SECTION 13QUAT UDZ TAX REPORT'));

    // 3. Cadastre GIS PDF
    const sampleParcels = [
      {
        erfNumber: '1042',
        suburb: 'Sea Point',
        zoningCode: 'GR4',
        extentM2: 620,
        valuationZar: 5_200_000,
        center: [18.389, -33.918],
      },
    ] as unknown as Parameters<typeof buildCadastreGisPdfBytes>[0];
    const brandedCadastre = await buildCadastreGisPdfBytes(sampleParcels, {
      mode: 'filtered',
      tenantId: 'tenant-ent',
      branding: enterpriseBranding,
    });
    const brandedCadastreSignals = await extractPdfTextSignals(brandedCadastre);
    assert.ok(brandedCadastreSignals.includes('ATLANTIC PRIME VALUERS'));
    assert.ok(!brandedCadastreSignals.includes('CAPEWISE  —  GIS PLANNER DOSSIER'));
    assert.ok(!brandedCadastreSignals.includes('CapeWise GIS'));

    const defaultCadastre = await buildCadastreGisPdfBytes(sampleParcels, {
      mode: 'filtered',
      tenantId: 'tenant-std',
      branding: nonEnterpriseBranding,
    });
    const defaultCadastreSignals = await extractPdfTextSignals(defaultCadastre);
    assert.ok(defaultCadastreSignals.includes('CAPEWISE'));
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
