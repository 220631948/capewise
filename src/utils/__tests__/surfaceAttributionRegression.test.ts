/**
 * ============================================================
 * FILE: src/utils/__tests__/surfaceAttributionRegression.test.ts
 * PURPOSE:
 *   Static and runtime regression guards ensuring all MapLibre map
 *   surfaces render visible attribution controls by default and all PDF
 *   exporters include mandatory third-party credits and statutory notices.
 *
 * RESPONSIBILITIES:
 *   - Scan non-test source files under `src/` to reject unguarded
 *     `attributionControl: false` or `attributionControl={false}` usage
 *     without a mounted `AttributionControl`
 *   - Assert per-surface contracts for CinematicMapCanvas, OverviewMiniMap,
 *     MapViewportModule, and Map3DPage
 *   - Assert mandatory credit strings in pdfGenerator.ts,
 *     cartographicPrintService.ts, and dossierPdfService.ts
 *   - Verify runtime PDF text streams include conditional imagery credits,
 *     basemap attributions, and non-overridable statutory disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Unit/regression test suite auto-discovered by `npm run test:discover`
 *   (`npm run test:all`) and `npm run gates`.
 *
 * KEY ELEMENTS:
 *   - walkSourceFiles(): deterministic recursive scanner for `src/`
 *   - extractPdfText(): pdf-lib stream decoder for runtime assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:zlib
 *   - pdf-lib (PDFDocument, PDFRawStream)
 *   - @/services/cartographicPrintService
 *   - @/services/dossierPdfService
 *   - @/services/permitwise/FeasibilityDossierService
 *   - @/utils/pdfGenerator
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import { composeCartographicMapPdf } from '@/services/cartographicPrintService';
import { buildDossierPdfFromPayload } from '@/services/dossierPdfService';
import { FeasibilityDossierService } from '@/services/permitwise/FeasibilityDossierService';
import { buildPropertyPDFReportBytes } from '@/utils/pdfGenerator';
import type { ErfRecord } from '@/types/spatial';

const REPO_ROOT = process.cwd();
const SRC_ROOT = path.resolve(REPO_ROOT, 'src');

const TINY_VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const TINY_VALID_PNG_DATA_URL = `data:image/png;base64,${TINY_VALID_PNG_BASE64}`;
const TINY_VALID_PNG_BYTES = Buffer.from(TINY_VALID_PNG_BASE64, 'base64');

function readSrc(relPath: string): string {
  return readFileSync(path.resolve(REPO_ROOT, relPath), 'utf8');
}

function walkSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      if (entry === '__tests__' || entry === 'node_modules') continue;
      results.push(...walkSourceFiles(fullPath));
    } else if (
      (entry.endsWith('.ts') || entry.endsWith('.tsx')) &&
      !entry.includes('.test.') &&
      !entry.includes('.spec.')
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

async function extractPdfText(pdfBytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdfBytes);
  const chunks: string[] = [
    doc.getTitle() ?? '',
    doc.getAuthor() ?? '',
    doc.getSubject() ?? '',
    Buffer.from(pdfBytes).toString('latin1'),
  ];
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
      const hexDecoded = decoded.replace(/<([0-9A-Fa-f]{4,})>/g, (_, hex: string) => {
        try {
          return Buffer.from(hex, 'hex').toString('latin1');
        } catch {
          return '';
        }
      });
      chunks.push(hexDecoded);
    }
  }
  return chunks.join('\n');
}

describe('Static regression guards — map attribution controls', () => {
  it('blocks unguarded attributionControl: false or attributionControl={false} across src/', () => {
    const files = walkSourceFiles(SRC_ROOT);
    const violations: string[] = [];

    for (const filePath of files) {
      const rel = path.relative(REPO_ROOT, filePath);
      const source = readFileSync(filePath, 'utf8');

      const hasRawFalse = /attributionControl\s*:\s*false\b/.test(source);
      if (hasRawFalse) {
        const hasImperativeControl = /addControl\s*\(\s*new\s+(?:\w+\.)?AttributionControl\b/.test(source);
        if (!hasImperativeControl) {
          violations.push(`${rel}: uses attributionControl: false without adding an AttributionControl`);
        }
      }

      const hasJsxFalse = /attributionControl\s*=\s*\{\s*false\s*\}/.test(source);
      if (hasJsxFalse) {
        const mountsChildControl = /<AttributionControl\b/.test(source);
        if (!mountsChildControl) {
          violations.push(`${rel}: passes attributionControl={false} without mounting <AttributionControl />`);
        }
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Found map surface(s) disabling attribution without replacement:\n${violations.join('\n')}`
    );
  });

  it('enforces per-surface map attribution contracts', () => {
    const cinematic = readSrc('src/components/landing/cinematic/CinematicMapCanvas.tsx');
    assert.ok(
      !/attributionControl\s*:\s*false\b/.test(cinematic),
      'CinematicMapCanvas.tsx must not pass attributionControl: false'
    );
    assert.match(
      cinematic,
      /attributionControl\s*:\s*\{\s*compact\s*:\s*true\s*\}/,
      'CinematicMapCanvas.tsx must enable compact attributionControl'
    );

    const miniMap = readSrc('src/components/map/OverviewMiniMap.tsx');
    assert.match(
      miniMap,
      /<AttributionControl\b[^>]*\bcompact\b/,
      'OverviewMiniMap.tsx must mount a compact <AttributionControl />'
    );

    const viewport = readSrc('src/components/map/MapViewportModule.tsx');
    assert.match(
      viewport,
      /attributionControl\s*=\s*true\b/,
      'MapViewportModule.tsx must default attributionControl prop to true'
    );
    assert.ok(
      !/attributionControl\s*=\s*false\b/.test(viewport),
      'MapViewportModule.tsx must not default attributionControl prop to false'
    );

    const mapPage = readSrc('src/pages/app/MapPage.tsx');
    assert.match(
      mapPage,
      /attributionControl=\{\s*true\s*\}/,
      'MapPage.tsx (unified 2D/3D map) must preserve attributionControl={true}'
    );
  });
});

describe('Static regression guards — PDF exporter attributions & statutory text', () => {
  it('enforces mandatory credit strings in pdfGenerator.ts', () => {
    const source = readSrc('src/utils/pdfGenerator.ts');
    for (const token of ['Google Maps', 'OpenStreetMap', 'ODbL', 'CARTO', 'Chief Surveyor-General']) {
      assert.ok(
        source.includes(token),
        `src/utils/pdfGenerator.ts must retain mandatory credit token "${token}"`
      );
    }
  });

  it('enforces basemap credits and non-overridable statutory disclaimer in cartographicPrintService.ts', () => {
    const source = readSrc('src/services/cartographicPrintService.ts');
    assert.ok(
      !source.includes('branding.customDisclaimer ?? DOSSIER_STATUTORY_DISCLAIMER'),
      'cartographicPrintService.ts must not let branding.customDisclaimer replace DOSSIER_STATUTORY_DISCLAIMER'
    );
    assert.ok(
      source.includes('DOSSIER_STATUTORY_DISCLAIMER'),
      'cartographicPrintService.ts must render DOSSIER_STATUTORY_DISCLAIMER'
    );
    for (const token of ['OpenStreetMap', 'CARTO', 'Esri', 'Chief Surveyor-General']) {
      assert.ok(
        source.includes(token),
        `src/services/cartographicPrintService.ts must retain basemap credit token "${token}"`
      );
    }
  });

  it('enforces OpenStreetMap, CARTO, Esri, Western Cape Government, and Copernicus credits in dossierPdfService.ts', () => {
    const source = readSrc('src/services/dossierPdfService.ts');
    for (const token of ['OpenStreetMap', 'CARTO', 'Esri', 'Western Cape Government', 'Copernicus']) {
      const occurrences = source.split(token).length - 1;
      assert.ok(
        occurrences >= 2,
        `src/services/dossierPdfService.ts must include "${token}" in both footer and map plate (found ${occurrences})`
      );
    }
  });
});

describe('Runtime verification — PDF exporter attribution & disclaimer output', () => {
  it('cartographicPrintService renders both DOSSIER_STATUTORY_DISCLAIMER and customDisclaimer with basemap credits', async () => {
    const customText = 'Prepared exclusively for Acme Holdings internal investment committee.';
    const result = await composeCartographicMapPdf({
      paperSize: 'A4',
      orientation: 'landscape',
      title: 'Sea Point Attribution Check',
      mapSnapshotDataUrl: TINY_VALID_PNG_DATA_URL,
      center: [18.3886, -33.9168],
      zoom: 15,
      activeLayers: ['erf_boundaries'],
      branding: {
        agencyName: 'Acme Urban Advisory',
        whiteLabeling: true,
        customDisclaimer: customText,
      },
      enterpriseEligible: true,
    });

    const text = await extractPdfText(result.bytes);
    assert.ok(text.includes('STATUTORY ADVISORY'), 'PDF must contain DOSSIER_STATUTORY_DISCLAIMER');
    assert.ok(text.includes('Acme Holdings internal investment committee'), 'PDF must append branding.customDisclaimer');
    assert.ok(text.includes('OpenStreetMap'), 'PDF must include OpenStreetMap credit');
    assert.ok(text.includes('CARTO'), 'PDF must include CARTO credit');
    assert.ok(text.includes('Esri'), 'PDF must include Esri credit');
    assert.ok(text.includes('Chief Surveyor-General'), 'PDF must include Chief Surveyor-General credit');
  });

  it('dossierPdfService renders OSM, CARTO, Esri, Western Cape Government, and Copernicus credits', async () => {
    const mockErf: ErfRecord = {
      id: 'ERF-1029-CLAREMONT',
      erfNumber: '1029',
      propertyId: 'C01600070000102900000',
      allotmentArea: 'Claremont',
      suburb: 'Claremont',
      areaSqm: 540,
      zoning: 'SR1',
      lastValuation: 2850000,
      address: '14 Keurboom Road, Claremont, Cape Town',
    };

    const payload = await FeasibilityDossierService.generateDossier(mockErf, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-10-24T12:00:00.000Z',
    });
    const pdfBytes = await buildDossierPdfFromPayload(payload, {
      mapSnapshotBase64: TINY_VALID_PNG_DATA_URL,
    });

    const text = await extractPdfText(pdfBytes);
    for (const token of ['OpenStreetMap', 'CARTO', 'Esri', 'Western Cape Government', 'Copernicus']) {
      assert.ok(text.includes(token), `Dossier PDF output must contain "${token}"`);
    }
  });

  it('pdfGenerator prints conditional Google Maps and OSM/CARTO/SG credits based on embedded imagery', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevFetch = g.fetch;

    try {
      g.window = { location: { origin: 'http://localhost' } };

      // Case 1: Google Street View embed succeeds
      g.fetch = (async (input: string | URL) => {
        const url = String(input);
        if (url.includes('/api/streetview/static')) {
          return new Response(TINY_VALID_PNG_BYTES, { status: 200, headers: { 'Content-Type': 'image/png' } });
        }
        return new Response(null, { status: 404 });
      }) as typeof fetch;

      const streetViewPdf = await buildPropertyPDFReportBytes({
        erfNumber: '1042',
        suburb: 'Sea Point',
        zoningCode: 'GR4',
        officialValue: 5_200_000,
        lngLat: [18.389, -33.918],
      });
      const svText = await extractPdfText(streetViewPdf.pdfBytes);
      assert.ok(svText.includes('Google Maps'), 'Street View PDF must include Google Maps credit');
      assert.ok(svText.includes('Chief Surveyor-General'), 'Street View PDF must include Chief Surveyor-General credit');
      assert.ok(!svText.includes('OpenStreetMap'), 'Street View PDF should not print static-thumbnail OSM credit');

      // Case 2: Street View fails, cadastral static-thumbnail fallback succeeds
      g.fetch = (async (input: string | URL) => {
        const url = String(input);
        if (url.includes('/api/map/static-thumbnail')) {
          return new Response(TINY_VALID_PNG_BYTES, { status: 200, headers: { 'Content-Type': 'image/png' } });
        }
        return new Response(null, { status: 502 });
      }) as typeof fetch;

      const thumbPdf = await buildPropertyPDFReportBytes({
        erfNumber: '1042',
        suburb: 'Sea Point',
        zoningCode: 'GR4',
        officialValue: 5_200_000,
        lngLat: [18.389, -33.918],
      });
      const thumbText = await extractPdfText(thumbPdf.pdfBytes);
      assert.ok(thumbText.includes('OpenStreetMap'), 'Static-thumbnail PDF must include OpenStreetMap credit');
      assert.ok(thumbText.includes('ODbL'), 'Static-thumbnail PDF must include ODbL credit');
      assert.ok(thumbText.includes('CARTO'), 'Static-thumbnail PDF must include CARTO credit');
      assert.ok(thumbText.includes('Chief Surveyor-General'), 'Static-thumbnail PDF must include Chief Surveyor-General credit');
      assert.ok(!thumbText.includes('Google Maps'), 'Static-thumbnail PDF should not print Google Maps credit');
    } finally {
      g.window = prevWindow;
      g.fetch = prevFetch;
    }
  });
});
