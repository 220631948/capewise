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

export function formatDriftIssueMarkdown(report, context = {}) {
  const lines = [];
  const runUrl = context.runUrl || '';
  const summary = report?.summary ?? {};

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
  if (summary.wcgMirrorLayersTotal !== undefined) {
    lines.push(`- WCG mirror layers passed: **${summary.wcgMirrorLayersPassed ?? 0}/${summary.wcgMirrorLayersTotal ?? 0}** (geometry mismatches: **${summary.wcgMirrorGeometryMismatchesTotal ?? 0}**)`);
  }
  lines.push(`- WCG health probe: **${summary.wcgHealthPassed ? 'PASS' : 'FAIL'}**`);
  lines.push(`- Snapshot diffs: **${summary.snapshotDiffCount ?? 0}**`);

  const snapshotDiffs = Array.isArray(report?.snapshotDiffs) ? report.snapshotDiffs : [];
  if (snapshotDiffs.length > 0) {
    lines.push('');
    lines.push('### Snapshot Diffs (Fields, Layer IDs, Geometries)');
    for (const diff of snapshotDiffs) {
      lines.push(`- **\`${diff.section}.${diff.id}\`** (\`${diff.kind}\`): ${diff.details}`);
      if (Array.isArray(diff.added) && diff.added.length > 0) {
        lines.push(`  - Added: \`${diff.added.join('`, `')}\``);
      }
      if (Array.isArray(diff.removed) && diff.removed.length > 0) {
        lines.push(`  - Removed: \`${diff.removed.join('`, `')}\``);
      }
    }
  }

  const failingDatasets = (report?.datasets ?? []).filter((d) => !d.passed);
  if (failingDatasets.length > 0) {
    lines.push('');
    lines.push('### Failing Curated Datasets');
    for (const ds of failingDatasets) {
      lines.push(`- **\`${ds.id}\`** (\`${ds.url}\`): ${(ds.errors ?? []).join('; ')}`);
    }
  }

  const failingWcg = (report?.wcgMapServers ?? []).filter((s) => !s.passed);
  if (failingWcg.length > 0) {
    lines.push('');
    lines.push('### Failing WCG MapServer Sources');
    for (const src of failingWcg) {
      lines.push(`- **\`${src.sourceId}\`** (\`${src.serviceUrl}\`): ${(src.errors ?? []).join('; ')}`);
    }
  }

  const failingOdp = (report?.coctOdpLayers ?? []).filter((o) => !o.passed);
  if (failingOdp.length > 0) {
    lines.push('');
    lines.push('### Failing `COCT_ODP_LAYERS` / `mapLayerRegistry` Checks');
    for (const odp of failingOdp) {
      lines.push(`- **\`${odp.key}\`** (\`${odp.url}\`): ${(odp.errors ?? []).join('; ')}`);
    }
  }

  const failingMirrors = (report?.wcgMirrorLayers ?? []).filter((m) => !m.passed);
  if (failingMirrors.length > 0) {
    lines.push('');
    lines.push('### Failing WCG Mirror Layer Checks');
    for (const mirror of failingMirrors) {
      lines.push(`- **\`${mirror.key}\`** (\`${mirror.mirrorUrl}\`): ${(mirror.errors ?? []).join('; ')}`);
    }
  }

  lines.push('');
  lines.push('### Remediation');
  lines.push('1. Inspect the exact field, layer-ID, and geometry changes above (and the uploaded `gis-drift-report.json` artifact).');
  lines.push('2. Update affected registries/consumers (`openDataCatalogService.ts`, `gisEndpoints.ts`, `WcgpSources.ts`, `mapLayerRegistry.ts`, `useVectorLayer.ts`).');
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
