/**
 * ============================================================
 * FILE: src/services/pdf/__tests__/pdfHardening.unit.test.ts
 * PURPOSE:
 *   Regression test suite verifying WinAnsi text sanitization, WCAG 2.1 AA
 *   banner contrast, statsGrid column placement, deterministic SEALED solar
 *   dossier output, and shared layout primitive geometry bounds.
 *
 * RESPONSIBILITIES:
 *   - Verify zero uncaught WinAnsi crashes across pdfGenerator,
 *     solarDossierPdfService, and valuationAppealPacket with Unicode arrows,
 *     math symbols, smart quotes, and emoji while preserving valid Latin-1
 *   - Verify >= 4.5:1 WCAG 2.1 AA contrast for banner title and subtitle ink
 *     across light (#fef08a, #f1f5f9, #e0f2fe) and dark brand colors
 *   - Verify statsGrid places even items in column 0 and odd items in column 1
 *   - Verify zero collisions/overflows/footer intrusions in pdfLayoutPrimitives
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and `npm run gates`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:zlib, express, node:http
 *   - pdf-lib (PDFArray, PDFDocument, PDFName, PDFRawStream, StandardFonts, rgb)
 *   - @/utils/pdfGenerator
 *   - @/services/solar/solarDossierPdfService
 *   - @/server/routes/valuationAppealPacket
 *   - @/services/pdf/pdfLayoutPrimitives
 *   - @/services/branding/pdfBrandingAdapter
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created regression suite covering all PDF hardening requirements.
 * ============================================================
 */

import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { describe, test } from 'node:test';
import zlib from 'node:zlib';
import express from 'express';
import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFRawStream,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPageDrawRectangleOptions,
  type PDFPageDrawTextOptions,
} from 'pdf-lib';
import { buildPropertyPDFReportBytes } from '@/utils/pdfGenerator';
import { generateDossierPdf } from '@/services/solar/solarDossierPdfService';
import { PdfDocumentEngine } from '@/services/pdf/pdfDocumentEngine';
import { createValuationAppealPacketHandler } from '@/server/routes/valuationAppealPacket';
import { sanitizeAgentText } from '@/server/text/sanitizeAgentText';
import {
  A4_WIDTH,
  DEFAULT_MARGIN_X,
  DEFAULT_MIN_Y,
  createPdfCursor,
  createPdfPalette,
  drawBrandedHeaderBanner,
  drawSectionHeading,
  drawStandardizedFooters,
  drawStatusPill,
  drawWrappedTable,
  getRequiredFooterClearance,
} from '@/services/pdf/pdfLayoutPrimitives';
import {
  computeContrastRatio,
  darkenRgb,
  hexToRgbRatio,
  resolvePdfBranding,
} from '@/services/branding/pdfBrandingAdapter';
import type { BrandingResolvedColors } from '@/services/branding/types';
import { TwoBranchComparisonService } from '@/services/solar/twoBranchComparisonService';
import { SolarFinancingEngine } from '@/services/solar/solarFinancingEngine';
import { assessPermissions } from '@/services/solar/solarPermissionsService';
import {
  COCT_RESIDENTIAL_HOME_USER,
  ESKOM_DIRECT_COMMERCIAL_MINIFLEX,
} from '@/services/solar/tariffPlanStore';
import type { SolarScreeningDossier } from '@/types/solarReport';

interface DecodedTextDraw {
  text: string;
  color: BrandingResolvedColors;
}

/**
 * Inflates page content streams and extracts each text draw together with the
 * active non-stroking RGB fill color (`r g b rg`) at the moment of drawing.
 */
