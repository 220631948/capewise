/**
 * ============================================================
 * FILE: src/services/spatial/__tests__/nemaExports.test.ts
 * PURPOSE:
 *   Unit tests verifying the branded Specialist-Study Scoping Pack PDF
 *   exporter and DFFE Screening Tool footprint exporter (GeoJSON, KML,
 *   and zipped WGS84 ESRI Shapefile with round-trip binary verification
 *   and Null Island / missing geometry rejection).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { NemaScreeningService } from '@/services/spatial/NemaScreeningService';
import { buildNemaScopingPackPdf } from '@/services/spatial/nemaScopingPdfExporter';
import {
  DffeFootprintValidationError,
  WGS84_PRJ_WKT,
  buildDffeGeoJson,
  buildDffeKml,
  buildDffeShapefileZip,
} from '@/services/spatial/dffeFootprintExporter';
import { parseGisBufferToOverlay } from '@/utils/gisImportNormalizer';

describe('NEMA Scoping Pack PDF & DFFE Footprint Exporters', () => {
  const service = new NemaScreeningService();

  it('generates a readable branded Specialist-Study Scoping Pack PDF', async () => {
    const screening = service.evaluate({
      parcelId: 'C0160000000014230000000000',
      erfNumber: '1423',
      suburb: 'Zeekoevlei',
      extentM2: 6500,
      coordinates: [18.502, -34.070],
      checklistOverrides: {
        indigenousVegetationClearanceHa: 2.5,
      },
    });

    const { bytes, filename } = await buildNemaScopingPackPdf(screening, {
      projectId: 'proj-eap-1',
      dossierId: 'sd-nema-1',
      version: 2,
    });

    assert.ok(filename.endsWith('.pdf'));
    assert.ok(bytes.byteLength > 1000);
    // Verify PDF parses cleanly with pdf-lib
    const parsedPdf = await PDFDocument.load(bytes);
    assert.ok(parsedPdf.getPageCount() >= 1);
    assert.ok(parsedPdf.getTitle()?.includes('1423'));
  });

  it('exports valid DFFE GeoJSON, KML, and zipped WGS84 ESRI Shapefile (.shp/.shx/.dbf/.prj) with zero Null Island coordinates', async () => {
    const input = {
      parcelId: 'C0160000000014230000000000',
      erfNumber: '1423',
      suburb: 'Zeekoevlei',
      extentM2: 6500,
      coordinates: [18.502, -34.070] as [number, number],
      footprintGeometry: null,
    };

    // 1. GeoJSON
    const geojson = buildDffeGeoJson(input);
    assert.equal(geojson.featureCollection.features.length, 1);
    const ring = geojson.featureCollection.features[0].geometry.coordinates[0];
    assert.ok(ring.length >= 4);
    assert.deepEqual(ring[0], ring[ring.length - 1], 'Polygon ring must be closed');
    for (const [lng, lat] of ring) {
      assert.ok(Math.abs(lng) > 1 && Math.abs(lat) > 1, 'Zero Null Island coordinates');
    }

    // 2. KML
    const kml = buildDffeKml(input);
    assert.ok(kml.content.includes('<kml'));
    assert.ok(kml.content.includes('<Polygon>'));
    assert.ok(kml.content.includes('<outerBoundaryIs>'));
    assert.ok(kml.filename.endsWith('.kml'));

    // 3. Zipped WGS84 ESRI Shapefile + round-trip parse through gisImportNormalizer
    const shpZip = buildDffeShapefileZip(input);
    assert.ok(shpZip.filename.endsWith('.zip'));
    assert.equal(shpZip.entries.length, 4);
    assert.ok(shpZip.entries.some((e) => e.endsWith('.shp')));
    assert.ok(shpZip.entries.some((e) => e.endsWith('.shx')));
    assert.ok(shpZip.entries.some((e) => e.endsWith('.dbf')));
    assert.ok(shpZip.entries.some((e) => e.endsWith('.prj')));
    assert.ok(WGS84_PRJ_WKT.includes('GCS_WGS_1984'));

    const arrayBuf = shpZip.bytes.buffer.slice(
      shpZip.bytes.byteOffset,
      shpZip.bytes.byteOffset + shpZip.bytes.byteLength
    );
    const roundTrip = await parseGisBufferToOverlay(arrayBuf, shpZip.filename);
    assert.equal(roundTrip.format, 'shapefile');
    assert.equal(roundTrip.featureCount, 1);
    assert.equal(roundTrip.featureCollection.features[0].geometry.type, 'Polygon');
  });

  it('blocks DFFE footprint export with an actionable error on Null Island [0, 0] or missing geometry', () => {
    assert.throws(
      () =>
        buildDffeShapefileZip({
          parcelId: 'null-island-parcel',
          erfNumber: '0000',
          suburb: 'Unknown',
          extentM2: 1000,
          coordinates: [0, 0],
          footprintGeometry: null,
        }),
      (err: unknown) =>
        err instanceof DffeFootprintValidationError && err.code === 'NULL_ISLAND'
    );

    assert.throws(
      () =>
        buildDffeGeoJson({
          parcelId: 'missing-geom',
          erfNumber: '0000',
          suburb: 'Unknown',
          extentM2: null,
          coordinates: null,
          footprintGeometry: null,
        }),
      (err: unknown) =>
        err instanceof DffeFootprintValidationError && err.code === 'MISSING_GEOMETRY'
    );
  });
});
