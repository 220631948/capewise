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