async function extractPageTextDrawsWithColor(
  pdfBytes: Uint8Array
): Promise<DecodedTextDraw[][]> {
  const doc = await PDFDocument.load(pdfBytes);
  const pages = doc.getPages();
  const result: DecodedTextDraw[][] = [];

  for (const page of pages) {
    const contentsRef = page.node.get(PDFName.of('Contents'));
    const rawObj = contentsRef ? doc.context.lookup(contentsRef) : undefined;
    const chunks: string[] = [];

    const decodeStream = (obj: unknown) => {
      if (obj instanceof PDFRawStream) {
        try {
          chunks.push(zlib.inflateSync(obj.contents).toString('latin1'));
        } catch {
          chunks.push(Buffer.from(obj.contents).toString('latin1'));
        }
      }
    };

    if (rawObj instanceof PDFRawStream) {
      decodeStream(rawObj);
    } else if (rawObj instanceof PDFArray) {
      for (let i = 0; i < rawObj.size(); i++) {
        decodeStream(doc.context.lookup(rawObj.get(i)));
      }
    }

    const stream = chunks.join('\n');
    const draws: DecodedTextDraw[] = [];
    let currentColor: BrandingResolvedColors = { r: 0, g: 0, b: 0 };

    const lines = stream.split(/\r?\n/);
    for (const line of lines) {
      const colorMatch = line.match(
        /^\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+rg\s*$/
      );
      if (colorMatch) {
        currentColor = {
          r: Number(colorMatch[1]),
          g: Number(colorMatch[2]),
          b: Number(colorMatch[3]),
        };
        continue;
      }

      if (line.includes('Tj') || line.includes('TJ')) {
        const parts: string[] = [];
        const literalRe = /\(([^)\\]*(?:\\.[^)\\]*)*)\)/g;
        for (const m of line.matchAll(literalRe)) {
          parts.push(m[1].replace(/\\([()\\])/g, '$1'));
        }
        const hexRe = /<([0-9A-Fa-f]{2,})>/g;
        for (const m of line.matchAll(hexRe)) {
          const hex = m[1];
          if (hex.length % 2 === 0) {
            parts.push(Buffer.from(hex, 'hex').toString('latin1'));
          }
        }
        if (parts.length > 0) {
          draws.push({ text: parts.join(''), color: { ...currentColor } });
        }
      }
    }
    result.push(draws);
  }

  return result;
}

function buildSolarFixture(overrides?: {
  erfNumber?: string;
  suburb?: string;
  heritageReason?: string;
  recommendedNextSteps?: string[];
}): SolarScreeningDossier {
  const intervals = TwoBranchComparisonService.generateSyntheticAnnualSeries().slice(0, 240);
  const comparison = TwoBranchComparisonService.compareBranches({
    siteId: 'site-winansi',
    intervals,
    pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
    battery: {
      capacityKwh: 10.0,
      maxContinuousPowerKw: 5.0,
      roundTripEfficiency: 0.9,
      minSocPercent: 10,
      maxSocPercent: 95,
      initialSocPercent: 50,
    },
    tariffClass: 'RESIDENTIAL',
    seed: 42,
  });

  const financing = SolarFinancingEngine.calculateFinancingMetrics({
    systemCapexZar: 95000,
    year1SavingsZar: 12000,
    systemLifespanYears: 20,
    discountRatePercent: 8.5,
    annualTariffEscalationPercent: 10.0,
    annualPvDegradationPercent: 0.5,
    annualOpexZar: 950,
  });

  const permissions = assessPermissions({
    siteId: 'site-winansi',
    suburb: overrides?.suburb ?? 'Rondebosch',
    inverterCapacityKva: 5.0,
    mainCircuitBreakerRatingKva: 6.0,
    exportIntended: true,
    offGrid: false,
    heritageProtectionZone: true,
    structureAgeYears: 80,
    distributor: 'CITY_OF_CAPE_TOWN',
  });

  if (overrides?.heritageReason) {
    permissions.heritageReason = overrides.heritageReason;
  }
  if (overrides?.recommendedNextSteps) {
    permissions.recommendedNextSteps = overrides.recommendedNextSteps;
  }

  return {
    dossierId: 'dossier-winansi-01',
    manifest: {
      manifestId: 'manifest-winansi-01',
      manifestVersion: '1.0.0',
      siteId: 'site-winansi',
      erfNumber: overrides?.erfNumber ?? '12345',
      suburb: overrides?.suburb ?? 'Rondebosch',
      coordinates: [18.4629, -33.9591],
      projectedCrs: 'EPSG:32734',
      createdAt: '2026-06-15T12:00:00Z',
      pvSystem: {
        capacityKwp: 5.0,
        azimuthDegrees: 180,
        tiltDegrees: 30,
        moduleAreaM2: 25.0,
        provenance: 'USER_AUTHORED',
      },
      weatherSource: {
        source: 'PVGIS_TMY_SARAH2',
        datasetRange: '2005-2020',
        solarRadiationKwhM2Year: 1850,
        sourceHash: 'sha256:pvgis-tmy-sarah2',
      },
      tariffsApplied: {
        coctTariffPlanId: COCT_RESIDENTIAL_HOME_USER.id,
        eskomTariffPlanId: ESKOM_DIRECT_COMMERCIAL_MINIFLEX.id,
        effectiveFiscalYear: '2024/2025',
        discrepancyFlagged: false,
      },
      simulationHash: 'sha256:deterministic-dispatch',
      datasetLicences: [
        { dataset: 'PVGIS TMY SARAH2', licenceType: 'open-data', attributionRequired: true },
      ],
      provenance: 'VERIFIED_MANIFEST',
      sha256Digest: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
    },
    twoBranchComparison: comparison,
    financingMetrics: financing,
    permissionsChecklist: permissions,
    isSealed: false,
    generatedAt: '2026-06-15T12:00:00Z',
    provenance: 'MODELLED',
  };
}

