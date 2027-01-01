/**
 * ============================================================
 * FILE: src/utils/__tests__/publicCtaRouting.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/utils/publicCtaRouting.ts covering guest,
 *   billing-admin, workspace-admin, and signed-in non-admin CTA targets,
 *   labels, and guidance notes for resolveSubscriptionPlanCta,
 *   resolveCreditPackCta, resolveApiKeyCta, and admin predicates.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite run by `npm run test:unit` and `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CREDIT_PACK_CATALOG, PLAN_CATALOG } from '@/services/billing/planCatalog';
import {
  isAuthenticatedBillingAdmin,
  isAuthenticatedWorkspaceAdmin,
  resolveApiKeyCta,
  resolveCreditPackCta,
  resolveSubscriptionPlanCta,
} from '@/utils/publicCtaRouting';
import {
  resolveCreditPackCta as pricingResolveCreditPackCta,
  resolveSubscriptionPlanCta as pricingResolveSubscriptionPlanCta,
} from '@/components/landing/PricingSection';

describe('publicCtaRouting shared helpers', () => {
  it('re-exports resolveSubscriptionPlanCta and resolveCreditPackCta from PricingSection for backward compatibility', () => {
    assert.strictEqual(pricingResolveSubscriptionPlanCta, resolveSubscriptionPlanCta);
    assert.strictEqual(pricingResolveCreditPackCta, resolveCreditPackCta);
  });

  it('evaluates isAuthenticatedBillingAdmin using user, canManageBilling(role), and manage_billing permission', () => {
    const fakeUser = { uid: 'u1' };

    assert.strictEqual(isAuthenticatedBillingAdmin(null), false);
    assert.strictEqual(isAuthenticatedBillingAdmin(undefined), false);
    assert.strictEqual(
      isAuthenticatedBillingAdmin({
        user: null,
        role: 'tenant_admin',
        hasPermission: () => true,
      }),
      false,
    );
    assert.strictEqual(
      isAuthenticatedBillingAdmin({
        user: fakeUser,
        role: 'standard_user',
        hasPermission: () => true,
      }),
      false,
    );
    assert.strictEqual(
      isAuthenticatedBillingAdmin({
        user: fakeUser,
        role: 'tenant_admin',
        hasPermission: () => false,
      }),
      false,
    );
    assert.strictEqual(
      isAuthenticatedBillingAdmin({
        user: fakeUser,
        role: 'tenant_admin',
      }),
      false,
    );
    assert.strictEqual(
      isAuthenticatedBillingAdmin({
        user: fakeUser,
        role: 'tenant_admin',
        hasPermission: null,
      }),
      false,
    );
    assert.strictEqual(
      isAuthenticatedBillingAdmin({
        user: fakeUser,
        role: 'tenant_admin',
        hasPermission: (perm) => perm === 'manage_billing',
      }),
      true,
    );
    assert.strictEqual(
      isAuthenticatedBillingAdmin({
        user: fakeUser,
        role: 'super_admin',
        hasPermission: (perm) => perm === 'manage_billing',
      }),
      true,
    );
  });

  it('evaluates isAuthenticatedWorkspaceAdmin matching TENANT_OR_SUPER_ADMIN', () => {
    const fakeUser = { uid: 'u1' };
    assert.strictEqual(isAuthenticatedWorkspaceAdmin(null), false);
    assert.strictEqual(isAuthenticatedWorkspaceAdmin({ user: null, role: 'tenant_admin' }), false);
    assert.strictEqual(isAuthenticatedWorkspaceAdmin({ user: fakeUser, role: 'standard_user' }), false);
    assert.strictEqual(isAuthenticatedWorkspaceAdmin({ user: fakeUser, role: 'tenant_admin' }), true);
    assert.strictEqual(isAuthenticatedWorkspaceAdmin({ user: fakeUser, role: 'super_admin' }), true);
  });

  it('resolves subscription plan CTAs for guest, billing admin, and signed-in non-admin', () => {
    // Guest — free vs paid monthly vs paid annual
    const guestFree = resolveSubscriptionPlanCta(PLAN_CATALOG.free, {
      isAuthenticated: false,
      isBillingAdmin: false,
    });
    assert.strictEqual(guestFree.to, '/sign-up');
    assert.strictEqual(guestFree.label, 'Start free pilot');

    const guestPro = resolveSubscriptionPlanCta(PLAN_CATALOG.pro, {
      isAuthenticated: false,
      isBillingAdmin: false,
    });
    assert.strictEqual(guestPro.to, '/sign-up?plan=pro');
    assert.strictEqual(guestPro.label, 'Start with Pro');

    const guestTeamAnnual = resolveSubscriptionPlanCta(PLAN_CATALOG.team, {
      isAuthenticated: false,
      isBillingAdmin: false,
      billingCycle: 'annual',
    });
    assert.strictEqual(guestTeamAnnual.to, '/sign-up?plan=team&cycle=annual');

    // Billing admin
    const adminFree = resolveSubscriptionPlanCta(PLAN_CATALOG.free, {
      isAuthenticated: true,
      isBillingAdmin: true,
    });
    assert.strictEqual(adminFree.to, '/app/settings?tab=billing');
    assert.strictEqual(adminFree.label, 'Manage in Billing');

    const adminTeam = resolveSubscriptionPlanCta(PLAN_CATALOG.team, {
      isAuthenticated: true,
      isBillingAdmin: true,
    });
    assert.strictEqual(adminTeam.to, '/app/settings?tab=billing&plan=team');
    assert.strictEqual(adminTeam.label, 'Choose Team');

    // Signed-in non-admin never routes to /app/settings
    const nonAdminPro = resolveSubscriptionPlanCta(PLAN_CATALOG.pro, {
      isAuthenticated: true,
      isBillingAdmin: false,
    });
    assert.strictEqual(nonAdminPro.to, '/app/map');
    assert.strictEqual(nonAdminPro.label, 'Open workspace');
    assert.ok(nonAdminPro.note.toLowerCase().includes('workspace admin'));
  });

  it('resolves credit pack CTAs for guest, billing admin, and signed-in non-admin', () => {
    const pack = CREDIT_PACK_CATALOG.pack_5;

    const guest = resolveCreditPackCta(pack, {
      isAuthenticated: false,
      isBillingAdmin: false,
    });
    assert.strictEqual(guest.to, '/sign-up?pack=pack_5');
    assert.strictEqual(guest.label, 'Get 5 credits');

    const admin = resolveCreditPackCta(pack, {
      isAuthenticated: true,
      isBillingAdmin: true,
    });
    assert.strictEqual(admin.to, '/app/settings?tab=billing&pack=pack_5');
    assert.strictEqual(admin.label, 'Buy 5 credits');

    const nonAdmin = resolveCreditPackCta(pack, {
      isAuthenticated: true,
      isBillingAdmin: false,
    });
    assert.strictEqual(nonAdmin.to, '/app/map');
    assert.strictEqual(nonAdmin.label, 'Open workspace');
    assert.ok(nonAdmin.note.toLowerCase().includes('workspace admin'));
  });

  it('resolves API key CTAs for guest, workspace admin, and signed-in non-admin', () => {
    const guestHero = resolveApiKeyCta({
      isAuthenticated: false,
      isWorkspaceAdmin: false,
    });
    assert.strictEqual(guestHero.to, '/sign-up?returnTo=%2Fapp%2Fsettings%3Ftab%3Dapi');
    assert.strictEqual(guestHero.label, 'Create Free Sandbox Key');

    const guestCard = resolveApiKeyCta({
      isAuthenticated: false,
      isWorkspaceAdmin: false,
      guestLabel: 'Start Free Sandbox',
    });
    assert.strictEqual(guestCard.to, '/sign-up?returnTo=%2Fapp%2Fsettings%3Ftab%3Dapi');
    assert.strictEqual(guestCard.label, 'Start Free Sandbox');

    const admin = resolveApiKeyCta({
      isAuthenticated: true,
      isWorkspaceAdmin: true,
    });
    assert.strictEqual(admin.to, '/app/settings?tab=api');
    assert.strictEqual(admin.label, 'Manage Workspace API Keys');

    const nonAdmin = resolveApiKeyCta({
      isAuthenticated: true,
      isWorkspaceAdmin: false,
    });
    assert.strictEqual(nonAdmin.to, '/app/map');
    assert.strictEqual(nonAdmin.label, 'Open workspace');
    assert.ok(nonAdmin.note.toLowerCase().includes('workspace admin'));
  });
});
