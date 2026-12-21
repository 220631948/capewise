#!/usr/bin/env node

/**
 * ============================================================
 * FILE: scripts/qa/verify-vite-secret-names.mjs
 * PURPOSE:
 *   Guard against declaring secret-bearing VITE_-prefixed environment
 *   variables in tracked configuration and documentation. Vite inlines
 *   every VITE_ value into the browser bundle, so a private key, service
 *   account, password or admin key in that namespace is a credential leak
 *   by construction.
 *
 * RESPONSIBILITIES:
 *   - Scan `.env.example` and every tracked Markdown file.
 *   - Match declaration-shaped (`NAME=`) VITE_ names whose suffix implies
 *     secret material; prose that names a removed variable is ignored.
 *   - Report file:line and the offending variable name (never a value).
 *   - Provide a `--self-test` positive/negative control.
 *
 * ARCHITECTURE ROLE:
 *   Quality gate available as `npm run security:env-names`. It is not
 *   imported by application code and has no runtime effect.
 *
 * KEY ELEMENTS:
 *   - SECRET_SUFFIX_RE
 *   - collectFiles()
 *   - scanFile()
 *   - selfTest()
 *
 * DEPENDENCIES:
 *   - Node built-ins only: node:fs, node:path, node:child_process.
 *
 * DATA FLOW:
 *   Input:  tracked Markdown list + `.env.example` from the working tree.
 *   Output: findings on stdout; exit 1 when any secret-shaped VITE_ name is found.
 *
 * CHANGE NOTES:
 *   - 2026-10-21: created after removing the unused VITE_EARTH_ENGINE_* /
 *     VITE_EE_API_KEY declarations from `.env.example`. Archived documentation
 *     is excluded so historical evidence is not rewritten to satisfy the gate.
 *   - Firebase web keys (VITE_FIREBASE_API_KEY) and search-only keys are public
 *     and deliberately not matched.
 *
 * AI AGENT NOTES:
 *   - Do not widen the allowlist to silence a true finding; rename the variable
 *     instead. A secret must never carry the VITE_ prefix.
 *   - Run `node scripts/qa/verify-vite-secret-names.mjs --self-test` after any
 *     change to the matcher.
 * ============================================================
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SECRET_SUFFIX_RE =
  /(PRIVATE_KEY|SECRET|SERVICE_ACCOUNT|PASSWORD|CONNECTION_STRING|ADMIN_KEY)$/;
// Only declaration-shaped occurrences (`NAME=`). Prose that names a removed
// variable is documentation, not a declaration, and must stay writable.
const VITE_DECLARATION_RE = /\b(VITE_[A-Z0-9_]+)\s*=/g;

// Archived material is historical evidence. Rewriting it to satisfy a current
// gate would falsify the record (AGENTS.md §19.14 duty 7), so it is excluded.
function isArchived(file) {
  return file.startsWith('docs/archive/') || file.startsWith('docs/engineering/archive/');
}

function collectFiles() {
  const tracked = execFileSync('git', ['ls-files', '-z', '*.md'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .filter((file) => !isArchived(file));
  const files = new Set(tracked);
  files.add('.env.example');
  return [...files].sort();
}

export function scanText(text) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const match of line.matchAll(VITE_DECLARATION_RE)) {
      const name = match[1];
      if (SECRET_SUFFIX_RE.test(name)) {
        hits.push({ line: i + 1, name });
      }
    }
  }
  return hits;
}

function scanFile(file) {
  let text;
  try {
    text = readFileSync(resolve(file), 'utf8');
  } catch {
    return [];
  }
  return scanText(text).map((hit) => ({ ...hit, file }));
}

function selfTest() {
  const positive = scanText('VITE_EARTH_ENGINE_PRIVATE_KEY=');
  const negative = scanText('VITE_FIREBASE_API_KEY=\nVITE_ALGOLIA_SEARCH_KEY=');
  const ok = positive.length === 1 && negative.length === 0;
  console.log(`self-test positive control: ${positive.length === 1 ? 'PASS' : 'FAIL'}`);
  console.log(`self-test negative control: ${negative.length === 0 ? 'PASS' : 'FAIL'}`);
  return ok;
}

if (process.argv.includes('--self-test')) {
  process.exit(selfTest() ? 0 : 1);
}

const files = collectFiles();
const findings = files.flatMap(scanFile);

if (findings.length > 0) {
  console.error(
    'Secret-shaped VITE_ variable names found (Vite inlines these into the browser bundle):'
  );
  for (const finding of findings) {
    console.error(`  ${finding.file}:${finding.line}  ${finding.name}`);
  }
  console.error(`\nRESULT: FAIL (${findings.length} finding(s) across ${files.length} files)`);
  process.exit(1);
}

console.log(`files scanned : ${files.length}`);
console.log('RESULT: PASS (0 secret-shaped VITE_ names)');
