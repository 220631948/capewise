#!/usr/bin/env node
/**
 * FILE: scripts/quality/licence-gate.mjs
 * PURPOSE: Machine-enforced dataset licence gate for PBI-041.
 *          Reads a machine-readable licence registry and fails the build
 *          when any dataset with a RESTRICTED / UNKNOWN / blocked-pending-review
 *          status would reach commercial output.
 * RESPONSIBILITIES:
 *   - Load a machine-readable licence registry (default: docs/planning/08-licence-registry.json)
 *   - Fail (exit 1) when any dataset has a status in failOnStatus
 *   - Warn (exit 0) when any dataset has a status in warnOnStatus
 *   - Pass (exit 0) when all datasets are in passOnStatus
 *   - Support --fixture <path> to test against an alternate registry (positive control)
 * KEY ELEMENTS: loadRegistry(), evaluateDataset(), main(), process exit code.
 * DEPENDENCIES: node:fs, node:path (no external packages)
 * DATA FLOW: Input: registry JSON → Output: pass/fail/warn + exit code
 * CHANGE NOTES:
 *   - 2026-10-28: Initial PBI-041 gate implementation.
 *   - 2026-12-06 (Beyond Limits Cycle 2): Case-normalised status checks and
 *     added mapLayerRegistry.ts <-> 08-licence-registry.json parity check so
 *     every source-backed layer must reference a registered DATA-* row.
 * AI AGENT NOTES: This is a QA/infrastructure script, not application source.
 *   It does not modify src/**, database schemas, or CI workflows.
 */

import { readFileSync } from 'node:fs';

const REPO_ROOT = new URL('../..', import.meta.url).pathname;

const DEFAULT_REGISTRY = 'docs/planning/08-licence-registry.json';
const DEFAULT_MAP_REGISTRY = 'src/registry/mapLayerRegistry.ts';

const FAIL_STATUSES = new Set(['restricted', 'unknown', 'blocked-pending-review']);
const WARN_STATUSES = new Set(['review']);
const PASS_STATUSES = new Set(['open', 'city-owned']);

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

