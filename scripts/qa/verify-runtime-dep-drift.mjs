/**
 * ============================================================
 * FILE: scripts/qa/verify-runtime-dep-drift.mjs
 * PURPOSE:
 *   Fail-closed QA guardrail that prevents runtime and SDK version drift
 *   across the root application and Cloud Functions manifests.
 *
 * RESPONSIBILITIES:
 *   - Parse the canonical Node major version from `.nvmrc` and `firebase.json`
 *     (`functions.runtime`, e.g. `nodejs24`) and verify they agree
 *   - Verify `@types/node` major versions in `package.json` and
 *     `functions/package.json` match the canonical Node major
 *   - Verify shared `@google/genai` major versions match across
 *     `package.json` and `functions/package.json`
 *
 * ARCHITECTURE ROLE:
 *   Wired into `package.json` (`qa:dep-drift` and `gates`) and
 *   `.github/workflows/ci.yml` (`jobs.security-compliance`).
 *
 * KEY ELEMENTS:
 *   - parseNvmrcMajor(): extracts canonical Node major from `.nvmrc`
 *   - parseFirebaseNodeMajor(): extracts Node major from `firebase.json`
 *   - parseSemverMajor(): extracts leading major version from a semver range
 *   - verifyRuntimeDepDrift(): evaluates all runtime/SDK alignment invariants
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url (built-in Node modules only)
 *
 * DATA FLOW:
 *   Input:  `.nvmrc`, `firebase.json`, `package.json`, `functions/package.json`
 *   Output: PASS/FAIL report on stdout/stderr; exit 0 on alignment, exit 1 on drift
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to block `@types/node` vs Node 24 LTS drift and
 *     `@google/genai` major skew between root and Cloud Functions.
 * ============================================================
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

/**
 * Extract the Node major version from `.nvmrc` contents (e.g. `24`, `v24.15.0`).
 */
export function parseNvmrcMajor(nvmrcContent) {
  if (typeof nvmrcContent !== 'string') return null;
  const line = nvmrcContent
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0 && !entry.startsWith('#'));
  if (!line) return null;
  const match = /^v?(\d+)(?:\.\d+)*$/.exec(line);
  return match ? Number.parseInt(match[1], 10) : null;
}

/**
 * Extract the Node major version from `firebase.json` `functions.runtime` (e.g. `nodejs24`).
 */
export function parseFirebaseNodeMajor(firebaseConfig) {
  const runtime = firebaseConfig?.functions?.runtime;
  if (typeof runtime !== 'string') return null;
  const match = /^nodejs(\d+)$/i.exec(runtime.trim());
  return match ? Number.parseInt(match[1], 10) : null;
}

/**
 * Extract the leading major version number from a dependency semver range
 * (e.g. `^24.0.0`, `~3.12.0`, `24.x`, `>=24.15.0 <25.0.0`).
 */
export function parseSemverMajor(spec) {
  if (typeof spec !== 'string') return null;
  const trimmed = spec.trim();
  if (!trimmed) return null;
  const match = /^(?:\^|~|>=?|<=?|=|v)?\s*(\d+)(?:\.[\dxX*]+(?:\.[\dxX*]+)?)?/.exec(trimmed);
  return match ? Number.parseInt(match[1], 10) : null;
}

function getPackageSpec(manifest, pkgName) {
  return (
    manifest?.dependencies?.[pkgName] ??
    manifest?.devDependencies?.[pkgName] ??
    null
  );
}

/**
 * Verify runtime and SDK alignment across `.nvmrc`, `firebase.json`,
 * root `package.json`, and `functions/package.json`.
 */
