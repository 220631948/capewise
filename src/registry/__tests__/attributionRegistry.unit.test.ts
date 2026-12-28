/**
 * ============================================================
 * FILE: src/registry/__tests__/attributionRegistry.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying the centralized attribution registry and shared
 *   non-overridable PDF footer helper.
 *
 * RESPONSIBILITIES:
 *   - Verify all 9 canonical sources are registered with required copyright text
 *   - Verify deduplication and deterministic ordering in formatAttributionLine
 *   - Verify active layer ID resolution to canonical AttributionSourceIds
 *   - Verify buildNonOverridablePdfFooter never lets customDisclaimer replace
 *     statutory notices or third-party source credits
 *   - Verify resolveDatasetLicenceMetadata aligns registered entries consistently
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite under src/registry/__tests__/.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/registry/attributionRegistry
 *   - @/utils/pdfFooterAttribution
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTRIBUTION_REGISTRY,
  CANONICAL_SOURCE_ORDER,
  formatAttributionLine,
  getAttributionText,
  resolveAttributionSourceId,
  resolveAttributionSourcesForLayers,
  resolveDatasetLicenceMetadata,
  type AttributionSourceId,
} from '@/registry/attributionRegistry';
import { buildNonOverridablePdfFooter } from '@/utils/pdfFooterAttribution';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';

describe('attributionRegistry', () => {
  it('registers all 9 required third-party and SA government spatial data providers', () => {
    const requiredIds: AttributionSourceId[] = [
      'esri',
      'osm',
      'openfreemap',
      'carto',
      'google_maps',
      'csg',
      'coct',
      'wcg',
      'copernicus',
    ];

    assert.equal(CANONICAL_SOURCE_ORDER.length, requiredIds.length);
    for (const id of requiredIds) {
      const entry = ATTRIBUTION_REGISTRY[id];
      assert.ok(entry, `Missing registry entry for ${id}`);
      assert.equal(entry.id, id);
      assert.ok(entry.attribution.length > 0, `Empty attribution for ${id}`);
      assert.ok(entry.licenceType.length > 0, `Empty licenceType for ${id}`);
      assert.equal(entry.attributionRequired, true);
    }

    assert.match(getAttributionText('esri'), /Esri/i);
    assert.match(getAttributionText('osm'), /OpenStreetMap.*ODbL/i);
    assert.match(getAttributionText('openfreemap'), /OpenFreeMap/i);
    assert.match(getAttributionText('carto'), /CARTO/i);
    assert.match(getAttributionText('google_maps'), /Google Maps/i);
    assert.match(getAttributionText('csg'), /Chief Surveyor-General/i);
    assert.match(getAttributionText('coct'), /City of Cape Town/i);
    assert.match(getAttributionText('wcg'), /Western Cape Government/i);
    assert.match(getAttributionText('copernicus'), /Copernicus/i);
  });

  it('deduplicates and deterministically orders attribution lines', () => {
    const lineA = formatAttributionLine(['carto', 'osm', 'esri', 'osm', 'carto']);
    const lineB = formatAttributionLine(['esri', 'carto', 'osm']);
    assert.equal(lineA, lineB);
    assert.equal(lineA.split(' | ').length, 3);
  });

  it('resolves active map layers and aliases to canonical source IDs', () => {
    assert.equal(resolveAttributionSourceId('PVGIS TMY SARAH2'), 'copernicus');
    assert.equal(resolveAttributionSourceId('esri-dark-gray'), 'esri');
    assert.equal(resolveAttributionSourceId('openfreemap-buildings'), 'openfreemap');

    const sources = resolveAttributionSourcesForLayers(
      ['erf_boundaries', 'zoning_dms', 'heritage_protection', 'ndvi_vegetation', '3d_buildings'],
      ['esri', 'carto']
    );
    assert.ok(sources.includes('esri'));
    assert.ok(sources.includes('carto'));
    assert.ok(sources.includes('coct'));
    assert.ok(sources.includes('csg'));
    assert.ok(sources.includes('wcg'));
    assert.ok(sources.includes('copernicus'));
    assert.ok(sources.includes('openfreemap'));
    assert.ok(sources.includes('osm'));
  });

  it('aligns dataset licence metadata without losing specific dataset names', () => {
    const pvgis = resolveDatasetLicenceMetadata({
      dataset: 'PVGIS TMY SARAH2',
      licenceType: 'open-data',
      attributionRequired: true,
    });
    assert.equal(pvgis.dataset, 'PVGIS TMY SARAH2');
    assert.equal(pvgis.licenceType, ATTRIBUTION_REGISTRY.copernicus.licenceType);
    assert.equal(pvgis.attributionRequired, true);

    const rawId = resolveDatasetLicenceMetadata({
      dataset: 'coct',
      licenceType: '',
      attributionRequired: false,
    });
    assert.equal(rawId.dataset, ATTRIBUTION_REGISTRY.coct.name);
    assert.equal(rawId.licenceType, ATTRIBUTION_REGISTRY.coct.licenceType);
    assert.equal(rawId.attributionRequired, true);

    const custom = resolveDatasetLicenceMetadata({
      dataset: 'Private Geotechnical Survey 2026',
      licenceType: 'Proprietary',
      attributionRequired: false,
    });
    assert.deepEqual(custom, {
      dataset: 'Private Geotechnical Survey 2026',
      licenceType: 'Proprietary',
      attributionRequired: false,
    });
  });
});

describe('pdfFooterAttribution — non-overridable statutory & data credits', () => {
  it('always emits statutory notice and active credits before appending customDisclaimer', () => {
    const footer = buildNonOverridablePdfFooter({
      statutoryNotice: DOSSIER_STATUTORY_DISCLAIMER,
      sourceIds: ['esri', 'osm', 'carto'],
      customDisclaimer: 'Prepared for Acme Property Holdings internal committee.',
    });

    assert.equal(footer.statutoryNotice, DOSSIER_STATUTORY_DISCLAIMER);
    assert.ok(footer.attributionLine.includes('Esri'));
    assert.ok(footer.attributionLine.includes('OpenStreetMap'));
    assert.ok(footer.attributionLine.includes('CARTO'));
    assert.equal(footer.customDisclaimer, 'Prepared for Acme Property Holdings internal committee.');
    assert.equal(footer.requiredLines.length, 2);
    assert.equal(footer.allLines.length, 3);
    assert.equal(footer.allLines[0], DOSSIER_STATUTORY_DISCLAIMER);
    assert.equal(footer.allLines[1], footer.attributionLine);
    assert.equal(footer.allLines[2], footer.customDisclaimer);
  });

  it('omits blank customDisclaimer cleanly while keeping required lines', () => {
    const footer = buildNonOverridablePdfFooter({
      statutoryNotice: DOSSIER_STATUTORY_DISCLAIMER,
      sourceIds: ['google_maps'],
      customDisclaimer: '   ',
    });

    assert.equal(footer.customDisclaimer, null);
    assert.equal(footer.allLines.length, 2);
    assert.match(footer.attributionLine, /Google Maps/);
  });
});
