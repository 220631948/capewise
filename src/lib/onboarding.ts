/**
 * ============================================================
 * FILE: src/lib/onboarding.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's lib layer, contributing to overall system architecture.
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
 * FILE: src/lib/onboarding.ts
 * PURPOSE:
 *   Provisions a new user's tenant-scoped documents after onboarding.
 *   Writes users/, user_profiles/, and layer_preferences/ in a single atomic
 *   batch (with a sequential fallback) so new accounts start correctly
 *   configured for their tenant.
 *
 * RESPONSIBILITIES:
 *   - Validate the UserOnboardingPayload (UID, tenantId for non-super-admins)
 *   - Batch-write user mirror, profile, and layer-preference documents
 *   - Fall back to sequential safe writes if the batch transaction fails
 *
 * ARCHITECTURE ROLE:
 *   Onboarding service used by auth/signup flows to initialize a user's
 *   Firestore footprint before they enter the workspace.
 *
 * KEY ELEMENTS:
 *   - UserOnboardingPayload (interface)
 *   - provisionUserTenant (exported async function)
 *
 * DEPENDENCIES:
 *   - firebase/firestore (doc, writeBatch, serverTimestamp)
 *   - @/lib/firebase (db), @/lib/safeFirestore (setDoc)
 *
 * DATA FLOW:
 *   Input:
 *     UserOnboardingPayload (uid, email, displayName, photoURL, tenantId, role, ...)
 *   Output:
 *     Firestore writes to users/{uid}, user_profiles/{uid}, layer_preferences/{uid}
 *
 * CHANGE NOTES:
 *   - Super-admin role does not require a tenantId
 *   - Default map center is Cape Town (-33.9249, 18.4241)
 *
 * AI AGENT NOTES:
 *   - No leading directive; header inserted at top of file
 * ============================================================
 */
import { doc, writeBatch, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { setDoc } from '@/lib/safeFirestore';

/**
 * Interface representing the onboarding payload.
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

/**
 * Provision user documents in a multi-tenant environment.
 * Writes to both 'users/{uid}' and 'user_profiles/{uid}' containing the tenantId
 * using a batch write with merge: true to avoid initial permission block failures.
 */
export async function provisionUserTenant(payload: UserOnboardingPayload): Promise<void> {
  const { uid, email, displayName, photoURL, tenantId, tenantName, role } = payload;
  
  if (!uid) {
    throw new Error('Onboarding Error: Missing UID.');
  }

  // Superadmin doesn't require tenantId
  if (role !== 'super_admin' && !tenantId) {
    throw new Error('Onboarding Error: Missing Tenant ID.');
  }

  console.log(`[Onboarding] Initializing write pipeline for UID: ${uid} ${tenantId ? `linking to Tenant: ${tenantId}` : 'as SuperAdmin'}`);

  // Create document references
  const userRef = doc(db, 'users', uid);
  const profileRef = doc(db, 'user_profiles', uid);
  const layerPrefsRef = doc(db, 'layer_preferences', uid);

  // Define data schemas conforming to CapeWise conventions
  const userMirrorData = {
    uid,
    email: email || '',
    displayName: displayName || '',
    photoURL: photoURL || null,
    roles: [role],
    status: 'active' as const,
    tenantId: tenantId || null,
    lastLoginAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const profileData = {
    uid,
    fullName: displayName || '',
    role,
    tenantId: tenantId || null,
    tenantName: tenantName || null,
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 }, // Default to City of Cape Town
    defaultZoom: 12,
    defaultBasemap: 'hybrid',
    theme: 'analyst-neutral',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const layerPrefsData = {
    ownerUid: uid,
    tenantId: tenantId || null,
    lastBasemap: 'hybrid',
    opacityOverrides: {},
    layerOrder: ['osm', 'parcels', 'zoning'],
    updatedAt: serverTimestamp(),
  };

  try {
    // Implement Batch write for atomic provisioning parity
    const batch = writeBatch(db);

    batch.set(userRef, userMirrorData, { merge: true });
    batch.set(profileRef, profileData, { merge: true });
    batch.set(layerPrefsRef, layerPrefsData, { merge: true });

    // Deploy write transaction
    await batch.commit();
    console.log('[Onboarding] Profile and User Mirror documents batch provisioned successfully with merge: true');
  } catch (error: any) {
    console.error('[Onboarding] Atomic batch transaction failed. Falling back to sequential safeDoc pipeline.', error);
    
    // Graceful sequential fallback using sanitization-safe wrapper
    await setDoc(userRef, userMirrorData, { merge: true });
    await setDoc(profileRef, profileData, { merge: true });
    await setDoc(layerPrefsRef, layerPrefsData, { merge: true });
    
    console.log('[Onboarding] Sequential write pipeline completed successfully.');
  }
}
