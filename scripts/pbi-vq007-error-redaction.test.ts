/**
 * FILE: scripts/pbi-vq007-error-redaction.test.ts
 * PURPOSE: VQ-007 regression guard. Raw `err.message` in an HTTP response body
 *          leaks internal detail (upstream hosts, driver text, stack context)
 *          to clients. The 2026-11-16 remediation pass (68d0de67) converted 89
 *          sites but landed on a branch that never merged into trunk, so trunk
 *          served raw internal errors until this port.
 *
 *          Two layers of protection:
 *          1. Unit assertions on the helper's contract (5xx redaction in
 *             production, 4xx passthrough, non-production detail passthrough).
 *          2. A static sweep that fails when any NEW raw `error: err.message`
 *             reappears inside an HTTP response call, so the leak cannot
 *             silently return.
 *
 * Run: npx tsx --test scripts/pbi-vq007-error-redaction.test.ts
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { safeErrorMessage } from '../src/server/http/sendSafeError.ts';

/** Every file the port touched, kept in sync with the fix commit. */
const PORTED_FILES = [
  'server.ts',
  'src/server/routes/contextRoutes.ts',
  'src/server/routes/placesRoutes.ts',
  'src/server/routes/propertyNotesRoutes.ts',
  'src/services/solar/SolarSiteService.ts',
  'src/server/routes/authDiagnosticsRoutes.ts',
  'src/server/routes/fieldObservationsRoutes.ts',
  'src/server/routes/propertyLeadsRoutes.ts',
  'src/server/routes/earthEngineRoutes.ts',
  'src/server/routes/syncUserRoutes.ts',
];

/**
 * Sites that must keep raw detail, with the reason. Anything not listed here
 * that still carries `error: <expr>.message` inside a response call is a
 * regression.
 *
 * - server.ts 4xx branches: client-facing validation errors. The helper
 *   contract passes 4xx detail through unchanged by design.
 * - firestoreDiagnostics.ts is not in this list because it is a client-side
 *   diagnostics utility, not an HTTP response path, and is not swept.
 */
const DOCUMENTED_EXCLUSIONS: Array<{ file: string; marker: string; why: string }> = [
  {
    file: 'server.ts',
    marker: 'PQ_SUM_INTEGRITY_VIOLATION',
    why: '400 validation branch - client-facing detail passes through by contract',
  },
  {
    file: 'server.ts',
    marker: 'INVALID_SCHEME_NUMBER_FORMAT',
    why: '400 validation branch - client-facing detail passes through by contract',
  },
];

function read(file: string): string {
  return readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
}

describe('VQ-007 helper contract', () => {
  it('redacts 5xx detail in production', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const out = safeErrorMessage(new Error('ECONNREFUSED db-primary.internal:5432'), {
        status: 500,
        message: 'Internal error',
      });
      assert.equal(out, 'Internal error');
      assert.ok(!out.includes('db-primary'), 'must not leak the upstream host');
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it('passes 4xx detail through - client-facing by definition', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const out = safeErrorMessage(new Error('Site name is required'), { status: 400 });
      assert.equal(out, 'Site name is required');
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it('keeps full detail outside production for debugging', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      const out = safeErrorMessage(new Error('driver text'));
      assert.equal(out, 'driver text');
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it('never throws on a non-Error rejection value', () => {
    assert.equal(safeErrorMessage(undefined, { status: 500, message: 'Safe' }), 'Safe');
    assert.equal(safeErrorMessage({ message: 'shape' }, { status: 400 }), 'shape');
  });
});

describe('VQ-007 static sweep - no new raw error detail in response bodies', () => {
  it('leaks no un-excluded `error: err.message` inside HTTP response calls', () => {
    const leaks: string[] = [];

    for (const file of PORTED_FILES) {
      const src = read(file);
      const lines = src.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // Only the raw caught error is a leak. A deliberately mapped message
        // (`mapped.message` from an error mapper) is client-safe by design.
        if (!/error:\s*err\.message/.test(line)) continue;
        // Only response calls: res.status(...).json({ ... }) or res.json({ ... }).
        const isResponse =
          /res\.(status\([^)]*\)\.)?json\(\s*\{/.test(line) ||
          /res\.json\(\s*\{/.test(line) ||
          // multi-line object literal opened a few lines above
          lines
            .slice(Math.max(0, i - 4), i)
            .some((l) => /res\.(status\([^)]*\)\.)?json\(\s*\{/.test(l));
        if (!isResponse) continue;

        const context = lines.slice(Math.max(0, i - 12), i + 12).join('\n');
        const excluded = DOCUMENTED_EXCLUSIONS.some(
          (e) => e.file === file && context.includes(e.marker)
        );
        if (!excluded) leaks.push(`${file}:${i + 1}  ${line.trim()}`);
      }
    }

    assert.deepEqual(
      leaks,
      [],
      `raw error detail in HTTP responses (add a DOCUMENTED_EXCLUSIONS entry with a reason if intentional):\n${leaks.join('\n')}`
    );
  });
});