function createMockValuationServer(brandingPrimaryHex: string, agencyName = 'Sunbeam Estates') {
  const brandedDb = {
    collection: (col: string) => ({
      doc: (id: string) => ({
        get: async () => {
          if (col === 'tenants' && id === 'contrast-tenant') {
            return {
              exists: true,
              data: () => ({
                id: 'contrast-tenant',
                name: agencyName,
                tier: 'enterprise',
                settings: { whiteLabeling: true },
              }),
            };
          }
          if (col === 'subscriptions' && id === 'contrast-tenant') {
            return {
              exists: true,
              data: () => ({
                tenantId: 'contrast-tenant',
                plan: 'enterprise',
                status: 'active',
                exportsUsed: 0,
                exportQuota: 20,
              }),
            };
          }
          return { exists: false, data: () => undefined };
        },
        set: async () => {},
        collection: (sub: string) => ({
          doc: (subId: string) => ({
            get: async () => {
              if (col === 'tenants' && id === 'contrast-tenant' && sub === 'settings' && subId === 'branding') {
                return {
                  exists: true,
                  data: () => ({
                    agencyName,
                    primaryColorHex: brandingPrimaryHex,
                    customDisclaimer: 'Reviewed under MPRA §49 → verified ≥ 450 m² “as-is” ☀️',
                    whiteLabeling: true,
                  }),
                };
              }
              return { exists: false, data: () => undefined };
            },
          }),
        }),
      }),
      where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
    }),
    runTransaction: async <T>(fn: (tx: { get: () => Promise<{ exists: boolean; data: () => { exportsUsed: number; exportQuota: number } }>; update: () => void }) => Promise<T>): Promise<T> => {
      const tx = {
        get: async () => ({ exists: true, data: () => ({ exportsUsed: 0, exportQuota: 20 }) }),
        update: () => {},
      };
      return fn(tx);
    },
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { auth: unknown }).auth = {
      identity: {
        uid: 'u-contrast',
        tenantId: 'contrast-tenant',
        role: 'tenant_admin',
        isSuperAdmin: false,
      },
    };
    next();
  });
  app.post(
    '/api/valuation/appeal/generate-packet',
    createValuationAppealPacketHandler({
      getDb: () => brandedDb,
      sanitizeAgentText,
      clampInt: (v, def, min, max) => {
        const n = v === undefined ? def : Number(v);
        if (!Number.isFinite(n)) return def;
        return Math.min(max, Math.max(min, Math.floor(n)));
      },
      planningError: (res, err) => {
        res.status(err?.status || 500).json({
          success: false,
          error: err?.message || 'Planning request failed',
          code: err?.code || 'PLANNING_ERROR',
        });
      },
    })
  );
  return app;
}

