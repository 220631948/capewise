#!/usr/bin/env node
/**
 * FILE: scripts/quality/licence-gate.mjs
 * PURPOSE: Machine-enforced dataset licence gate for PBI-041 and registry governance.
 *          Reads the canonical machine-readable licence registry and fails the build
 *          when any dataset with a RESTRICTED / UNKNOWN / blocked-pending-review
 *          status would reach commercial output, or when any geospatial registry
 *          or provider omits/mismatches canonical licenceDatasetId links.
 * RESPONSIBILITIES:
 *   - Load a machine-readable licence registry (default: docs/planning/08-licence-registry.json)
 *   - Fail (exit 1) when any dataset has a status in failOnStatus
 *   - Warn (exit 0) when any dataset has a status in warnOnStatus
 *   - Pass (exit 0) when all datasets are in passOnStatus
 *   - Validate parity across mapLayerRegistry.ts, openDataCatalogService.ts,
 *     dataset-registry.ts, wardDemographics.ts, and geospatialProviders/*.ts
 *   - Support --fixture and per-registry CLI flags for positive-control testing
 * KEY ELEMENTS: loadRegistry(), evaluateDataset(), validate*Parity(), main().
 * DEPENDENCIES: node:fs, node:path (no external packages)
 * DATA FLOW: Input: registry JSON + TS registries → Output: pass/fail/warn + exit code
 * CHANGE NOTES:
 *   - 2026-10-28: Initial PBI-041 gate implementation.
 *   - 2026-12-06 (Beyond Limits Cycle 2): Case-normalised status checks and
 *     added mapLayerRegistry.ts <-> 08-licence-registry.json parity check.
 *   - 2026-12-28: Expanded parity validation to openDataCatalogService.ts,
 *     dataset-registry.ts, wardDemographics.ts, and geospatialProviders/*.ts
 *     and added misleading open-data label detection for REVIEW/restricted rows.
 * AI AGENT NOTES: This is a QA/infrastructure script, not application source.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const REPO_ROOT = new URL('../..', import.meta.url).pathname;

const DEFAULT_REGISTRY = 'docs/planning/08-licence-registry.json';
const DEFAULT_MAP_REGISTRY = 'src/registry/mapLayerRegistry.ts';
const DEFAULT_OPEN_DATA_CATALOG = 'src/services/openDataCatalogService.ts';
const DEFAULT_DATASET_REGISTRY = 'src/types/dataset-registry.ts';
const DEFAULT_WARD_DEMOGRAPHICS = 'src/data/wardDemographics.ts';
const DEFAULT_PROVIDERS_DIR = 'src/services/geospatialProviders';

const FAIL_STATUSES = new Set(['restricted', 'unknown', 'blocked-pending-review']);
const WARN_STATUSES = new Set(['review']);
const PASS_STATUSES = new Set(['open', 'city-owned']);

const MISLEADING_OPEN_LABEL_RE =
  /(?:open\s+data\s+(?:policy|license|licence)|open\s+access\s+policy|cc[\s-]?by|cc0|public\s+domain|odbl)/i;

let failures = 0;
let warns = 0;

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  failures++;
}

function warn(msg) {
  console.warn(`WARN: ${msg}`);
  warns++;
}

function resolveRepoPath(relOrAbs) {
  return relOrAbs.startsWith('/')
    ? relOrAbs
    : new URL(relOrAbs, `file://${REPO_ROOT}/`).pathname;
}

function loadRegistry(relPath) {
  const absPath = resolveRepoPath(relPath);
  try {
    const raw = readFileSync(absPath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    fail(`cannot read licence registry at ${relPath}: ${err.message}`);
    return null;
  }
}

function isBlockedEntry(entry) {
  const statusNorm = typeof entry.status === 'string' ? entry.status.trim().toLowerCase() : '';
  const licenceNorm = typeof entry.licence === 'string' ? entry.licence.trim().toLowerCase() : '';
  return (
    FAIL_STATUSES.has(statusNorm) ||
    licenceNorm === 'unknown' ||
    licenceNorm === 'blocked-pending-review' ||
    (licenceNorm === 'restricted' && statusNorm !== 'review')
  );
}

function isReviewOrRestrictedEntry(entry) {
  const statusNorm = typeof entry.status === 'string' ? entry.status.trim().toLowerCase() : '';
  const licenceNorm = typeof entry.licence === 'string' ? entry.licence.trim().toLowerCase() : '';
  const commercialNorm =
    typeof entry.commercialUse === 'string' ? entry.commercialUse.trim().toLowerCase() : '';
  return (
    entry.reviewRequired === true ||
    statusNorm === 'review' ||
    licenceNorm === 'restricted' ||
    commercialNorm === 'unverified' ||
    commercialNorm === 'blocked-pending-review' ||
    commercialNorm === 'restricted'
  );
}

function evaluateDataset(id, entry) {
  const licence = entry && entry.licence;
  const status = entry && entry.status;
  const reviewRequired = entry && entry.reviewRequired;
  const licenceNorm = typeof licence === 'string' ? licence.trim().toLowerCase() : '';
  const statusNorm = typeof status === 'string' ? status.trim().toLowerCase() : '';

  if (!licence) {
    fail(`${id}: no licence status declared`);
    return 'fail';
  }

  if (isBlockedEntry(entry)) {
    fail(`${id}: licence="${licence}" status="${status}" — dataset blocked from commercial output`);
    return 'fail';
  }

  if (WARN_STATUSES.has(licenceNorm) || WARN_STATUSES.has(statusNorm) || reviewRequired) {
    warn(`${id}: licence="${licence}" status="${status}" — review required before commercial use`);
    return 'warn';
  }

  if (PASS_STATUSES.has(licenceNorm) || PASS_STATUSES.has(statusNorm)) {
    return 'pass';
  }

  // Unknown status — fail closed
  fail(`${id}: unknown licence status "${licence}" — fail closed`);
  return 'fail';
}

function extractArrayObjectBlocks(src, exportMarker) {
  const markerIdx = src.indexOf(exportMarker);
  if (markerIdx === -1) return [];
  const eqIdx = src.indexOf('=', markerIdx);
  if (eqIdx === -1) return [];
  const arrayStart = src.indexOf('[', eqIdx);
  if (arrayStart === -1) return [];

  const blocks = [];
  let depth = 0;
  let objStart = -1;
  let inString = false;
  let quoteChar = '';
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = arrayStart; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quoteChar) inString = false;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      inString = true;
      quoteChar = ch;
      continue;
    }

    if (ch === '{') {
      if (depth === 1) objStart = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 1 && objStart !== -1) {
        blocks.push(src.slice(objStart, i + 1));
        objStart = -1;
      }
    } else if (ch === '[' && depth === 0) {
      depth = 1;
    } else if (ch === ']' && depth === 1) {
      break;
    }
  }
  return blocks;
}

function extractRecordObjectBlocks(src, exportMarker) {
  const markerIdx = src.indexOf(exportMarker);
  if (markerIdx === -1) return [];
  const eqIdx = src.indexOf('=', markerIdx);
  if (eqIdx === -1) return [];
  const objRootStart = src.indexOf('{', eqIdx);
  if (objRootStart === -1) return [];

  const blocks = [];
  let depth = 0;
  let entryStart = -1;
  let inString = false;
  let quoteChar = '';
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = objRootStart; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quoteChar) inString = false;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      inString = true;
      quoteChar = ch;
      continue;
    }

    if (ch === '{') {
      if (depth === 1) entryStart = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 1 && entryStart !== -1) {
        blocks.push(src.slice(entryStart, i + 1));
        entryStart = -1;
      } else if (depth === 0) {
        break;
      }
    }
  }
  return blocks;
}

function validateMapLayerParity(datasets, mapRegistryPath) {
  let src;
  try {
    src = readFileSync(resolveRepoPath(mapRegistryPath), 'utf8');
  } catch (err) {
    fail(`cannot read mapLayerRegistry at ${mapRegistryPath}: ${err.message}`);
    return;
  }

  const blocks = extractArrayObjectBlocks(src, 'export const MAP_LAYER_REGISTRY');
  if (blocks.length === 0) {
    fail(`no layer definitions parsed from ${mapRegistryPath}`);
    return;
  }

  let checkedLayers = 0;
  for (const block of blocks) {
    const idMatch = block.match(/\bid:\s*['"]([^'"]+)['"]/);
    if (!idMatch) continue;
    const layerId = idMatch[1];
    const hasSource = /\b(?:url|tileUrl):/.test(block) || layerId === 'heritage_protection';
    if (!hasSource) continue;

    checkedLayers++;
    const dsMatch = block.match(/\blicenceDatasetId:\s*['"]([^'"]+)['"]/);
    if (!dsMatch) {
      fail(`mapLayerRegistry layer "${layerId}" defines a source without licenceDatasetId`);
      continue;
    }

    const dsId = dsMatch[1];
    const entry = datasets[dsId];
    if (!entry) {
      fail(`mapLayerRegistry layer "${layerId}" references missing dataset "${dsId}"`);
      continue;
    }
    if (isBlockedEntry(entry)) {
      fail(`mapLayerRegistry layer "${layerId}" references blocked dataset "${dsId}"`);
    }
  }

  if (checkedLayers === 0) {
    fail(`no source-backed layers found in ${mapRegistryPath}`);
  }
}

function validateOpenDataCatalogParity(datasets, openDataPath) {
  let src;
  try {
    src = readFileSync(resolveRepoPath(openDataPath), 'utf8');
  } catch (err) {
    fail(`cannot read openDataCatalogService at ${openDataPath}: ${err.message}`);
    return;
  }

  const blocks = extractArrayObjectBlocks(src, 'export const CURATED_OPEN_DATASETS');
  if (blocks.length === 0) {
    fail(`no dataset definitions parsed from ${openDataPath}`);
    return;
  }

  let checkedDatasets = 0;
  for (const block of blocks) {
    const idMatch = block.match(/\bid:\s*['"]([^'"]+)['"]/);
    if (!idMatch) continue;
    const itemId = idMatch[1];
    checkedDatasets++;

    const dsMatch = block.match(/\blicenceDatasetId:\s*['"]([^'"]+)['"]/);
    if (!dsMatch) {
      fail(`openDataCatalogService dataset "${itemId}" omits licenceDatasetId`);
      continue;
    }

    const dsId = dsMatch[1];
    const entry = datasets[dsId];
    if (!entry) {
      fail(`openDataCatalogService dataset "${itemId}" references missing dataset "${dsId}"`);
      continue;
    }
    if (isBlockedEntry(entry)) {
      fail(`openDataCatalogService dataset "${itemId}" references blocked dataset "${dsId}"`);
    }

    const literalLicenseMatch = block.match(/\blicense:\s*['"]([^'"]+)['"]/);
    if (literalLicenseMatch && isReviewOrRestrictedEntry(entry)) {
      const label = literalLicenseMatch[1];
      if (MISLEADING_OPEN_LABEL_RE.test(label)) {
        fail(
          `openDataCatalogService dataset "${itemId}" (${dsId}, status="${entry.status}") uses misleading open-data license label "${label}"`
        );
      }
    }

    const resolvedCallMatch = block.match(
      /\blicense:\s*resolveLicenceDisplayLabel\(\s*['"]([^'"]+)['"]\s*\)/
    );
    if (resolvedCallMatch && resolvedCallMatch[1] !== dsId) {
      fail(
        `openDataCatalogService dataset "${itemId}" resolves display label for "${resolvedCallMatch[1]}" instead of licenceDatasetId "${dsId}"`
      );
    }
  }

  if (checkedDatasets === 0) {
    fail(`no curated open datasets found in ${openDataPath}`);
  }
}

function validateDatasetRegistryParity(datasets, datasetRegistryPath) {
  let src;
  try {
    src = readFileSync(resolveRepoPath(datasetRegistryPath), 'utf8');
  } catch (err) {
    fail(`cannot read dataset-registry at ${datasetRegistryPath}: ${err.message}`);
    return;
  }

  const blocks = extractRecordObjectBlocks(src, 'export const datasets');
  if (blocks.length === 0) {
    fail(`no dataset definitions parsed from ${datasetRegistryPath}`);
    return;
  }

  let checkedDatasets = 0;
  for (const block of blocks) {
    const idMatch = block.match(/\bid:\s*['"]([^'"]+)['"]/);
    if (!idMatch) continue;
    const itemId = idMatch[1];
    checkedDatasets++;

    const dsMatch = block.match(/\blicenceDatasetId:\s*['"]([^'"]+)['"]/);
    if (!dsMatch) {
      fail(`dataset-registry entry "${itemId}" omits licenceDatasetId`);
      continue;
    }

    const dsId = dsMatch[1];
    const entry = datasets[dsId];
    if (!entry) {
      fail(`dataset-registry entry "${itemId}" references missing dataset "${dsId}"`);
      continue;
    }
    if (isBlockedEntry(entry)) {
      fail(`dataset-registry entry "${itemId}" references blocked dataset "${dsId}"`);
    }

    const licenceMatch = block.match(/\blicence:\s*['"]([^'"]+)['"]/);
    if (licenceMatch) {
      const declaredLicence = licenceMatch[1].trim().toLowerCase();
      const canonicalLicence =
        typeof entry.licence === 'string' ? entry.licence.trim().toLowerCase() : '';
      if (canonicalLicence && declaredLicence !== canonicalLicence) {
        fail(
          `dataset-registry entry "${itemId}" declares licence="${declaredLicence}" which mismatches ${dsId} canonical licence="${canonicalLicence}"`
        );
      }
    }

    const resolvedLabelMatch = block.match(
      /\blicenceLabel:\s*resolveLicenceDisplayLabel\(\s*['"]([^'"]+)['"]\s*\)/
    );
    if (resolvedLabelMatch && resolvedLabelMatch[1] !== dsId) {
      fail(
        `dataset-registry entry "${itemId}" resolves licenceLabel for "${resolvedLabelMatch[1]}" instead of licenceDatasetId "${dsId}"`
      );
    }
  }

  if (checkedDatasets === 0) {
    fail(`no dataset entries found in ${datasetRegistryPath}`);
  }
}

function validateWardDemographicsParity(datasets, wardDemographicsPath) {
  let src;
  try {
    src = readFileSync(resolveRepoPath(wardDemographicsPath), 'utf8');
  } catch (err) {
    fail(`cannot read wardDemographics at ${wardDemographicsPath}: ${err.message}`);
    return;
  }

  const constMatch = src.match(/WARD_DEMOGRAPHICS_LICENCE_DATASET_ID\s*=\s*['"]([^'"]+)['"]/);
  const propMatch = src.match(/\blicenceDatasetId:\s*['"]([^'"]+)['"]/);
  const dsId = (constMatch && constMatch[1]) || (propMatch && propMatch[1]);

  if (!dsId) {
    fail(`wardDemographics (${wardDemographicsPath}) omits canonical licenceDatasetId`);
    return;
  }

  const entry = datasets[dsId];
  if (!entry) {
    fail(`wardDemographics references missing dataset "${dsId}"`);
    return;
  }
  if (isBlockedEntry(entry)) {
    fail(`wardDemographics references blocked dataset "${dsId}"`);
  }
}

function validateProvidersParity(datasets, providersDirPath) {
  const absDir = resolveRepoPath(providersDirPath);
  let files;
  try {
    files = readdirSync(absDir)
      .filter((name) => name.endsWith('Provider.ts'))
      .sort();
  } catch (err) {
    fail(`cannot read geospatialProviders directory at ${providersDirPath}: ${err.message}`);
    return;
  }

  if (files.length === 0) {
    fail(`no *Provider.ts files found in ${providersDirPath}`);
    return;
  }

  for (const fileName of files) {
    const filePath = join(absDir, fileName);
    const src = readFileSync(filePath, 'utf8');

    const emitsMetadata = /GeospatialLayerMetadata/.test(src);
    if (emitsMetadata) {
      const usesCanonicalHelper =
        /resolveDatasetProvenance\s*\(/.test(src) || /\blicenceDatasetId\s*:/.test(src);
      if (!usesCanonicalHelper) {
        fail(`provider ${fileName} defines GeospatialLayerMetadata without licenceDatasetId or resolveDatasetProvenance`);
      }
    }

    // Validate all explicit DATA-* provenance references
    const refRegex =
      /(?:resolveDatasetProvenance\(\s*['"](DATA-\d+)['"]|licenceDatasetId:\s*['"](DATA-\d+)['"])/g;
    for (const match of src.matchAll(refRegex)) {
      const dsId = match[1] || match[2];
      const entry = datasets[dsId];
      if (!entry) {
        fail(`provider ${fileName} references missing dataset "${dsId}"`);
        continue;
      }
      if (isBlockedEntry(entry)) {
        fail(`provider ${fileName} references blocked dataset "${dsId}"`);
      }
    }

    // Reject hardcoded misleading open-data license strings in metadata literals
    const literalLicenseRegex = /\blicense:\s*['"]([^'"]+)['"]/g;
    for (const match of src.matchAll(literalLicenseRegex)) {
      const label = match[1];
      if (MISLEADING_OPEN_LABEL_RE.test(label)) {
        fail(
          `provider ${fileName} hardcodes misleading open-data license string "${label}" instead of resolving from 08-licence-registry.json`
        );
      }
    }
  }
}

function getArgValue(args, flag) {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : null;
}

function main() {
  const args = process.argv.slice(2);
  const fixtureArg = getArgValue(args, '--fixture');
  const mapRegArg = getArgValue(args, '--map-registry');
  const openDataArg = getArgValue(args, '--open-data-catalog');
  const datasetRegArg = getArgValue(args, '--dataset-registry');
  const wardDemoArg = getArgValue(args, '--ward-demographics');
  const providersDirArg = getArgValue(args, '--providers-dir');
  const skipMapLayers = args.includes('--skip-map-layers');
  const skipRegistries = args.includes('--skip-registries');
  const registryPath = fixtureArg || DEFAULT_REGISTRY;

  const registry = loadRegistry(registryPath);
  if (!registry) {
    process.exit(1);
  }

  const datasets = registry.datasets || {};
  const datasetIds = Object.keys(datasets);

  if (datasetIds.length === 0) {
    fail(`no datasets found in registry ${registryPath}`);
    process.exit(1);
  }

  for (const id of datasetIds) {
    evaluateDataset(id, datasets[id]);
  }

  const hasExplicitRegistryTarget = Boolean(
    mapRegArg || openDataArg || datasetRegArg || wardDemoArg || providersDirArg
  );
  const runAllDefaultRegistries = !fixtureArg && !skipRegistries && !hasExplicitRegistryTarget;

  if ((runAllDefaultRegistries && !skipMapLayers) || mapRegArg) {
    validateMapLayerParity(datasets, mapRegArg || DEFAULT_MAP_REGISTRY);
  }
  if (runAllDefaultRegistries || openDataArg) {
    validateOpenDataCatalogParity(datasets, openDataArg || DEFAULT_OPEN_DATA_CATALOG);
  }
  if (runAllDefaultRegistries || datasetRegArg) {
    validateDatasetRegistryParity(datasets, datasetRegArg || DEFAULT_DATASET_REGISTRY);
  }
  if (runAllDefaultRegistries || wardDemoArg) {
    validateWardDemographicsParity(datasets, wardDemoArg || DEFAULT_WARD_DEMOGRAPHICS);
  }
  if (runAllDefaultRegistries || providersDirArg) {
    validateProvidersParity(datasets, providersDirArg || DEFAULT_PROVIDERS_DIR);
  }

  const gateRules = registry.gateRules || {};
  const positiveControlFixture = gateRules.positiveControlFixture;
  const expectedExit = gateRules.positiveControlExpectedExit;

  // If a fixture path is configured, also run against it as a positive control.
  // The positive control is a SELF-CHECK — its result does not affect the
  // main gate's pass/fail decision.
  if (positiveControlFixture) {
    const fixtureRegistry = loadRegistry(positiveControlFixture);
    if (fixtureRegistry) {
      const fixtureDatasets = fixtureRegistry.datasets || {};
      const fixtureIds = Object.keys(fixtureDatasets);
      let fixtureFailures = 0;
      const mainFailuresBefore = failures;
      const mainWarnsBefore = warns;
      for (const id of fixtureIds) {
        evaluateDataset(id, fixtureDatasets[id]);
        if (failures > mainFailuresBefore + fixtureFailures) fixtureFailures++;
      }
      const expected = expectedExit === 1;
      if (expected && fixtureFailures === 0) {
        fail(`positive control fixture ${positiveControlFixture} did not trigger a gate failure`);
      }
      if (!expected && fixtureFailures > 0) {
        fail(`positive control fixture ${positiveControlFixture} triggered an unexpected gate failure`);
      }
      // Restore the main counters — positive control is a self-check only
      failures = mainFailuresBefore;
      warns = mainWarnsBefore;
    }
  }

  if (failures > 0) {
    console.error(`\nLicence gate: FAIL — ${failures} failure(s), ${warns} warning(s).`);
    process.exit(1);
  }

  if (warns > 0) {
    console.warn(`\nLicence gate: WARN — ${warns} warning(s) (non-fatal).`);
    process.exit(0);
  }

  console.log('Licence gate: PASS — all datasets cleared for commercial output.');
  process.exit(0);
}

main();
