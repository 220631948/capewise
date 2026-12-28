/**
 * ============================================================
 * FILE: src/config/__tests__/licenceRegistry.unit.test.ts
 * PURPOSE:
 *   Unit and integration tests for canonical DATA-* licence enforcement,
 *   structured GIS provenance metadata, runtime DatasetLicenceError guards,
 *   and export/dossier route enforcement.
 *
 * RESPONSIBILITIES:
 *   - Verify COCT_COMMERCIAL_CLEARANCE_APPROVED remains false
 *   - Verify DATA-028 (Western Cape Cadastre) surfaces REVIEW / unverified
 *     without misleading open-data labels in both WesternCapeProvider and
 *     CURATED_OPEN_DATASETS
 *   - Verify every catalog, dataset-registry, wardDemographics, and provider
 *     entry links to a registered DATA-* ID in docs/planning/08-licence-registry.json
 *   - Verify assertDatasetLicenceAllowed, DatasetAdapterService, open-data
 *     export helpers, and planning dossier routes block restricted/unverified
 *     datasets in commercial_export and redistribution contexts while preserving
 *     read-only previews
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed under `npm run test:unit` and `npm run test:all`.
 *
 * KEY ELEMENTS:
 *   - Canonical registry integrity assertions
 *   - DATA-028 WesternCapeProvider + CURATED_OPEN_DATASETS provenance checks
 *   - assertDatasetLicenceAllowed & DatasetAdapterService guard checks
 *   - Export helper & Express planning dossier route 403 enforcement checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express, node:http
 *   - @/config/complianceFlags
 *   - @/config/licenceRegistry
 *   - @/services/openDataCatalogService
 *   - @/types/dataset-registry
 *   - @/data/wardDemographics
 *   - @/services/geospatialProviders/*
 *   - @/services/planning/DatasetAdapterService
 *   - @/server/routes/planningDossierRoutes
 *
 * DATA FLOW:
 *   Input:  Canonical dataset IDs, provider metadata, synthetic export/dossier requests
 *   Output: Strict assertions on provenance fields, display labels, and 403/DatasetLicenceError blocks
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for licence ID enforcement, provenance fields, and runtime guards.
 * ============================================================
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';

import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import {
  DatasetLicenceError,
  assertDatasetLicenceAllowed,
  getCanonicalLicenceEntry,
  listCanonicalLicenceDatasetIds,
  resolveDatasetProvenance,
  resolveLicenceDisplayLabel,
} from '@/config/licenceRegistry';
import {
  CURATED_OPEN_DATASETS,
  exportDatasetToCsv,
  exportDatasetToGeoJson,
} from '@/services/openDataCatalogService';
import { datasets as DATASET_REGISTRY } from '@/types/dataset-registry';
import {
  CCT_METRO_BENCHMARK,
  WARD_DEMOGRAPHICS_LICENCE_DATASET_ID,
  resolveWardDemographics,
} from '@/data/wardDemographics';
import { WesternCapeProvider } from '@/services/geospatialProviders/WesternCapeProvider';
import { CityOfCapeTownProvider } from '@/services/geospatialProviders/CityOfCapeTownProvider';
import { EarthEngineProvider } from '@/services/geospatialProviders/EarthEngineProvider';
import { StacSentinelProvider } from '@/services/geospatialProviders/StacSentinelProvider';
import { FirmsFireProvider } from '@/services/geospatialProviders/FirmsFireProvider';
import { OpenMeteoWeatherProvider } from '@/services/geospatialProviders/OpenMeteoWeatherProvider';
import { OsmTransportProvider } from '@/services/geospatialProviders/OsmTransportProvider';
import { UsgsSeismicProvider } from '@/services/geospatialProviders/UsgsSeismicProvider';
import { DatasetAdapterService } from '@/services/planning/DatasetAdapterService';
import {
  createPermitwiseDossierCompileHandler,
  createPlanningDossierHandler,
} from '@/server/routes/planningDossierRoutes';
import { sanitizeAgentText } from '@/server/text/sanitizeAgentText';

describe('Canonical Licence Registry & Compliance Flags', () => {
  it('keeps COCT_COMMERCIAL_CLEARANCE_APPROVED strictly false', () => {
    assert.equal(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
  });

  it('registers all expected canonical DATA-* IDs in 08-licence-registry.json', () => {
    const ids = new Set(listCanonicalLicenceDatasetIds());
    assert.ok(ids.has('DATA-019'));
    assert.ok(ids.has('DATA-028'));
    assert.ok(ids.has('DATA-032'));
    assert.ok(ids.has('DATA-033'));

    const data028 = getCanonicalLicenceEntry('DATA-028');
    assert.ok(data028);
    assert.equal(data028.status, 'REVIEW');
    assert.equal(data028.commercialUse, 'unverified');
    assert.equal(data028.reviewRequired, true);
  });

  it('links every CURATED_OPEN_DATASETS item to a valid canonical DATA-* ID with honest labels', () => {
    assert.ok(CURATED_OPEN_DATASETS.length > 0);
    for (const item of CURATED_OPEN_DATASETS) {
      assert.match(item.licenceDatasetId, /^DATA-\d+$/, `${item.id} must have canonical licenceDatasetId`);
      const canonical = getCanonicalLicenceEntry(item.licenceDatasetId);
      assert.ok(canonical, `${item.id} references unknown licenceDatasetId ${item.licenceDatasetId}`);
      assert.equal(item.license, resolveLicenceDisplayLabel(item.licenceDatasetId));
    }

    const wcg = CURATED_OPEN_DATASETS.find((d) => d.id === 'wcg-provincial-cadastre');
    assert.ok(wcg, 'wcg-provincial-cadastre must exist in CURATED_OPEN_DATASETS');
    assert.equal(wcg.licenceDatasetId, 'DATA-028');
    assert.doesNotMatch(wcg.license, /Open Data/i);
    assert.match(wcg.license, /Review Required|Unverified/i);
  });

  it('links every dataset-registry entry to a valid canonical DATA-* ID with matching licence class', () => {
    for (const [key, meta] of Object.entries(DATASET_REGISTRY)) {
      assert.match(meta.licenceDatasetId, /^DATA-\d+$/, `${key} must have canonical licenceDatasetId`);
      const canonical = getCanonicalLicenceEntry(meta.licenceDatasetId);
      assert.ok(canonical, `${key} references unknown licenceDatasetId ${meta.licenceDatasetId}`);
      assert.equal(meta.licence, canonical.licence, `${key} licence class must match 08-licence-registry.json`);
      assert.equal(meta.licenceLabel, resolveLicenceDisplayLabel(meta.licenceDatasetId));
    }

    assert.equal(DATASET_REGISTRY.coct_service_requests.licenceDatasetId, 'DATA-033');
    assert.equal(DATASET_REGISTRY.coct_service_requests.licence, 'restricted');
  });

  it('attaches canonical DATA-032 licence metadata to ward demographics', () => {
    assert.equal(WARD_DEMOGRAPHICS_LICENCE_DATASET_ID, 'DATA-032');
    assert.equal(CCT_METRO_BENCHMARK.licenceDatasetId, 'DATA-032');
    assert.equal(CCT_METRO_BENCHMARK.licenceLabel, resolveLicenceDisplayLabel('DATA-032'));

    const resolved = resolveWardDemographics('Ward 54');
    assert.equal(resolved.licenceDatasetId, 'DATA-032');
    assert.equal(resolved.licenceLabel, resolveLicenceDisplayLabel('DATA-032'));
  });

  it('populates structured provenance and DATA-028 REVIEW status on WesternCapeProvider and all providers', async () => {
    const wcgProvider = new WesternCapeProvider();
    const wcgLayers = await wcgProvider.discoverLayers();
    assert.ok(wcgLayers.length > 0);
    for (const layer of wcgLayers) {
      assert.equal(layer.metadata.licenceDatasetId, 'DATA-028');
      assert.equal(layer.metadata.commercialUse, 'unverified');
      assert.equal(layer.metadata.redistributionAllowed, false);
      assert.doesNotMatch(layer.metadata.license, /Open Data/i);
      assert.match(layer.metadata.license, /Review Required|Unverified/i);
      assert.ok('retrievedAt' in layer.metadata);
      assert.ok('effectiveFrom' in layer.metadata);
      assert.ok('effectiveTo' in layer.metadata);
      assert.ok('sourceRevision' in layer.metadata);
    }

    const providers = [
      new CityOfCapeTownProvider(),
      new EarthEngineProvider(),
      new StacSentinelProvider(),
      new FirmsFireProvider(),
      new OpenMeteoWeatherProvider(),
      new OsmTransportProvider(),
      new UsgsSeismicProvider(),
    ];

    for (const provider of providers) {
      const layers = await provider.discoverLayers();
      assert.ok(layers.length > 0, `${provider.id} should expose at least one layer`);
      for (const layer of layers) {
        const meta = layer.metadata;
        assert.match(meta.licenceDatasetId, /^DATA-\d+$/, `${provider.id}:${layer.id} needs DATA-* ID`);
        assert.ok(getCanonicalLicenceEntry(meta.licenceDatasetId), `${provider.id}:${layer.id} unknown ID`);
        assert.equal(typeof meta.redistributionAllowed, 'boolean');
        assert.ok('commercialUse' in meta);
        assert.ok('retrievedAt' in meta);
        assert.ok('effectiveFrom' in meta);
        assert.ok('effectiveTo' in meta);
        assert.ok('sourceRevision' in meta);
      }
    }
  });
});

describe('Runtime Licence Guard (assertDatasetLicenceAllowed & DatasetAdapterService)', () => {
  it('blocks restricted (DATA-033) and unverified REVIEW (DATA-028) datasets in commercial_export and redistribution', () => {
    for (const licenceDatasetId of ['DATA-028', 'DATA-033']) {
      for (const usageContext of ['commercial_export', 'redistribution'] as const) {
        assert.throws(
          () => assertDatasetLicenceAllowed({ licenceDatasetId, usageContext }),
          (err: unknown) => {
            assert.ok(err instanceof DatasetLicenceError);
            assert.equal(err.code, 'DATASET_LICENCE_BLOCKED');
            assert.equal(err.httpStatus, 403);
            assert.equal(err.licenceDatasetId, licenceDatasetId);
            assert.equal(err.usageContext, usageContext);
            return true;
          }
        );
      }
    }
  });

  it('blocks CoCT city-owned (DATA-019) redistribution while COCT_COMMERCIAL_CLEARANCE_APPROVED is false', () => {
    assert.throws(
      () => assertDatasetLicenceAllowed({ licenceDatasetId: 'DATA-019', usageContext: 'redistribution' }),
      (err: unknown) => err instanceof DatasetLicenceError && err.code === 'DATASET_LICENCE_BLOCKED'
    );

    const preview = assertDatasetLicenceAllowed({ licenceDatasetId: 'DATA-019', usageContext: 'preview' });
    assert.equal(preview.id, 'DATA-019');
  });

  it('fails closed on missing or unregistered licenceDatasetId', () => {
    assert.throws(
      () => assertDatasetLicenceAllowed({ licenceDatasetId: '', usageContext: 'preview' }),
      DatasetLicenceError
    );
    assert.throws(
      () => assertDatasetLicenceAllowed({ licenceDatasetId: 'DATA-999', usageContext: 'preview' }),
      DatasetLicenceError
    );
  });

  it('preserves read-only preview on coct_service_requests but blocks commercial_export and redistribution', async () => {
    const previewFeatures = await DatasetAdapterService.queryFeatures('coct_service_requests', undefined, 5);
    assert.ok(previewFeatures.length > 0);
    assert.equal(previewFeatures[0].provenance.licenceDatasetId, 'DATA-033');

    await assert.rejects(
      () => DatasetAdapterService.queryFeatures('coct_service_requests', undefined, 5, { usageContext: 'commercial_export' }),
      (err: unknown) => err instanceof DatasetLicenceError && err.code === 'DATASET_LICENCE_BLOCKED'
    );

    await assert.rejects(
      () => DatasetAdapterService.queryFeatures('coct_service_requests', undefined, 5, { usageContext: 'redistribution' }),
      (err: unknown) => err instanceof DatasetLicenceError && err.code === 'DATASET_LICENCE_BLOCKED'
    );
  });

  it('blocks open-data GeoJSON and CSV exports for DATA-028 and DATA-033', () => {
    const wcg = CURATED_OPEN_DATASETS.find((d) => d.id === 'wcg-provincial-cadastre')!;
    const c3 = CURATED_OPEN_DATASETS.find((d) => d.id === 'cct-service-requests')!;

    for (const ds of [wcg, c3]) {
      const payload = {
        datasetId: ds.id,
        datasetTitle: ds.title,
        featureCollection: { type: 'FeatureCollection' as const, features: [] },
        fetchedAt: '2026-12-28T00:00:00.000Z',
        recordCount: 0,
        geometryType: ds.geometryType,
        color: ds.color,
      };
      assert.throws(() => exportDatasetToGeoJson(payload), DatasetLicenceError);
      assert.throws(() => exportDatasetToCsv(payload), DatasetLicenceError);
    }
  });

  it('resolves provenance with non-null overrides cleanly', () => {
    const prov = resolveDatasetProvenance('DATA-028', {
      retrievedAt: '2026-12-28T00:00:00.000Z',
      sourceRevision: 'wcg-v1',
    });
    assert.equal(prov.licenceDatasetId, 'DATA-028');
    assert.equal(prov.commercialUse, 'unverified');
    assert.equal(prov.redistributionAllowed, false);
    assert.equal(prov.retrievedAt, '2026-12-28T00:00:00.000Z');
    assert.equal(prov.sourceRevision, 'wcg-v1');
  });
});

describe('Planning Dossier Export Routes — Runtime Licence Guard (HTTP 403)', () => {
  let server: Server | undefined;
  let baseUrl = '';

  before(async () => {
    const app = express();
    app.use(express.json());
    app.post(
      '/api/planning/dossier/generate',
      createPlanningDossierHandler({
        getDb: () => undefined,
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
        resolvePlanningTenant: async () => ({ tenantId: 'licence-guard-test' }),
        verificationLedger: new Map(),
      })
    );
    app.post(
      '/api/permitwise/parcels/:sg26/dossier/compile',
      createPermitwiseDossierCompileHandler({
        planningError: (res, err) => {
          res.status(err?.status || 500).json({
            success: false,
            error: 'Failed to compile feasibility dossier.',
            code: err?.code || 'PLANNING_ERROR',
          });
        },
      })
    );

    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(() => {
    server?.close();
  });

  it('returns 403 DATASET_LICENCE_BLOCKED on /api/planning/dossier/generate for coct_service_requests and DATA-028', async () => {
    const res1 = await fetch(`${baseUrl}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '1042',
        suburb: 'Retreat',
        datasetIds: ['coct_service_requests'],
      }),
    });
    assert.equal(res1.status, 403);
    const body1 = (await res1.json()) as { code?: string; error?: string };
    assert.equal(body1.code, 'DATASET_LICENCE_BLOCKED');
    assert.match(body1.error ?? '', /DATA-033/);

    const res2 = await fetch(`${baseUrl}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '1042',
        suburb: 'Retreat',
        licenceDatasetIds: ['DATA-028'],
      }),
    });
    assert.equal(res2.status, 403);
    const body2 = (await res2.json()) as { code?: string; error?: string };
    assert.equal(body2.code, 'DATASET_LICENCE_BLOCKED');
    assert.match(body2.error ?? '', /DATA-028/);
  });

  it('returns 403 DATASET_LICENCE_BLOCKED on /api/permitwise/parcels/:sg26/dossier/compile for restricted datasets', async () => {
    const res = await fetch(`${baseUrl}/api/permitwise/parcels/C01600070000104200000/dossier/compile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        datasetIds: ['coct_service_requests'],
      }),
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as { code?: string; error?: string };
    assert.equal(body.code, 'DATASET_LICENCE_BLOCKED');
    assert.match(body.error ?? '', /DATA-033/);
  });
});
