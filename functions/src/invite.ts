/**
 * ============================================================
 * FILE: functions/src/invite.ts
 * PURPOSE:
 *   Callable Cloud Function `validateInviteCode` that lets an
 *   authenticated user redeem a tenant invitation code. It validates
 *   the code, atomically claims it, and provisions the user's
 *   tenantId + role both as Auth custom claims (preserving existing
 *   claims) and in Firestore.
 *
 * RESPONSIBILITIES:
 *   - Enforce authentication (rejects unauthenticated callers)
 *   - Validate the invite code shape (string, non-empty, trimmed + uppercased)
 *   - Load the invite from `tenant_invites/{cleanCode}` and enforce:
 *     exists, active flag, expiry timestamp, maxClaims ceiling, and
 *     per-user uniqueness via the claimedBy array
 *   - Atomically increment claimsCount and arrayUnion the uid on success
 *   - Fetch existing Auth custom claims and merge tenantId + role
 *     so existing claims (`isSuperAdmin`, `plan`, etc.) are preserved
 *   - Sync `users/{uid}`, `user_profiles/{uid}`, and `layer_preferences/{uid}`
 *   - Map every failure to a typed HttpsError code
 *
 * ARCHITECTURE ROLE:
 *   Onboarding entry point for the multi-tenant access model. Together
 *   with the claim-assignment logic it is the mechanism that grants a
 *   user their tenant container and role (standard_user default) —
 *   the same role values the security rules / role model rely on.
 *
 * KEY ELEMENTS:
 *   - validateInviteCode — exported onCall v2 function
 *   - mergeInviteCustomClaims — testable helper merging existing claims
 *   - `tenant_invites` collection (read + claim counters)
 *   - `user_profiles` collection (role/tenantId sync)
 *   - getAdminAuth().getUser + setCustomUserClaims (JWT claims)
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/https (`onCall`, `HttpsError`)
 *   - firebase-functions/logger (`logger`)
 *   - firebase-admin/firestore (`FieldValue`)
 *   - ./admin (`getAdminAuth`, `getAdminDb`)
 *
 * DATA FLOW:
 *   Input:
 *     { inviteCode: string } from an authenticated client
 *   Output:
 *     { success, tenantId, role, message } on success; typed HttpsError
 *     on any validation/claim failure; `tenant_invites`, Auth claims,
 *     `users`, `user_profiles`, and `layer_preferences` are mutated.
 *
 * CHANGE NOTES:
 *   - 2026-12-27 (Fail-closed expiry & structured logging): Reject malformed
 *     `expiresAt` values whose parsed Date is `NaN` with `failed-precondition`,
 *     replace raw `error.message` in `HttpsError('internal', ...)` with a fixed
 *     generic message, and migrate error logging to `firebase-functions/logger`.
 *   - 2026-12-25 (Email verification & redaction): Require
 *     `request.auth.token.email_verified === true` on email-locked invites and
 *     redact raw target email addresses from `permission-denied` errors.
 *   - 2026-12-11 (Claims merge): Read `admin.auth().getUser(callerUid)` and
 *     merge `user.customClaims ?? {}` before `setCustomUserClaims` so
 *     pre-existing `isSuperAdmin`/`plan` claims are never stripped.
 *   - Role originates from the invite document and defaults to
 *     standard_user — a user never chooses their own role here.
 *   - Custom claims are set server-side so clients cannot escalate.
 *   - Code is normalized to uppercase so codes are case-insensitive.
 *
 * AI AGENT NOTES:
 *   - Preserve the atomic update (increment + arrayUnion) when adding
 *     claim bookkeeping; naive read-then-write races on maxClaims.
 *   - expiresAt may be a Firestore Timestamp or a raw date — both paths
 *     are handled and malformed values fail closed.
 * ============================================================
 */
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as logger from 'firebase-functions/logger';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb } from './admin';

export interface InviteClaimsDeps {
  getUser: (uid: string) => Promise<{ customClaims?: Record<string, unknown> }>;
  setCustomUserClaims: (uid: string, claims: Record<string, unknown>) => Promise<void>;
}

/**
 * Validates an invite's `expiresAt` field (Firestore Timestamp, Date, ISO string, or epoch ms).
 * Fails closed with `failed-precondition` if the parsed Date is `NaN` or already expired.
 */
