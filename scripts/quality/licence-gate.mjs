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
 * CHANGE NOTES: none (new file).
 * AI AGENT NOTES: This is a QA/infrastructure script, not application source.
 *   It does not modify src/**, database schemas, or CI workflows.
 */

import { readFileSync } from 'node:fs';

const REPO_ROOT = new URL('../..', import.meta.url).pathname;

const DEFAULT_REGISTRY = 'docs/planning/08-licence-registry.json';

const FAIL_STATUSES = new Set(['RESTRICTED', 'UNKNOWN', 'blocked-pending-review']);
const WARN_STATUSES = new Set(['REVIEW']);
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

function evaluateDataset(id, entry) {
  const licence = entry && entry.licence;
  const status = entry && entry.status;
  const reviewRequired = entry && entry.reviewRequired;

  if (!licence) {
    fail(`${id}: no licence status declared`);
    return;
  }

  if (FAIL_STATUSES.has(licence) || FAIL_STATUSES.has(status)) {
    fail(`${id}: licence="${licence}" status="${status}" — dataset blocked from commercial output`);
    return;
  }

  if (WARN_STATUSES.has(licence) || WARN_STATUSES.has(status) || reviewRequired) {
    warn(`${id}: licence="${licence}" status="${status}" — review required before commercial use`);
    return;
  }

  if (PASS_STATUSES.has(licence) || PASS_STATUSES.has(status)) {
    return;
  }

  // Unknown status — fail closed
  fail(`${id}: unknown licence status "${licence}" — fail closed`);
}

function main() {
  const args = process.argv.slice(2);
  const fixtureArg = args.includes('--fixture') ? args[args.indexOf('--fixture') + 1] : null;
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

  const gateRules = registry.gateRules || {};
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