export function verifyRuntimeDepDrift({
  nvmrcContent,
  firebaseConfig,
  rootPackageJson,
  functionsPackageJson,
}) {
  const errors = [];

  const nvmrcMajor = parseNvmrcMajor(nvmrcContent);
  if (nvmrcMajor === null) {
    errors.push('Could not parse canonical Node major version from `.nvmrc`.');
  }

  const firebaseMajor = parseFirebaseNodeMajor(firebaseConfig);
  if (firebaseMajor === null) {
    errors.push(
      `Could not parse Node major version from \`firebase.json\` functions.runtime (${JSON.stringify(firebaseConfig?.functions?.runtime ?? null)}).`,
    );
  }

  if (nvmrcMajor !== null && firebaseMajor !== null && nvmrcMajor !== firebaseMajor) {
    errors.push(
      `Runtime Node major mismatch: \`.nvmrc\` targets Node ${nvmrcMajor}, but \`firebase.json\` functions.runtime targets nodejs${firebaseMajor}.`,
    );
  }

  const rootTypesNodeSpec = getPackageSpec(rootPackageJson, '@types/node');
  const rootTypesNodeMajor = parseSemverMajor(rootTypesNodeSpec);
  if (rootTypesNodeMajor === null) {
    errors.push(
      `Root \`package.json\` is missing a parseable \`@types/node\` version (${JSON.stringify(rootTypesNodeSpec)}).`,
    );
  } else if (nvmrcMajor !== null && rootTypesNodeMajor !== nvmrcMajor) {
    errors.push(
      `Root \`package.json\` declares \`@types/node\` "${rootTypesNodeSpec}" (major ${rootTypesNodeMajor}), which drifts from \`.nvmrc\` Node ${nvmrcMajor}.`,
    );
  }

  const functionsTypesNodeSpec = getPackageSpec(functionsPackageJson, '@types/node');
  const functionsTypesNodeMajor = parseSemverMajor(functionsTypesNodeSpec);
  const expectedFunctionsNodeMajor = firebaseMajor ?? nvmrcMajor;
  if (functionsTypesNodeMajor === null) {
    errors.push(
      `\`functions/package.json\` is missing a parseable \`@types/node\` version (${JSON.stringify(functionsTypesNodeSpec)}).`,
    );
  } else if (
    expectedFunctionsNodeMajor !== null &&
    functionsTypesNodeMajor !== expectedFunctionsNodeMajor
  ) {
    errors.push(
      `\`functions/package.json\` declares \`@types/node\` "${functionsTypesNodeSpec}" (major ${functionsTypesNodeMajor}), which drifts from Node ${expectedFunctionsNodeMajor} (\`firebase.json\`/\`.nvmrc\`).`,
    );
  }

  const rootGenAiSpec = getPackageSpec(rootPackageJson, '@google/genai');
  const rootGenAiMajor = parseSemverMajor(rootGenAiSpec);
  const functionsGenAiSpec = getPackageSpec(functionsPackageJson, '@google/genai');
  const functionsGenAiMajor = parseSemverMajor(functionsGenAiSpec);

  if (rootGenAiMajor === null) {
    errors.push(
      `Root \`package.json\` is missing a parseable \`@google/genai\` version (${JSON.stringify(rootGenAiSpec)}).`,
    );
  }
  if (functionsGenAiMajor === null) {
    errors.push(
      `\`functions/package.json\` is missing a parseable \`@google/genai\` version (${JSON.stringify(functionsGenAiSpec)}).`,
    );
  }
  if (
    rootGenAiMajor !== null &&
    functionsGenAiMajor !== null &&
    rootGenAiMajor !== functionsGenAiMajor
  ) {
    errors.push(
      `\`@google/genai\` major mismatch: root \`package.json\` uses "${rootGenAiSpec}" (major ${rootGenAiMajor}), while \`functions/package.json\` uses "${functionsGenAiSpec}" (major ${functionsGenAiMajor}).`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      nvmrcMajor,
      firebaseMajor,
      rootTypesNodeMajor,
      functionsTypesNodeMajor,
      rootGenAiMajor,
      functionsGenAiMajor,
    },
  };
}

function main() {
  const nvmrcContent = readFileSync(resolve(REPO_ROOT, '.nvmrc'), 'utf8');
  const firebaseConfig = JSON.parse(readFileSync(resolve(REPO_ROOT, 'firebase.json'), 'utf8'));
  const rootPackageJson = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  const functionsPackageJson = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'functions/package.json'), 'utf8'),
  );

  const result = verifyRuntimeDepDrift({
    nvmrcContent,
    firebaseConfig,
    rootPackageJson,
    functionsPackageJson,
  });

  if (result.ok) {
    const s = result.summary;
    console.log(
      `[qa:dep-drift] PASS - Node ${s.nvmrcMajor} (.nvmrc/firebase.json) matches @types/node v${s.rootTypesNodeMajor} (root) and v${s.functionsTypesNodeMajor} (functions); @google/genai aligned on v${s.rootGenAiMajor}.`,
    );
    process.exit(0);
  }

  console.error('[qa:dep-drift] FAIL - runtime or SDK dependency drift detected:');
  for (const err of result.errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
