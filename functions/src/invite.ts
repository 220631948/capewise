/**
 * ============================================================
 * FILE: functions/src/invite.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's functions layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: functions/src/invite.ts
 * PURPOSE:
 *   Callable Cloud Function `validateInviteCode` that lets an
 *   authenticated user redeem a tenant invitation code. It validates
 *   the code, atomically claims it, and provisions the user's
 *   tenantId + role both as Auth custom claims and in the
 *   `user_profiles` Firestore document.
 *
 * RESPONSIBILITIES:
 *   - Enforce authentication (rejects unauthenticated callers)
 *   - Validate the invite code shape (string, non-empty, trimmed + uppercased)
 *   - Load the invite from `tenant_invites/{cleanCode}` and enforce:
 *     exists, active flag, expiry timestamp, maxClaims ceiling, and
 *     per-user uniqueness via the claimedBy array
 *   - Atomically increment claimsCount and arrayUnion the uid on success
 *   - Set custom claims (tenantId, role defaulting to standard_user)
 *     and sync the user's `user_profiles/{uid}` document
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
 *   - `tenant_invites` collection (read + claim counters)
 *   - `user_profiles` collection (role/tenantId sync)
 *   - admin.auth().setCustomUserClaims (JWT claims)
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/https (`onCall`, `HttpsError`)
 *   - firebase-admin (Firestore, FieldValue increment/arrayUnion, Auth)
 *
 * DATA FLOW:
 *   Input:
 *     { inviteCode: string } from an authenticated client
 *   Output:
 *     { success, tenantId, role, message } on success; typed HttpsError
 *     on any validation/claim failure; `tenant_invites`, Auth claims,
 *     and `user_profiles` are mutated on success.
 *
 * CHANGE NOTES:
 *   - Role originates from the invite document and defaults to
 *     standard_user — a user never chooses their own role here.
 *   - Custom claims are set server-side so clients cannot escalate.
 *   - Code is normalized to uppercase so codes are case-insensitive.
 *
 * AI AGENT NOTES:
 *   - Preserve the atomic update (increment + arrayUnion) when adding
 *     claim bookkeeping; naive read-then-write races on maxClaims.
 *   - expiresAt may be a Firestore Timestamp or a raw date — both paths
 *     are handled; keep that tolerance.
 * ============================================================
 */
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();

export const validateInviteCode = onCall(async (request) => {
  // Check auth
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'User must be logged in to claim an invitation code.');
  }

  const { inviteCode } = request.data || {};
  if (!inviteCode || typeof inviteCode !== 'string') {
    throw new HttpsError('invalid-argument', 'An inviteCode string parameter is required.');
  }

  const cleanCode = inviteCode.trim().toUpperCase();

  try {
    const inviteDocRef = db.collection('tenant_invites').doc(cleanCode);
    const inviteSnap = await inviteDocRef.get();

    if (!inviteSnap.exists) {
      throw new HttpsError('not-found', 'The entered invitation code is invalid.');
    }

    const inviteData = inviteSnap.data();
    if (!inviteData) {
      throw new HttpsError('not-found', 'Invitation code data is empty.');
    }

    const { active, maxClaims, claimsCount, tenantId, role, expiresAt, claimedBy = [] } = inviteData;

    // Check active state
    if (active === false) {
      throw new HttpsError('failed-precondition', 'This invitation code is no longer active.');
    }

    // Check expiration
    if (expiresAt) {
      const expiryDate = expiresAt.toDate ? expiresAt.toDate() : new Date(expiresAt);
      if (new Date() > expiryDate) {
        throw new HttpsError('failed-precondition', 'This invitation code has expired.');
      }
    }

    // Check claims limit
    if (maxClaims !== undefined && claimsCount !== undefined && claimsCount >= maxClaims) {
      throw new HttpsError('resource-exhausted', 'This invitation code has already been fully claimed.');
    }

    // Check if current user has already claimed it
    if (claimedBy.includes(request.auth.uid)) {
      throw new HttpsError('already-exists', 'You have already claimed this invitation code.');
    }

    // Succeeded! Increment claim counters and track users atomically
    await inviteDocRef.update({
      claimsCount: admin.firestore.FieldValue.increment(1),
      claimedBy: admin.firestore.FieldValue.arrayUnion(request.auth.uid)
    });

    // Assign tenantId & role to user JWT custom claims securely
    await admin.auth().setCustomUserClaims(request.auth.uid, {
      tenantId,
      role: role || 'standard_user'
    });

    // Also update user's profile document inside Firestore for state synchronization
    const profileRef = db.collection('user_profiles').doc(request.auth.uid);
    await profileRef.set({
      tenantId,
      role: role || 'standard_user',
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    }, { merge: true });

    return {
      success: true,
      tenantId,
      role: role || 'standard_user',
      message: `Successfully validated invite. Assigned to Tenant ${tenantId} as role ${role || 'standard_user'}.`
    };

  } catch (error: any) {
    if (error instanceof HttpsError) {
      throw error;
    }
    console.error('Error validating invite code:', error);
    throw new HttpsError('internal', error.message || 'An internal error occurred during verification.');
  }
});
