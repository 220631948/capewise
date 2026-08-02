import { onCall, HttpsError } from "firebase-functions/v2/https";
import * as admin from "firebase-admin";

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
      "unauthenticated",
      "Only authenticated users can invoke this onboarding procedure."
    );
  }

  const { tenantId, tenantName, role } = request.data;

  // 2. Validate structural integrity of input payload
  if (!tenantId || !tenantName) {
    throw new HttpsError(
      "invalid-argument",
      "The properties 'tenantId' and 'tenantName' are mandatory."
    );
  }

  const uid = request.auth.uid;
  const targetRole = role || "tenant_admin";

  try {
    console.log(`[Cloud Function] Setting custom claims for user ${uid}. Tenant: ${tenantId}, Role: ${targetRole}`);

    // 3. Update Custom Claims on the User Auth record
    // Claims will persist and transmit in subsequent ID tokens
    await admin.auth().setCustomUserClaims(uid, {
      tenantId: tenantId,
      role: targetRole,
    });

    // 4. Batch/atomic mirroring update using Server-Side SDK
    const db = admin.firestore();
    const batch = db.batch();

    const userRef = db.collection("users").doc(uid);
    const profileRef = db.collection("user_profiles").doc(uid);

    batch.set(userRef, {
      uid,
      tenantId,
      roles: [targetRole],
      status: "active",
      lastLoginAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    batch.set(profileRef, {
      uid,
      role: targetRole,
      tenantId,
      tenantName,
      fullName: request.auth.token.name || request.auth.token.email || "Onboarded Analyst",
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 }, // Default to CoCT
      defaultZoom: 12,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    await batch.commit();

    console.log(`[Cloud Function] Successfully set claims and updated Firestore mirrors for user ${uid}`);

    return {
      success: true,
      message: `User ${uid} successfully assigned to Workspace ${tenantName} (${tenantId}).`,
      tenantId,
      role: targetRole,
    };
  } catch (error: any) {
    console.error("[Cloud Function Error] Failed during custom claims allocation:", error);
    throw new HttpsError(
      "internal",
      `Failed to assign custom claims during onboarding: ${error.message}`
    );
  }
});
