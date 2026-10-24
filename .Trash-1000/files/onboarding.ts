/**
 * ============================================================
 * FILE: src/lib/onboarding.ts
 * PURPOSE:
 *   Deprecated onboarding provisioning service, neutralized as part of complete
 *   onboarding removal.
 * ============================================================
 */

export interface UserOnboardingPayload {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  tenantId?: string;
  tenantName?: string;
  role: 'tenant_admin' | 'standard_user' | 'analyst' | 'super_admin';
}

export async function provisionUserTenant(_payload: UserOnboardingPayload): Promise<void> {
  // Decommissioned: Onboarding flow has been completely removed.
  return Promise.resolve();
}
