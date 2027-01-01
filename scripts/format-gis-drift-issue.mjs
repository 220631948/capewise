#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/format-gis-drift-issue.mjs
 * PURPOSE:
 *   Formats a JSON drift report emitted by `scripts/verify-open-data-catalog.ts`
 *   into a concise, human-actionable Markdown GitHub issue body listing exact
 *   field, layer-ID, and geometry diffs against `src/registry/gisContractSnapshot.json`.
 *
 * USAGE:
 *   node scripts/format-gis-drift-issue.mjs <report.json>
 * ============================================================
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GIS_DRIFT_CATEGORIES, evaluateDriftCategories } from './gis-drift-categories.mjs';

function formatErrors(errors, fallback = 'check failed') {
  if (Array.isArray(errors) && errors.length > 0) {
    return errors.join('; ');
  }
  return fallback;
}

function renderCategoryDetails(categoryId, report) {
  const details = [];
  switch (categoryId) {
    case 'snapshotDiffs': {
      const snapshotDiffs = Array.isArray(report?.snapshotDiffs) ? report.snapshotDiffs : [];
      for (const diff of snapshotDiffs) {
        details.push(`- **\`${diff.section}.${diff.id}\`** (\`${diff.kind}\`): ${diff.details}`);
        if (Array.isArray(diff.added) && diff.added.length > 0) {
          details.push(`  - Added: \`${diff.added.join('`, `')}\``);
        }
        if (Array.isArray(diff.removed) && diff.removed.length > 0) {
          details.push(`  - Removed: \`${diff.removed.join('`, `')}\``);
        }
      }
      break;
    }
    case 'datasets': {
      const failingDatasets = (report?.datasets ?? []).filter((d) => !d.passed);
      for (const ds of failingDatasets) {
        details.push(`- **\`${ds.id}\`** (\`${ds.url}\`): ${formatErrors(ds.errors)}`);
      }
      break;
    }
    case 'wcgHealth': {
      const health = report?.wcgHealth;
      if (health && !health.passed) {
        const urlLabel = health.url ? ` (\`${health.url}\`)` : '';
        details.push(
          `- **\`wcgHealth\`**${urlLabel}: ${formatErrors(
            health.errors,
            `HTTP ${health.httpStatus ?? 'ERR'}`,
          )}`,
        );
      } else if (!health && report?.summary?.wcgHealthPassed === false) {
        details.push('- **`wcgHealth`**: WCG health probe reported failure (no error payload attached).');
      }
      break;
    }
    case 'wcgMapServers': {
      const failingWcg = (report?.wcgMapServers ?? []).filter((s) => !s.passed);
      for (const src of failingWcg) {
        details.push(`- **\`${src.sourceId}\`** (\`${src.serviceUrl}\`): ${formatErrors(src.errors)}`);
      }
      break;
    }
    case 'coctOdpLayers': {
      const seen = new Set();
      const failingOdp = (report?.coctOdpLayers ?? []).filter((o) => !o.passed);
      for (const odp of failingOdp) {
        const key = `${odp.key}::${odp.url}`;
        seen.add(key);
        details.push(`- **\`${odp.key}\`** (\`${odp.url}\`): ${formatErrors(odp.errors)}`);
      }
      const failingGeom = (report?.odpRegistryGeometries ?? []).filter((o) => !o.passed);
      for (const geom of failingGeom) {
        const key = `${geom.endpointKey}::${geom.url}`;
        if (seen.has(key)) continue;
        seen.add(key);
        details.push(`- **\`${geom.endpointKey}\`** (\`${geom.url}\`): ${formatErrors(geom.errors)}`);
      }
      break;
    }
    case 'hubItems': {
      const failingHub = (report?.hubItems ?? []).filter((h) => !h.passed);
      for (const item of failingHub) {
        const target = item.resolvedServiceUrl ?? item.url ?? item.itemId ?? 'n/a';
        details.push(`- **\`${item.key}\`** (\`${target}\`): ${formatErrors(item.errors)}`);
      }
      break;
    }
    case 'coctCatalogDiscovery': {
      const discovery = report?.coctCatalogDiscovery;
      if (discovery) {
        if (Array.isArray(discovery.errors) && discovery.errors.length > 0) {
          details.push(
            `- **\`catalog\`** (\`${discovery.catalogUrl ?? 'n/a'}\`): ${formatErrors(discovery.errors)}`,
          );
        }
        const failingDatasets = (discovery.datasets ?? []).filter((d) => !d.passed);
        for (const ds of failingDatasets) {
          const target = ds.resolvedServiceUrl ?? ds.expectedServiceUrl ?? 'n/a';
          details.push(`- **\`${ds.key}\`** (\`${target}\`): ${formatErrors(ds.errors)}`);
        }
        if (details.length === 0 && !discovery.passed) {
          details.push(
            `- **\`catalog\`** (\`${discovery.catalogUrl ?? 'n/a'}\`): CoCT AGOL catalog discovery failed (HTTP ${discovery.httpStatus ?? 'ERR'}).`,
          );
        }
      } else if (report?.summary?.coctCatalogDiscoveryPassed === false) {
        details.push('- **`catalog`**: CoCT AGOL catalog discovery reported failure (no error payload attached).');
      }
      break;
    }
    case 'connectorProjections': {
      const failingProj = (report?.connectorProjections ?? []).filter((p) => !p.passed);
      for (const proj of failingProj) {
        details.push(
          `- **\`${proj.constantName}\`** (\`${proj.endpoint}\`): ${formatErrors(proj.errors)}`,
        );
      }
      break;
    }
    case 'storyChapters': {
      const failingChapters = (report?.storyChapters ?? []).filter((c) => !c.passed);
      for (const ch of failingChapters) {
        details.push(
          `- **\`${ch.chapterId}\`** (\`${ch.datasetId}\`): ${formatErrors(ch.errors)}`,
        );
      }
      break;
    }
    case 'failoverMirrors': {
      const failingMirrors = (report?.failoverMirrors ?? []).filter((m) => !m.passed);
      for (const mirror of failingMirrors) {
        details.push(
          `- **\`${mirror.id}\`** (\`${mirror.mirrorUrl}\`): ${formatErrors(mirror.errors)}`,
        );
      }
      break;
    }
    default:
      break;
  }
  return details;
}

