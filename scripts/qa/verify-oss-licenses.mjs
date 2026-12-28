#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-oss-licenses.mjs
 * PURPOSE:
 *   CI-enforced OSS dependency license allowlist gate. Inspects
 *   package-lock.json against an OSI-approved / permissive SPDX license
 *   allowlist plus an explicit, documented exception list for non-OSI
 *   packages (sentry@0.50.0, gsap@3.15.1) and known upstream lockfile
 *   metadata gaps, failing closed on any unapproved proprietary package.
 *
 * RESPONSIBILITIES:
 *   - Parse package-lock.json (or a custom path passed via --lockfile <path>)
 *   - Evaluate single and compound SPDX license expressions (AND / OR / WITH)
 *   - Enforce explicit package@version exceptions with documented rationale
 *   - Fail closed (exit 1) on proprietary, unknown, or undocumented licenses
 *
 * ARCHITECTURE ROLE:
 *   Invoked by scripts/quality/compliance-check.sh (which runs in
 *   npm run compliance:check, npm run gates, and .github/workflows/ci.yml).
 *
 * KEY ELEMENTS:
 *   - ALLOWED_SPDX_LICENSES: approved OSI / permissive SPDX identifiers
 *   - DOCUMENTED_EXCEPTIONS: pinned package@version exception map
 *   - evaluateSpdxExpression(): recursive SPDX AND/OR expression evaluator
 *   - verifyOssLicenses(): pure verification entry point for CLI and tests
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url (Node built-ins only)
 *
 * DATA FLOW:
 *   Input:  package-lock.json (or --lockfile <path>)
 *   Output: PASS/FAIL summary on stdout/stderr; exit 0 on clean, exit 1 on violation
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial OSS dependency license allowlist gate.
 * ============================================================
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');
const DEFAULT_LOCKFILE = resolve(REPO_ROOT, 'package-lock.json');

/**
 * Approved OSI and permissive SPDX license identifiers.
 * Compound expressions using OR pass if at least one branch is allowed;
 * compound expressions using AND pass only if every branch is allowed.
 */
export const ALLOWED_SPDX_LICENSES = new Set([
  // OSI-approved permissive & weak-copyleft licenses
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'MPL-2.0',
  'Zlib',
  'EPL-1.0',
  'EPL-2.0',
  'EDL-1.0',
  'GPL-3.0-or-later',
  'LGPL-2.1-or-later',
  'LGPL-3.0-or-later',
  'Artistic-2.0',
  'Python-2.0',
  'Unlicense',
  'WTFPL',
  'PostgreSQL',
  'NCSA',
  'BSL-1.0',
  // Permissive data / modern permissive licenses used by standard npm tooling
  'CC-BY-4.0',
  'CC0-1.0',
  'BlueOak-1.0.0',
]);

/**
 * Explicit, audited exceptions for non-OSI packages or legacy packages
 * whose upstream package.json omits a standard SPDX `license` string.
 * Key format: `<packageName>@<version>`.
 */
export const DOCUMENTED_EXCEPTIONS = new Map([
  [
    'sentry@0.50.0',
    {
      expectedLicense: 'FSL-1.1-Apache-2.0',
      reason:
        'Functional Source License (FSL-1.1-Apache-2.0) converting to Apache-2.0 after 2 years; transitive dev/build dependency of @sentry/bundler-plugins.',
    },
  ],
  [
    'gsap@3.15.1',
    {
      expectedLicense: "Standard 'no charge' license: https://gsap.com/standard-license.",
      reason:
        'GreenSock standard no-charge license; reviewed and approved for CapeWise landing animations.',
    },
  ],
  [
    'splaytree-ts@1.0.2',
    {
      expectedLicense: 'BDS-3-Clause',
      reason:
        'Upstream SPDX typo for BSD-3-Clause in splaytree-ts@1.0.2 package.json (transitive via @turf/*).',
    },
  ],
  // Legacy packages using deprecated `licenses` array or missing `license` in lockfile
  [
    'arc@0.2.0',
    {
      expectedLicense: null,
      reason: 'Legacy package.json uses `licenses: [{ type: "BSD" }]` (BSD-2-Clause).',
    },
  ],
  [
    'busboy@1.6.0',
    {
      expectedLicense: null,
      reason: 'Legacy package.json uses `licenses: [{ type: "MIT" }]`.',
    },
  ],
  [
    'khroma@2.1.0',
    {
      expectedLicense: null,
      reason: 'MIT-licensed color utility (LICENSE file in package; omits package.json license field).',
    },
  ],
  [
    'limiter@1.1.5',
    {
      expectedLicense: null,
      reason: 'Legacy package.json uses `licenses: [{ type: "MIT" }]`.',
    },
  ],
  [
    'streamsearch@1.1.0',
    {
      expectedLicense: null,
      reason: 'Legacy package.json uses `licenses: [{ type: "MIT" }]`.',
    },
  ],
]);

/**
 * Extract the logical package name from a lockfile `packages` key
 * (e.g. "node_modules/@scope/pkg" or "node_modules/a/node_modules/b").
 */
export function extractPackageName(pkgPath, meta) {
  if (meta && typeof meta.name === 'string' && meta.name.length > 0) {
    return meta.name;
  }
  const idx = pkgPath.lastIndexOf('node_modules/');
  if (idx === -1) return pkgPath;
  return pkgPath.slice(idx + 'node_modules/'.length);
}

