/**
 * ============================================================
 * FILE: scripts/claims-mutation.test.ts
 * PURPOSE:
 *   Test suite for Task 4: claimsMutation helper (preserves existing claims).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addPlanClaim } from '../src/server/claimsMutation.js';
import type { ClaimsMutationDeps } from '../src/server/claimsMutation.js';

test('addPlanClaim preserves existing role and tenantId', async () => {
  let savedClaims: Record<string, unknown> | null = null;

  const mockDeps: ClaimsMutationDeps = {
    getUser: async (_uid: string) => ({
      customClaims: {
        role: 'tenant_admin',
        tenantId: 'tenant-org-99',
      },
    }),
    setClaims: async (_uid: string, claims: Record<string, unknown>) => {
      savedClaims = claims;
    },
  };

  const updated = await addPlanClaim(mockDeps, 'user-123', 'pro');

  assert.equal(updated.plan, 'pro');
  assert.equal(updated.role, 'tenant_admin');
  assert.equal(updated.tenantId, 'tenant-org-99');
  assert.deepEqual(savedClaims, updated);
});

test('addPlanClaim initializes plan on user with no prior claims', async () => {
  let savedClaims: Record<string, unknown> | null = null;

  const mockDeps: ClaimsMutationDeps = {
    getUser: async (_uid: string) => ({
      customClaims: undefined,
    }),
    setClaims: async (_uid: string, claims: Record<string, unknown>) => {
      savedClaims = claims;
    },
  };

  const updated = await addPlanClaim(mockDeps, 'user-new', 'free');

  assert.equal(updated.plan, 'free');
  assert.deepEqual(savedClaims, { plan: 'free' });
});

test('addPlanClaim updates plan while leaving other metadata intact', async () => {
  const existing = {
    role: 'super_admin',
    tenantId: 'system',
    plan: 'enterprise',
    customFlag: true,
  };

  let savedClaims: Record<string, unknown> | null = null;

  const mockDeps: ClaimsMutationDeps = {
    getUser: async () => ({ customClaims: existing }),
    setClaims: async (_uid, claims) => {
      savedClaims = claims;
    },
  };

  const updated = await addPlanClaim(mockDeps, 'admin-1', 'pro');

  assert.equal(updated.plan, 'pro');
  assert.equal(updated.role, 'super_admin');
  assert.equal(updated.customFlag, true);
  assert.deepEqual(savedClaims, updated);
});