async function withServer<T>(
  app: express.Express,
  fn: (baseUrl: string) => Promise<T>
): Promise<T> {
  const srv = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') {
    srv.close();
    throw new Error('Failed to bind ephemeral port');
  }
  try {
    return await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

const CONTRAST_TEST_COLORS = [
  '#fef08a', // light yellow
  '#f1f5f9', // light slate
  '#e0f2fe', // light sky
  '#0f172a', // dark slate
  '#1e3a8a', // dark navy
];

describe('PDF Builder Hardening — WinAnsi Sanitization & Contrast', () => {
  test('buildPropertyPDFReportBytes handles Unicode arrows, math symbols, smart quotes, emoji, and preserves Latin-1', async () => {
    const { pdfBytes } = await buildPropertyPDFReportBytes({
      erfNumber: '4821 → 4822',
      suburb: 'Tamboerskloof “Upper” ≥ 500 m² ☀️',
      zoningCode: 'SR1',
      officialValue: 4_500_000,
      areaSqm: 612.5,
      lngLat: [0, 0], // skips network fetches in offline test
      branding: {
        agencyName: 'Kloof & Hêritage → Valuations 🏗️',
        whiteLabeling: true,
        primaryColorHex: '#fef08a',
        customDisclaimer: 'MPRA §49 notice: ≤ 15m height & ≥ 60% coverage “verified”.',
      },
    });

    assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString('utf8'), '%PDF-');
    const [page1Draws] = await extractPageTextDrawsWithColor(pdfBytes);
    const joined = page1Draws.map((d) => d.text).join(' ');
    assert.match(joined, /4821 -> 4822/);
    assert.match(joined, /612\.5 m\u00b2/);
    assert.match(joined, /§49/);
    assert.match(joined, /<= 15m/);
    assert.match(joined, />= 60%/);
  });

  test('generateDossierPdf handles Unicode symbols without throwing and preserves deterministic SEALED bytes', async () => {
    const dossier = buildSolarFixture({
      erfNumber: '9001 → 9002',
      suburb: 'Gordonsbaai “Noord” ≥ 300 m² ☀️',
      heritageReason: 'NHRA §34 review required → structure ≥ 60 yrs ≤ 120 yrs',
      recommendedNextSteps: ['Submit CoCT SSEG form → confirm inverter ≤ 5 kVA 🔋'],
    });
    const options = {
      tier: 'SEALED' as const,
      assumptionsNotice: 'Modelled estimate → verify roof tilt ≥ 15° & ≤ 35° “on-site” ☀️',
      branding: {
        agencyName: 'Helderberg Solar → Advisory ☀️',
        whiteLabeling: true,
        primaryColorHex: '#fef08a',
        customDisclaimer: 'Advisory only → verify §34 heritage & ≥ 4.5kWp sizing.',
      },
    };

    const run1 = await generateDossierPdf(dossier, options);
    const run2 = await generateDossierPdf(dossier, options);

    assert.equal(Buffer.from(run1.pdfBytes.slice(0, 5)).toString('utf8'), '%PDF-');
    assert.equal(run1.sealRecord?.pdfBinarySha256, run2.sealRecord?.pdfBinarySha256);
    assert.deepEqual(run1.pdfBytes, run2.pdfBytes, 'SEALED solar dossier bytes must be deterministic');
  });

  test('POST /api/valuation/appeal/generate-packet handles Unicode symbols on a 2-page PDF without throwing', async () => {
    const app = createMockValuationServer('#fef08a', 'Kaapstad → Valuations “Pty” ☀️');
    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/valuation/appeal/generate-packet`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          erfNumber: '1042',
          suburb: 'Oranjezicht → Upper ☀️',
          streetAddress: '12 Hof Street “Corner” ≥ 500 m²',
          motivationNarrative:
            'Objection under MPRA §49 → roll value ≥ R5M exceeds market value ≤ R4M “comparable sales” 🏠.',
          objector: { fullName: 'Dr. André van der Merwe → Trustee' },
        }),
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as { success: boolean; pdfBase64: string };
      assert.equal(json.success, true);
      const pdfBytes = new Uint8Array(Buffer.from(json.pdfBase64, 'base64'));
      assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString('utf8'), '%PDF-');
      const doc = await PDFDocument.load(pdfBytes);
      assert.equal(doc.getPageCount(), 2, 'Two-page statutory layout must be preserved');
    });
  });

  test('banner title and subtitle ink achieve >= 4.5:1 WCAG 2.1 AA contrast across light and dark brand colors', async () => {
    for (const hex of CONTRAST_TEST_COLORS) {
      const primaryBg = hexToRgbRatio(hex);
      const primaryDarkBg = darkenRgb(primaryBg, 0.7);

      // 1. pdfGenerator.ts
      const propResult = await buildPropertyPDFReportBytes({
        erfNumber: '5510',
        suburb: 'Claremont',
        zoningCode: 'SR1',
        officialValue: 3_200_000,
        lngLat: [0, 0],
        branding: {
          agencyName: 'Contrast Agency',
          whiteLabeling: true,
          primaryColorHex: hex,
        },
      });
      const [propDraws] = await extractPageTextDrawsWithColor(propResult.pdfBytes);
      const propTitle = propDraws.find((d) => d.text.includes('CONTRAST AGENCY'));
      const propSub = propDraws.find((d) =>
        d.text.includes('STATUTORY VALUATION & PROPERTY DOSSIER')
      );
      assert.ok(propTitle, `pdfGenerator title missing for ${hex}`);
      assert.ok(propSub, `pdfGenerator subtitle missing for ${hex}`);
      assert.ok(
        computeContrastRatio(propTitle.color, primaryBg) >= 4.5,
        `pdfGenerator title contrast < 4.5 on ${hex}`
      );
      assert.ok(
        computeContrastRatio(propSub.color, primaryBg) >= 4.5,
        `pdfGenerator subtitle contrast < 4.5 on ${hex}`
      );

      // 2. solarDossierPdfService.ts
      const solarDossier = buildSolarFixture();
      const solarResult = await generateDossierPdf(solarDossier, {
        tier: 'PLAIN',
        branding: {
          agencyName: 'Contrast Solar',
          whiteLabeling: true,
          primaryColorHex: hex,
        },
      });
      const [solarPage1Draws] = await extractPageTextDrawsWithColor(solarResult.pdfBytes);
      const solarHeaderTitle = solarPage1Draws.find((d) =>
        d.text.includes('CONTRAST SOLAR - SOLAR SCREENING DOSSIER')
      );
      const solarHeaderSub = solarPage1Draws.find((d) =>
        d.text.includes(`Dossier ${solarDossier.dossierId}`)
      );
      const solarBandHeading = solarPage1Draws.find((d) =>
        d.text.includes('Property Identification')
      );
      assert.ok(solarHeaderTitle, `solar header title missing for ${hex}`);
      assert.ok(solarHeaderSub, `solar header subtitle missing for ${hex}`);
      assert.ok(solarBandHeading, `solar headingBand missing for ${hex}`);
      assert.ok(
        computeContrastRatio(solarHeaderTitle.color, primaryDarkBg) >= 4.5,
        `solar header title contrast < 4.5 on ${hex}`
      );
      assert.ok(
        computeContrastRatio(solarHeaderSub.color, primaryDarkBg) >= 4.5,
        `solar header subtitle contrast < 4.5 on ${hex}`
      );
      assert.ok(
        computeContrastRatio(solarBandHeading.color, primaryBg) >= 4.5,
        `solar headingBand contrast < 4.5 on ${hex}`
      );

      // 3. valuationAppealPacket.ts (Page 1 & Page 2)
      const app = createMockValuationServer(hex, 'Contrast Legal');
      await withServer(app, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/valuation/appeal/generate-packet`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ erfNumber: '7711', suburb: 'Claremont' }),
        });
        assert.equal(res.status, 200);
        const json = (await res.json()) as { pdfBase64: string };
        const pdfBytes = new Uint8Array(Buffer.from(json.pdfBase64, 'base64'));
        const [p1Draws, p2Draws] = await extractPageTextDrawsWithColor(pdfBytes);

        const p1Title = p1Draws.find((d) =>
          d.text.includes('CITY OF CAPE TOWN - VALUATION SERVICES DIRECTORATE')
        );
        const p1Sub = p1Draws.find((d) =>
          d.text.includes('MUNICIPAL PROPERTY RATES ACT')
        );
        const p2Title = p2Draws.find((d) =>
          d.text.includes('OBJECTION GROUNDS, EVIDENCE SCHEDULE')
        );
        const p2Sub = p2Draws.find((d) => d.text.includes('OBJECTION REF:'));

        assert.ok(p1Title && p1Sub, `valuation appeal page 1 banner missing for ${hex}`);
        assert.ok(p2Title && p2Sub, `valuation appeal page 2 banner missing for ${hex}`);
        assert.ok(
          computeContrastRatio(p1Title.color, primaryBg) >= 4.5,
          `valuation appeal P1 title contrast < 4.5 on ${hex}`
        );
        assert.ok(
          computeContrastRatio(p1Sub.color, primaryBg) >= 4.5,
          `valuation appeal P1 subtitle contrast < 4.5 on ${hex}`
        );
        assert.ok(
          computeContrastRatio(p2Title.color, primaryDarkBg) >= 4.5,
          `valuation appeal P2 title contrast < 4.5 on ${hex}`
        );
        assert.ok(
          computeContrastRatio(p2Sub.color, primaryDarkBg) >= 4.5,
          `valuation appeal P2 subtitle contrast < 4.5 on ${hex}`
        );
      });
    }
  });
});

