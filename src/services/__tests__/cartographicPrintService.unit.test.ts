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
import { deflateSync, inflateSync } from 'node:zlib';
import { PDFArray, PDFDocument, PDFName, PDFRawStream, StandardFonts } from 'pdf-lib';
import {
  buildActiveLayerLegendItems,
  composeCartographicMapPdf,
  composePlanningDossierPdf,
  computeFittedImageBounds,
  computeGeodesicScaleBar,
  computeMapOverlayPlacements,
  computeNorthArrowGeometry,
  computeSheetLayout,
  formatCoordinateStamp,
  getSheetDimensions,
  type LayoutBox,
} from '@/services/cartographicPrintService';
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

function boxWithinBounds(inner: LayoutBox, outer: LayoutBox): boolean {
  return (
    inner.x >= outer.x - 1e-6 &&
    inner.y >= outer.y - 1e-6 &&
    inner.x + inner.width <= outer.x + outer.width + 1e-6 &&
    inner.y + inner.height <= outer.y + outer.height + 1e-6 &&
    inner.width > 0 &&
    inner.height > 0
  );
}

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, Buffer.from(data)]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBytes, Buffer.from(data), crcBuf]);
}

/**
 * Creates a valid solid-colour 1-bit grayscale PNG data URL of exact pixel
 * dimensions so tests can exercise realistic MapLibre snapshot aspect ratios.
 */
function createSolidPngDataUrl(width: number, height: number): string {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 1; // bit depth: 1
  ihdr[9] = 0; // color type: grayscale
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const rowBytes = Math.ceil(width / 8);
  const rawScanlines = Buffer.alloc((rowBytes + 1) * height, 0);
  const compressed = deflateSync(rawScanlines);

  const png = Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

/**
 * Extracts decoded PDF content stream text from a page so tests can verify
 * exact rendered labels and drawn rectangle coordinates.
 */
function extractPageContentStream(doc: PDFDocument, pageIndex = 0): string {
  const page = doc.getPage(pageIndex);
  const contents = page.node.get(PDFName.of('Contents'));
  const resolved = contents ? doc.context.lookup(contents) : undefined;
  const streams =
    resolved instanceof PDFArray
      ? resolved.asArray().map((ref) => doc.context.lookup(ref))
      : [resolved];

  const chunks: string[] = [];
  for (const item of streams) {
    if (!(item instanceof PDFRawStream)) continue;
    const raw = item.contents;
    const filter = item.dict.get(PDFName.of('Filter'));
    const isFlate =
      filter instanceof PDFName && filter.asString() === '/FlateDecode';
    const bytes = isFlate ? inflateSync(raw) : Buffer.from(raw);
    chunks.push(bytes.toString('latin1'));
  }
  return chunks.join('\n');
}

interface DrawnTextOp {
  x: number;
  y: number;
  text: string;
}

function decodePdfHexString(hex: string): string {
  let out = '';
  for (let i = 0; i + 1 < hex.length; i += 2) {
    out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  }
  return out;
}

function extractDrawnTextOps(stream: string): DrawnTextOp[] {
  const ops: DrawnTextOp[] = [];
  const blockRegex = /BT([\s\S]*?)ET/g;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(stream)) !== null) {
    const block = match[1];
    const tmMatch = /1\s+0\s+0\s+1\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+Tm/.exec(block);
    const hexMatch = /<([0-9A-Fa-f]+)>\s*Tj/.exec(block);
    const literalMatch = /\(([^)]*)\)\s*Tj/.exec(block);
    if (!tmMatch) continue;
    const text = hexMatch
      ? decodePdfHexString(hexMatch[1])
      : literalMatch
        ? literalMatch[1].replace(/\\([()\\])/g, '$1')
        : '';
    if (text) {
      ops.push({
        x: Number(tmMatch[1]),
        y: Number(tmMatch[2]),
        text,
      });
    }
  }
  return ops;
}

function extractDrawnRects(stream: string): LayoutBox[] {
  const rects: LayoutBox[] = [];
  // pdf-lib emits drawRectangle as:
  // 1 0 0 1 X Y cm ... 0 0 m / 0 H l / W H l / W 0 l / h
  const pathRectRegex =
    /1\s+0\s+0\s+1\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+cm\s+1\s+0\s+0\s+1\s+0\s+0\s+cm\s+1\s+0\s+0\s+1\s+0\s+0\s+cm\s+0\s+0\s+m\s+0\s+(-?\d+(?:\.\d+)?)\s+l\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+l\s+(-?\d+(?:\.\d+)?)\s+0\s+l\s+h/g;
  let match: RegExpExecArray | null;
  while ((match = pathRectRegex.exec(stream)) !== null) {
    rects.push({
      x: Number(match[1]),
      y: Number(match[2]),
      width: Number(match[4]),
      height: Number(match[3]),
    });
  }
  return rects;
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
});