/**
 * Tokenize and evaluate a simple SPDX expression containing identifiers,
 * parentheses, AND, OR, and WITH operators.
 */
export function evaluateSpdxExpression(expr) {
  if (typeof expr !== 'string' || expr.trim().length === 0) {
    return false;
  }
  const trimmed = expr.trim();
  if (ALLOWED_SPDX_LICENSES.has(trimmed)) {
    return true;
  }
  // Reject non-SPDX free-form license references (e.g. "SEE LICENSE IN LICENSE.txt")
  if (/^SEE\s+LICENSE/i.test(trimmed) || /^UNLICENSED$/i.test(trimmed)) {
    return false;
  }

  const tokens = trimmed.match(/\(|\)|\bAND\b|\bOR\b|\bWITH\b|[A-Za-z0-9.+-]+/g);
  if (!tokens || tokens.length === 0) {
    return false;
  }
  // Ensure the entire string consisted only of valid SPDX tokens and whitespace
  const reconstructed = tokens.join('').replace(/\s+/g, '');
  const stripped = trimmed.replace(/\s+/g, '');
  if (reconstructed !== stripped) {
    return false;
  }

  let pos = 0;

  function parseOr() {
    let left = parseAnd();
    while (pos < tokens.length && tokens[pos] === 'OR') {
      pos++;
      const right = parseAnd();
      left = left || right;
    }
    return left;
  }

  function parseAnd() {
    let left = parseAtom();
    while (pos < tokens.length && tokens[pos] === 'AND') {
      pos++;
      const right = parseAtom();
      left = left && right;
    }
    return left;
  }

  function parseAtom() {
    if (pos >= tokens.length) return false;
    const tok = tokens[pos];
    if (tok === '(') {
      pos++;
      const val = parseOr();
      if (tokens[pos] !== ')') return false;
      pos++;
      return val;
    }
    if (tok === ')' || tok === 'AND' || tok === 'OR' || tok === 'WITH') {
      return false;
    }
    pos++;
    const baseAllowed = ALLOWED_SPDX_LICENSES.has(tok);
    if (pos < tokens.length && tokens[pos] === 'WITH') {
      pos++;
      if (pos >= tokens.length) return false;
      pos++; // consume exception identifier
    }
    return baseAllowed;
  }

  const result = parseOr();
  return pos === tokens.length && result;
}

/**
 * Inspect a parsed package-lock.json object and return audit results.
 */
export function verifyOssLicenses(lockfileData) {
  const packages = lockfileData && lockfileData.packages;
  if (!packages || typeof packages !== 'object') {
    return {
      ok: false,
      checkedCount: 0,
      exceptionCount: 0,
      violations: [
        {
          pkgPath: '<root>',
          name: '<root>',
          version: '',
          license: null,
          reason: 'Lockfile missing top-level "packages" map',
        },
      ],
    };
  }

  let checkedCount = 0;
  let exceptionCount = 0;
  const violations = [];

  for (const [pkgPath, meta] of Object.entries(packages)) {
    if (pkgPath === '') continue; // root package
    if (!meta || typeof meta !== 'object') continue;
    if (meta.link === true) continue; // local workspace symlink

    checkedCount++;
    const name = extractPackageName(pkgPath, meta);
    const version = typeof meta.version === 'string' ? meta.version : 'unknown';
    const key = `${name}@${version}`;
    const rawLicense = typeof meta.license === 'string' ? meta.license.trim() : null;

    if (rawLicense && evaluateSpdxExpression(rawLicense)) {
      continue;
    }

    const exception = DOCUMENTED_EXCEPTIONS.get(key);
    if (exception && exception.expectedLicense === rawLicense) {
      exceptionCount++;
      continue;
    }

    violations.push({
      pkgPath,
      name,
      version,
      license: rawLicense,
      reason: rawLicense
        ? `Unapproved license "${rawLicense}"`
        : 'Missing license field in package-lock.json and not in documented exception list',
    });
  }

  return {
    ok: violations.length === 0,
    checkedCount,
    exceptionCount,
    violations,
  };
}

function main() {
  const args = process.argv.slice(2);
  const lockfileIdx = args.indexOf('--lockfile');
  const lockfilePath =
    lockfileIdx !== -1 && args[lockfileIdx + 1]
      ? resolve(process.cwd(), args[lockfileIdx + 1])
      : DEFAULT_LOCKFILE;

  let lockfileData;
  try {
    lockfileData = JSON.parse(readFileSync(lockfilePath, 'utf8'));
  } catch (err) {
    console.error(`OSS license gate: FAIL — cannot read ${lockfilePath}: ${err.message}`);
    process.exit(1);
  }

  const result = verifyOssLicenses(lockfileData);
  if (!result.ok) {
    console.error(
      `OSS license gate: FAIL — ${result.violations.length} unapproved package(s) across ${result.checkedCount} entries:`
    );
    for (const v of result.violations) {
      console.error(`  - ${v.name}@${v.version} (${v.pkgPath}): ${v.reason}`);
    }
    process.exit(1);
  }

  console.log(
    `OSS license gate: PASS — ${result.checkedCount} packages verified (${result.exceptionCount} documented exception(s)).`
  );
  process.exit(0);
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  main();
}