describe('Solar Dossier — statsGrid Column Indexing', () => {
  test('places even items in column 0 and odd items in column 1 with valid x-coordinates and sanitized text', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const engine = new PdfDocumentEngine({
      pdfDoc,
      fontRegular,
      fontBold,
      rgb,
      marginX: 54,
    });
    engine.addPage();

    const rows: Array<[string, string]> = [
      ['Metric 0', 'Val 0 → A'],
      ['Metric 1', 'Val 1 ≥ B'],
      ['Metric 2', 'Val 2'],
      ['Metric 3', 'Val 3'],
      ['Metric 4', 'Val 4'],
    ];

    const startY = engine.cursorY;
    engine.drawStatsGrid({
      rows,
      columns: 2,
      labelColor: rgb(0.3, 0.3, 0.3),
      valueColor: rgb(0.1, 0.1, 0.1),
      layout: 'inline',
      columnGap: 14,
    });

    const records = engine.getDrawRecords();
    assert.equal(records.length, rows.length * 2);

    const colWidth = (engine.contentWidth - 14) / 2;
    const expectedCol0X = 54;
    const expectedCol1X = 54 + colWidth + 14;

    for (let i = 0; i < rows.length; i++) {
      const labelDraw = records[i * 2];
      const valueDraw = records[i * 2 + 1];
      const expectedX = i % 2 === 0 ? expectedCol0X : expectedCol1X;

      assert.equal(typeof labelDraw.x, 'number');
      assert.ok(Number.isFinite(labelDraw.x), `Row ${i} x-coordinate must be finite`);
      assert.ok(
        Math.abs(labelDraw.x - expectedX) < 0.01,
        `Row ${i} label must be in column ${i % 2} (expected ${expectedX}, got ${labelDraw.x})`
      );
      assert.ok(valueDraw.x > labelDraw.x, `Row ${i} value must sit to the right of its label`);
    }

    assert.equal(records[1].text, 'Val 0 -> A');
    assert.equal(records[3].text, 'Val 1 >= B');
    assert.ok(engine.cursorY < startY, 'Y-cursor must advance past all 3 grid rows for 5 items');
  });
});

