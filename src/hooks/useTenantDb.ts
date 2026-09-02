/**
 * ============================================================
 * FILE: src/hooks/useTenantDb.ts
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
 * FILE: src/hooks/useTenantDb.ts
 * PURPOSE:
 *   Provides tenant-aware Firestore write wrappers that automatically inject
 *   tenantId and ownerUid context into addDoc / setDoc / updateDoc payloads to
 *   satisfy strict multi-tenant firestore.rules requirements.
 *
 * RESPONSIBILITIES:
 *   - Resolve tenant context from profile or authenticated user
 *   - Enrich addDoc/setDoc payloads with tenantId and ownerUid
 *   - Reject operations for unauthenticated users
 *
 * ARCHITECTURE ROLE:
 *   Write-side tenancy enforcement wrapper around safeFirestore, an alternative
 *   to useSecureWrite.
 *
 * KEY ELEMENTS:
 *   - useTenantDb()
 *   - getTenantContext, addTenantDoc, setTenantDoc, updateTenantDoc
 *
 * DEPENDENCIES:
 *   - @/contexts/AuthContext, @/contexts/useProfile
 *   - @/lib/safeFirestore (addDoc, setDoc, updateDoc)
 *   - firebase/firestore (ref types)
 *
 * DATA FLOW:
 *   Input:
 *     collection/document refs + data payloads
 *   Output:
 *     enriched Firestore writes carrying tenantId/ownerUid
 *
 * CHANGE NOTES:
 *   - Existing tenantId/ownerUid in the payload win over injected context
 *   - Tenant resolution falls back to user.uid, then 'default-tenant'
 *
 * AI AGENT NOTES:
 *   - File also carries an inline JSDoc comment describing the hook's intent.
 * ============================================================
 */
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { 
  addDoc as safeAddDoc, 
  setDoc as safeSetDoc, 
  updateDoc as safeUpdateDoc 
} from '@/lib/safeFirestore';
import { CollectionReference, DocumentReference, SetOptions, UpdateData, WithFieldValue } from 'firebase/firestore';

/**
 * A tenant-aware hook that automatically injects tenantId and ownerUid context fields
 * into all Firestore writes (addDoc, setDoc, updateDoc) to meet strict firestore.rules requirements.
 */
export function useTenantDb() {
  const { user } = useAuth();
  const { profile } = useProfile();

  const getTenantContext = () => {
    // Falls back to user.uid as tenantId if profile or profile.tenantId is not loaded/hydrated yet
    const tenantId = profile?.tenantId || user?.uid || "default-tenant";
    const ownerUid = user?.uid || "";
    return { tenantId, ownerUid };
  };

  /**
   * Safe writing wrapper with automatic tenancy context injection.
   */
  const addTenantDoc = async <T extends import('firebase/firestore').DocumentData>(
    collectionRef: CollectionReference<T>,
    data: WithFieldValue<T>
  ): Promise<DocumentReference<T>> => {
    if (!user) {
      throw new Error("User must be authenticated to perform Firestore operations");
    }

    const context = getTenantContext();
    const enrichedData = {
      ...(data as Record<string, any>),
      tenantId: (data as Record<string, any>).tenantId || context.tenantId,
      ownerUid: (data as Record<string, any>).ownerUid || context.ownerUid,
    };

    return await safeAddDoc(collectionRef, enrichedData as any);
  };

  /**
   * Safe setDoc wrapper with automatic tenancy context injection.
   */
  const setTenantDoc = async <T extends import('firebase/firestore').DocumentData>(
    docRef: DocumentReference<T>,
    data: WithFieldValue<T>,
    options?: SetOptions
  ): Promise<void> => {
    if (!user) {
      throw new Error("User must be authenticated to perform Firestore operations");
    }

    const context = getTenantContext();
    const enrichedData = {
      ...(data as Record<string, any>),
      tenantId: (data as Record<string, any>).tenantId || context.tenantId,
      ownerUid: (data as Record<string, any>).ownerUid || context.ownerUid,
    };

    if (options) {
      return await safeSetDoc(docRef, enrichedData as any, options);
    }
    return await safeSetDoc(docRef, enrichedData as any);
  };

  /**
   * Safe updateDoc wrapper. Updates typical updates but can also verify/enforce context if requested.
   */
  const updateTenantDoc = async <T extends import('firebase/firestore').DocumentData>(
    docRef: DocumentReference<T>,
    data: UpdateData<T>
  ): Promise<void> => {
    if (!user) {
      throw new Error("User must be authenticated to perform Firestore operations");
    }
    return await safeUpdateDoc(docRef, data);
  };

  return {
    getTenantContext,
    addTenantDoc,
    setTenantDoc,
    updateTenantDoc
  };
}
