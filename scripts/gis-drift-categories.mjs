/**
 * ============================================================
 * FILE: scripts/gis-drift-categories.mjs
 * PURPOSE:
 *   Shared single-source-of-truth category contract between
 *   `scripts/verify-open-data-catalog.ts` (which computes `codeChecksPassed`
 *   and `allPassed`) and `scripts/format-gis-drift-issue.mjs` (which renders
 *   Markdown summary lines and failure detail sections for every category).
 *
 * RESPONSIBILITIES:
 *   - Enumerate every verifier category that can cause `allPassed` to be false
 *   - Provide deterministic pass/fail evaluation for each category
 *   - Guarantee zero drift between verifier exit criteria and issue reporting
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency Node ESM contract imported by both the TypeScript verifier
 *   CLI and the plain-Node GitHub Actions issue formatter.
 *
 * KEY ELEMENTS:
 *   - GIS_DRIFT_CATEGORIES
 *   - evaluateDriftCategories()
 *
 * DEPENDENCIES:
 *   - None (pure ESM, Node built-in safe)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created shared category contract covering all 10 GIS drift
 *     categories (9 existing + failoverMirrors).
 * ============================================================
 */

export const GIS_DRIFT_CATEGORIES = Object.freeze([
  Object.freeze({
    id: 'datasets',
    heading: 'Failing Curated Datasets',
    isCodeCheck: true,
    evaluate(report) {
      const items = Array.isArray(report?.datasets) ? report.datasets : [];
      const failing = items.filter((d) => !d.passed);
      return {
        passed: failing.length === 0,
        passedCount: items.length - failing.length,
        totalCount: items.length,
      };
    },
  }),
  Object.freeze({
    id: 'wcgHealth',
    heading: 'WCG Health Probe Failure',
    isCodeCheck: true,
    evaluate(report) {
      const health = report?.wcgHealth;
      const passed = health ? Boolean(health.passed) : Boolean(report?.summary?.wcgHealthPassed ?? true);
      return {
        passed,
        passedCount: passed ? 1 : 0,
        totalCount: 1,
      };
    },
  }),
  Object.freeze({
    id: 'wcgMapServers',
    heading: 'Failing WCG MapServer Sources',
    isCodeCheck: true,
    evaluate(report) {
      const items = Array.isArray(report?.wcgMapServers) ? report.wcgMapServers : [];
      const failing = items.filter((s) => !s.passed);
      return {
        passed: failing.length === 0,
        passedCount: items.length - failing.length,
        totalCount: items.length,
      };
    },
  }),
  Object.freeze({
    id: 'coctOdpLayers',
    heading: 'Failing `COCT_ODP_LAYERS` / `mapLayerRegistry` Checks',
    isCodeCheck: true,
    evaluate(report) {
      const odpItems = Array.isArray(report?.coctOdpLayers) ? report.coctOdpLayers : [];
      const geomItems = Array.isArray(report?.odpRegistryGeometries) ? report.odpRegistryGeometries : [];
      const odpFailing = odpItems.filter((o) => !o.passed);
      const geomFailing = geomItems.filter((o) => !o.passed);
      return {
        passed: odpFailing.length === 0 && geomFailing.length === 0,
        passedCount: odpItems.length - odpFailing.length,
        totalCount: odpItems.length,
      };
    },
  }),
  Object.freeze({
    id: 'hubItems',
    heading: 'Failing CoCT Hub Item Checks',
    isCodeCheck: true,
    evaluate(report) {
      const items = Array.isArray(report?.hubItems) ? report.hubItems : [];
      const failing = items.filter((h) => !h.passed);
      return {
        passed: failing.length === 0,
        passedCount: items.length - failing.length,
        totalCount: items.length,
      };
    },
  }),
  Object.freeze({
    id: 'coctCatalogDiscovery',
    heading: 'Failing CoCT AGOL Catalog Discovery',
    isCodeCheck: true,
    evaluate(report) {
      const discovery = report?.coctCatalogDiscovery;
      if (!discovery) {
        const passed = Boolean(report?.summary?.coctCatalogDiscoveryPassed ?? true);
        return { passed, passedCount: passed ? 1 : 0, totalCount: 1 };
      }
      const datasets = Array.isArray(discovery.datasets) ? discovery.datasets : [];
      const failingDatasets = datasets.filter((d) => !d.passed);
      const topErrors = Array.isArray(discovery.errors) ? discovery.errors : [];
      const passed = Boolean(discovery.passed) && topErrors.length === 0 && failingDatasets.length === 0;
      return {
        passed,
        passedCount: datasets.length - failingDatasets.length,
        totalCount: datasets.length,
      };
    },
  }),
  Object.freeze({
    id: 'connectorProjections',
    heading: 'Failing Connector Field Projections',
    isCodeCheck: true,
    evaluate(report) {
      const items = Array.isArray(report?.connectorProjections) ? report.connectorProjections : [];
      const failing = items.filter((p) => !p.passed);
      return {
        passed: failing.length === 0,
        passedCount: items.length - failing.length,
        totalCount: items.length,
      };
    },
  }),
  Object.freeze({
    id: 'storyChapters',
    heading: 'Failing Landing Story Chapters',
    isCodeCheck: true,
    evaluate(report) {
      const items = Array.isArray(report?.storyChapters) ? report.storyChapters : [];
      const failing = items.filter((c) => !c.passed);
      return {
        passed: failing.length === 0,
        passedCount: items.length - failing.length,
        totalCount: items.length,
      };
    },
  }),
  Object.freeze({
    id: 'failoverMirrors',
    heading: 'Failing Failover Mirror Probes',
    isCodeCheck: true,
    evaluate(report) {
      const items = Array.isArray(report?.failoverMirrors) ? report.failoverMirrors : [];
      const failing = items.filter((m) => !m.passed);
      return {
        passed: failing.length === 0,
        passedCount: items.length - failing.length,
        totalCount: items.length,
      };
    },
  }),
  Object.freeze({
    id: 'snapshotDiffs',
    heading: 'Snapshot Diffs (Fields, Layer IDs, Geometries)',
    isCodeCheck: false,
    evaluate(report) {
      const diffs = Array.isArray(report?.snapshotDiffs) ? report.snapshotDiffs : [];
      return {
        passed: diffs.length === 0,
        passedCount: diffs.length === 0 ? 1 : 0,
        totalCount: 1,
      };
    },
  }),
]);

export function evaluateDriftCategories(report) {
  const results = {};
  let codeChecksPassed = true;
  let allPassed = true;
  const failingCategories = [];

  for (const category of GIS_DRIFT_CATEGORIES) {
    const status = category.evaluate(report);
    results[category.id] = status;
    if (!status.passed) {
      allPassed = false;
      failingCategories.push(category.id);
      if (category.isCodeCheck) {
        codeChecksPassed = false;
      }
    }
  }

  return {
    results,
    codeChecksPassed,
    allPassed,
    failingCategories,
  };
}