describe('Shared PDF Layout Primitives — Geometry & Bounds', () => {
  test('drawBrandedHeaderBanner prevents horizontal collision and right-margin overflow', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const branding = resolvePdfBranding({
      agencyName: 'Extraordinarily Long Cape Town Institutional Property Advisory & Underwriting Holdings (Pty) Ltd',
      whiteLabeling: true,
      primaryColorHex: '#0284c7',
    });
    const palette = createPdfPalette(rgb, branding);
    const cursor = createPdfCursor({ pdfDoc, fontRegular, fontBold, palette, rgb });

    const draws: Array<{ text: string; x: number; y: number; size: number; font: PDFFont }> = [];
    const origDrawText = cursor.page.drawText.bind(cursor.page);
    cursor.page.drawText = (text: string, opts?: PDFPageDrawTextOptions) => {
      if (opts?.x !== undefined && opts?.y !== undefined && opts?.size !== undefined && opts?.font) {
        draws.push({ text, x: opts.x, y: opts.y, size: opts.size, font: opts.font });
      }
      return origDrawText(text, opts);
    };

    await drawBrandedHeaderBanner(cursor, {
      branding,
      title: branding.displayNameUpper,
      subtitle:
        'INSTITUTIONAL STATUTORY VALUATION, ZONING ENVELOPE & INVESTMENT COMMITTEE ACQUISITION MEMORANDUM',
      rightLines: [
        { text: 'DEAL ID: IC-2026-09912834 | FY2025/26 STATUTORY ROLL', bold: true },
        { text: 'SNAPSHOT: v2.4.1 (Audit-Proof Cryptographic Seal Verified)' },
      ],
    });

    const rightEdgeLimit = cursor.pageWidth - cursor.marginX;
    const leftDraws = draws.filter((d) => d.x === cursor.marginX);
    const rightDraws = draws.filter((d) => d.x > cursor.marginX);

    assert.ok(leftDraws.length >= 2, 'Expected clamped/wrapped title and subtitle lines');
    assert.equal(rightDraws.length, 2, 'Expected two right metadata lines');

    const minRightStart = Math.min(...rightDraws.map((d) => d.x));
    for (const d of leftDraws) {
      const width = d.font.widthOfTextAtSize(d.text, d.size);
      assert.ok(
        d.x + width <= minRightStart - 12 + 0.01,
        `Left text "${d.text}" (${d.x + width}) collided with right column (${minRightStart})`
      );
    }
    for (const d of rightDraws) {
      const width = d.font.widthOfTextAtSize(d.text, d.size);
      assert.ok(
        d.x + width <= rightEdgeLimit + 0.01,
        `Right text "${d.text}" crossed right margin (${d.x + width} > ${rightEdgeLimit})`
      );
    }
  });

  test('drawStatusPill clamps label strictly inside pill border with zero overflow', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const palette = createPdfPalette(rgb, resolvePdfBranding(null));
    const page = pdfDoc.addPage([A4_WIDTH, 841.89]);

    let rectWidth = 0;
    let drawnLabel = '';
    let drawnX = 0;
    const origRect = page.drawRectangle.bind(page);
    const origText = page.drawText.bind(page);
    page.drawRectangle = (opts?: PDFPageDrawRectangleOptions) => {
      if (opts?.width !== undefined) {
        rectWidth = opts.width;
      }
      return origRect(opts);
    };
    page.drawText = (text: string, opts?: PDFPageDrawTextOptions) => {
      drawnLabel = text;
      if (opts?.x !== undefined) {
        drawnX = opts.x;
      }
      return origText(text, opts);
    };

    const pillX = 40;
    const paddingX = 6;
    const maxWidth = 84;
    const returnedWidth = drawStatusPill(page, fontBold, palette, {
      x: pillX,
      y: 700,
      label: 'VERY LONG STATUTORY HERITAGE PROTECTION OVERLAY ZONE VERIFICATION REQUIRED',
      tone: 'warning',
      fontSize: 6.8,
      paddingX,
      maxWidth,
    });

    const renderedTextWidth = fontBold.widthOfTextAtSize(drawnLabel, 6.8);
    assert.ok(returnedWidth <= maxWidth, `pillWidth ${returnedWidth} exceeded maxWidth ${maxWidth}`);
    assert.equal(returnedWidth, rectWidth);
    assert.ok(
      drawnX + renderedTextWidth <= pillX + rectWidth - paddingX + 0.01,
      `Pill label overflowed border: ${drawnX + renderedTextWidth} > ${pillX + rectWidth - paddingX}`
    );
  });

  test('drawSectionHeading wraps long titles and subtitles within cursor.contentWidth', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const palette = createPdfPalette(rgb, resolvePdfBranding(null));
    const cursor = createPdfCursor({ pdfDoc, fontRegular, fontBold, palette, rgb });

    const draws: Array<{ text: string; size: number; font: PDFFont }> = [];
    const origText = cursor.page.drawText.bind(cursor.page);
    cursor.page.drawText = (text: string, opts?: PDFPageDrawTextOptions) => {
      if (opts?.size !== undefined && opts?.font) {
        draws.push({ text, size: opts.size, font: opts.font });
      }
      return origText(text, opts);
    };

    drawSectionHeading(
      cursor,
      '1. COMPREHENSIVE STATUTORY DEVELOPMENT MANAGEMENT SCHEME OVERLAY RESTRICTIONS, SERVITUDES, AND HERITAGE CONSTRAINTS ANALYSIS FOR CAPE TOWN METRO',
      'Detailed verification schedule covering coastal management lines, urban edge boundaries, biodiversity corridors, and municipal bulk infrastructure thresholds'
    );

    assert.ok(draws.length >= 3, 'Long heading and subtitle should wrap onto multiple lines');
    for (const d of draws) {
      const w = d.font.widthOfTextAtSize(d.text, d.size);
      assert.ok(
        w <= cursor.contentWidth + 0.01,
        `Section heading line "${d.text}" (${w}pt) exceeded contentWidth (${cursor.contentWidth}pt)`
      );
    }
  });

  test('drawWrappedTable clamps long column headers to col.width - padX * 2', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const palette = createPdfPalette(rgb, resolvePdfBranding(null));
    const cursor = createPdfCursor({ pdfDoc, fontRegular, fontBold, palette, rgb });

    const headerDraws: Array<{ text: string; x: number; size: number; font: PDFFont }> = [];
    const origText = cursor.page.drawText.bind(cursor.page);
    cursor.page.drawText = (text: string, opts?: PDFPageDrawTextOptions) => {
      if (opts?.size === 7.0 && opts?.font === fontBold && opts?.x !== undefined) {
        headerDraws.push({ text, x: opts.x, size: opts.size, font: opts.font });
      }
      return origText(text, opts);
    };

    const columns = [
      { header: 'EXTREMELY LONG MUNICIPAL PARAMETER HEADER LABEL', width: 90 },
      { header: 'STATUTORY VALUATION ROLL ADJUSTMENT PERCENTAGE', width: 95, align: 'right' as const },
      { header: 'COMPLIANCE STATUS CLASSIFICATION', width: 85, align: 'center' as const },
    ];
    const padX = 6;
    drawWrappedTable(cursor, columns, [{ cells: ['A', '10%', { text: 'LONG STATUS PILL LABEL', pillTone: 'info' }] }], {
      cellPaddingX: padX,
    });

    assert.equal(headerDraws.length, columns.length);
    let colX = cursor.marginX;
    columns.forEach((col, idx) => {
      const draw = headerDraws[idx];
      const textW = draw.font.widthOfTextAtSize(draw.text, draw.size);
      assert.ok(
        textW <= col.width - padX * 2 + 0.01,
        `Header ${idx} "${draw.text}" (${textW}pt) exceeded column inner width (${col.width - padX * 2}pt)`
      );
      assert.ok(draw.x >= colX, `Header ${idx} started before column left edge`);
      assert.ok(
        draw.x + textW <= colX + col.width + 0.01,
        `Header ${idx} overflowed column right edge`
      );
      colX += col.width;
    });
  });

  test('drawStandardizedFooters keeps 3-line disclaimers strictly below DEFAULT_MIN_Y and clamps footer lines before Page X of Y', async () => {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const palette = createPdfPalette(rgb, resolvePdfBranding(null));
    const page = pdfDoc.addPage([A4_WIDTH, 841.89]);

    const draws: Array<{ text: string; x: number; y: number; size: number; font: PDFFont }> = [];
    const origText = page.drawText.bind(page);
    page.drawText = (text: string, opts?: PDFPageDrawTextOptions) => {
      if (opts?.x !== undefined && opts?.y !== undefined && opts?.size !== undefined && opts?.font) {
        draws.push({ text, x: opts.x, y: opts.y, size: opts.size, font: opts.font });
      }
      return origText(text, opts);
    };

    drawStandardizedFooters(pdfDoc, {
      fontRegular,
      fontBold,
      palette,
      statutoryNotice:
        'CONFIDENTIALITY & STATUTORY CAVEAT: This extraordinarily long statutory notice must be truncated cleanly before it ever reaches the Page X of Y indicator or right page margin in A4 PDF exports.',
      secondaryLine:
        'ERF 123456789 (EXTREMELY LONG ALLOTMENT AREA DESCRIPTION) | COORDS: [18.42410, -33.92490] | GENERATED: 2026-12-28 | EXTRA METADATA SEGMENT TO FORCE CLAMPING',
      customDisclaimer:
        'Line one of an institutional white-label legal disclaimer covering City of Cape Town Development Management Scheme 2015 compliance, Municipal Property Rates Act Section 49 objections, Surveyor-General diagram verification, environmental coastal management setbacks, municipal bulk services capacity confirmation, heritage overlay clearance, and independent title deed conveyancing review prior to any capital or development commitment by the tenant or its advisory clients.',
      marginX: DEFAULT_MARGIN_X,
    });

    const pageLabelDraw = draws.find((d) => d.text === 'Page 1 of 1');
    assert.ok(pageLabelDraw, 'Page 1 of 1 label must be drawn');

    const pageLabelW = pageLabelDraw.font.widthOfTextAtSize(pageLabelDraw.text, pageLabelDraw.size);
    assert.ok(
      pageLabelDraw.x + pageLabelW <= A4_WIDTH - DEFAULT_MARGIN_X + 0.01,
      'Page label must stay within right margin'
    );

    const disclaimerDraws = draws.filter((d) => d.size === 6.5);
    assert.equal(disclaimerDraws.length, 3, 'Expected a 3-line wrapped disclaimer');
    for (const d of disclaimerDraws) {
      const topGlyphY = d.y + d.size;
      assert.ok(
        topGlyphY < DEFAULT_MIN_Y,
        `Disclaimer top glyph (${topGlyphY}pt) intruded above DEFAULT_MIN_Y (${DEFAULT_MIN_Y}pt)`
      );
      assert.ok(
        topGlyphY < getRequiredFooterClearance(true),
        `Disclaimer top glyph (${topGlyphY}pt) intruded above required footer clearance`
      );
    }

    const footerLeftDraws = draws.filter((d) => d.size === 6.4);
    assert.equal(footerLeftDraws.length, 2, 'Expected statutoryNotice and secondaryLine');
    for (const d of footerLeftDraws) {
      const textW = d.font.widthOfTextAtSize(d.text, d.size);
      assert.ok(
        d.x + textW <= pageLabelDraw.x - 12 + 0.01,
        `Footer text "${d.text}" (${d.x + textW}pt) collided with Page X of Y (${pageLabelDraw.x}pt)`
      );
    }
  });
});
