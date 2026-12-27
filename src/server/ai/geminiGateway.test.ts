/**
 * ============================================================
 * FILE: src/server/ai/geminiGateway.test.ts
 * PURPOSE:
 *   Unit tests for the shared server-side Gemini gateway helper
 *   (`src/server/ai/geminiGateway.ts`) and advanced AI entitlement
 *   logic (`checkAdvancedAiEntitlement` in `src/server/requireEntitlement.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify strict client model allowlist and server model allowlist
 *   - Verify systemInstruction and activeLayerIds bounds
 *   - Verify positive maxOutputTokens ceiling (including with thinking enabled)
 *   - Verify fail-closed tenant quota gate (503 unavailable, 429 exceeded)
 *   - Verify advanced AI entitlement gating for standard_user vs pro/admin
 *
 * ARCHITECTURE ROLE:
 *   Hermetic offline unit test suite run via `npx tsx --test`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./geminiGateway.ts
 *   - ../requireEntitlement.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created with shared Gemini gateway helper.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GEMINI_MODEL,
  MAX_SYSTEM_INSTRUCTION_LENGTH,
  MAX_ACTIVE_LAYER_IDS,
  MAX_ACTIVE_LAYER_ID_LENGTH,
  MAX_OUTPUT_TOKENS_CEILING,
  THINKING_MAX_OUTPUT_TOKENS,
  DEFAULT_MAX_OUTPUT_TOKENS,
  validateClientModel,
  validateSystemInstruction,
  validateActiveLayerIds,
  enforceOutputTokenCeiling,
  enforceTenantQuotaGate,
  generateContentViaGateway,
} from './geminiGateway.ts';
import type { SubscriptionRecord } from '../../services/billing/types.ts';
import { checkAdvancedAiEntitlement } from '../requireEntitlement.ts';

test('validateClientModel defaults omitted model and rejects unallowlisted or non-string models', () => {
  assert.deepEqual(validateClientModel(undefined), { ok: true, value: DEFAULT_GEMINI_MODEL });
  assert.deepEqual(validateClientModel(''), { ok: true, value: DEFAULT_GEMINI_MODEL });
  assert.deepEqual(validateClientModel('gemini-2.5-flash'), { ok: true, value: 'gemini-2.5-flash' });
  assert.deepEqual(validateClientModel('gemini-2.5-flash-lite'), { ok: true, value: 'gemini-2.5-flash-lite' });
  assert.deepEqual(validateClientModel('gemini-3-flash-preview'), { ok: true, value: 'gemini-3-flash-preview' });

  assert.equal(validateClientModel('arbitrary-client-model-marker').ok, false);
  assert.equal(validateClientModel('gemini-3.1-pro-preview').ok, false);
  assert.equal(validateClientModel(123).ok, false);
});

test('validateSystemInstruction enforces string type and 2000-character limit', () => {
  assert.deepEqual(validateSystemInstruction(undefined), { ok: true, value: null });
  assert.deepEqual(validateSystemInstruction('Be concise.'), { ok: true, value: 'Be concise.' });
  assert.equal(validateSystemInstruction('a'.repeat(MAX_SYSTEM_INSTRUCTION_LENGTH)).ok, true);
  assert.equal(validateSystemInstruction('a'.repeat(MAX_SYSTEM_INSTRUCTION_LENGTH + 1)).ok, false);
  assert.equal(validateSystemInstruction({ nested: true }).ok, false);
});

test('validateActiveLayerIds enforces array of strings, max 32 items, and max 64 chars per item', () => {
  assert.deepEqual(validateActiveLayerIds(undefined), { ok: true, value: [] });
  assert.deepEqual(validateActiveLayerIds(['zoning', 'parcels']), { ok: true, value: ['zoning', 'parcels'] });

  const exact32 = Array.from({ length: MAX_ACTIVE_LAYER_IDS }, (_, i) => `layer_${i}`);
  assert.equal(validateActiveLayerIds(exact32).ok, true);

  const over32 = Array.from({ length: MAX_ACTIVE_LAYER_IDS + 1 }, (_, i) => `layer_${i}`);
  assert.equal(validateActiveLayerIds(over32).ok, false);

  assert.equal(validateActiveLayerIds(['x'.repeat(MAX_ACTIVE_LAYER_ID_LENGTH)]).ok, true);
  assert.equal(validateActiveLayerIds(['x'.repeat(MAX_ACTIVE_LAYER_ID_LENGTH + 1)]).ok, false);
  assert.equal(validateActiveLayerIds([123]).ok, false);
});

test('enforceOutputTokenCeiling always sets a positive maxOutputTokens ceiling even when thinking is enabled', () => {
  const normal = enforceOutputTokenCeiling({});
  assert.equal(normal.maxOutputTokens, DEFAULT_MAX_OUTPUT_TOKENS);

  const thinking = enforceOutputTokenCeiling({ thinkingConfig: { thinkingBudgetTokens: 1024 } }, { thinkingEnabled: true });
  assert.equal(thinking.maxOutputTokens, THINKING_MAX_OUTPUT_TOKENS);
  assert.ok(Number(thinking.maxOutputTokens) > 0);
  assert.ok(Number(thinking.maxOutputTokens) <= MAX_OUTPUT_TOKENS_CEILING);

  const clamped = enforceOutputTokenCeiling({ maxOutputTokens: 999_999 });
  assert.equal(clamped.maxOutputTokens, MAX_OUTPUT_TOKENS_CEILING);

  const negative = enforceOutputTokenCeiling({ maxOutputTokens: -10 });
  assert.equal(negative.maxOutputTokens, DEFAULT_MAX_OUTPUT_TOKENS);
});

test('generateContentViaGateway rejects disallowed server models before SDK call', async () => {
  await assert.rejects(
    () =>
      generateContentViaGateway({
        apiKey: 'offline-test-key',
        model: 'arbitrary-client-model-marker',
        contents: 'ping',
      }),
    /Disallowed Gemini model/i,
  );
});

test('enforceTenantQuotaGate fails closed with 503 when db is null or throws, and returns 429 at daily limit', async () => {
  const nullDecision = await enforceTenantQuotaGate(null, 'tenant-a');
  assert.equal(nullDecision.allowed, false);
  if (!nullDecision.allowed) {
    assert.equal(nullDecision.status, 503);
    assert.equal(nullDecision.body.code, 'TENANT_QUOTA_UNAVAILABLE');
  }

  const failingDb = {
    collection: () => ({
      doc: () => ({
        get: async () => {
          throw new Error('UNAVAILABLE');
        },
      }),
    }),
  } as unknown as Parameters<typeof enforceTenantQuotaGate>[0];
  const errDecision = await enforceTenantQuotaGate(failingDb, 'tenant-a');
  assert.equal(errDecision.allowed, false);
  if (!errDecision.allowed) {
    assert.equal(errDecision.status, 503);
    assert.equal(errDecision.body.code, 'TENANT_QUOTA_UNAVAILABLE');
  }

  const exceededDb = {
    collection: () => ({
      doc: () => ({
        get: async () => ({ exists: true, data: () => ({ geminiCalls: 50 }) }),
      }),
    }),
  } as unknown as Parameters<typeof enforceTenantQuotaGate>[0];
  const limitDecision = await enforceTenantQuotaGate(exceededDb, 'tenant-a');
  assert.equal(limitDecision.allowed, false);
  if (!limitDecision.allowed) {
    assert.equal(limitDecision.status, 429);
    assert.equal(limitDecision.body.quotaExceeded, true);
  }
});

test('checkAdvancedAiEntitlement rejects unentitled standard_user with 403 and allows pro/admin callers', async () => {
  const denied = await checkAdvancedAiEntitlement({
    decodedToken: { uid: 'u1', role: 'standard_user', plan: 'free', tenantId: 't1' },
    getSubscription: async () => ({ planId: 'free', status: 'active' } as SubscriptionRecord),
  });
  assert.equal(denied.allowed, false);
  if (!denied.allowed) {
    assert.equal(denied.status, 403);
    assert.equal(denied.code, 'FEATURE_ENTITLEMENT_REQUIRED');
  }

  const proToken = await checkAdvancedAiEntitlement({
    decodedToken: { uid: 'u2', role: 'standard_user', plan: 'pro', tenantId: 't1' },
  });
  assert.equal(proToken.allowed, true);

  const proSub = await checkAdvancedAiEntitlement({
    decodedToken: { uid: 'u3', role: 'standard_user', tenantId: 't1' },
    getSubscription: async () => ({ planId: 'enterprise', status: 'active' } as SubscriptionRecord),
  });
  assert.equal(proSub.allowed, true);

  const admin = await checkAdvancedAiEntitlement({
    decodedToken: { uid: 'u4', role: 'tenant_admin', tenantId: 't1' },
  });
  assert.equal(admin.allowed, true);

  const storeError = await checkAdvancedAiEntitlement({
    decodedToken: { uid: 'u5', role: 'standard_user', tenantId: 't1' },
    getSubscription: async () => {
      throw new Error('Firestore unreachable');
    },
  });
  assert.equal(storeError.allowed, false);
  if (!storeError.allowed) {
    assert.equal(storeError.status, 503);
    assert.equal(storeError.code, 'ENTITLEMENT_UNAVAILABLE');
  }
});
