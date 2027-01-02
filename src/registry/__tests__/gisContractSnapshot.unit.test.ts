/**
 * ============================================================
 * FILE: src/registry/__tests__/gisContractSnapshot.unit.test.ts
 * PURPOSE:
 *   100% offline PR unit tests verifying exact parity between CapeWise's
 *   code registries (CURATED_OPEN_DATASETS, WcgpSources.ts, COCT_ODP_LAYERS,
 *   mapLayerRegistry.ts, spatialStoryChapters.ts) and the machine-verified
 *   committed snapshot in src/registry/gisContractSnapshot.json.
 *
 * RESPONSIBILITIES:
 *   - Assert zero network calls while checking full schema parity
 *   - Verify every CURATED_OPEN_DATASETS entry matches snapshot endpoint,
 *     geometryType, and that 100% of declared keyFields exist in snapshot fields
 *   - Verify WcgpAdminBoundariesSource and WcgpZoningSource layer IDs exist in
 *     snapshot availableLayerIds and match WCG_SERVICES export templates
 *   - Verify every COCT_ODP_LAYERS entry and every MAP_LAYERS entry targeting
 *     it matches snapshot geometryType (including electricity_substations as Polygon)
 *   - Verify deterministic sorted-key formatting of gisContractSnapshot.json
 *   - Verify Mode A compliance guardrails (COCT_COMMERCIAL_CLEARANCE_APPROVED === false)
 *   - Verify zero React/UI imports in spatialStoryChapters.ts and verify-open-data-catalog.ts
 *   - Verify drift issue formatter renders exact field, layer-ID, and geometry diffs
 *
 * ARCHITECTURE ROLE:
 *   Offline blocking PR test discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CURATED_OPEN_DATASETS } from '@/services/openDataCatalogService';
import {
  COCT_ODP_LAYERS,
  WCG_MIRROR_FALLBACK_BY_PRIMARY_URL,
  WCG_SERVICES,
} from '@/registry/gisEndpoints';
import {
  WcgpAdminBoundariesSource,
  WcgpZoningSource,
} from '@/sources/WcgpSources';
import { MAP_LAYERS } from '@/registry/mapLayerRegistry';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import { STORY_CHAPTER_DATA } from '@/data/storyChapters';
import {
  parseWcgMapServerTileUrl,
  type GisContractSnapshot,
} from '../../../scripts/verify-open-data-catalog';
import { formatDriftIssueMarkdown } from '../../../scripts/format-gis-drift-issue.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const SNAPSHOT_PATH = resolve(REPO_ROOT, 'src/registry/gisContractSnapshot.json');

function loadSnapshot(): GisContractSnapshot {
  return JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8')) as GisContractSnapshot;
}

function isSortedStrings(values: readonly string[]): boolean {
  for (let i = 1; i < values.length; i++) {
    if (values[i - 1].localeCompare(values[i]) > 0) return false;
  }
  return true;
}

describe('GIS contract snapshot offline parity', () => {
  const snapshot = loadSnapshot();

  it('has deterministic sorted keys and schemaVersion 1', () => {
    assert.equal(snapshot.schemaVersion, 1);
    assert.ok(isSortedStrings(Object.keys(snapshot.curatedDatasets)), 'curatedDatasets keys must be sorted');
    assert.ok(isSortedStrings(Object.keys(snapshot.wcgMapServers)), 'wcgMapServers keys must be sorted');
    assert.ok(isSortedStrings(Object.keys(snapshot.coctOdpLayers)), 'coctOdpLayers keys must be sorted');
    assert.ok(snapshot.wcgMirrorLayers, 'wcgMirrorLayers section must exist in snapshot');
    assert.ok(
      isSortedStrings(Object.keys(snapshot.wcgMirrorLayers)),
      'wcgMirrorLayers keys must be sorted',
    );

    for (const [id, entry] of Object.entries(snapshot.curatedDatasets)) {
      assert.ok(isSortedStrings(entry.fields), `${id}.fields must be sorted`);
      assert.ok(isSortedStrings(entry.keyFields), `${id}.keyFields must be sorted`);
    }
    for (const [key, entry] of Object.entries(snapshot.coctOdpLayers)) {
      assert.ok(isSortedStrings(entry.fields), `${key}.fields must be sorted`);
    }
    for (const [key, entry] of Object.entries(snapshot.wcgMirrorLayers)) {
      assert.ok(isSortedStrings(entry.fields), `wcgMirrorLayers.${key}.fields must be sorted`);
    }
  });

  it('matches all 16 CURATED_OPEN_DATASETS endpoints, geometryTypes, and keyFields', () => {
    assert.equal(CURATED_OPEN_DATASETS.length, 16);
    assert.equal(
      Object.keys(snapshot.curatedDatasets).length,
      CURATED_OPEN_DATASETS.length,
      'Snapshot curatedDatasets count must match CURATED_OPEN_DATASETS',
    );

    for (const dataset of CURATED_OPEN_DATASETS) {
      const snap = snapshot.curatedDatasets[dataset.id];
      assert.ok(snap, `Dataset "${dataset.id}" missing from gisContractSnapshot.json`);
      assert.equal(dataset.serviceUrl, snap.serviceUrl, `${dataset.id} serviceUrl drift`);
      assert.equal(dataset.layerId, snap.layerId, `${dataset.id} layerId drift`);
      assert.equal(dataset.geometryType, snap.geometryType, `${dataset.id} geometryType drift`);
      assert.ok(snap.fields.length > 0, `${dataset.id} snapshot must record upstream fields`);

      const fieldSet = new Set(snap.fields);
      assert.ok(dataset.keyFields.length > 0, `${dataset.id} must declare at least one keyField`);
      for (const kf of dataset.keyFields) {
        assert.ok(
          fieldSet.has(kf),
          `${dataset.id} keyField "${kf}" does not exist in snapshot upstream fields`,
        );
      }

      const sortedDeclared = [...new Set(dataset.keyFields)].sort((a, b) => a.localeCompare(b));
      assert.deepEqual(
        sortedDeclared,
        snap.keyFields,
        `${dataset.id} keyFields differ from committed snapshot`,
      );
    }
  });

  it('matches WcgpSources.ts and WCG_SERVICES MapServer layer IDs against snapshot', () => {
    const sources = [
      { source: WcgpAdminBoundariesSource, endpoint: WCG_SERVICES.adminBoundaries },
      { source: WcgpZoningSource, endpoint: WCG_SERVICES.provincialSpatialDevelopmentFrameworks },
    ];

    assert.equal(Object.keys(snapshot.wcgMapServers).length, sources.length);

    for (const { source, endpoint } of sources) {
      const tiles = (source.mapLibreSource as { tiles?: string[] }).tiles ?? [];
      assert.equal(tiles.length, 1, `${source.id} must define exactly one tile template`);
      assert.equal(
        tiles[0],
        endpoint.exportUrlTemplate,
        `${source.id} must use canonical WCG_SERVICES exportUrlTemplate`,
      );

      const { serviceUrl, requestedLayerIds } = parseWcgMapServerTileUrl(tiles[0]);
      const snap = snapshot.wcgMapServers[source.id];
      assert.ok(snap, `${source.id} missing from snapshot.wcgMapServers`);
      assert.equal(serviceUrl, snap.serviceUrl, `${source.id} serviceUrl mismatch`);
      assert.deepEqual(requestedLayerIds, snap.requestedLayerIds, `${source.id} requestedLayerIds mismatch`);
      assert.ok(requestedLayerIds.length > 0, `${source.id} must request at least one layer ID`);

      const availableSet = new Set(snap.availableLayerIds);
      for (const id of requestedLayerIds) {
        assert.ok(
          availableSet.has(id),
          `${source.id} requests nonexistent MapServer layer ID ${id} (available: [${snap.availableLayerIds.join(', ')}])`,
        );
      }
    }
  });

  it('matches COCT_ODP_LAYERS and mapLayerRegistry.ts geometryTypes (including electricity_substations as Polygon)', () => {
    const odpEntries = Object.entries(COCT_ODP_LAYERS);
    assert.equal(Object.keys(snapshot.coctOdpLayers).length, odpEntries.length);

    const snapByUrl = new Map<string, { key: string; geometryType: string }>();
    for (const [key, ep] of odpEntries) {
      const snap = snapshot.coctOdpLayers[key];
      assert.ok(snap, `COCT_ODP_LAYERS.${key} missing from snapshot.coctOdpLayers`);
      assert.equal(ep.url, snap.url, `COCT_ODP_LAYERS.${key} url mismatch`);
      snapByUrl.set(ep.url, { key, geometryType: snap.geometryType });
    }

    const electricity = MAP_LAYERS.find((l) => l.id === 'electricity_substations');
    assert.ok(electricity, 'electricity_substations must exist in MAP_LAYERS');
    assert.equal(electricity.geometryType, 'Polygon', 'electricity_substations must be Polygon');

    for (const layer of MAP_LAYERS) {
      if (!layer.url) continue;
      const snap = snapByUrl.get(layer.url);
      if (!snap) continue;
      assert.equal(
        layer.geometryType,
        snap.geometryType,
        `mapLayerRegistry "${layer.id}" declares "${layer.geometryType}" but snapshot for COCT_ODP_LAYERS.${snap.key} is "${snap.geometryType}"`,
      );
    }
  });

  it('tracks all 10 WCG_MIRROR_FALLBACK_BY_PRIMARY_URL mirrors with primary geometry parity', () => {
    const mirrorEntries = Object.entries(WCG_MIRROR_FALLBACK_BY_PRIMARY_URL);
    assert.equal(mirrorEntries.length, 10);
    assert.ok(snapshot.wcgMirrorLayers, 'snapshot.wcgMirrorLayers must be populated');
    assert.equal(
      Object.keys(snapshot.wcgMirrorLayers).length,
      mirrorEntries.length,
      'Snapshot wcgMirrorLayers count must match WCG_MIRROR_FALLBACK_BY_PRIMARY_URL',
    );

    const odpKeyByUrl = new Map(Object.entries(COCT_ODP_LAYERS).map(([k, ep]) => [ep.url, k]));
    for (const [primaryUrl, mirrorUrl] of mirrorEntries) {
      const key = odpKeyByUrl.get(primaryUrl);
      assert.ok(key, `Primary URL ${primaryUrl} must correspond to a COCT_ODP_LAYERS entry`);
      const mirrorSnap = snapshot.wcgMirrorLayers[key];
      assert.ok(mirrorSnap, `WCG mirror "${key}" missing from snapshot.wcgMirrorLayers`);
      assert.equal(mirrorSnap.primaryUrl, primaryUrl, `wcgMirrorLayers.${key} primaryUrl mismatch`);
      assert.equal(mirrorSnap.mirrorUrl, mirrorUrl, `wcgMirrorLayers.${key} mirrorUrl mismatch`);
      assert.ok(mirrorSnap.fields.length > 0, `wcgMirrorLayers.${key} must record upstream fields`);

      const primarySnap = snapshot.coctOdpLayers[key];
      assert.ok(primarySnap, `Primary layer "${key}" missing from snapshot.coctOdpLayers`);
      assert.equal(
        mirrorSnap.geometryType,
        primarySnap.geometryType,
        `WCG mirror "${key}" geometryType (${mirrorSnap.geometryType}) must match primary (${primarySnap.geometryType})`,
      );
    }
  });

  it('preserves Mode A compliance guardrails and keeps verify-open-data-catalog.ts React-free', () => {
    assert.equal(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.equal(STORY_CHAPTER_DATA.length, 6);

    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

    const storyDataCode = stripComments(
      readFileSync(
        resolve(REPO_ROOT, 'src/data/storyChapters.ts'),
        'utf8',
      ),
    );
    assert.equal(/from ['"]react['"]/.test(storyDataCode), false, 'storyChapters.ts must not import react');
    assert.equal(/from ['"](?:lucide-react|motion\/react|react-router)['"]/.test(storyDataCode), false, 'storyChapters.ts must not import UI libraries');

    const verifierCode = stripComments(
      readFileSync(
        resolve(REPO_ROOT, 'scripts/verify-open-data-catalog.ts'),
        'utf8',
      ),
    );
    assert.equal(
      verifierCode.includes('SpatialStorySection'),
      false,
      'verify-open-data-catalog.ts must import storyChapters, not SpatialStorySection.tsx',
    );
  });

  it('formats automated drift issue markdown with exact field, layer-ID, and geometry diffs', () => {
    const md = formatDriftIssueMarkdown(
      {
        timestamp: '2026-12-30T07:00:00.000Z',
        summary: {
          datasetsTotal: 16,
          datasetsPassed: 15,
          missingKeyFieldsTotal: 1,
          wcgMapServersTotal: 2,
          wcgMapServersPassed: 1,
          coctOdpLayersTotal: 18,
          coctOdpLayersPassed: 17,
          geometryMismatchesTotal: 1,
          wcgHealthPassed: true,
          snapshotDiffCount: 3,
        },
        snapshotDiffs: [
          {
            section: 'curatedDatasets',
            id: 'cct-zoning-dms',
            kind: 'fields_changed',
            details: 'Fields drifted',
            added: ['NEW_ZONE_CODE'],
            removed: ['INT_ZONE_CODE'],
          },
          {
            section: 'wcgMapServers',
            id: 'wcgp-admin-boundaries',
            kind: 'layer_ids_changed',
            details: 'Layer IDs drifted',
            added: [19],
            removed: [18],
          },
          {
            section: 'coctOdpLayers',
            id: 'electricitySubstations',
            kind: 'geometry_changed',
            details: 'Geometry changed from Polygon to Point',
          },
        ],
        datasets: [],
        wcgMapServers: [],
        coctOdpLayers: [],
      },
      { runUrl: 'https://github.com/220631948/capewise/actions/runs/12345' },
    );

    assert.match(md, /<!-- gis-schema-drift-issue -->/);
    assert.match(md, /curatedDatasets\.cct-zoning-dms/);
    assert.match(md, /NEW_ZONE_CODE/);
    assert.match(md, /INT_ZONE_CODE/);
    assert.match(md, /wcgMapServers\.wcgp-admin-boundaries/);
    assert.match(md, /coctOdpLayers\.electricitySubstations/);
    assert.match(md, /npm run verify:gis-catalog:update/);
  });
});