export function formatDriftIssueMarkdown(report, context = {}) {
  const lines = [];
  const runUrl = context.runUrl || '';
  const summary = report?.summary ?? {};
  const evaluation = evaluateDriftCategories(report);

  const hubItemsTotal = summary.hubItemsTotal ?? evaluation.results.hubItems.totalCount;
  const hubItemsPassed = summary.hubItemsPassed ?? evaluation.results.hubItems.passedCount;
  const coctCatalogDatasetsTotal =
    summary.coctCatalogDatasetsTotal ?? evaluation.results.coctCatalogDiscovery.totalCount;
  const coctCatalogDatasetsPassed =
    summary.coctCatalogDatasetsPassed ?? evaluation.results.coctCatalogDiscovery.passedCount;
  const coctCatalogDiscoveryPassed =
    summary.coctCatalogDiscoveryPassed ?? evaluation.results.coctCatalogDiscovery.passed;
  const connectorProjectionsTotal =
    summary.connectorProjectionsTotal ?? evaluation.results.connectorProjections.totalCount;
  const connectorProjectionsPassed =
    summary.connectorProjectionsPassed ?? evaluation.results.connectorProjections.passedCount;
  const storyChaptersTotal =
    summary.storyChaptersTotal ?? evaluation.results.storyChapters.totalCount;
  const storyChaptersPassed =
    summary.storyChaptersPassed ?? evaluation.results.storyChapters.passedCount;
  const failoverMirrorsTotal =
    summary.failoverMirrorsTotal ?? evaluation.results.failoverMirrors.totalCount;
  const failoverMirrorsPassed =
    summary.failoverMirrorsPassed ?? evaluation.results.failoverMirrors.passedCount;
  const wcgHealthPassed = summary.wcgHealthPassed ?? evaluation.results.wcgHealth.passed;

  lines.push('<!-- gis-schema-drift-issue -->');
  lines.push('## Upstream GIS Schema Drift Detected');
  lines.push('');
  lines.push(
    `Automated verification at \`${report?.timestamp ?? 'unknown'}\` detected drift between live CoCT / WCG GIS endpoints, CapeWise code registries, and \`src/registry/gisContractSnapshot.json\`.`,
  );
  if (runUrl) {
    lines.push(`- Workflow run: ${runUrl}`);
  }
  lines.push('');
  lines.push('### Summary');
  lines.push(`- Curated datasets passed: **${summary.datasetsPassed ?? 0}/${summary.datasetsTotal ?? 0}** (missing \`keyFields\`: **${summary.missingKeyFieldsTotal ?? 0}**)`);
  lines.push(`- WCG MapServer sources passed: **${summary.wcgMapServersPassed ?? 0}/${summary.wcgMapServersTotal ?? 0}**`);
  lines.push(`- \`COCT_ODP_LAYERS\` passed: **${summary.coctOdpLayersPassed ?? 0}/${summary.coctOdpLayersTotal ?? 0}** (geometry mismatches: **${summary.geometryMismatchesTotal ?? 0}**)`);
  lines.push(`- WCG health probe: **${wcgHealthPassed ? 'PASS' : 'FAIL'}**`);
  lines.push(`- CoCT AGOL catalog discovery: **${coctCatalogDiscoveryPassed ? 'PASS' : 'FAIL'}** (**${coctCatalogDatasetsPassed}/${coctCatalogDatasetsTotal}** datasets)`);
  lines.push(`- CoCT Hub items passed: **${hubItemsPassed}/${hubItemsTotal}**`);
  lines.push(`- Connector field projections passed: **${connectorProjectionsPassed}/${connectorProjectionsTotal}**`);
  lines.push(`- Landing story chapters passed: **${storyChaptersPassed}/${storyChaptersTotal}**`);
  lines.push(`- Failover mirrors passed: **${failoverMirrorsPassed}/${failoverMirrorsTotal}**`);
  lines.push(`- Snapshot diffs: **${summary.snapshotDiffCount ?? (report?.snapshotDiffs?.length ?? 0)}**`);

  const sectionOrder = [
    'snapshotDiffs',
    'datasets',
    'wcgHealth',
    'wcgMapServers',
    'coctOdpLayers',
    'coctCatalogDiscovery',
    'hubItems',
    'connectorProjections',
    'storyChapters',
    'failoverMirrors',
  ];
  const categoryById = new Map(GIS_DRIFT_CATEGORIES.map((c) => [c.id, c]));
  const orderedIds = [
    ...sectionOrder.filter((id) => categoryById.has(id)),
    ...GIS_DRIFT_CATEGORIES.map((c) => c.id).filter((id) => !sectionOrder.includes(id)),
  ];

  for (const categoryId of orderedIds) {
    const category = categoryById.get(categoryId);
    const status = evaluation.results[categoryId];
    const details = renderCategoryDetails(categoryId, report);
    if (!status?.passed || details.length > 0) {
      lines.push('');
      lines.push(`### ${category.heading}`);
      if (details.length > 0) {
        lines.push(...details);
      } else {
        lines.push(`- **\`${categoryId}\`**: Check failed (no per-item error details recorded).`);
      }
    }
  }

  lines.push('');
  lines.push('### Remediation');
  lines.push('1. Inspect the exact field, layer-ID, geometry, Hub target, projection, and failover mirror changes above (and the uploaded `gis-drift-report.json` artifact).');
  lines.push('2. Update affected registries/consumers (`openDataCatalogService.ts`, `gisEndpoints.ts`, `WcgpSources.ts`, `mapLayerRegistry.ts`, `cctOpenDataClient.ts`, `useVectorLayer.ts`).');
  lines.push('3. Run `npm run verify:gis-catalog:update` locally, review `git diff src/registry/gisContractSnapshot.json`, and open a PR after confirming `npm run gates` passes.');
  lines.push('');
  lines.push('_This issue is maintained automatically by `.github/workflows/gis-schema-drift.yml`. Snapshots are never auto-committed in CI._');

  return `${lines.join('\n')}\n`;
}

const isMain =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('format-gis-drift-issue.mjs');

if (isMain) {
  const inputArg = process.argv[2];
  if (!inputArg) {
    console.error('Usage: node scripts/format-gis-drift-issue.mjs <report.json>');
    process.exit(2);
  }
  const report = JSON.parse(readFileSync(resolve(process.cwd(), inputArg), 'utf8'));
  const runUrl = process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : '';
  process.stdout.write(formatDriftIssueMarkdown(report, { runUrl }));
}