function loadRegistry(relPath) {
  const absPath = relPath.startsWith('/') ? relPath : new URL(relPath, `file://${REPO_ROOT}/`).pathname;
  try {
    const raw = readFileSync(absPath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    fail(`cannot read licence registry at ${relPath}: ${err.message}`);
    return null;
  }
}

function buildFailStatuses(gateRules) {
  const merged = new Set(FAIL_STATUSES);
  if (gateRules && Array.isArray(gateRules.failOnStatus)) {
    for (const s of gateRules.failOnStatus) {
      if (typeof s === 'string' && s.trim()) {
        merged.add(s.trim().toLowerCase());
      }
    }
  }
  return merged;
}

function evaluateDataset(id, entry, failStatuses = FAIL_STATUSES) {
  const licence = entry && entry.licence;
  const status = entry && entry.status;
  const commercialUse = entry && entry.commercialUse;
  const reviewRequired = entry && entry.reviewRequired;
  const runtimeBlocked = Boolean(entry && entry.runtimeBlocked === true);
  const licenceNorm = typeof licence === 'string' ? licence.trim().toLowerCase() : '';
  const statusNorm = typeof status === 'string' ? status.trim().toLowerCase() : '';
  const commercialUseNorm = typeof commercialUse === 'string' ? commercialUse.trim().toLowerCase() : '';

  if (!licence) {
    fail(`${id}: no licence status declared`);
    return 'fail';
  }

  const isUnknown = statusNorm === 'unknown' || licenceNorm === 'unknown' || commercialUseNorm === 'unknown';
  const isBlockedCommercial =
    failStatuses.has(statusNorm) ||
    failStatuses.has(commercialUseNorm) ||
    licenceNorm === 'blocked-pending-review' ||
    licenceNorm === 'restricted';

  if (isUnknown || (isBlockedCommercial && !runtimeBlocked)) {
    fail(`${id}: licence="${licence}" status="${status}" commercialUse="${commercialUse ?? ''}" — dataset blocked from commercial output`);
    return 'fail';
  }

  if (isBlockedCommercial && runtimeBlocked) {
    warn(`${id}: licence="${licence}" status="${status}" commercialUse="${commercialUse ?? ''}" — blocked pending review (enforced at runtime)`);
    return 'warn';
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

function validateRequiredExternalProviders(datasets) {
  const requiredOpenMeteoIds = ['DATA-031', 'DATA-032'];
  for (const id of requiredOpenMeteoIds) {
    const entry = datasets[id];
    if (!entry) {
      fail(`required Open-Meteo registry row "${id}" is missing from docs/planning/08-licence-registry.json`);
      continue;
    }
    const provider = typeof entry.provider === 'string' ? entry.provider.toLowerCase() : '';
    if (!provider.includes('open-meteo')) {
      fail(`registry row "${id}" must document Open-Meteo (found provider="${entry.provider ?? ''}")`);
    }
  }
}

function extractMapLayerBlocks(src) {
  const marker = 'export const MAP_LAYER_REGISTRY';
  const markerIdx = src.indexOf(marker);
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

function validateMapLayerParity(datasets, mapRegistryPath) {
  const absPath = mapRegistryPath.startsWith('/')
    ? mapRegistryPath
    : new URL(mapRegistryPath, `file://${REPO_ROOT}/`).pathname;
  let src;
  try {
    src = readFileSync(absPath, 'utf8');
  } catch (err) {
    fail(`cannot read mapLayerRegistry at ${mapRegistryPath}: ${err.message}`);
    return;
  }

  const blocks = extractMapLayerBlocks(src);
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
    const statusNorm = typeof entry.status === 'string' ? entry.status.trim().toLowerCase() : '';
    const licenceNorm = typeof entry.licence === 'string' ? entry.licence.trim().toLowerCase() : '';
    const commercialUseNorm =
      typeof entry.commercialUse === 'string' ? entry.commercialUse.trim().toLowerCase() : '';
    const runtimeBlocked = Boolean(entry.runtimeBlocked === true);
    if (
      statusNorm === 'unknown' ||
      licenceNorm === 'unknown' ||
      ((FAIL_STATUSES.has(statusNorm) ||
        FAIL_STATUSES.has(commercialUseNorm) ||
        licenceNorm === 'blocked-pending-review' ||
        licenceNorm === 'restricted') &&
        !runtimeBlocked)
    ) {
      fail(`mapLayerRegistry layer "${layerId}" references blocked dataset "${dsId}"`);
    }
  }

  if (checkedLayers === 0) {
    fail(`no source-backed layers found in ${mapRegistryPath}`);
  }
}

function main() {
  const args = process.argv.slice(2);
  const fixtureArg = args.includes('--fixture') ? args[args.indexOf('--fixture') + 1] : null;
  const mapRegArg = args.includes('--map-registry') ? args[args.indexOf('--map-registry') + 1] : null;
  const skipMapLayers = args.includes('--skip-map-layers');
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

  const gateRules = registry.gateRules || {};
  const failStatuses = buildFailStatuses(gateRules);

  for (const id of datasetIds) {
    evaluateDataset(id, datasets[id], failStatuses);
  }

  if (!fixtureArg) {
    validateRequiredExternalProviders(datasets);
  }

  if ((!fixtureArg && !skipMapLayers) || mapRegArg) {
    validateMapLayerParity(datasets, mapRegArg || DEFAULT_MAP_REGISTRY);
  }

  const positiveControlFixture = gateRules.positiveControlFixture;
  const expectedExit = gateRules.positiveControlExpectedExit;

  // If a fixture path is configured, also run against it as a positive control
  // The positive control is a SELF-CHECK — its result does not affect the
  // main gate's pass/fail decision (AGENTS.md §18.10).
  if (positiveControlFixture) {
    const fixtureRegistry = loadRegistry(positiveControlFixture);
    if (fixtureRegistry) {
      const fixtureDatasets = fixtureRegistry.datasets || {};
      const fixtureIds = Object.keys(fixtureDatasets);
      const fixtureFailStatuses = buildFailStatuses(fixtureRegistry.gateRules);
      let fixtureFailures = 0;
      const mainFailuresBefore = failures;
      const mainWarnsBefore = warns;
      for (const id of fixtureIds) {
        evaluateDataset(id, fixtureDatasets[id], fixtureFailStatuses);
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