export function assertInviteNotExpired(expiresAt: unknown, now: Date = new Date()): void {
  if (expiresAt === undefined || expiresAt === null) {
    return;
  }

  let expiryDate: Date;
  if (
    typeof expiresAt === 'object' &&
    'toDate' in expiresAt &&
    typeof (expiresAt as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      expiryDate = (expiresAt as { toDate: () => Date }).toDate();
    } catch {
      throw new HttpsError(
        'failed-precondition',
        'This invitation code has an invalid expiration date.'
      );
    }
  } else if (expiresAt instanceof Date) {
    expiryDate = expiresAt;
  } else if (typeof expiresAt === 'string' || typeof expiresAt === 'number') {
    expiryDate = new Date(expiresAt);
  } else {
    throw new HttpsError(
      'failed-precondition',
      'This invitation code has an invalid expiration date.'
    );
  }

  if (!(expiryDate instanceof Date) || Number.isNaN(expiryDate.getTime())) {
    throw new HttpsError(
      'failed-precondition',
      'This invitation code has an invalid expiration date.'
    );
  }

  if (now > expiryDate) {
    throw new HttpsError('failed-precondition', 'This invitation code has expired.');
  }
}

/**
 * Re-throws expected HttpsError instances and converts unexpected errors into a
 * fixed generic `internal` HttpsError while recording structured diagnostics.
 */
export function handleValidateInviteError(
  error: unknown,
  context: { callerUid: string }
): never {
  if (error instanceof HttpsError) {
    throw error;
  }
  logger.error('Error validating invite code', {
    function: 'validateInviteCode',
    callerUid: context.callerUid,
    error: error instanceof Error ? error.message : String(error),
  });
  throw new HttpsError(
    'internal',
    'An internal error occurred while validating the invitation code.'
  );
}

/**
 * Enforces email verification and case-insensitive email matching on email-locked
 * invitations without exposing the raw invited email address in error messages.
 */
export function assertInviteEmailLock(
  lockEmail: unknown,
  callerEmail: string | undefined,
  callerEmailVerified: boolean
): void {
  const normalizedLockEmail = typeof lockEmail === 'string' ? lockEmail.trim() : '';
  if (!normalizedLockEmail) {
    return;
  }

  if (callerEmailVerified !== true) {
    throw new HttpsError(
      'permission-denied',
      'Please verify your email address before redeeming this invitation.'
    );
  }

  if (!callerEmail || normalizedLockEmail.toLowerCase() !== callerEmail.toLowerCase()) {
    throw new HttpsError(
      'permission-denied',
      'This invite is restricted to a different email address.'
    );
  }
}

/**
 * Merges tenantId and role into a user's existing Firebase Auth custom claims
 * so pre-existing claims such as `isSuperAdmin` or `plan` are preserved.
 */
export async function mergeInviteCustomClaims(
  deps: InviteClaimsDeps,
  uid: string,
  tenantId: string,
  role?: string
): Promise<Record<string, unknown>> {
  const existingUser = await deps.getUser(uid);
  const existingClaims = existingUser.customClaims ?? {};
  const mergedClaims: Record<string, unknown> = {
    ...existingClaims,
    tenantId,
    role: role || 'standard_user',
  };
  await deps.setCustomUserClaims(uid, mergedClaims);
  return mergedClaims;
}