describe('cartographicPrintService — fitted image scale, overlay containment & footer spacing', () => {
  it('computes geodesic scale from fitted drawW for 800x750 snapshot on A4 Landscape (legend off and on) and A3 Landscape', async () => {
    const snapshot800x750 = createSolidPngDataUrl(800, 750);
    const cases: Array<{
      paperSize: 'A4' | 'A3';
      orientation: 'landscape';
      showLegend: boolean;
    }> = [
      { paperSize: 'A4', orientation: 'landscape', showLegend: false },
      { paperSize: 'A4', orientation: 'landscape', showLegend: true },
      { paperSize: 'A3', orientation: 'landscape', showLegend: true },
    ];

    for (const cfg of cases) {
      const layout = computeSheetLayout({
        paperSize: cfg.paperSize,
        orientation: cfg.orientation,
        showLegend: cfg.showLegend,
        hasSubtitleOrNotes: false,
      });
      const fitted = computeFittedImageBounds(layout.mapFrame, 800, 750, 2);
      assert.ok(
        fitted.width < layout.mapFrame.width - 20,
        `expected horizontal letterboxing for ${cfg.paperSize} (legend=${cfg.showLegend})`
      );

      const expectedScale = computeGeodesicScaleBar({
        latitude: -33.9249,
        zoom: 16,
        mapFrameWidthPt: fitted.width,
        canvasWidthPx: 800,
      });

      const result = await composeCartographicMapPdf({
        paperSize: cfg.paperSize,
        orientation: cfg.orientation,
        title: 'Cape Town Parcel Scale Check',
        mapSnapshotDataUrl: snapshot800x750,
        center: [18.4241, -33.9249],
        zoom: 16,
        canvasWidthPx: 800,
        canvasHeightPx: 750,
        showLegend: cfg.showLegend,
        activeLayers: ['erf_boundaries'],
      });

      assert.equal(result.warnings.length, 0);
      const doc = await PDFDocument.load(result.bytes);
      const stream = extractPageContentStream(doc, 0);
      const texts = extractDrawnTextOps(stream).map((t) => t.text);

      const expectedRfFormatted = expectedScale.representativeFraction.toLocaleString('en-US');
      const headerScaleText = texts.find((t) => t.startsWith('SCALE: ~1:'));
      const badgeScaleText = texts.find((t) => t.startsWith('Approx. Scale 1 : '));

      assert.ok(headerScaleText, 'expected SCALE label in header');
      assert.ok(badgeScaleText, 'expected Approx. Scale label in scale bar badge');
      assert.ok(
        headerScaleText.includes(`~1:${expectedRfFormatted}`),
        `header scale "${headerScaleText}" should match drawW RF ~1:${expectedRfFormatted}`
      );
      assert.equal(
        badgeScaleText,
        `Approx. Scale 1 : ${expectedRfFormatted}`,
        'scale bar RF must agree with header RF'
      );

      // Verify true paper scale accuracy within 0.5%
      const trueMetersPerCssPx =
        (2 * Math.PI * 6378137.0 * Math.cos((-33.9249 * Math.PI) / 180)) / (512 * Math.pow(2, 16));
      const trueRf = (trueMetersPerCssPx * 800) / (fitted.width * (0.0254 / 72));
      const relError = Math.abs(expectedScale.representativeFraction - trueRf) / trueRf;
      assert.ok(
        relError <= 0.005,
        `expected paper scale error <= 0.5%, got ${(relError * 100).toFixed(3)}%`
      );

      if (cfg.paperSize === 'A4') {
        // Confirm A4 Landscape prints ~1:5,129 (near 1:5,123) rather than ~1:2,831 or ~1:3,753
        assert.ok(
          expectedScale.representativeFraction >= 5050 &&
            expectedScale.representativeFraction <= 5200,
          `expected A4 Landscape RF near 1:5,123, got 1:${expectedScale.representativeFraction}`
        );
      }
    }
  });

  it('keeps north arrow and scale bar strictly inside fitted image bounds for horizontally and vertically letterboxed snapshots', async () => {
    const scenarios: Array<{
      label: string;
      paperSize: 'A4' | 'A3';
      orientation: 'portrait' | 'landscape';
      showLegend: boolean;
      imgW: number;
      imgH: number;
    }> = [
      {
        label: '800x750 on A4 Landscape (legend off)',
        paperSize: 'A4',
        orientation: 'landscape',
        showLegend: false,
        imgW: 800,
        imgH: 750,
      },
      {
        label: '800x750 on A3 Landscape (legend on)',
        paperSize: 'A3',
        orientation: 'landscape',
        showLegend: true,
        imgW: 800,
        imgH: 750,
      },
      {
        label: '1440x900 on A4 Portrait (legend on)',
        paperSize: 'A4',
        orientation: 'portrait',
        showLegend: true,
        imgW: 1440,
        imgH: 900,
      },
      {
        label: '1440x900 on A4 Portrait (legend off)',
        paperSize: 'A4',
        orientation: 'portrait',
        showLegend: false,
        imgW: 1440,
        imgH: 900,
      },
    ];

    for (const s of scenarios) {
      const layout = computeSheetLayout({
        paperSize: s.paperSize,
        orientation: s.orientation,
        showLegend: s.showLegend,
        hasSubtitleOrNotes: false,
      });
      const fitted = computeFittedImageBounds(layout.mapFrame, s.imgW, s.imgH, 2);
      const scaleBar = computeGeodesicScaleBar({
        latitude: -33.9249,
        zoom: 16,
        mapFrameWidthPt: fitted.width,
        canvasWidthPx: s.imgW,
      });
      const placements = computeMapOverlayPlacements(fitted, scaleBar);

      assert.equal(
        boxWithinBounds(placements.northArrow.box, fitted),
        true,
        `${s.label}: north arrow ${JSON.stringify(placements.northArrow.box)} must stay inside fitted ${JSON.stringify(fitted)}`
      );
      assert.equal(
        boxWithinBounds(placements.scaleBar.box, fitted),
        true,
        `${s.label}: scale bar ${JSON.stringify(placements.scaleBar.box)} must stay inside fitted ${JSON.stringify(fitted)}`
      );

      const snapshotDataUrl = createSolidPngDataUrl(s.imgW, s.imgH);
      const result = await composeCartographicMapPdf({
        paperSize: s.paperSize,
        orientation: s.orientation,
        title: `Overlay Check ${s.label}`,
        mapSnapshotDataUrl: snapshotDataUrl,
        center: [18.4241, -33.9249],
        zoom: 16,
        canvasWidthPx: s.imgW,
        canvasHeightPx: s.imgH,
        showLegend: s.showLegend,
      });

      const doc = await PDFDocument.load(result.bytes);
      const rects = extractDrawnRects(extractPageContentStream(doc, 0));

      const drawnNorthArrow = rects.find(
        (r) =>
          Math.abs(r.x - placements.northArrow.box.x) < 0.05 &&
          Math.abs(r.y - placements.northArrow.box.y) < 0.05 &&
          Math.abs(r.width - placements.northArrow.box.width) < 0.05 &&
          Math.abs(r.height - placements.northArrow.box.height) < 0.05
      );
      const drawnScaleBar = rects.find(
        (r) =>
          Math.abs(r.x - placements.scaleBar.box.x) < 0.05 &&
          Math.abs(r.y - placements.scaleBar.box.y) < 0.05 &&
          Math.abs(r.width - placements.scaleBar.box.width) < 0.05 &&
          Math.abs(r.height - placements.scaleBar.box.height) < 0.05
      );

      assert.ok(drawnNorthArrow, `${s.label}: expected drawn north arrow rect inside fitted bounds`);
      assert.ok(drawnScaleBar, `${s.label}: expected drawn scale bar rect inside fitted bounds`);
      assert.equal(boxWithinBounds(drawnNorthArrow, fitted), true);
      assert.equal(boxWithinBounds(drawnScaleBar, fitted), true);
    }
  });

  it('clamps overlay placements inside unusually narrow or short fitted image bounds', () => {
    const narrowBounds: LayoutBox = { x: 200, y: 100, width: 122, height: 300 };
    const narrowPlacements = computeMapOverlayPlacements(narrowBounds, { barWidthPt: 60 });
    assert.equal(boxWithinBounds(narrowPlacements.northArrow.box, narrowBounds), true);
    assert.equal(boxWithinBounds(narrowPlacements.scaleBar.box, narrowBounds), true);

    const shortBounds: LayoutBox = { x: 50, y: 200, width: 400, height: 50 };
    const shortPlacements = computeMapOverlayPlacements(shortBounds, { barWidthPt: 80 });
    assert.equal(boxWithinBounds(shortPlacements.northArrow.box, shortBounds), true);
    assert.equal(boxWithinBounds(shortPlacements.scaleBar.box, shortBounds), true);
  });

  it('falls back to layout.mapFrame for scale and overlays when mapSnapshotDataUrl is missing or invalid', async () => {
    const layout = computeSheetLayout({
      paperSize: 'A4',
      orientation: 'landscape',
      showLegend: true,
      hasSubtitleOrNotes: false,
    });
    const expectedFallbackScale = computeGeodesicScaleBar({
      latitude: -33.9249,
      zoom: 16,
      mapFrameWidthPt: layout.mapFrame.width,
      canvasWidthPx: 800,
    });
    const expectedPlacements = computeMapOverlayPlacements(layout.mapFrame, expectedFallbackScale);

    const invalidCases: Array<{ label: string; dataUrl: string | null; expectedWarning: RegExp }> = [
      {
        label: 'missing snapshot',
        dataUrl: null,
        expectedWarning: /unavailable; rendered vector grid fallback/i,
      },
      {
        label: 'corrupt PNG bytes',
        dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA==',
        expectedWarning: /could not be embedded; rendered vector grid fallback/i,
      },
    ];

    for (const c of invalidCases) {
      const result = await composeCartographicMapPdf({
        paperSize: 'A4',
        orientation: 'landscape',
        title: `Fallback ${c.label}`,
        mapSnapshotDataUrl: c.dataUrl,
        center: [18.4241, -33.9249],
        zoom: 16,
        canvasWidthPx: 800,
        showLegend: true,
      });

      assert.ok(
        result.warnings.some((w) => c.expectedWarning.test(w)),
        `${c.label}: expected warning matching ${c.expectedWarning}, got ${JSON.stringify(result.warnings)}`
      );

      const doc = await PDFDocument.load(result.bytes);
      const stream = extractPageContentStream(doc, 0);
      const texts = extractDrawnTextOps(stream).map((t) => t.text);
      const rects = extractDrawnRects(stream);

      const expectedRf = expectedFallbackScale.representativeFraction.toLocaleString('en-US');
      assert.ok(
        texts.some((t) => t.includes(`~1:${expectedRf}`)),
        `${c.label}: header scale should use layout.mapFrame.width RF ~1:${expectedRf}`
      );
      assert.ok(
        texts.some((t) => t === `Approx. Scale 1 : ${expectedRf}`),
        `${c.label}: scale bar should use layout.mapFrame.width RF`
      );
      assert.ok(
        texts.some((t) => t.includes('Map viewport canvas unavailable')),
        `${c.label}: expected vector graticule fallback message`
      );

      const drawnNorthArrow = rects.find(
        (r) =>
          Math.abs(r.x - expectedPlacements.northArrow.box.x) < 0.05 &&
          Math.abs(r.y - expectedPlacements.northArrow.box.y) < 0.05
      );
      const drawnScaleBar = rects.find(
        (r) =>
          Math.abs(r.x - expectedPlacements.scaleBar.box.x) < 0.05 &&
          Math.abs(r.y - expectedPlacements.scaleBar.box.y) < 0.05
      );
      assert.ok(drawnNorthArrow, `${c.label}: north arrow should anchor to layout.mapFrame`);
      assert.ok(drawnScaleBar, `${c.label}: scale bar should anchor to layout.mapFrame`);
    }
  });

  it('maintains >= 12pt horizontal gutter between coordinate stamp and page label in statutory footers', async () => {
    const probeDoc = await PDFDocument.create();
    const courier = await probeDoc.embedFont(StandardFonts.Courier);

    // 1. Single-page A4 Portrait & A4 Landscape map sheets
    for (const orientation of ['portrait', 'landscape'] as const) {
      const layout = computeSheetLayout({
        paperSize: 'A4',
        orientation,
        showLegend: true,
      });
      const innerWidth = layout.footer.width - 16;
      const expectedPageLabel = `A4 ${orientation.toUpperCase()} | Page 1 of 1`;

      const result = await composeCartographicMapPdf({
        paperSize: 'A4',
        orientation,
        title: `Footer Check ${orientation}`,
        mapSnapshotDataUrl: TINY_VALID_PNG_DATA_URL,
        center: [18.4241, -33.9249],
        zoom: 16,
      });

      const doc = await PDFDocument.load(result.bytes);
      const ops = extractDrawnTextOps(extractPageContentStream(doc, 0));
      const coordOp = ops.find((op) => op.text.startsWith('EPSG:4326'));
      const pageLabelOp = ops.find((op) => op.text === expectedPageLabel);

      assert.ok(coordOp, `${expectedPageLabel}: expected coordinate stamp op`);
      assert.ok(pageLabelOp, `${expectedPageLabel}: expected page label op`);

      const coordWidth = courier.widthOfTextAtSize(coordOp.text, 6.8);
      const pageLabelWidth = courier.widthOfTextAtSize(pageLabelOp.text, 6.8);
      assert.ok(
        coordWidth + 12 + pageLabelWidth <= innerWidth + 1e-3,
        `${expectedPageLabel}: coord (${coordWidth.toFixed(2)}) + 12 + pageLabel (${pageLabelWidth.toFixed(2)}) exceeded innerWidth (${innerWidth.toFixed(2)})`
      );
      assert.ok(
        coordOp.x + coordWidth + 12 <= pageLabelOp.x + 1e-3,
        `${expectedPageLabel}: coordinate text right edge ${(coordOp.x + coordWidth).toFixed(2)} collided with page label at ${pageLabelOp.x.toFixed(2)}`
      );
    }

    // 2. Multi-page Planning Dossier (12+ pages so "A4 PORTRAIT | Page 10 of 12" is rendered)
    const manyFindings = Array.from({ length: 300 }, (_, idx) =>
      `Finding ${idx + 1}: Comprehensive spatial and statutory compliance check for Erf 4521 under City of Cape Town DMS 2015 zoning overlays and bulk envelope rules.`
    );
    const multiPageReport: AutomatedPlanningReport = {
      id: 'rep-multi-12',
      reportType: 'parcel_pre_feasibility',
      title: 'Multi-Page Statutory Footer Spacing Verification Dossier',
      targetGeography: 'Claremont / Southern Suburbs',
      generatedByUserId: 'user-1',
      tenantId: 'tenant-1',
      createdAt: '2026-12-26T10:00:00Z',
      executiveSummary: 'Multi-page dossier generated to verify statutory footer spacing on double-digit page numbers.',
      keyIndicators: [],
      spatialFindings: manyFindings,
      statutoryRuleSummary: 'DMS 2015 GR4 parameters apply.',
      mitigationMatrix: [],
      evidenceCitations: [],
      status: 'ready',
    };

    const dossierResult = await composePlanningDossierPdf({
      report: multiPageReport,
      parcelErf: '4521',
      parcelSuburb: 'Claremont',
      parcelZoning: 'GR4',
      center: [18.4241, -33.9249],
      branding: null,
    });

    const dossierDoc = await PDFDocument.load(dossierResult.bytes);
    const totalPages = dossierDoc.getPageCount();
    assert.ok(totalPages >= 10, `expected >= 10 pages in dossier test, got ${totalPages}`);

    // Verify page 10 (index 9) where "A4 PORTRAIT | Page 10 of N" is wide (>= 110pt)
    const page10Ops = extractDrawnTextOps(extractPageContentStream(dossierDoc, 9));
    const expectedDossierLabel = `A4 PORTRAIT | Page 10 of ${totalPages}`;
    const coordOp = page10Ops.find((op) => op.text.startsWith('EPSG:4326'));
    const pageLabelOp = page10Ops.find((op) => op.text === expectedDossierLabel);

    assert.ok(coordOp, `${expectedDossierLabel}: expected coordinate stamp op`);
    assert.ok(pageLabelOp, `${expectedDossierLabel}: expected page label op`);

    const a4PortraitInnerWidth = 595.28 - 28 * 2 - 16;
    const coordWidth = courier.widthOfTextAtSize(coordOp.text, 6.8);
    const pageLabelWidth = courier.widthOfTextAtSize(pageLabelOp.text, 6.8);

    assert.ok(
      pageLabelWidth > 105,
      `expected wide multi-page label > 105pt, got ${pageLabelWidth.toFixed(2)}pt`
    );
    assert.ok(
      coordWidth + 12 + pageLabelWidth <= a4PortraitInnerWidth + 1e-3,
      `${expectedDossierLabel}: coord (${coordWidth.toFixed(2)}) + 12 + pageLabel (${pageLabelWidth.toFixed(2)}) exceeded innerWidth (${a4PortraitInnerWidth.toFixed(2)})`
    );
    assert.ok(
      coordOp.x + coordWidth + 12 <= pageLabelOp.x + 1e-3,
      `${expectedDossierLabel}: coordinate text right edge ${(coordOp.x + coordWidth).toFixed(2)} collided with page label at ${pageLabelOp.x.toFixed(2)}`
    );
  });
});
