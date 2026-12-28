/**
 * ============================================================
 * FILE: src/services/__tests__/cartographicPrintService.unit.test.ts
 * PURPOSE:
 *   Unit test suite verifying the client-side pdf-lib cartographic print
 *   sheet composer: ISO A4/A3 layout bounds, geodesic metric scale bar
 *   math, bearing-rotated north arrow geometry, Null Island [0,0]
 *   rejection and Lo19 (EPSG:2048) formatting, active-layer legend
 *   truncation, Enterprise vs non-Enterprise branding fallback, and
 *   end-to-end map sheet + planning dossier PDF generation.
 *
 * RESPONSIBILITIES:
 *   - Verify non-overlapping layout bounds for A4/A3 portrait & landscape
 *   - Verify geodesic scale bar calculations at Cape Town latitude
 *   - Verify north arrow rotation geometry across bearings
 *   - Verify Null Island [0, 0] rejection and valid Lo19 coordinate stamps
 *   - Verify LegendDescriptor + active layer legend truncation
 *   - Verify Enterprise branding and non-Enterprise canonical fallback
 *   - Verify composeCartographicMapPdf and composePlanningDossierPdf output
 *
 * ARCHITECTURE ROLE:
 *   Unit test lane registered in package.json `test:unit`.
 *
 * KEY ELEMENTS:
 *   - node:test + node:assert/strict
 *   - pdf-lib PDFDocument.load verification
 *
 * DEPENDENCIES:
 *   - @/services/cartographicPrintService
 *   - @/services/legendService (LegendType, LegendOrientation)
 *   - pdf-lib
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFRawStream, StandardFonts, rgb } from 'pdf-lib';
import {
  buildActiveLayerLegendItems,
  composeCartographicMapPdf,
  composePlanningDossierPdf,
  computeGeodesicScaleBar,
  computeNorthArrowGeometry,
  computeSheetLayout,
  drawSharedStatutoryFooter,
  formatCoordinateStamp,
  getSheetDimensions,
  type LayoutBox,
} from '@/services/cartographicPrintService';
import { resolvePdfBranding } from '@/services/branding/pdfBrandingAdapter';
import {
  LegendOrientation,
  LegendType,
  type LegendDescriptor,
} from '@/services/legendService';
import type { AutomatedPlanningReport } from '@/types/planning';

// Valid 1x1 blue PNG (68 bytes)
const TINY_VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const TINY_VALID_PNG_DATA_URL = `data:image/png;base64,${TINY_VALID_PNG_BASE64}`;
const TINY_VALID_PNG_BYTES = new Uint8Array(Buffer.from(TINY_VALID_PNG_BASE64, 'base64'));

function boxesOverlap(a: LayoutBox, b: LayoutBox): boolean {
  return !(
    a.x + a.width <= b.x + 1e-6 ||
    b.x + b.width <= a.x + 1e-6 ||
    a.y + a.height <= b.y + 1e-6 ||
    b.y + b.height <= a.y + 1e-6
  );
}

function boxWithinPage(box: LayoutBox, width: number, height: number, margin: number): boolean {
  return (
    box.x >= margin - 1e-6 &&
    box.y >= margin - 1e-6 &&
    box.x + box.width <= width - margin + 1e-6 &&
    box.y + box.height <= height - margin + 1e-6 &&
    box.width > 0 &&
    box.height > 0
  );
}

describe('cartographicPrintService — layout bounds', () => {
  const configs: Array<{ paperSize: 'A4' | 'A3'; orientation: 'portrait' | 'landscape'; showLegend: boolean }> = [
    { paperSize: 'A4', orientation: 'landscape', showLegend: true },
    { paperSize: 'A4', orientation: 'portrait', showLegend: true },
    { paperSize: 'A3', orientation: 'landscape', showLegend: true },
    { paperSize: 'A3', orientation: 'portrait', showLegend: true },
    { paperSize: 'A4', orientation: 'landscape', showLegend: false },
    { paperSize: 'A3', orientation: 'portrait', showLegend: false },
  ];

  for (const cfg of configs) {
    it(`keeps all regions inside margins and non-overlapping for ${cfg.paperSize} ${cfg.orientation} (legend=${cfg.showLegend})`, () => {
      const layout = computeSheetLayout(cfg);
      const dims = getSheetDimensions(cfg.paperSize, cfg.orientation);

      assert.equal(layout.width, dims.width);
      assert.equal(layout.height, dims.height);

      const regions: LayoutBox[] = [layout.header, layout.mapFrame, layout.footer];
      if (cfg.showLegend) {
        assert.ok(layout.legendPanel, 'legendPanel must be present when showLegend=true');
        regions.push(layout.legendPanel);
      } else {
        assert.equal(layout.legendPanel, null);
      }

      for (const region of regions) {
        assert.equal(
          boxWithinPage(region, layout.width, layout.height, layout.margin),
          true,
          `region ${JSON.stringify(region)} exceeded page margins`
        );
      }

      for (let i = 0; i < regions.length; i += 1) {
        for (let j = i + 1; j < regions.length; j += 1) {
          assert.equal(
            boxesOverlap(regions[i], regions[j]),
            false,
            `regions ${i} and ${j} overlap`
          );
        }
      }
    });
  }
});

describe('cartographicPrintService — geodesic scale bar & north arrow math', () => {
  it('computes monotonically finer metric scale bars at higher zoom levels for Cape Town', () => {
    const z12 = computeGeodesicScaleBar({
      latitude: -33.9249,
      zoom: 12,
      mapFrameWidthPt: 560,
      canvasWidthPx: 1200,
    });
    const z15 = computeGeodesicScaleBar({
      latitude: -33.9249,
      zoom: 15,
      mapFrameWidthPt: 560,
      canvasWidthPx: 1200,
    });
    const z18 = computeGeodesicScaleBar({
      latitude: -33.9249,
      zoom: 18,
      mapFrameWidthPt: 560,
      canvasWidthPx: 1200,
    });

    assert.ok(z12.distanceMeters > z15.distanceMeters, 'zoom 12 distance should exceed zoom 15');
    assert.ok(z15.distanceMeters > z18.distanceMeters, 'zoom 15 distance should exceed zoom 18');
    assert.ok(z12.representativeFraction > z15.representativeFraction);
    assert.ok(z15.representativeFraction > z18.representativeFraction);
    assert.ok(z15.barWidthPt >= 24 && z15.barWidthPt <= 150);
    assert.match(z12.label, /\b(m|km)$/);
    assert.match(z18.label, /\bm$/);
  });

  it('rotates north arrow geometry accurately with MapLibre bearing', () => {
    const northUp = computeNorthArrowGeometry(0, 10);
    assert.equal(northUp.tip.x, 0);
    assert.equal(northUp.tip.y, 10);

    const rot90 = computeNorthArrowGeometry(90, 10);
    assert.ok(Math.abs(rot90.tip.x - -10) < 1e-3);
    assert.ok(Math.abs(rot90.tip.y) < 1e-3);

    const rot180 = computeNorthArrowGeometry(180, 10);
    assert.ok(Math.abs(rot180.tip.x) < 1e-3);
    assert.ok(Math.abs(rot180.tip.y - -10) < 1e-3);
  });
});

describe('cartographicPrintService — coordinate stamp & Null Island rejection', () => {
  it('rejects Null Island [0, 0] and out-of-range coordinates', () => {
    assert.throws(
      () => formatCoordinateStamp([0, 0]),
      /Null Island/i
    );
    assert.throws(
      () => formatCoordinateStamp([195, -33.9]),
      /exceed valid EPSG:4326 bounds/i
    );
  });

  it('formats Cape Town centre in EPSG:4326 and Hartebeesthoek94 Lo19 (EPSG:2048)', () => {
    const stamp = formatCoordinateStamp([18.4241, -33.9249]);
    assert.ok(stamp.wgs84Label.includes('EPSG:4326'));
    assert.ok(stamp.wgs84Label.includes('18.42410'));
    assert.ok(stamp.wgs84Label.includes('-33.92490'));
    assert.ok(stamp.lo19Label.includes('EPSG:2048'));
    assert.ok(stamp.lo19Label.includes('(Lo19)'));
    assert.equal(stamp.lo19.crs, 'EPSG:2048');
    assert.equal(stamp.lo19.centralMeridian, 19);
    // Cape Town is west of 19°E (positive Y westing) and south of equator (positive X southing)
    assert.ok(stamp.lo19.y > 40000 && stamp.lo19.y < 70000);
    assert.ok(stamp.lo19.x > 3700000 && stamp.lo19.x < 3800000);
  });
});

describe('cartographicPrintService — active-layer legend & truncation', () => {
  it('merges LegendDescriptor items with active registry layers and truncates overflow', () => {
    const descriptor: LegendDescriptor = {
      id: 'val-1',
      title: 'Valuation Band',
      type: LegendType.GRADUATED_COLOURS,
      orientation: LegendOrientation.VERTICAL,
      items: [
        { label: '<= R1.5M', colour: '#0284c7', index: 0 },
        { label: 'R1.5M - R4.0M', colour: '#0d9488', index: 1 },
        { label: '> R4.0M', colour: '#059669', index: 2 },
      ],
    };

    const summary = buildActiveLayerLegendItems(
      ['erf_boundaries', 'zoning_dms', 'heritage_protection', 'flood_risk'],
      [descriptor],
      5
    );

    assert.equal(summary.entries.length, 5);
    assert.ok(summary.totalAvailable > 5);
    assert.equal(summary.truncatedCount, summary.totalAvailable - 5);
    assert.equal(summary.entries[0].label, '<= R1.5M');
  });
});

describe('cartographicPrintService — PDF composition & branding fallback', () => {
  it('composes a valid A4 landscape PDF with embedded PNG snapshot and canonical CapeWise fallback for non-Enterprise tenants', async () => {
    const result = await composeCartographicMapPdf({
      paperSize: 'A4',
      orientation: 'landscape',
      title: 'Sea Point Zoning & Heritage Brief',
      subtitle: 'Client planning annexure',
      contextLabel: 'ERF 1234 — Sea Point',
      mapSnapshotDataUrl: TINY_VALID_PNG_DATA_URL,
      center: [18.3886, -33.9168],
      zoom: 15.5,
      bearing: 28,
      canvasWidthPx: 1280,
      activeLayers: ['erf_boundaries', 'zoning_dms', 'heritage_protection'],
      branding: {
        agencyName: 'Non-Enterprise Realty',
        whiteLabeling: true,
        primaryColorHex: '#059669',
      },
      enterpriseEligible: false,
    });

    assert.equal(result.warnings.length, 0);
    assert.ok(result.filename.startsWith('CapeWise_'), `expected canonical prefix, got ${result.filename}`);
    assert.ok(result.filename.endsWith('.pdf'));

    const headerStr = Buffer.from(result.bytes.slice(0, 5)).toString('ascii');
    assert.equal(headerStr, '%PDF-');

    const loaded = await PDFDocument.load(result.bytes);
    assert.equal(loaded.getPageCount(), 1);
    assert.equal(loaded.getAuthor(), 'CapeWise Urban Property Intelligence');
    const { width, height } = loaded.getPage(0).getSize();
    assert.ok(Math.abs(width - 841.89) < 0.5);
    assert.ok(Math.abs(height - 595.28) < 0.5);
  });

  it('applies Enterprise white-label branding and logo bytes in A3 portrait PDF', async () => {
    const result = await composeCartographicMapPdf({
      paperSize: 'A3',
      orientation: 'portrait',
      title: 'Claremont Corridor Survey',
      mapSnapshotDataUrl: TINY_VALID_PNG_DATA_URL,
      center: [18.4648, -33.9806],
      zoom: 14,
      bearing: -35,
      activeLayers: ['erf_boundaries'],
      branding: {
        agencyName: 'Table Bay Urban Advisory',
        whiteLabeling: true,
        primaryColorHex: '#0d9488',
        logoPngBytes: TINY_VALID_PNG_BYTES,
      },
      enterpriseEligible: true,
    });

    assert.equal(result.warnings.length, 0);
    assert.ok(
      result.filename.startsWith('Table_Bay_Urban_Advisory_'),
      `expected agency prefix, got ${result.filename}`
    );

    const loaded = await PDFDocument.load(result.bytes);
    assert.equal(loaded.getAuthor(), 'Table Bay Urban Advisory');
    const { width, height } = loaded.getPage(0).getSize();
    assert.ok(Math.abs(width - 841.89) < 0.5);
    assert.ok(Math.abs(height - 1190.55) < 0.5);
  });

  it('degrades gracefully without throwing when snapshot is missing and logo fetch fails', async () => {
    const failingFetch = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;

    const result = await composeCartographicMapPdf({
      paperSize: 'A4',
      orientation: 'portrait',
      title: 'Offline Fallback Sheet',
      mapSnapshotDataUrl: null,
      center: [18.4241, -33.9249],
      zoom: 13,
      activeLayers: [],
      branding: {
        agencyName: 'Peninsula Valuers',
        whiteLabeling: true,
        logoUrl: 'https://example.invalid/logo.png',
      },
      enterpriseEligible: true,
      fetchImpl: failingFetch,
    });

    assert.ok(result.warnings.length >= 2, 'should record both logo and snapshot fallback warnings');
    const loaded = await PDFDocument.load(result.bytes);
    assert.equal(loaded.getPageCount(), 1);
  });

  it('rejects Null Island [0, 0] in composeCartographicMapPdf when coordinate stamp is enabled', async () => {
    await assert.rejects(
      () =>
        composeCartographicMapPdf({
          paperSize: 'A4',
          orientation: 'landscape',
          title: 'Invalid Coords Sheet',
          center: [0, 0],
          zoom: 12,
        }),
      /Null Island/i
    );
  });

  it('composes a structured Planning Dossier PDF with branding and statutory disclaimer', async () => {
    const report: AutomatedPlanningReport = {
      id: 'rep-001',
      reportType: 'parcel_pre_feasibility',
      title: 'Retreat Infill Pre-Feasibility Brief',
      targetGeography: 'Retreat / Cafda Village',
      generatedByUserId: 'user-1',
      tenantId: 'tenant-1',
      createdAt: '2026-12-26T10:00:00Z',
      executiveSummary:
        'Preliminary assessment indicates medium-density residential suitability subject to municipal services confirmation.',
      keyIndicators: [
        {
          id: 'ind-1',
          indicatorKey: 'transit_access',
          title: 'Public Transit Accessibility',
          category: 'mobility',
          currentValue: 78,
          unit: 'score/100',
          historicalTrendPct: 4.2,
          geographyLevel: 'suburb',
          geographyName: 'Retreat',
          lastUpdated: '2026-12-01',
          confidenceRating: 'Derived Model',
          sourceCustodian: 'City of Cape Town Open Data',
        },
      ],
      spatialFindings: [
        'Parcel lies within 800m of Retreat Rail Station corridor.',
        'No promulgated heritage protection overlay detected on site.',
      ],
      statutoryRuleSummary: 'DMS 2015 General Residential GR2 parameters apply subject to formal confirmation.',
      mitigationMatrix: [],
      evidenceCitations: [
        {
          sourceName: 'CoCT Land Parcels',
          custodian: 'City of Cape Town',
          date: '2026-11-15',
          license: 'CoCT Open Data',
        },
      ],
      status: 'ready',
    };

    const result = await composePlanningDossierPdf({
      report,
      parcelErf: '4521',
      parcelSuburb: 'Retreat',
      parcelZoning: 'GR2',
      center: [18.4735, -34.0583],
      branding: null,
    });

    assert.ok(result.filename.startsWith('CapeWise_Planning_Dossier_'));
    assert.ok(result.filename.endsWith('.pdf'));

    const loaded = await PDFDocument.load(result.bytes);
    assert.ok(loaded.getPageCount() >= 1);
    assert.equal(loaded.getTitle(), 'Retreat Infill Pre-Feasibility Brief');
  });

  it('drawSharedStatutoryFooter retains DOSSIER_STATUTORY_DISCLAIMER and basemap credits when branding.customDisclaimer is set', async () => {
    const extractText = async (bytes: Uint8Array): Promise<string> => {
      const doc = await PDFDocument.load(bytes);
      const chunks: string[] = [];
      for (const [, obj] of doc.context.enumerateIndirectObjects()) {
        if (obj instanceof PDFRawStream) {
          const contents = obj.getContents();
          let decoded = '';
          try {
            decoded = inflateSync(Buffer.from(contents)).toString('latin1');
          } catch {
            decoded = Buffer.from(contents).toString('latin1');
          }
          chunks.push(decoded);
          chunks.push(
            decoded.replace(/<([0-9A-Fa-f]{4,})>/g, (_, hex: string) => {
              try {
                return Buffer.from(hex, 'hex').toString('latin1');
              } catch {
                return '';
              }
            })
          );
        }
      }
      return chunks.join('\n');
    };

    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([841.89, 595.28]);
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);
    const branding = resolvePdfBranding(
      {
        agencyName: 'Table Bay Estates',
        whiteLabeling: true,
        customDisclaimer: 'Tenant custom advisory footer line.',
      },
      { enterpriseEligible: true }
    );

    drawSharedStatutoryFooter({
      page,
      box: { x: 24, y: 24, width: 793.89, height: 60 },
      branding,
      palette: {
        paper: rgb(1, 1, 1),
        panelBg: rgb(0.96, 0.97, 0.98),
        inkDark: rgb(0.1, 0.14, 0.18),
        inkMuted: rgb(0.42, 0.46, 0.52),
        border: rgb(0.85, 0.88, 0.92),
        borderStrong: rgb(0.65, 0.7, 0.76),
        accent: rgb(0.05, 0.6, 0.85),
        accentDark: rgb(0.03, 0.4, 0.6),
        white: rgb(1, 1, 1),
      },
      fontRegular,
      fontMono,
      coordinateStamp: formatCoordinateStamp([18.4241, -33.9249]),
      pageLabel: 'A4 LANDSCAPE | Page 1 of 1',
      activeLayers: ['erf_boundaries', 'heritage_protection', 'ndvi_vegetation'],
    });

    const directText = await extractText(await pdfDoc.save());
    assert.match(directText, /STATUTORY ADVISORY/i);
    assert.match(directText, /Esri/i);
    assert.match(directText, /OpenStreetMap/i);
    assert.match(directText, /CARTO/i);
    assert.match(directText, /Western Cape Government/i);
    assert.match(directText, /Copernicus/i);
    assert.match(directText, /Tenant custom advisory footer line\./);

    const sheet = await composeCartographicMapPdf({
      paperSize: 'A4',
      orientation: 'landscape',
      title: 'Branded Map Sheet',
      mapSnapshotDataUrl: TINY_VALID_PNG_DATA_URL,
      center: [18.4241, -33.9249],
      zoom: 14,
      activeLayers: ['erf_boundaries', 'zoning_dms'],
      branding: {
        agencyName: 'Table Bay Estates',
        whiteLabeling: true,
        customDisclaimer: 'Advisory copy appended by tenant.',
      },
      enterpriseEligible: true,
    });

    const sheetText = await extractText(sheet.bytes);
    assert.match(sheetText, /STATUTORY ADVISORY/i);
    assert.match(sheetText, /Esri/i);
    assert.match(sheetText, /OpenStreetMap/i);
    assert.match(sheetText, /Advisory copy appended by tenant\./);
  });
});
