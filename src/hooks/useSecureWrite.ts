/**
 * ============================================================
 * FILE: src/hooks/useSecureWrite.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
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
 * FILE: src/hooks/useSecureWrite.ts
 * PURPOSE:
 *   Enterprise security hook that automatically attaches tenantId, ownerUid,
 *   and server timestamp metadata to every Firestore write, enforcing
 *   multi-tenant isolation at the API layer per CapeWise rules.
 *
 * RESPONSIBILITIES:
 *   - Resolve the active tenant id (profile, user, or fallback)
 *   - Enrich addDoc / setDoc / updateDoc payloads with tenancy context
 *   - Reject writes when the user is unauthenticated
 *
 * ARCHITECTURE ROLE:
 *   Write-side tenancy enforcement wrapper around safeFirestore used by
 *   multi-tenant data flows.
 *
 * KEY ELEMENTS:
 *   - useSecureWrite()
 *   - returned addDoc, setDoc, updateDoc, tenantId
 *
 * DEPENDENCIES:
 *   - @/contexts/AuthContext, @/contexts/useProfile
 *   - firebase/firestore (ref types, serverTimestamp)
 *   - @/lib/safeFirestore (addDoc, setDoc, updateDoc)
 *
 * DATA FLOW:
 *   Input:
 *     collection/document refs + data payloads
 *   Output:
 *     enriched Firestore writes carrying tenantId/ownerUid/updatedAt
 *
 * CHANGE NOTES:
 *   - Tenant resolution order: profile.tenantId, user.tenantId, user.uid,
 *     'default-tenant'
 *   - Unauthenticated writes throw and abort the pipeline
 *
 * AI AGENT NOTES:
 *   - File also carries an inline JSDoc comment describing the hook's intent.
 * ============================================================
 */
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { 
  DocumentReference, 
  CollectionReference,
  WithFieldValue,
  UpdateData,
  serverTimestamp
} from 'firebase/firestore';
import { addDoc, setDoc, updateDoc } from '@/lib/safeFirestore';

/**
 * useSecureWrite is an enterprise security hook that enforces tenant division at the API layer.
 * It automatically attaches the user's `tenantId` and `ownerUid` metadata on every Firestore write,
 * compliant with CapeWise EPSG Invariants and multi-tenant isolation rules.
 */
export function useSecureWrite() {
  const { user } = useAuth();
  const { profile } = useProfile();

  const getActiveTenantId = (): string => {
    return profile?.tenantId || (user as any)?.tenantId || user?.uid || 'default-tenant';
  };

  const secureAddDoc = async <T extends Record<string, any>>(
    collectionRef: CollectionReference<T>,
    data: WithFieldValue<T>
  ) => {
    if (!user) {
      throw new Error("Unauthenticated write attempt. Secure pipeline aborted.");
    }
    const tenantId = getActiveTenantId();
    const payload = {
      ...data,
      tenantId,
      ownerUid: user.uid,
      updatedAt: serverTimestamp(),
    } as any;

    return await addDoc(collectionRef as any, payload);
  };

  const secureSetDoc = async <T extends Record<string, any>>(
    docRef: DocumentReference<T>,
    data: WithFieldValue<T>,
    options: { merge?: boolean } = { merge: true }
  ) => {
    if (!user) {
      throw new Error("Unauthenticated write attempt. Secure pipeline aborted.");
    }
    const tenantId = getActiveTenantId();
    const payload = {
      ...data,
      tenantId,
      ownerUid: user.uid,
      updatedAt: serverTimestamp(),
    } as any;

    return await setDoc(docRef as any, payload, options);
  };

  const secureUpdateDoc = async <T extends Record<string, any>>(
    docRef: DocumentReference<T>,
    data: UpdateData<T>
  ) => {
    if (!user) {
      throw new Error("Unauthenticated write attempt. Secure pipeline aborted.");
    }
    const tenantId = getActiveTenantId();
    const payload = {
      ...data,
      tenantId,
      updatedAt: serverTimestamp(),
    } as any;

    return await updateDoc(docRef as any, payload);
  };

  return {
    addDoc: secureAddDoc,
    setDoc: secureSetDoc,
    updateDoc: secureUpdateDoc,
    tenantId: getActiveTenantId()
  };
}
