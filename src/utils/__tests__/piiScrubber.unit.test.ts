/**
 * ============================================================
 * FILE: src/utils/__tests__/piiScrubber.unit.test.ts
 * PURPOSE:
 *   Unit and parity tests for the shared pure-TS PII scrubber
 *   (src/utils/piiScrubber.ts) and its Cloud Functions mirror
 *   (functions/src/piiScrubber.ts), plus denylist unification with
 *   src/server/middleware/llmPayloadScrubber.ts and
 *   src/services/geminiService.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify non-mutating recursive scrubbing of all SCRUB_KEYS
 *   - Verify free-text redaction of 13-digit SA IDs, emails, SA phone numbers,
 *     and control characters
 *   - Verify valid Cape Town ERF numbers, zoning codes, EPSG:4326 coordinates,
 *     and SG26 codes are NOT over-redacted
 *   - Verify strict parity between src/utils/piiScrubber.ts and
 *     functions/src/piiScrubber.ts (SCRUB_KEYS, PII_PATTERNS, PII_REDACTION_TOKENS)
 *   - Verify zero framework/external imports in src/utils/piiScrubber.ts and
 *     functions/src/piiScrubber.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added linear-time ReDoS regression tests for PII_PATTERNS.email.
 *   - 2026-12-28: Initial test suite for shared pure-TS PII scrubber and parity gate.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SCRUB_KEYS,
  PII_PATTERNS,
  PII_REDACTION_TOKENS,
  stripControlChars,
  scrubPiiText,
  scrubPiiObject,
} from '../piiScrubber.ts';
import {
  SCRUB_KEYS as FUNCTIONS_SCRUB_KEYS,
  PII_PATTERNS as FUNCTIONS_PII_PATTERNS,
  PII_REDACTION_TOKENS as FUNCTIONS_PII_REDACTION_TOKENS,
  scrubPiiText as functionsScrubPiiText,
  scrubPiiObject as functionsScrubPiiObject,
} from '../../../functions/src/piiScrubber.ts';
import { SCRUB_KEYS as SERVER_SCRUB_KEYS } from '../../server/middleware/llmPayloadScrubber.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');

describe('src/utils/piiScrubber — object scrubbing', () => {
  it('recursively removes every SCRUB_KEYS field without mutating the input', () => {
    const original = {
      type: 'Feature',
      id: 'parcel-1029',
      properties: {
        erfNumber: '1029',
        suburb: 'Cafda Village',
        zoningCode: 'SR1',
        owner: 'Jan van der Merwe',
        ownerName: 'Jan van der Merwe',
        ownerType: 'Private',
        ownershipCategory: 'Freehold',
        idNumber: '8001015009087',
        owner_id: 'owner-uid-42',
        owner_email: 'jan@example.test',
        titleDeedNumber: 'T12345/2018',
        bondAmount: 950000,
        marketValue: 1450000,
        purchasePrice: 1200000,
        nested: {
          owner: 'Nested Owner',
          keep: 'preserved',
        },
        history: [
          { year: 2024, purchasePrice: 1100000, ownerName: 'Prev Owner' },
          { year: 2025, zoningCode: 'SR1' },
        ],
      },
      geometry: {
        type: 'Point',
        coordinates: [18.472, -34.058],
      },
    };

    const snapshot = JSON.stringify(original);
    const cleaned = scrubPiiObject(original);

    // Original must NOT be mutated
    assert.equal(JSON.stringify(original), snapshot);
    assert.notEqual(cleaned, original);

    const props = cleaned.properties as Record<string, unknown>;
    for (const key of SCRUB_KEYS) {
      assert.equal(key in props, false, `expected ${key} to be stripped`);
    }
    assert.equal('owner' in (props.nested as Record<string, unknown>), false);
    assert.equal((props.nested as Record<string, unknown>).keep, 'preserved');
    assert.equal('purchasePrice' in (props.history as Array<Record<string, unknown>>)[0], false);
    assert.equal('ownerName' in (props.history as Array<Record<string, unknown>>)[0], false);
    assert.equal((props.history as Array<Record<string, unknown>>)[0].year, 2024);

    // Non-PII fields survive
    assert.equal(props.erfNumber, '1029');
    assert.equal(props.suburb, 'Cafda Village');
    assert.equal(props.zoningCode, 'SR1');
    assert.deepEqual(cleaned.geometry.coordinates, [18.472, -34.058]);
  });

  it('handles null, undefined, primitives, Dates, and circular references safely', () => {
    assert.equal(scrubPiiObject(null), null);
    assert.equal(scrubPiiObject(undefined), undefined);
    assert.equal(scrubPiiObject('hello'), 'hello');
    assert.equal(scrubPiiObject(42), 42);

    const dt = new Date('2026-01-01T00:00:00.000Z');
    const scrubbedDate = scrubPiiObject(dt);
    assert.ok(scrubbedDate instanceof Date);
    assert.equal(scrubbedDate.getTime(), dt.getTime());

    const cyclic: Record<string, unknown> = { erfNumber: '1029', owner: 'Secret' };
    cyclic.self = cyclic;
    const cleaned = scrubPiiObject(cyclic);
    assert.equal(cleaned.erfNumber, '1029');
    assert.equal('owner' in cleaned, false);
    assert.equal(cleaned.self, cleaned);
  });
});

describe('src/utils/piiScrubber — free-text scrubbing', () => {
  it('strips ASCII control chars and redacts SA IDs, emails, and SA phone numbers', () => {
    const raw =
      'Check\u0000 Erf 1029\u0007 for ID 8001015009087, email analyst.user+1@example.co.za, ' +
      'mobile +27 82 123 4567, alt 021-555-1234, and 0821234567.';
    const cleaned = scrubPiiText(raw);

    assert.equal(cleaned.includes('\u0000'), false);
    assert.equal(cleaned.includes('\u0007'), false);
    assert.equal(cleaned.includes('8001015009087'), false);
    assert.equal(cleaned.includes('analyst.user+1@example.co.za'), false);
    assert.equal(cleaned.includes('82 123 4567'), false);
    assert.equal(cleaned.includes('021-555-1234'), false);
    assert.equal(cleaned.includes('0821234567'), false);

    assert.ok(cleaned.includes(PII_REDACTION_TOKENS.id));
    assert.ok(cleaned.includes(PII_REDACTION_TOKENS.email));
    assert.ok(cleaned.includes(PII_REDACTION_TOKENS.phone));
    assert.ok(cleaned.includes('Erf 1029'));
  });

  it('does not over-redact valid Cape Town ERF numbers, zoning codes, EPSG:4326 coordinates, or SG26 codes', () => {
    const safeSpatialText =
      'Analyze Erf 1029 and Erf 167890-RE (SG26 C01600070000102900000) zoned SR1 / GR2 / GB7 / MU2 ' +
      'at [18.4720012345, -34.0580123456] within 500m radius.';
    assert.equal(scrubPiiText(safeSpatialText), safeSpatialText);
    assert.equal(stripControlChars('line1\n\tline2\r\n'), 'line1\n\tline2\r\n');
  });

  it('completes in linear time on adversarial ReDoS inputs (repeated % and dots)', () => {
    const adversarialCases = [
      '%'.repeat(50_000),
      `a@${'.'.repeat(50_000)}!`,
      `a@${'a1.'.repeat(25_000)}!`,
    ];

    for (const payload of adversarialCases) {
      const start = performance.now();
      const coreResult = scrubPiiText(payload);
      const fnResult = functionsScrubPiiText(payload);
      const elapsedMs = performance.now() - start;

      assert.equal(coreResult, payload);
      assert.equal(fnResult, payload);
      assert.ok(
        elapsedMs < 250,
        `expected linear-time scrubbing (<250ms), took ${elapsedMs.toFixed(2)}ms`
      );
    }
  });
});

describe('Parity & purity — src/utils/piiScrubber.ts vs functions/src/piiScrubber.ts', () => {
  it('maintains exact SCRUB_KEYS parity across core, functions, and server middleware', () => {
    const coreKeys = Array.from(SCRUB_KEYS).sort();
    const fnKeys = Array.from(FUNCTIONS_SCRUB_KEYS).sort();
    const serverKeys = Array.from(SERVER_SCRUB_KEYS).sort();

    assert.deepEqual(fnKeys, coreKeys, 'functions/src/piiScrubber.ts SCRUB_KEYS drifted from core');
    assert.deepEqual(serverKeys, coreKeys, 'llmPayloadScrubber.ts SCRUB_KEYS drifted from core');
  });

  it('maintains exact PII_PATTERNS and PII_REDACTION_TOKENS parity between core and functions', () => {
    assert.deepEqual(Object.keys(FUNCTIONS_PII_PATTERNS).sort(), Object.keys(PII_PATTERNS).sort());

    for (const key of Object.keys(PII_PATTERNS) as Array<keyof typeof PII_PATTERNS>) {
      assert.equal(
        FUNCTIONS_PII_PATTERNS[key].source,
        PII_PATTERNS[key].source,
        `functions/src/piiScrubber.ts pattern ${key}.source drifted from core`
      );
      assert.equal(
        FUNCTIONS_PII_PATTERNS[key].flags,
        PII_PATTERNS[key].flags,
        `functions/src/piiScrubber.ts pattern ${key}.flags drifted from core`
      );
    }

    assert.deepEqual(FUNCTIONS_PII_REDACTION_TOKENS, PII_REDACTION_TOKENS);

    // Behavioral parity smoke check
    const sample = 'Owner ID 9002025009087, mail test@example.test, tel +27 82 555 0199 for Erf 1029';
    assert.equal(functionsScrubPiiText(sample), scrubPiiText(sample));

    const objSample = { erfNumber: '1029', owner: 'Private', nested: { titleDeedNumber: 'T999' } };
    assert.deepEqual(functionsScrubPiiObject(objSample), scrubPiiObject(objSample));
  });

  it('enforces zero framework or external imports in both pure-TS scrubber modules', () => {
    for (const relPath of ['src/utils/piiScrubber.ts', 'functions/src/piiScrubber.ts']) {
      const source = readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
      assert.equal(
        /^\s*import\s/m.test(source),
        false,
        `${relPath} must remain a zero-import pure-TypeScript module`
      );
      assert.equal(
        /require\s*\(/.test(source),
        false,
        `${relPath} must not use require()`
      );
    }
  });
});
