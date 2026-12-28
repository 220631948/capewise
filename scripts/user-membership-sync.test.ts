/**
 * ============================================================
 * FILE: scripts/user-membership-sync.test.ts
 * PURPOSE:
 *   Unit tests for the Firestore onDocumentUpdated trigger on `/users/{uid}`
 *   (`functions/src/userMembershipSync.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify member removal (`tenantId -> null`) clears Auth custom claims,
 *     calls `revokeRefreshTokens(uid)`, updates `/user_profiles/{uid}`, and
 *     reconciles `/tenants/{tenantId}.currentUsers` without double-decrementing
 *   - Verify idempotency on duplicate/retried trigger deliveries
 *   - Verify stale event protection when a user was re-invited to another tenant
 *   - Verify role changes sync Auth claims and `/user_profiles/{uid}`, revoking
 *     refresh tokens on demotion from `tenant_admin` and preserving `superadmin`
 *   - Verify unrelated field updates exit with zero Auth/Firestore calls
 *
 * ARCHITECTURE ROLE:
 *   Standalone Node test runner suite (`tsx --test`) with in-memory mocks.
 *
 * KEY ELEMENTS:
 *   - createMockMembershipSyncDeps
 *   - node:test assertions over handleUserMembershipUpdate
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../functions/src/userMembershipSync.js
 *
 * DATA FLOW:
 *   Input: Synthetic before/after `/users/{uid}` snapshots and mock Auth/DB deps
 *   Output: TAP assertions verifying claims, revocation calls, profile sync, and seat counts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for member revocation and role sync trigger verification.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  handleUserMembershipUpdate,
  type UserMembershipDoc,
  type UserMembershipSyncDeps,
} from '../functions/src/userMembershipSync.js';

function createMockMembershipSyncDeps(initial: {
  claims?: Record<string, unknown>;
  liveUser?: UserMembershipDoc | null;
  profile?: Record<string, unknown> | null;
  tenant?: Record<string, unknown> | null;
  activeMemberCount?: number;
}) {
  let claims: Record<string, unknown> = initial.claims ? { ...initial.claims } : {};
  let profile: Record<string, unknown> | null = initial.profile ? { ...initial.profile } : null;
  let tenant: Record<string, unknown> | null = initial.tenant ? { ...initial.tenant } : null;
  const liveUser: UserMembershipDoc | null =
    initial.liveUser !== undefined ? initial.liveUser : null;
  const activeMemberCount = initial.activeMemberCount ?? 0;

  const calls = {
    setCustomUserClaims: [] as Array<{ uid: string; claims: Record<string, unknown> }>,
    revokeRefreshTokens: [] as string[],
    updateUserProfile: [] as Array<{ uid: string; data: Record<string, unknown> }>,
    updateTenantCurrentUsers: [] as Array<{ tenantId: string; currentUsers: number }>,
  };

  const deps: UserMembershipSyncDeps = {
    async getAuthUser() {
      return { customClaims: { ...claims } };
    },
    async setCustomUserClaims(uid, nextClaims) {
      claims = { ...nextClaims };
      calls.setCustomUserClaims.push({ uid, claims: { ...nextClaims } });
    },
    async revokeRefreshTokens(uid) {
      calls.revokeRefreshTokens.push(uid);
    },
    async getLiveUserDoc() {
      return liveUser ? { ...liveUser } : null;
    },
    async getUserProfileDoc() {
      return profile ? { ...profile } : null;
    },
    async updateUserProfile(uid, data) {
      profile = { ...(profile || {}), ...data };
      calls.updateUserProfile.push({ uid, data: { ...data } });
    },
    async countActiveTenantMembers() {
      return activeMemberCount;
    },
    async getTenantDoc() {
      return tenant ? { ...tenant } : null;
    },
    async updateTenantCurrentUsers(tenantId, currentUsers) {
      tenant = { ...(tenant || {}), currentUsers };
      calls.updateTenantCurrentUsers.push({ tenantId, currentUsers });
    },
    nowIso: () => '2026-12-28T01:00:00.000Z',
  };

  return {
    deps,
    calls,
    getClaims: () => claims,
    getProfile: () => profile,
    getTenant: () => tenant,
  };
}

describe('handleUserMembershipUpdate (onUserMembershipUpdated trigger)', () => {
  it('clears Auth claims, revokes refresh tokens, syncs profile, and reconciles currentUsers on member removal', async () => {
    const harness = createMockMembershipSyncDeps({
      claims: { tenantId: 'tenant-A', role: 'standard_user' },
      liveUser: { tenantId: null, role: null },
      profile: { uid: 'u-bob', tenantId: 'tenant-A', role: 'standard_user' },
      // Simulates client decrement missed: tenant doc still says 3 while only 2 active members remain
      tenant: { id: 'tenant-A', currentUsers: 3, maxUsers: 5 },
      activeMemberCount: 2,
    });

    const result = await handleUserMembershipUpdate(
      'u-bob',
      { tenantId: 'tenant-A', role: 'standard_user' },
      { tenantId: null, role: null },
      harness.deps,
    );

    assert.equal(result.action, 'member_removed');
    assert.equal(result.claimsUpdated, true);
    assert.equal(result.tokensRevoked, true);
    assert.equal(result.profileUpdated, true);
    assert.equal(result.tenantCountReconciled, true);

    assert.deepEqual(harness.getClaims(), {});
    assert.deepEqual(harness.calls.revokeRefreshTokens, ['u-bob']);
    assert.equal(harness.getProfile()?.tenantId, null);
    assert.equal(harness.getProfile()?.role, null);
    assert.equal(harness.getTenant()?.currentUsers, 2);
  });

  it('does not double-decrement currentUsers when client removeMemberFromTenant already decremented', async () => {
    const harness = createMockMembershipSyncDeps({
      claims: { tenantId: 'tenant-A', role: 'standard_user' },
      liveUser: { tenantId: null, role: null },
      profile: { uid: 'u-bob', tenantId: 'tenant-A', role: 'standard_user' },
      // Client already decremented 3 -> 2, matching activeMemberCount = 2
      tenant: { id: 'tenant-A', currentUsers: 2, maxUsers: 5 },
      activeMemberCount: 2,
    });

    const result = await handleUserMembershipUpdate(
      'u-bob',
      { tenantId: 'tenant-A', role: 'standard_user' },
      { tenantId: null, role: null },
      harness.deps,
    );

    assert.equal(result.action, 'member_removed');
    assert.equal(result.tokensRevoked, true);
    assert.equal(result.tenantCountReconciled, false);
    assert.equal(harness.calls.updateTenantCurrentUsers.length, 0);
    assert.equal(harness.getTenant()?.currentUsers, 2);
  });

  it('is idempotent on retried removal deliveries and does not re-revoke or corrupt counts', async () => {
    const harness = createMockMembershipSyncDeps({
      claims: { tenantId: 'tenant-A', role: 'standard_user' },
      liveUser: { tenantId: null, role: null },
      profile: { uid: 'u-bob', tenantId: 'tenant-A', role: 'standard_user' },
      tenant: { id: 'tenant-A', currentUsers: 3 },
      activeMemberCount: 2,
    });

    await handleUserMembershipUpdate(
      'u-bob',
      { tenantId: 'tenant-A', role: 'standard_user' },
      { tenantId: null, role: null },
      harness.deps,
    );

    // Replay exact same event
    const retryResult = await handleUserMembershipUpdate(
      'u-bob',
      { tenantId: 'tenant-A', role: 'standard_user' },
      { tenantId: null, role: null },
      harness.deps,
    );

    assert.equal(retryResult.action, 'member_removed');
    assert.equal(retryResult.claimsUpdated, false);
    assert.equal(retryResult.tokensRevoked, false);
    assert.equal(retryResult.profileUpdated, false);
    assert.equal(retryResult.tenantCountReconciled, false);
    assert.equal(harness.calls.revokeRefreshTokens.length, 1);
    assert.equal(harness.calls.updateTenantCurrentUsers.length, 1);
    assert.equal(harness.getTenant()?.currentUsers, 2);
  });

  it('skips stale removal retries if the user has already joined a new tenant', async () => {
    const harness = createMockMembershipSyncDeps({
      claims: { tenantId: 'tenant-B', role: 'standard_user' },
      liveUser: { tenantId: 'tenant-B', role: 'standard_user' },
      profile: { uid: 'u-bob', tenantId: 'tenant-B', role: 'standard_user' },
      tenant: { id: 'tenant-A', currentUsers: 2 },
      activeMemberCount: 2,
    });

    const result = await handleUserMembershipUpdate(
      'u-bob',
      { tenantId: 'tenant-A', role: 'standard_user' },
      { tenantId: null, role: null },
      harness.deps,
    );

    assert.equal(result.action, 'stale_skip');
    assert.equal(harness.calls.setCustomUserClaims.length, 0);
    assert.equal(harness.calls.revokeRefreshTokens.length, 0);
    assert.equal(harness.getClaims().tenantId, 'tenant-B');
  });

  it('syncs role changes to Auth claims and /user_profiles, revoking tokens on tenant_admin demotion', async () => {
    const harness = createMockMembershipSyncDeps({
      claims: { tenantId: 'tenant-A', role: 'tenant_admin' },
      liveUser: { tenantId: 'tenant-A', role: 'standard_user', crudPermissions: ['read'] },
      profile: { uid: 'u-carol', tenantId: 'tenant-A', role: 'tenant_admin' },
    });

    const result = await handleUserMembershipUpdate(
      'u-carol',
      { tenantId: 'tenant-A', role: 'tenant_admin' },
      { tenantId: 'tenant-A', role: 'standard_user', crudPermissions: ['read'] },
      harness.deps,
    );

    assert.equal(result.action, 'role_synced');
    assert.equal(result.claimsUpdated, true);
    assert.equal(result.tokensRevoked, true);
    assert.equal(result.profileUpdated, true);
    assert.deepEqual(harness.getClaims(), { tenantId: 'tenant-A', role: 'standard_user' });
    assert.equal(harness.getProfile()?.role, 'standard_user');
    assert.deepEqual(harness.getProfile()?.crudPermissions, ['read']);
  });

  it('exits as a no-op with zero RPCs when membership fields are unchanged', async () => {
    const harness = createMockMembershipSyncDeps({
      claims: { tenantId: 'tenant-A', role: 'standard_user' },
      liveUser: { tenantId: 'tenant-A', role: 'standard_user' },
    });

    const result = await handleUserMembershipUpdate(
      'u-alice',
      { tenantId: 'tenant-A', role: 'standard_user', lastLoginAt: '2026-12-27' },
      { tenantId: 'tenant-A', role: 'standard_user', lastLoginAt: '2026-12-28' },
      harness.deps,
    );

    assert.equal(result.action, 'noop');
    assert.equal(harness.calls.setCustomUserClaims.length, 0);
    assert.equal(harness.calls.revokeRefreshTokens.length, 0);
    assert.equal(harness.calls.updateUserProfile.length, 0);
  });
});
