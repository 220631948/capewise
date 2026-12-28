/**
 * ============================================================
 * FILE: src/services/__tests__/valuationAppealService.entitlement.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying ValuationAppealService.generateMpraObjectionPacket
 *   preserves HTTP 402/403 status codes and structured server error codes
 *   (SUBSCRIPTION_REQUIRED, SUBSCRIPTION_INACTIVE, TIER_UPGRADE_REQUIRED,
 *   QUOTA_EXHAUSTED, TENANT_REQUIRED) via EntitlementApiError.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  EntitlementApiError,
  ValuationAppealService,
  isEntitlementApiError,
} from '@/services/valuationAppealService';
import type { MpraObjectionPayload } from '@/types/valuationAppeal';

const SAMPLE_PAYLOAD: MpraObjectionPayload = {
  formType: 'FORM_A_RESIDENTIAL',
  erfNumber: '1029',
  suburb: 'Retreat',
  streetAddress: '5 Retreat Road, Cape Town',
  objector: {
    fullName: 'Test Owner',
    idOrRegistrationNumber: '8001015009087',
    role: 'OWNER',
    contactPhone: '+27 21 400 1111',
    emailAddress: 'test@capewise.test',
    postalAddress: '5 Retreat Road, Cape Town',
  },
  rollValuationZar: 1850000,
  proposedValuationZar: 1500000,
  currentRatesMonthlyZar: 813.75,
  proposedRatesMonthlyZar: 630,
  selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
  motivationNarrative: 'Comparable sales support a lower valuation.',
  selectedComparables: [],
  coordinates: [18.4725, -34.0542],
};

async function withMockFetch(
  status: number,
  body: Record<string, unknown>,
  fn: () => Promise<void>
): Promise<void> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

describe('ValuationAppealService.generateMpraObjectionPacket entitlement error preservation', () => {
  const entitlementCases: Array<{
    status: number;
    code: string;
    extra?: Record<string, unknown>;
  }> = [
    { status: 402, code: 'SUBSCRIPTION_REQUIRED', extra: { feature: 'objection-pack' } },
    { status: 402, code: 'SUBSCRIPTION_INACTIVE', extra: { status: 'past_due', feature: 'objection-pack' } },
    {
      status: 402,
      code: 'TIER_UPGRADE_REQUIRED',
      extra: { currentTier: 'free', requiredTier: 'pro' },
    },
    {
      status: 402,
      code: 'QUOTA_EXHAUSTED',
      extra: { exportsUsed: 50, exportQuota: 50, currentPeriodEnd: '2026-12-31T23:59:59Z' },
    },
    { status: 403, code: 'TENANT_REQUIRED' },
  ];

  for (const tc of entitlementCases) {
    it(`preserves HTTP ${tc.status} and ${tc.code} in EntitlementApiError`, async () => {
      await withMockFetch(
        tc.status,
        {
          error: `Blocked with ${tc.code}`,
          code: tc.code,
          ...(tc.extra ?? {}),
        },
        async () => {
          let caught: unknown = null;
          try {
            await ValuationAppealService.generateMpraObjectionPacket(SAMPLE_PAYLOAD);
          } catch (err) {
            caught = err;
          }

          assert.ok(isEntitlementApiError(caught), `Expected EntitlementApiError for ${tc.code}`);
          assert.ok(caught instanceof EntitlementApiError);
          assert.equal(caught.status, tc.status);
          assert.equal(caught.code, tc.code);
          assert.equal(caught.message, `Blocked with ${tc.code}`);

          if (tc.code === 'QUOTA_EXHAUSTED') {
            assert.equal(caught.exportsUsed, 50);
            assert.equal(caught.exportQuota, 50);
          }
          if (tc.code === 'TIER_UPGRADE_REQUIRED') {
            assert.equal(caught.currentTier, 'free');
            assert.equal(caught.requiredTier, 'pro');
          }
        }
      );
    });
  }

  it('throws a plain Error (not EntitlementApiError) on HTTP 500 server failures', async () => {
    await withMockFetch(500, { error: 'Internal PDF failure' }, async () => {
      let caught: unknown = null;
      try {
        await ValuationAppealService.generateMpraObjectionPacket(SAMPLE_PAYLOAD);
      } catch (err) {
        caught = err;
      }

      assert.ok(caught instanceof Error);
      assert.equal(isEntitlementApiError(caught), false);
      assert.equal(caught.message, 'Internal PDF failure');
    });
  });
});
