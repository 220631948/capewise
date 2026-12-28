/**
 * ============================================================
 * FILE: scripts/qa/verify-gis-upstream-schema.test.mjs
 * PURPOSE:
 *   Deterministic offline fixture tests for scripts/qa/verify-gis-upstream-schema.mjs.
 *   Covers passing schema metadata, missing/renamed field drift detection,
 *   ArcGIS HTTP-200 { error } detection, CoCT host failover, timeout handling,
 *   and HEL-42 manifest scope discipline.
 *
 * RESPONSIBILITIES:
 *   - Verify validateLayerSchema passes when all expected fields exist
 *   - Verify validateLayerSchema flags missing/renamed fields with clear diff output
 *   - Verify ArcGIS HTTP-200 { error } payloads are reported as arcgis_error
 *   - Verify verifyManifestSchemas fails over from primary to fallback CoCT host
 *   - Verify timeouts fail closed without hanging
 *   - Verify WIRED_GIS_SCHEMA_MANIFEST covers CoCT ODP and WCG GIS layers only
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./verify-gis-upstream-schema.mjs
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  WIRED_GIS_SCHEMA_MANIFEST,
  buildCandidateMetadataUrls,
  formatSchemaDriftReport,
  validateLayerSchema,
  verifyManifestSchemas,
} from './verify-gis-upstream-schema.mjs';

describe('verify-gis-upstream-schema — offline fixture tests', () => {
  it('passes when upstream ?f=json fields[] contains all expected fields', () => {
    const spec = {
      id: 'cct-suburb-wards',
      provider: 'coct-odp',
      servicePath: '/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/6',
      expectedFields: ['OBJECTID', 'WARD_NAME', 'WARD_CODE', 'SUB_COUNCIL'],
    };

    const result = validateLayerSchema(spec, {
      fields: [
        { name: 'OBJECTID', type: 'esriFieldTypeOID' },
        { name: 'WARD_NAME', type: 'esriFieldTypeString' },
        { name: 'WARD_CODE', type: 'esriFieldTypeString' },
        { name: 'SUB_COUNCIL', type: 'esriFieldTypeString' },
        { name: 'EXTRA_FIELD', type: 'esriFieldTypeString' },
      ],
    });

    assert.equal(result.ok, true);
    assert.equal(result.status, 'ok');
    assert.deepEqual(result.missingFields, []);
    assert.equal(result.upstreamFieldCount, 5);
  });

  it('detects schema drift when an expected field is renamed or removed', () => {
    const spec = {
      id: 'wcg-provincial-cadastre',
      provider: 'wcg-gis',
      url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2',
      expectedFields: ['OBJECTID', 'PRCL_KEY', 'TAG_VALUE', 'MUNICNAME'],
    };

    const result = validateLayerSchema(spec, {
      fields: [
        { name: 'OBJECTID' },
        { name: 'PRCL_KEY' },
        { name: 'TAG_VALUE_V2' },
        { name: 'MUNICNAME' },
      ],
    });

    assert.equal(result.ok, false);
    assert.equal(result.status, 'schema_drift');
    assert.deepEqual(result.missingFields, ['TAG_VALUE']);
    assert.match(result.error, /TAG_VALUE/);
  });

  it('detects ArcGIS HTTP-200 { error } payloads as arcgis_error', () => {
    const spec = {
      id: 'cct-hpoz-formal-protections',
      provider: 'coct-odp',
      servicePath: '/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3',
      expectedFields: ['OBJECTID', 'CNSR_AREA'],
    };

    const result = validateLayerSchema(spec, {
      error: { code: 500, message: 'Service not started' },
    });

    assert.equal(result.ok, false);
    assert.equal(result.status, 'arcgis_error');
    assert.match(result.error, /Service not started/);
  });

  it('fails over from primary CoCT host to fallback host during ?f=json verification', async () => {
    const seenUrls = [];
    const miniManifest = [
      {
        id: 'cct-suburb-wards',
        provider: 'coct-odp',
        servicePath: '/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/6',
        expectedFields: ['OBJECTID', 'WARD_NAME'],
      },
      {
        id: 'wcg-provincial-cadastre',
        provider: 'wcg-gis',
        url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2',
        expectedFields: ['OBJECTID', 'PRCL_KEY'],
      },
    ];

    const mockFetch = async (url) => {
      const rawUrl = String(url);
      const hostname = new URL(rawUrl).hostname;
      seenUrls.push(rawUrl);
      if (hostname === 'citymaps.capetown.gov.za') {
        return new Response(JSON.stringify({ error: { code: 503, message: 'Busy' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (hostname === 'esapqa.capetown.gov.za') {
        return new Response(
          JSON.stringify({ fields: [{ name: 'OBJECTID' }, { name: 'WARD_NAME' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ fields: [{ name: 'OBJECTID' }, { name: 'PRCL_KEY' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    const summary = await verifyManifestSchemas(miniManifest, {
      fetchImpl: mockFetch,
      hosts: ['https://citymaps.capetown.gov.za', 'https://esapqa.capetown.gov.za'],
      timeoutMs: 5000,
    });

    assert.equal(summary.ok, true);
    assert.equal(summary.passed, 2);
    assert.equal(summary.failed, 0);
    assert.equal(summary.results[0].usedFallback, true);
    assert.equal(seenUrls.length, 3);
    assert.equal(new URL(seenUrls[0]).hostname, 'citymaps.capetown.gov.za');
    assert.equal(new URL(seenUrls[0]).searchParams.get('f'), 'json');
    assert.equal(new URL(seenUrls[1]).hostname, 'esapqa.capetown.gov.za');
    assert.equal(new URL(seenUrls[1]).searchParams.get('f'), 'json');

    const report = formatSchemaDriftReport(summary);
    assert.match(report, /\[PASS\] cct-suburb-wards \[fallback-host\]/);
    assert.match(report, /\[PASS\] wcg-provincial-cadastre/);
  });

  it('reports bounded timeout failures cleanly without hanging', async () => {
    const miniManifest = [
      {
        id: 'wcg-provincial-cadastre',
        provider: 'wcg-gis',
        url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2',
        expectedFields: ['OBJECTID'],
      },
    ];

    const hangingFetch = async (_url, init) =>
      await new Promise((_resolve, reject) => {
        const keepAlive = setTimeout(() => {
          reject(new Error('Expected AbortSignal.timeout to fire before keepAlive'));
        }, 2000);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(keepAlive);
          reject(init.signal.reason ?? new DOMException('Timed out', 'TimeoutError'));
        });
      });

    const summary = await verifyManifestSchemas(miniManifest, {
      fetchImpl: hangingFetch,
      timeoutMs: 25,
    });

    assert.equal(summary.ok, false);
    assert.equal(summary.failed, 1);
    assert.equal(summary.results[0].status, 'network_error');
  });

  it('manifest covers wired CoCT ODP and WCG GIS layers without unverified HEL-42 layers', () => {
    assert.ok(WIRED_GIS_SCHEMA_MANIFEST.length >= 15);
    assert.ok(WIRED_GIS_SCHEMA_MANIFEST.some((l) => l.provider === 'coct-arcgis-online'));
    assert.ok(WIRED_GIS_SCHEMA_MANIFEST.some((l) => l.provider === 'coct-odp'));
    assert.ok(WIRED_GIS_SCHEMA_MANIFEST.some((l) => l.provider === 'wcg-gis'));

    for (const item of WIRED_GIS_SCHEMA_MANIFEST) {
      assert.ok(item.expectedFields.length > 0, `${item.id} must declare expectedFields`);
      assert.ok(!item.expectedFields.includes('*'), `${item.id} must not use wildcard *`);
      const urls = buildCandidateMetadataUrls(item, [
        'https://citymaps.capetown.gov.za',
        'https://esapqa.capetown.gov.za',
      ]);
      assert.ok(urls.every((u) => u.endsWith('?f=json')));
    }
  });
});
