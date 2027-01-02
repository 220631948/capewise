/**
 * ============================================================
 * FILE: scripts/format-gis-drift-issue.test.mjs
 * PURPOSE:
 *   Offline unit tests for `scripts/format-gis-drift-issue.mjs` and the shared
 *   `scripts/gis-drift-categories.mjs` contract. Verifies that every single
 *   verifier category that can cause `allPassed` to be false renders both its
 *   summary line and a non-empty failure detail section in the Markdown issue.
 *
 * RESPONSIBILITIES:
 *   - Assert exhaustive coverage across all 10 categories in GIS_DRIFT_CATEGORIES
 *   - Verify each failing category renders its heading, failing target, and error
 *   - Verify clean rendering when all categories pass (no spurious failure sections)
 *
 * ARCHITECTURE ROLE:
 *   Offline CI-safe unit test automatically discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./gis-drift-categories.mjs
 *   - ./format-gis-drift-issue.mjs
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created exhaustive category formatter test suite.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GIS_DRIFT_CATEGORIES, evaluateDriftCategories } from './gis-drift-categories.mjs';
import { formatDriftIssueMarkdown } from './format-gis-drift-issue.mjs';

function makePassingReport() {
  return {
    timestamp: '2027-01-01T07:00:00.000Z',
    summary: {
      datasetsTotal: 1,
      datasetsPassed: 1,
      missingKeyFieldsTotal: 0,
      wcgHealthPassed: true,
      wcgMapServersTotal: 1,
      wcgMapServersPassed: 1,
      coctOdpLayersTotal: 1,
      coctOdpLayersPassed: 1,
      geometryMismatchesTotal: 0,
      hubItemsTotal: 1,
      hubItemsPassed: 1,
      coctCatalogDiscoveryPassed: true,
      coctCatalogDatasetsTotal: 1,
      coctCatalogDatasetsPassed: 1,
      storyChaptersTotal: 1,
      storyChaptersPassed: 1,
      connectorProjectionsTotal: 1,
      connectorProjectionsPassed: 1,
      failoverMirrorsTotal: 1,
      failoverMirrorsPassed: 1,
      snapshotDiffCount: 0,
      codeChecksPassed: true,
      allPassed: true,
    },
    wcgHealth: {
      url: 'https://gis.westerncape.gov.za/server2/rest/services?f=json',
      httpStatus: 200,
      foldersCount: 2,
      servicesCount: 10,
      passed: true,
      errors: [],
    },
    wcgMapServers: [
      {
        sourceId: 'wcgp-admin-boundaries',
        serviceUrl: 'https://gis.westerncape.gov.za/server2/rest/services/Admin/MapServer',
        passed: true,
        errors: [],
      },
    ],
    coctOdpLayers: [
      {
        key: 'libraries',
        url: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer/15',
        passed: true,
        errors: [],
      },
    ],
    odpRegistryGeometries: [
      {
        endpointKey: 'libraries',
        url: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer/15',
        passed: true,
        errors: [],
      },
    ],
    hubItems: [
      {
        key: 'serviceRequests',
        itemId: '90711027d33940b5a06e96ad8a8f7ede',
        url: 'https://www.arcgis.com/sharing/rest/content/items/90711027d33940b5a06e96ad8a8f7ede?f=json',
        resolvedServiceUrl:
          'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests_2023_until_20_May_2026/FeatureServer',
        passed: true,
        errors: [],
      },
    ],
    coctCatalogDiscovery: {
      catalogUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services?f=json',
      httpStatus: 200,
      servicesCount: 54,
      datasetsTotal: 1,
      datasetsPassed: 1,
      datasets: [
        {
          key: 'serviceRequests',
          expectedServiceUrl:
            'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests_2023_until_20_May_2026/FeatureServer',
          resolvedServiceUrl:
            'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests_2023_until_20_May_2026/FeatureServer',
          passed: true,
          errors: [],
        },
      ],
      passed: true,
      errors: [],
    },
    datasets: [
      {
        id: 'cct-land-parcels',
        url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
        passed: true,
        errors: [],
      },
    ],
    storyChapters: [
      {
        chapterId: 'ch-1',
        datasetId: 'cct-land-parcels',
        passed: true,
        errors: [],
      },
    ],
    connectorProjections: [
      {
        id: 'bdm_submitted_cases',
        constantName: 'DEVELOPMENT_PIPELINE_BDM_OUT_FIELDS',
        endpoint:
          'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_11/FeatureServer/1',
        passed: true,
        errors: [],
      },
    ],
    failoverMirrors: [
      {
        id: 'coct_agsext_failover',
        kind: 'coct_agsext_failover',
        mirrorUrl: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based',
        passed: true,
        errors: [],
      },
    ],
    snapshotDiffs: [],
  };
}

describe('format-gis-drift-issue exhaustive category coverage', () => {
  const failureFixtures = {
    datasets: {
      mutate(r) {
        r.summary.datasetsPassed = 0;
        r.datasets[0].passed = false;
        r.datasets[0].errors = ['Missing keyFields: STR_NAME'];
      },
      expectedNeedle: 'Missing keyFields: STR_NAME',
    },
    wcgHealth: {
      mutate(r) {
        r.summary.wcgHealthPassed = false;
        r.wcgHealth.passed = false;
        r.wcgHealth.errors = ['WCG health endpoint returned HTTP 503'];
      },
      expectedNeedle: 'WCG health endpoint returned HTTP 503',
    },
    wcgMapServers: {
      mutate(r) {
        r.summary.wcgMapServersPassed = 0;
        r.wcgMapServers[0].passed = false;
        r.wcgMapServers[0].errors = ['Missing MapServer layer IDs: 18'];
      },
      expectedNeedle: 'Missing MapServer layer IDs: 18',
    },
    coctOdpLayers: {
      mutate(r) {
        r.summary.coctOdpLayersPassed = 0;
        r.coctOdpLayers[0].passed = false;
        r.coctOdpLayers[0].errors = ['Geometry mismatch on libraries'];
      },
      expectedNeedle: 'Geometry mismatch on libraries',
    },
    hubItems: {
      mutate(r) {
        r.summary.hubItemsPassed = 0;
        r.hubItems[0].passed = false;
        r.hubItems[0].resolvedServiceUrl =
          'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/schema_jan2023_iso/FeatureServer';
        r.hubItems[0].errors = ['Hub item resolved to schema_jan2023_iso/FeatureServer'];
      },
      expectedNeedle: 'Hub item resolved to schema_jan2023_iso/FeatureServer',
    },
    coctCatalogDiscovery: {
      mutate(r) {
        r.summary.coctCatalogDiscoveryPassed = false;
        r.summary.coctCatalogDatasetsPassed = 0;
        r.coctCatalogDiscovery.passed = false;
        r.coctCatalogDiscovery.datasets[0].passed = false;
        r.coctCatalogDiscovery.datasets[0].errors = ['Matcher "serviceRequests" resolved zero services'];
      },
      expectedNeedle: 'Matcher "serviceRequests" resolved zero services',
    },
    connectorProjections: {
      mutate(r) {
        r.summary.connectorProjectionsPassed = 0;
        r.connectorProjections[0].passed = false;
        r.connectorProjections[0].errors = ['DEVELOPMENT_PIPELINE_BDM_OUT_FIELDS missing SL_PSRM_CASE_KEY'];
      },
      expectedNeedle: 'DEVELOPMENT_PIPELINE_BDM_OUT_FIELDS missing SL_PSRM_CASE_KEY',
    },
    storyChapters: {
      mutate(r) {
        r.summary.storyChaptersPassed = 0;
        r.storyChapters[0].passed = false;
        r.storyChapters[0].errors = ['Linked dataset "cct-land-parcels" failed live probe'];
      },
      expectedNeedle: 'Linked dataset "cct-land-parcels" failed live probe',
    },
    failoverMirrors: {
      mutate(r) {
        r.summary.failoverMirrorsPassed = 0;
        r.failoverMirrors[0].passed = false;
        r.failoverMirrors[0].errors = ['CoCT failover mirror returned HTTP 502'];
      },
      expectedNeedle: 'CoCT failover mirror returned HTTP 502',
    },
    snapshotDiffs: {
      mutate(r) {
        r.summary.snapshotDiffCount = 1;
        r.snapshotDiffs.push({
          section: 'coctOdpLayers',
          id: 'bdmSubmittedCases',
          kind: 'fields_changed',
          details: 'Fields drifted',
          added: ['NEW_COL'],
          removed: ['OLD_COL'],
        });
      },
      expectedNeedle: 'coctOdpLayers.bdmSubmittedCases',
    },
  };

  it('covers every category in GIS_DRIFT_CATEGORIES without omissions', () => {
    const categoryIds = GIS_DRIFT_CATEGORIES.map((c) => c.id).sort();
    const fixtureIds = Object.keys(failureFixtures).sort();
    assert.deepEqual(
      fixtureIds,
      categoryIds,
      'Every GIS_DRIFT_CATEGORIES entry must have a corresponding formatter test fixture',
    );
    assert.equal(categoryIds.length, 10);
  });

  for (const category of GIS_DRIFT_CATEGORIES) {
    it(`renders non-empty failure section when only "${category.id}" fails allPassed`, () => {
      const report = makePassingReport();
      const fixture = failureFixtures[category.id];
      assert.ok(fixture, `Missing fixture for category "${category.id}"`);
      fixture.mutate(report);

      const evaluation = evaluateDriftCategories(report);
      assert.equal(evaluation.allPassed, false, `Expected allPassed=false when ${category.id} fails`);
      assert.deepEqual(evaluation.failingCategories, [category.id]);

      const md = formatDriftIssueMarkdown(report);
      assert.ok(
        md.includes(`### ${category.heading}`),
        `Expected Markdown to include heading "### ${category.heading}" for failing category "${category.id}"`,
      );
      assert.ok(
        md.includes(fixture.expectedNeedle),
        `Expected Markdown to include "${fixture.expectedNeedle}" for failing category "${category.id}"`,
      );
    });
  }

  it('omits failure detail sections when all categories pass', () => {
    const report = makePassingReport();
    assert.equal(evaluateDriftCategories(report).allPassed, true);
    const md = formatDriftIssueMarkdown(report);

    assert.ok(md.includes('### Summary'));
    assert.ok(md.includes('CoCT AGOL catalog discovery: **PASS**'));
    assert.ok(md.includes('CoCT Hub items passed: **1/1**'));
    assert.ok(md.includes('Connector field projections passed: **1/1**'));
    assert.ok(md.includes('Landing story chapters passed: **1/1**'));
    assert.ok(md.includes('Failover mirrors passed: **1/1**'));

    for (const category of GIS_DRIFT_CATEGORIES) {
      assert.equal(
        md.includes(`### ${category.heading}`),
        false,
        `Did not expect failure section "### ${category.heading}" when all categories pass`,
      );
    }
  });
});