export const validateInviteCode = onCall(async (request) => {
  const db = getAdminDb();

  // Check auth
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'User must be logged in to claim an invitation code.');
  }

  const { inviteCode } = request.data || {};
  if (!inviteCode || typeof inviteCode !== 'string') {
    throw new HttpsError('invalid-argument', 'An inviteCode string parameter is required.');
  }

  const cleanCode = inviteCode.trim().toUpperCase();
  const callerUid = request.auth.uid;
  const callerEmail = request.auth.token.email;
  const callerEmailVerified = request.auth.token.email_verified === true;

  try {
    const inviteDocRef = db.collection('tenant_invites').doc(cleanCode);
    const userDocRef = db.collection('users').doc(callerUid);
    const profileDocRef = db.collection('user_profiles').doc(callerUid);
    const layerPrefsRef = db.collection('layer_preferences').doc(callerUid);

    const result = await db.runTransaction(async (tx) => {
      const [inviteSnap, userSnap, profileSnap] = await Promise.all([
        tx.get(inviteDocRef),
        tx.get(userDocRef),
        tx.get(profileDocRef),
      ]);

      if (!inviteSnap.exists) {
        throw new HttpsError('not-found', 'The entered invitation code is invalid.');
      }

      const inviteData = inviteSnap.data();
      if (!inviteData) {
        throw new HttpsError('not-found', 'Invitation code data is empty.');
      }

      const {
        active,
        maxClaims,
        claimsCount,
        maxUses,
        usedCount,
        tenantId,
        tenantName,
        role = 'standard_user',
        expiresAt,
        claimedBy = [],
        targetEmail,
        email,
        revokedAt,
      } = inviteData;

      // Check revocation
      if (revokedAt) {
        throw new HttpsError('failed-precondition', 'This invitation code has been revoked.');
      }

      // Check active state
      if (active === false) {
        throw new HttpsError('failed-precondition', 'This invitation code is no longer active.');
      }

      // Check expiration (fail closed on malformed or expired timestamps)
      assertInviteNotExpired(expiresAt);

      // Check email lock
      const lockEmail = targetEmail || email;
      assertInviteEmailLock(lockEmail, callerEmail, callerEmailVerified);

      // Check caller's existing tenant in both users/{uid} and user_profiles/{uid} to prevent silent cross-tenant rebinding
      const existingUserTenant = userSnap.exists ? userSnap.data()?.tenantId : undefined;
      const existingProfileTenant = profileSnap.exists ? profileSnap.data()?.tenantId : undefined;
      const currentTenant = existingUserTenant || existingProfileTenant;
      if (currentTenant && currentTenant !== tenantId) {
        throw new HttpsError(
          'failed-precondition',
          `CROSS_TENANT_REBIND_FORBIDDEN: User already belongs to tenant "${currentTenant}". Cross-tenant rebinding is prohibited.`
        );
      }

      const resolvedRole = role || 'standard_user';
      const resolvedTenantName = tenantName || tenantId;
      const tenantDocRef = db.collection('tenants').doc(tenantId);

      // Idempotency: already claimed
      const claimedList = Array.isArray(claimedBy) ? claimedBy : [];
      if (claimedList.includes(callerUid)) {
        return { tenantId, tenantName: resolvedTenantName, role: resolvedRole, alreadyClaimed: true };
      }

      // Check claims limit (canonical usedCount/maxUses, fallback to claimsCount/maxClaims)
      const effectiveUsed = typeof usedCount === 'number' ? usedCount : (claimsCount ?? 0);
      const effectiveMax = typeof maxUses === 'number' ? maxUses : (maxClaims ?? 1);

      if (effectiveUsed >= effectiveMax) {
        throw new HttpsError('resource-exhausted', 'This invitation code has already been fully claimed.');
      }

      const nextUsed = effectiveUsed + 1;
      const nextClaimed = [...claimedList, callerUid];
      const nowIso = new Date().toISOString();
      const nextActive = nextUsed < effectiveMax;

      tx.update(inviteDocRef, {
        usedCount: nextUsed,
        claimsCount: nextUsed,
        claimedBy: nextClaimed,
        lastUsedAt: nowIso,
        active: nextActive,
      });

      const serverNow = FieldValue.serverTimestamp();
      const displayName = request.auth?.token.name || callerEmail?.split('@')[0] || 'Cape Analyst';

      tx.set(tenantDocRef, {
        id: tenantId,
        name: resolvedTenantName,
        updatedAt: serverNow,
      }, { merge: true });

      tx.set(userDocRef, {
        uid: callerUid,
        email: callerEmail || '',
        displayName,
        role: resolvedRole,
        roles: [resolvedRole],
        tenantId,
        status: 'active',
        lastLoginAt: serverNow,
        updatedAt: serverNow,
      }, { merge: true });

      tx.set(profileDocRef, {
        uid: callerUid,
        fullName: displayName,
        role: resolvedRole,
        tenantId,
        tenantName: resolvedTenantName,
        defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
        defaultZoom: 12,
        defaultBasemap: 'hybrid',
        theme: 'analyst-neutral',
        updatedAt: serverNow,
      }, { merge: true });

      tx.set(layerPrefsRef, {
        ownerUid: callerUid,
        tenantId,
        lastBasemap: 'hybrid',
        opacityOverrides: {},
        layerOrder: ['osm', 'parcels', 'zoning'],
        updatedAt: serverNow,
      }, { merge: true });

      return { tenantId, tenantName: resolvedTenantName, role: resolvedRole, alreadyClaimed: false };
    });

    const { tenantId, role } = result;

    // Merge tenantId & role into existing custom claims so privileged/plan claims are preserved
    const auth = getAdminAuth();
    await mergeInviteCustomClaims(
      {
        getUser: (uid) => auth.getUser(uid),
        setCustomUserClaims: (uid, claims) => auth.setCustomUserClaims(uid, claims),
      },
      callerUid,
      tenantId,
      role
    );

    return {
      success: true,
      tenantId,
      role: role || 'standard_user',
      message: `Successfully validated invite. Assigned to Tenant ${tenantId} as role ${role || 'standard_user'}.`
    };

  } catch (error: unknown) {
    handleValidateInviteError(error, { callerUid });
  }
});
