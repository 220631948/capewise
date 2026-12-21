/**
 * ============================================================
 * FILE: firebase-functions-example.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's . layer, contributing to overall system architecture.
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
 * FILE: firebase-functions-example.ts
 * PURPOSE:
 *   Reference example of a Firebase Cloud Function (Gen 2, callable) that
 *   programmatically assigns `tenantId` and `role` custom claims on a user's
 *   Auth record after tenant onboarding, then mirrors the assignment to
 *   Firestore. Demonstrates the attribute-based access control (ABAC) wiring
 *   that subsequent Firestore rule checks depend on.
 *
 * RESPONSIBILITIES:
 *   - Lazily initializes the firebase-admin SDK in the cloud functions context.
 *   - Verifies the caller is authenticated and validates tenantId/tenantName.
 *   - Sets custom claims (`tenantId`, `role`) via admin.auth().setCustomUserClaims.
 *   - Atomically mirrors the assignment into `users/{uid}` and
 *     `user_profiles/{uid}` with a Firestore batch.
 *   - Returns a success payload or throws typed HttpsError responses.
 *
 * ARCHITECTURE ROLE:
 *   Sample for the tenant onboarding flow (three-tier model in AGENTS.md
 *   section 3: super_admin / tenant_admin / standard_user). Server-side claims
 *   write is the trusted path that lets client Firestore operations pass
 *   firestore.rules tenancy checks without client-side role escalation.
 *
 * KEY ELEMENTS:
 *   - export const onboardTenantUser: onCall({cors: true}, ...)
 *   - HttpsError cases: unauthenticated, invalid-argument, internal
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/https (onCall, HttpsError)
 *   - firebase-admin (auth, firestore, FieldValue)
 *
 * DATA FLOW:
 *   Input:
 *     request.data = { tenantId, tenantName, role? } from authenticated caller.
 *   Output:
 *     { success, message, tenantId, role } or HttpsError;
 *     Writes: Auth custom claims, users/{uid}, user_profiles/{uid}.
 *
 * CHANGE NOTES:
 *   - Defaults role to `tenant_admin` when omitted.
 *   - defaultMapCenter seeds CoCT (-33.9249, 18.4241) and defaultZoom 12.
 *   - Example file: verify claim/profile schema against the live deployment
 *     before wiring into production onboarding.
 *
 * AI AGENT NOTES:
 *   - Server-side role assignment is allowed; clients must never write-escalate
 *     their own role (AGENTS.md section 3).
 *   - user_profiles is distinct from the /users collection used by client code.
 *   - Keep HttpsError codes aligned with the firebase-functions v2 enum.
 * ============================================================
 */

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';

// Ensure admin app is initialized in global cloud functions context
if (admin.apps.length === 0) {
  admin.initializeApp();
}

/**
 * Cloud Function (Gen 2) to programmatically assign tenant ID and role custom claims
 * on the user's Auth record after successful onboarding.
 *
 * This allows subsequent client Firestore operations to cleanly pass
 * attribute-based access control (ABAC) checks in `firestore.rules`.
 */
export const onboardTenantUser = onCall({ cors: true }, async (request) => {
  // 1. Verify caller authentication status
  if (!request.auth) {
    throw new HttpsError(
      'unauthenticated',
      'Only authenticated users can invoke this onboarding procedure.'
    );
  }

  const { tenantId, tenantName, role } = request.data;

  // 2. Validate structural integrity of input payload
  if (!tenantId || !tenantName) {
    throw new HttpsError(
      'invalid-argument',
      "The properties 'tenantId' and 'tenantName' are mandatory."
    );
  }

  const uid = request.auth.uid;
  const targetRole = role || 'tenant_admin';

  try {
    console.log(
      `[Cloud Function] Setting custom claims for user ${uid}. Tenant: ${tenantId}, Role: ${targetRole}`
    );

    // 3. Update Custom Claims on the User Auth record
    // Claims will persist and transmit in subsequent ID tokens
    await admin.auth().setCustomUserClaims(uid, {
      tenantId: tenantId,
      role: targetRole,
    });

    // 4. Batch/atomic mirroring update using Server-Side SDK
    const db = admin.firestore();
    const batch = db.batch();

    const userRef = db.collection('users').doc(uid);
    const profileRef = db.collection('user_profiles').doc(uid);

    batch.set(
      userRef,
      {
        uid,
        tenantId,
        roles: [targetRole],
        status: 'active',
        lastLoginAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    batch.set(
      profileRef,
      {
        uid,
        role: targetRole,
        tenantId,
        tenantName,
        fullName: request.auth.token.name || request.auth.token.email || 'Onboarded Analyst',
        defaultMapCenter: { lat: -33.9249, lng: 18.4241 }, // Default to CoCT
        defaultZoom: 12,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    await batch.commit();

    console.log(
      `[Cloud Function] Successfully set claims and updated Firestore mirrors for user ${uid}`
    );

    return {
      success: true,
      message: `User ${uid} successfully assigned to Workspace ${tenantName} (${tenantId}).`,
      tenantId,
      role: targetRole,
    };
  } catch (error: any) {
    console.error('[Cloud Function Error] Failed during custom claims allocation:', error);
    throw new HttpsError(
      'internal',
      `Failed to assign custom claims during onboarding: ${error.message}`
    );
  }
});
