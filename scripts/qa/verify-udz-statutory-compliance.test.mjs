/**
 * ============================================================
 * FILE: scripts/qa/verify-udz-statutory-compliance.test.mjs
 * PURPOSE:
 *   Static compliance guardrail enforcing SARS Section 13quat statutory
 *   accuracy across src/. Prevents reintroduction of non-existent
 *   Government Gazette No. 26860, user-facing Section 13quad typos,
 *   dead HTTP 404 SARS URLs, and duplicated statutory constants outside
 *   SARS_UDZ_METADATA in src/data/coctUdzBoundaries.ts.
 *
 * RESPONSIBILITIES:
 *   - Scan all source files under src/ for forbidden Gazette No. 26860 strings
 *   - Scan all source files under src/ for Section 13quad outside explicit
 *     backward-compatible input/layer alias allowlists
 *   - Scan all source files under src/ for the dead HTTP 404 SARS UDZ URL
 *   - Verify SARS_UDZ_METADATA exports canonical Gazette 26866 (14 October 2004),
 *     Maitland extension Gazette 36195 (27 February 2013), Section 13quat(3B)(a)/(b),
 *     Section 13quat(1) land exclusion, and verified HTTP 200 SARS URLs
 *   - Verify all UDZ consumer modules import SARS_UDZ_METADATA rather than
 *     duplicating statutory constants
 *
 * ARCHITECTURE ROLE:
 *   Registered in package.json (`test:quality`) and auto-discovered by
 *   `npm run test:discover` so CI fails closed on statutory citation drift.
 *
 * KEY ELEMENTS:
 *   - LEGACY_13QUAD_ALLOWLIST (explicit file + line pattern allowlist)
 *   - REQUIRED_METADATA_CONSUMERS (modules that must import SARS_UDZ_METADATA)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  Source files under src/
 *   Output: TAP test assertions; non-zero exit on any statutory regression
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as part of Section 13quat statutory metadata centralization.
 *   - 2026-12-28: Parse URL literals via `new URL()` for exact href/hostname assertions
 *     (resolving CodeQL js/incomplete-url-substring-sanitization alerts).
 *
 * AI AGENT NOTES:
 *   - Do not widen LEGACY_13QUAD_ALLOWLIST; legacy 13quad is permitted ONLY as
 *     a backward-compatible input keyword or layer alias.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');
const SRC_ROOT = join(REPO_ROOT, 'src');

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);

/**
 * Explicit allowlist for backward-compatible legacy `13quad` input/layer aliases.
 * Every match in src/ MUST belong to one of these files AND match its allowed line regex.
 */
const LEGACY_13QUAD_ALLOWLIST = new Map([
  [
    'src/agent-core/planner/deterministicPlanner.ts',
    /^\s*'(?:section )?13quad',?\s*$/,
  ],
  [
    'src/registry/mapLayerRegistry.ts',
    /^\s*(?:\/\/.*'sars_13quad'.*|aliases:\s*\[.*'sars_13quad'.*\]),?\s*$/,
  ],
]);

const REQUIRED_METADATA_CONSUMERS = [
  'src/services/tax/UdzTaxService.ts',
  'src/agent-core/tools/taxUdzSimulator.ts',
  'src/agent-core/planner/deterministicPlanner.ts',
  'src/agent-core/planner/llmPlanner.ts',
  'src/components/property/PropertyOverviewCard.tsx',
  'src/components/map/drawer/DealsTab.tsx',
  'src/components/tax/UdzTaxSimulatorStudio.tsx',
  'src/components/report/PropertyPDFReport.tsx',
  'src/services/proformaExportService.ts',
  'src/registry/mapLayerRegistry.ts',
];

function walkSourceFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(fullPath));
    } else if (entry.isFile()) {
      const dot = entry.name.lastIndexOf('.');
      if (dot !== -1 && SOURCE_EXTENSIONS.has(entry.name.slice(dot))) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

const ALL_SRC_FILES = walkSourceFiles(SRC_ROOT);

/**
 * Extracts and parses all HTTP(S) URL literals from a source file.
 * Parsing with `new URL()` ensures exact hostname/href checks rather than
 * substring matching on raw source text.
 */
function extractParsedUrls(source) {
  const matches = source.match(/https?:\/\/[^\s'"`<>)]+/g) ?? [];
  const parsed = [];
  for (const raw of matches) {
    try {
      parsed.push(new URL(raw));
    } catch {
      // Ignore non-URL regex or template fragments
    }
  }
  return parsed;
}

describe('SARS Section 13quat statutory compliance guardrails', () => {
  test('1. Zero occurrences of non-existent Government Gazette No. 26860 in src/', () => {
    const violations = [];
    for (const file of ALL_SRC_FILES) {
      const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.includes('26860')) {
          violations.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
    assert.deepStrictEqual(
      violations,
      [],
      `Found forbidden Gazette No. 26860 citations in src/:\n${violations.join('\n')}`
    );
  });

  test('2. Zero occurrences of 13quad in src/ outside backward-compatible alias allowlists', () => {
    const violations = [];
    for (const file of ALL_SRC_FILES) {
      const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
      const allowedLineRe = LEGACY_13QUAD_ALLOWLIST.get(rel);
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (/13quad/i.test(line)) {
          if (!allowedLineRe || !allowedLineRe.test(line)) {
            violations.push(`${rel}:${idx + 1}: ${line.trim()}`);
          }
        }
      });
    }
    assert.deepStrictEqual(
      violations,
      [],
      `Found disallowed 13quad occurrences in src/:\n${violations.join('\n')}`
    );
  });

  test('3. Zero occurrences of dead HTTP 404 SARS UDZ URL in src/', () => {
    const deadUrlFragment = 'sars.gov.za/types-of-tax/corporate-income-tax/urban-development-zones-udz';
    const violations = [];
    for (const file of ALL_SRC_FILES) {
      const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
      const content = readFileSync(file, 'utf8');
      if (content.includes(deadUrlFragment)) {
        violations.push(rel);
      }
    }
    assert.deepStrictEqual(
      violations,
      [],
      `Found dead HTTP 404 SARS URL in:\n${violations.join('\n')}`
    );
  });

  test('4. Centralized SARS_UDZ_METADATA contains canonical Gazettes, Section 13quat(3B), and live SARS URLs', () => {
    const metadataSource = readFileSync(
      join(REPO_ROOT, 'src/data/coctUdzBoundaries.ts'),
      'utf8'
    );
    assert.ok(
      metadataSource.includes('export const SARS_UDZ_METADATA'),
      'coctUdzBoundaries.ts must export SARS_UDZ_METADATA'
    );
    assert.ok(
      metadataSource.includes('Government Gazette No. 26866 (Notice No. 1156, 14 October 2004)'),
      'SARS_UDZ_METADATA must cite Government Gazette No. 26866 (Notice No. 1156, 14 October 2004)'
    );
    assert.ok(
      metadataSource.includes('Government Gazette No. 36195 (Notice No. 147, 27 February 2013'),
      'SARS_UDZ_METADATA must cite Maitland extension Government Gazette No. 36195 (Notice No. 147, 27 February 2013)'
    );
    assert.ok(
      metadataSource.includes('Section 13quat(3B)(a)') &&
        metadataSource.includes('Section 13quat(3B)(b)'),
      'SARS_UDZ_METADATA must cite Section 13quat(3B)(a) and Section 13quat(3B)(b)'
    );
    assert.ok(
      metadataSource.includes('Section 13quat(1)'),
      'SARS_UDZ_METADATA must cite Section 13quat(1) land exclusion'
    );
    const metadataUrls = new Set(
      extractParsedUrls(metadataSource)
        .filter((u) => u.protocol === 'https:' && u.hostname === 'www.sars.gov.za')
        .map((u) => u.href)
    );
    assert.ok(
      metadataUrls.has(
        'https://www.sars.gov.za/businesses-and-employers/my-business-and-tax/tax-and-urban-development-zones/udz-requirements/'
      ),
      'SARS_UDZ_METADATA must contain the verified HTTP 200 SARS UDZ Requirements URL'
    );
    assert.ok(
      metadataUrls.has(
        'https://www.sars.gov.za/wp-content/uploads/Ops/Guides/Legal-Pub-Guide-IT12-Guide-to-the-Urban-Development-Zone-Allowance.pdf'
      ),
      'SARS_UDZ_METADATA must contain the verified HTTP 200 SARS IT12 UDZ Guide PDF URL'
    );
  });

  test('5. All UDZ consumer modules import SARS_UDZ_METADATA and do not hardcode SARS URLs or Gazette numbers', () => {
    for (const rel of REQUIRED_METADATA_CONSUMERS) {
      const content = readFileSync(join(REPO_ROOT, rel), 'utf8');
      assert.ok(
        content.includes('SARS_UDZ_METADATA'),
        `${rel} must import and consume SARS_UDZ_METADATA`
      );
      const hardcodedSarsUrls = extractParsedUrls(content).filter(
        (u) => u.hostname === 'www.sars.gov.za' || u.hostname === 'sars.gov.za'
      );
      assert.deepStrictEqual(
        hardcodedSarsUrls.map((u) => u.href),
        [],
        `${rel} must read SARS URLs from SARS_UDZ_METADATA instead of hardcoding them`
      );
      assert.ok(
        !content.includes('26866') && !content.includes('36195'),
        `${rel} must read Gazette 26866/36195 strings from SARS_UDZ_METADATA instead of duplicating them`
      );
    }
  });
});
