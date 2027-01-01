/**
 * ============================================================
 * FILE: src/agent-core/__tests__/normalizeZoningCode.test.ts
 * PURPOSE:
 *   Unit tests for the shared normalizeZoningCode helper under
 *   src/agent-core/tools/normalizeZoningCode.ts and fail-closed
 *   coct_municipal_rates integration with 'unknown' zoning inputs.
 *
 * RESPONSIBILITIES:
 *   - Verify trimmed string normalization, blank-value handling, and
 *     non-string/nullish input rejection.
 *   - Verify object key precedence (zoneCode ?? CODE ?? ZONING_CODE)
 *     including nullish-coalescing preservation on non-string candidates.
 *   - Verify default case-insensitive 'unknown' rejection and
 *     { rejectUnknown: false } pass-through semantics.
 *   - Verify coct_municipal_rates continues to pass 'unknown'/'UNKNOWN'
 *     to fail-closed classifyCoctZoning rather than defaulting to residential.
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test unit suite for agent-core tool utilities.
 *
 * KEY ELEMENTS:
 *   - normalizeZoningCode unit test suite
 *   - coct_municipal_rates fail-closed 'unknown' regression check
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../tools/normalizeZoningCode.ts
 *   - ../index.ts
 *
 * DATA FLOW:
 *   Input: Raw string, object, and invalid zoning inputs.
 *   Output: Assertions verifying normalized string | null values and fail-closed errors.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created unit test suite for consolidated normalizeZoningCode helper.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeZoningCode,
  type NormalizeZoningCodeOptions,
  type ZoningCodeSource,
} from '../tools/normalizeZoningCode.ts';
import {
  createDefaultRegistry,
  findTool,
  type AgentEngineDeps,
  type AgentToolContext,
} from '../index.ts';

function makeDeps(): AgentEngineDeps {
  return {
    fetch: (async () => {
      throw new Error('Zero-egress Tier-0 tools must not invoke fetch');
    }) as unknown as typeof fetch,
    now: () => new Date('2027-01-01T00:00:00.000Z'),
    newId: () => 'normalize-zoning-test-id',
  };
}

const TEST_CTX: AgentToolContext = {
  userId: 'planner-1',
  tenantId: 'tenant-coct',
  sessionId: 'sess-1',
  traceId: 'trace-zoning-1',
  budgetRemainingCent: 500,
};

describe('normalizeZoningCode', () => {
  it('trims valid string inputs', () => {
    assert.equal(normalizeZoningCode('GR2'), 'GR2');
    assert.equal(normalizeZoningCode('  SR1  '), 'SR1');
    assert.equal(normalizeZoningCode('\tMU2\n'), 'MU2');
  });

  it('returns null for blank strings and non-string primitives', () => {
    assert.equal(normalizeZoningCode(''), null);
    assert.equal(normalizeZoningCode('   \t\n '), null);
    assert.equal(normalizeZoningCode(null), null);
    assert.equal(normalizeZoningCode(undefined), null);
    assert.equal(normalizeZoningCode(123), null);
    assert.equal(normalizeZoningCode(true), null);
    assert.equal(normalizeZoningCode(false), null);
    assert.equal(normalizeZoningCode([]), null);
    assert.equal(normalizeZoningCode({}), null);
  });

  it('respects object key precedence (zoneCode ?? CODE ?? ZONING_CODE)', () => {
    const allThree: ZoningCodeSource = {
      zoneCode: ' SR1 ',
      CODE: 'GR2',
      ZONING_CODE: 'GB1',
    };
    assert.equal(normalizeZoningCode(allThree), 'SR1');

    assert.equal(
      normalizeZoningCode({ zoneCode: null, CODE: ' GR2 ', ZONING_CODE: 'GB1' }),
      'GR2'
    );
    assert.equal(
      normalizeZoningCode({ CODE: null, ZONING_CODE: ' GB1 ' }),
      'GB1'
    );
    assert.equal(
      normalizeZoningCode(
        Object.fromEntries([
          ['zoneCode', undefined],
          ['CODE', null],
          ['ZONING_CODE', ' GB1 '],
        ])
      ),
      'GB1'
    );
    assert.equal(normalizeZoningCode({ ZONING_CODE: 'GI1' }), 'GI1');
  });

  it('preserves nullish-coalescing precedence when first non-nullish object field is not a valid string', () => {
    assert.equal(normalizeZoningCode({ zoneCode: 123, CODE: 'GR2' }), null);
    assert.equal(normalizeZoningCode({ zoneCode: '', CODE: 'GR2' }), null);
    assert.equal(normalizeZoningCode({ zoneCode: '   ', CODE: 'GR2' }), null);
    assert.equal(normalizeZoningCode({ CODE: 456, ZONING_CODE: 'GB1' }), null);
    assert.equal(normalizeZoningCode({ ZONING_CODE: false }), null);
  });

  it('rejects case-insensitive "unknown" by default for strings and objects', () => {
    assert.equal(normalizeZoningCode('unknown'), null);
    assert.equal(normalizeZoningCode('UNKNOWN'), null);
    assert.equal(normalizeZoningCode('  UnKnOwN  '), null);
    assert.equal(normalizeZoningCode({ zoneCode: 'unknown' }), null);
    assert.equal(normalizeZoningCode({ CODE: ' UNKNOWN ' }), null);
    assert.equal(normalizeZoningCode({ ZONING_CODE: 'Unknown' }), null);
    assert.equal(
      normalizeZoningCode('unknown', { rejectUnknown: true }),
      null
    );
  });

  it('preserves "unknown" when rejectUnknown is false while still rejecting blanks and non-strings', () => {
    const opts: NormalizeZoningCodeOptions = { rejectUnknown: false };
    assert.equal(normalizeZoningCode('unknown', opts), 'unknown');
    assert.equal(normalizeZoningCode('  UNKNOWN  ', opts), 'UNKNOWN');
    assert.equal(normalizeZoningCode({ zoneCode: ' Unknown ' }, opts), 'Unknown');
    assert.equal(normalizeZoningCode({ CODE: 'unknown' }, opts), 'unknown');
    assert.equal(normalizeZoningCode('   ', opts), null);
    assert.equal(normalizeZoningCode({ zoneCode: 123, CODE: 'GR2' }, opts), null);
  });

  it('keeps coct_municipal_rates fail-closed when zoningCode is "unknown" or "UNKNOWN" without explicit category', async () => {
    const registry = createDefaultRegistry(makeDeps());
    const tool = findTool(registry, 'coct_municipal_rates');

    for (const rawZoning of ['unknown', 'UNKNOWN', { zoneCode: 'UNKNOWN' }]) {
      await assert.rejects(
        () =>
          Promise.resolve(
            tool.handler(
              {
                marketValueZar: 2_500_000,
                zoningCode: rawZoning,
              },
              TEST_CTX
            )
          ),
        /gated pending statutory verification|unrecognized/i
      );
    }
  });
});
