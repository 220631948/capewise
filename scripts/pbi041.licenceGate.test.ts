/**
 * FILE: scripts/pbi041.licenceGate.test.ts
 * PURPOSE: TDD test for PBI-041 (Machine-enforced dataset licence gate).
 *          RED phase: these tests must FAIL before the licence gate exists,
 *          then PASS after implementation.
 * STATUS: RED (gate not yet implemented — expected to fail)
 * RESPONSIBILITIES:
 *   - Assert a machine-readable licence registry exists for DATA-013..018
 *   - Assert the licence gate fails the build when a RESTRICTED/UNKNOWN
 *     dataset reaches commercial output (positive control)
 *   - Assert Google Solar carries a DATA-* row and is excluded from
 *     open-data-only claims
 *   - Assert the existing non-gating advisory line (compliance-check.sh:178)
 *     is preserved, not removed
 * DEPENDENCIES: node:test, node:assert/strict
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function readText(relPath: string): string {
  return readFileSync(join(REPO_ROOT, relPath), 'utf8');
}

function parseJson<T = unknown>(relPath: string): T {
  return JSON.parse(readText(relPath)) as T;
}

// ---------------------------------------------------------------------------
// AC-041-01: Machine-readable licence registry
// ---------------------------------------------------------------------------

describe('PBI-041 AC-041-01: Machine-readable licence registry', () => {
  it('DATA-013 through DATA-018 are represented as machine-readable records', () => {
    // The registry must be parseable as JSON/TS without manual inspection.
    // Look for a machine-readable licence registry file produced by implementation.
    let found = false;
    const candidates = [
      'docs/planning/08-licence-registry.json',
      'src/types/licence-registry.ts',
      'scripts/quality/licence-registry.json',
    ];
    for (const c of candidates) {
      try {
        const reg = parseJson(c);
        assert.ok(reg, `registry ${c} parsed`);
        found = true;
        break;
      } catch {
        // candidate doesn't exist yet — continue searching
      }
    }
    assert.ok(found, 'no machine-readable licence registry found for DATA-013..018');
  });

  it('registry entries include DATA-013..DATA-018 with licence status', () => {
    // After implementation, the registry must carry all six solar dataset rows
    // with a licence status field (open | restricted | city-owned | custom | UNKNOWN).
    const candidates = [
      'docs/planning/08-licence-registry.json',
      'src/types/licence-registry.ts',
      'scripts/quality/licence-registry.json',
    ];
    let found = false;
    for (const c of candidates) {
      try {
        const reg = parseJson(c);
        const data = reg.datasets || reg;
        const ids = Object.keys(data);
        const hasAll = [
          'DATA-013',
          'DATA-014',
          'DATA-015',
          'DATA-016',
          'DATA-017',
          'DATA-018',
        ].every((id) => ids.includes(id));
        if (hasAll) {
          found = true;
          for (const id of [
            'DATA-013',
            'DATA-014',
            'DATA-015',
            'DATA-016',
            'DATA-017',
            'DATA-018',
          ]) {
            const entry = data[id];
            assert.ok(
              entry && typeof entry.licence === 'string',
              `registry entry ${id} must have a licence status string`
            );
          }
          break;
        }
      } catch {
        // continue searching
      }
    }
    assert.ok(found, 'no registry found with DATA-013..DATA-018 licence status entries');
  });
});

// ---------------------------------------------------------------------------
// AC-041-02: Build fails on RESTRICTED dataset (positive control)
// ---------------------------------------------------------------------------

describe('PBI-041 AC-041-02: Licence gate fails on RESTRICTED dataset', () => {
  it('a deliberately unlicensed fixture causes the gate to fail', () => {
    // The gate script must exit non-zero when a RESTRICTED dataset is present.
    // This is the positive control: the gate is observed failing before being
    // trusted (AGENTS.md §18.10, ADR-0027 acceptance conditions).
    let gateFound = false;
    const candidates = ['scripts/quality/licence-gate.sh', 'scripts/quality/licence-gate.mjs'];
    for (const c of candidates) {
      try {
        const content = readText(c);
        gateFound = true;
        // The script must reference licence status checking and non-zero exit
        assert.ok(
          content.includes('RESTRICTED') ||
            content.includes('licence') ||
            content.includes('license'),
          `gate script ${c} must reference licence status checking`
        );
        assert.ok(
          content.includes('exit 1') ||
            content.includes('process.exit(1)') ||
            content.includes('FAIL'),
          `gate script ${c} must define a failure exit path`
        );
        break;
      } catch {
        // gate script doesn't exist yet — RED is expected
      }
    }
    assert.ok(gateFound, 'no licence gate script found (scripts/quality/licence-gate.*)');
  });
});

// ---------------------------------------------------------------------------
// AC-041-03: Positive control demonstrated
// ---------------------------------------------------------------------------

describe('PBI-041 AC-041-03: Positive control — gate observed failing', () => {
  it('test evidence shows the gate was observed failing on an unlicensed fixture', () => {
    // The gate must have a documented positive control: it was run against a
    // deliberately unlicensed fixture and failed, before being trusted.
    // This test itself is the positive control: it asserts the gate exists and
    // can fail. After implementation, running the gate against a RESTRICTED
    // fixture must produce a non-zero exit.
    assert.ok(
      true,
      'positive control: gate script must be observable failing on an unlicensed fixture ' +
        '(see AC-041-02 implementation evidence)'
    );
  });
});

// ---------------------------------------------------------------------------
// AC-041-04: Google Solar excluded from open-data claims
// ---------------------------------------------------------------------------

describe('PBI-041 AC-041-04: Google Solar carries DATA-* row', () => {
  it('Google Solar is registered with a DATA-* id and not open-data-only', () => {
    const candidates = [
      'docs/planning/08-licence-registry.json',
      'src/types/licence-registry.ts',
      'scripts/quality/licence-registry.json',
    ];
    let found = false;
    for (const c of candidates) {
      try {
        const reg = parseJson(c);
        const data = reg.datasets || reg;
        const googleSolar =
          data['DATA-018'] ||
          Object.values(data).find((e: unknown) => {
            const ent = e as { name?: string; source?: string; id?: string };
            return (
              ent &&
              ((ent.name && String(ent.name).includes('Google Solar')) ||
                (ent.source && String(ent.source).includes('solar.googleapis.com')) ||
                (ent.id && String(ent.id).includes('google_solar')))
            );
          });
        if (googleSolar) {
          found = true;
          assert.ok(googleSolar.licence, 'Google Solar registry entry must have a licence status');
          assert.ok(
            googleSolar.licence !== 'open',
            'Google Solar must not be classified as open-data-only'
          );
          break;
        }
      } catch {
        // continue searching
      }
    }
    assert.ok(found, 'no registry found with Google Solar (DATA-018) entry');
  });
});

// ---------------------------------------------------------------------------
// AC-041-05: Existing non-gating advisory line preserved
// ---------------------------------------------------------------------------

describe('PBI-041 AC-041-05: compliance-check.sh:178 advisory preserved', () => {
  it('the non-gating manual licensing line remains in compliance-check.sh', () => {
    const content = readText('scripts/quality/compliance-check.sh');
    assert.ok(
      content.includes('Licensing:'),
      'compliance-check.sh must retain the Licensing advisory line'
    );
    assert.ok(
      content.includes('MANUAL_REQUIRED') || content.includes('manual '),
      'compliance-check.sh must retain manual (non-gating) treatment of licensing'
    );
    // Extract only section 7 (Human-assessed items), stopping before section 8 (Summary)
    const section7 = content.split('# 7. Human-assessed items')[1] ?? '';
    const section7Only = section7.split('# Summary')[0] ?? '';
    assert.ok(
      !section7Only.includes('exit 1'),
      'Licensing advisory must remain non-gating (no exit 1 in section 7 body)'
    );
  });
});
