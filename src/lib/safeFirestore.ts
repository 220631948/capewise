/* eslint-disable no-restricted-imports */
/**
 * ============================================================
 * FILE: src/lib/safeFirestore.ts
 * PURPOSE:
 *   Centralized, safely-typed Firestore write facade for CapeWise. Re-exports
 *   Firestore field helpers, provides setDoc/updateDoc wrappers that await
 *   auth readiness, sanitize payloads, and map Firestore errors into
 *   FirestoreErrorInfo objects with actionable user-facing messages.
 *
 * RESPONSIBILITIES:
 *   - Await auth readiness before executing writes (waitForAuthToBeReady up to 7s polling)
 *   - Sanitize undefined values and normalize errors via handleFirestoreError
 *   - Re-export Firestore symbols so callers import from one place
 *   - Dispatches auth-required event and attempts token refresh on Unauthenticated
 *
 * ARCHITECTURE ROLE:
 *   Single write path for Firestore mutations; enforces consistency, retries,
 *   and error normalization across all data modules.
 *
 * KEY ELEMENTS:
 *   - OperationType, FirestoreErrorInfo, BatchSetOperation, BatchWriteOperation (types)
 *   - FIRESTORE_BATCH_CHUNK_SIZE (450), commitSetBatch, commitBatchOperations (chunked writeBatch helpers)
 *   - waitForAuthToBeReady, handleFirestoreError, sanitizeForFirestore
 *   - setDoc, updateDoc, setDocWithRetry, updateDocWithRetry (wrappers)
 *   - deleteDoc, getDoc, getDocs (wrappers with auth guard)
 *
 * DEPENDENCIES:
 *   - firebase/firestore, firebase/auth
 *   - @/contexts/AuthContext (authReadyPromise)
 *   - @/lib/firestoreUtils (sanitizeForFirestore)
 *   - @/lib/firestoreRetry (withFirestoreRetry)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore references/data/options from callers
 *   Output:
 *     resolved write results or normalized FirestoreErrorInfo
 *
 * CHANGE NOTES:
 *   - eslint-disable @typescript-eslint/no-restricted-imports preserved at line 1
 *   - 2026-10-18 (S2-001/S2-005): cached-claims reads are now identity-bound via readCachedClaimsForUid (stale claims from another uid are ignored), and email-derived super-admin applies only in emulator mode.
 *   - Relies on authReadyPromise from AuthContext
 *   - waitForAuthToBeReady now polls up to 7s for currentUser; handleFirestoreError dispatches auth-required
 *
 * AI AGENT NOTES:
 *   - No leading directive; header inserted at top of file
 *   - Do not revert polling to 5x50ms; must cover 6s claims polling
 * ============================================================
 */
import { 
  setDoc as fsSetDoc, 
  addDoc as fsAddDoc, 
  updateDoc as fsUpdateDoc,
  deleteDoc as fsDeleteDoc,
  getDoc as fsGetDoc,
  getDocs as fsGetDocs,
  writeBatch as fsWriteBatch,
  type Firestore,
  type WriteBatch,
  type DocumentData,
  DocumentReference,
  CollectionReference,
  WithFieldValue,
  SetOptions,
  UpdateData
} from 'firebase/firestore';
/* eslint-enable no-restricted-imports */
import { sanitizeForFirestore } from './firestoreUtils';
import { auth } from './firebase';
import { authReadyPromise, ensureAuthInitialized } from '../contexts/AuthContext';
import { useAppStore } from '@/store/appStore';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    claims?: Record<string, any>;
    tokenAgeMs?: number | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  }
}

export function getEffectiveUser(): any {
  return auth.currentUser || useAppStore.getState().user || null;
}

/**
 * Waits for Firebase Auth readiness and for effective user population up to 7s.
 * First awaits AuthContext's authReadyPromise, then polls for user to
 * cover the 6s (30x200ms) claims-refresh loop and IndexedDB rehydration delays.
 * Transient nulls coalesce here so downstream guards rarely see unauthenticated.
 */
export async function waitForAuthToBeReady(timeoutMs = 7000) {
  void ensureAuthInitialized();
  await authReadyPromise;
  const start = Date.now();
  let attempts = 0;
  while (!getEffectiveUser() && attempts < 58 && Date.now() - start < timeoutMs) {
    await new Promise(resolve => setTimeout(resolve, 120));
    attempts++;
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errMsg = error instanceof Error ? error.message : String(error);
  const currentUser = getEffectiveUser();

  if (errMsg.includes('Unauthenticated') || errMsg.includes('unauthenticated') || errMsg.includes('auth/')) {
    try {
      currentUser?.getIdToken?.(true).catch(() => {
        // Token background fetch error ignored
      });
    } catch {
      // Synchronous getIdToken execution error ignored
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth-required', { detail: { operationType, path, error: errMsg } }));
    }
  }
  
  // Try to parse out cached custom claims and token generation time if available
  let claims: Record<string, any> = {};
  let tokenAgeMs: number | null = null;
  try {
    const st = localStorage.getItem('capewise_last_token_refresh');
    if (st) {
      tokenAgeMs = Date.now() - parseInt(st, 10);
    }
    claims = readCachedClaimsForUid(localStorage.getItem('capewise_cached_claims'), currentUser?.uid);
  } catch(e) {
    // Ignore parse errors from localStorage silently
  }

  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: (currentUser as any)?.tenantId,
      claims,
      tokenAgeMs,
      providerInfo: currentUser?.providerData?.map((provider: any) => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };

  // Update global diagnostic hook state
  if (typeof window !== 'undefined') {
    (window as any).lastFirestoreOp = {
      path,
      operationType,
      status: 'permission-denied',
      error: errMsg,
      timestamp: new Date().toLocaleTimeString()
    };
  }

  const verboseErrorMessage = `[SafeFirestore Error] Operation: ${operationType}, Path: ${path || 'unknown'}, UID: ${currentUser?.uid || 'none'}, Tenant ID: ${(currentUser as any)?.tenantId || 'none'}. Details: ${errMsg}`;
  throw new Error(verboseErrorMessage);
}

// S2-005 (2026-10-18 QA): the claims cache is identity-bound. Claims written for one uid
// must never authorize reads attributed to another account (a stale tenant_admin cache
// leaked across sign-out previously). Empty object = no usable cache for this identity.
function readCachedClaimsForUid(claimsStr: string | null, uid?: string | null): Record<string, any> {
  if (!claimsStr || !uid) return {};
  try {
    const parsed = JSON.parse(claimsStr);
    if (parsed && (parsed.sub === uid || parsed.user_id === uid)) return parsed;
  } catch {
    // invalid JSON — treat as absent
  }
  return {};
}

function getEffectiveTenantId(user: any): string | null {
  const effectiveUser = user || getEffectiveUser();
  if (!effectiveUser) return null;
  if (effectiveUser.tenantId) return effectiveUser.tenantId;
  const claims = readCachedClaimsForUid(
    typeof window !== 'undefined' ? localStorage.getItem('capewise_cached_claims') : null,
    effectiveUser.uid
  );
  return claims.tenantId || claims.tenant_id || null;
}

export const setDoc = async <T extends import('firebase/firestore').DocumentData>(
  reference: DocumentReference<T>,
  data: WithFieldValue<T>,
  options?: SetOptions
): Promise<void> => {
  await waitForAuthToBeReady();
  const currentUser = getEffectiveUser();
  const tenantId = getEffectiveTenantId(currentUser);
  
  if (!currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked write to ${reference.path}`);
  }

  const sanitizedData = sanitizeForFirestore(data);
  console.log(`[safeFirestore] setDoc write start on path: "${reference.path}" | User UID: "${currentUser?.uid}" | Tenant ID Claim: "${tenantId || 'none'}"`);
  try {
    let result;
    if (options) {
      result = await fsSetDoc(reference, sanitizedData as any, options);
    } else {
      result = await fsSetDoc(reference, sanitizedData as any);
    }

    if (typeof window !== 'undefined') {
      (window as any).lastFirestoreOp = {
        path: reference.path,
        operationType: OperationType.WRITE,
        status: 'success',
        error: null,
        timestamp: new Date().toLocaleTimeString()
      };
    }

    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, reference.path);
  }
};

export const addDoc = async <T extends import('firebase/firestore').DocumentData>(
  reference: CollectionReference<T>,
  data: WithFieldValue<T>
): Promise<DocumentReference<T>> => {
  await waitForAuthToBeReady();
  const currentUser = getEffectiveUser();
  const tenantId = getEffectiveTenantId(currentUser);

  if (!currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked write to ${reference.path}`);
  }

  const sanitizedData = sanitizeForFirestore(data);
  console.log(`[safeFirestore] addDoc write start on path: "${reference.path}" | User UID: "${currentUser?.uid}" | Tenant ID Claim: "${tenantId || 'none'}"`);
  try {
    const result = await fsAddDoc(reference, sanitizedData as any);
    
    if (typeof window !== 'undefined') {
      (window as any).lastFirestoreOp = {
        path: reference.path,
        operationType: OperationType.CREATE,
        status: 'success',
        error: null,
        timestamp: new Date().toLocaleTimeString()
      };
    }

    return result;
  } catch (error) {
    return handleFirestoreError(error, OperationType.CREATE, reference.path) as any;
  }
};

export const updateDoc = async <T extends import('firebase/firestore').DocumentData>(
  reference: DocumentReference<T>,
  data: UpdateData<T>
): Promise<void> => {
  await waitForAuthToBeReady();
  const currentUser = getEffectiveUser();
  const tenantId = getEffectiveTenantId(currentUser);

  if (!currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked write to ${reference.path}`);
  }

  const sanitizedData = sanitizeForFirestore(data);
  console.log(`[safeFirestore] updateDoc write start on path: "${reference.path}" | User UID: "${currentUser?.uid}" | Tenant ID Claim: "${tenantId || 'none'}"`);
  try {
    const result = await fsUpdateDoc(reference, sanitizedData);

    if (typeof window !== 'undefined') {
      (window as any).lastFirestoreOp = {
        path: reference.path,
        operationType: OperationType.UPDATE,
        status: 'success',
        error: null,
        timestamp: new Date().toLocaleTimeString()
      };
    }

    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, reference.path);
  }
};

const delay = (ms: number) => new Promise(res => setTimeout(res, ms));

async function withExponentialBackoff<T>(
  operation: () => Promise<T>,
  maxRetries = 3,
  baseDelayMs = 1000
): Promise<T> {
  let retries = 0;
  while (true) {
    try {
      return await operation();
    } catch (error: any) {
      const errMsg = error?.message || String(error);
      const isTransient = errMsg.includes('offline') || 
                          errMsg.includes('Could not reach') || 
                          errMsg.includes('unavailable') ||
                          errMsg.includes('Unauthenticated') ||
                          errMsg.includes('unauthenticated') ||
                          errMsg.includes('permission-denied') ||
                          errMsg.includes('permission');

      if (!isTransient || retries >= maxRetries) {
        throw error;
      }

      const backoffMs = baseDelayMs * Math.pow(2, retries);
      await delay(backoffMs);
      retries++;
    }
  }
}

export const deleteDoc = async (
  reference: DocumentReference<any>
): Promise<void> => {
  await waitForAuthToBeReady();
  const currentUser = getEffectiveUser();

  if (!currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked deleteDoc to ${reference.path}`);
  }

  try {
    return await fsDeleteDoc(reference);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, reference.path);
  }
};

export const getDoc = async <T extends import('firebase/firestore').DocumentData>(
  reference: DocumentReference<T>
): Promise<import('firebase/firestore').DocumentSnapshot<T>> => {
  await waitForAuthToBeReady();
  const currentUser = getEffectiveUser();

  if (!currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked getDoc to ${reference.path}`);
  }

  try {
    return await withExponentialBackoff(() => fsGetDoc(reference));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, reference.path);
  }
};

export const FIRESTORE_BATCH_CHUNK_SIZE = 450;

export interface BatchSetOperation<T extends DocumentData = DocumentData> {
  reference: DocumentReference<T>;
  data: WithFieldValue<T>;
  options?: SetOptions;
}

export interface CommitSetBatchDeps {
  createBatch?: (firestoreDb: Firestore) => Pick<WriteBatch, 'set' | 'commit'>;
  waitForAuth?: () => Promise<void>;
  getUser?: () => any;
}

export const commitSetBatch = async <T extends DocumentData = DocumentData>(
  firestoreDb: Firestore,
  operations: ReadonlyArray<BatchSetOperation<T>>,
  chunkSize = FIRESTORE_BATCH_CHUNK_SIZE,
  deps?: CommitSetBatchDeps,
): Promise<number> => {
  if (operations.length === 0) {
    return 0;
  }

  const effectiveChunkSize = Math.max(1, Math.min(chunkSize, FIRESTORE_BATCH_CHUNK_SIZE));
  const waitAuth = deps?.waitForAuth ?? waitForAuthToBeReady;
  const resolveUser = deps?.getUser ?? getEffectiveUser;
  const createBatch = deps?.createBatch ?? fsWriteBatch;

  await waitAuth();
  const currentUser = resolveUser();
  const firstPath = operations[0]?.reference?.path ?? 'batch';

  if (!currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked batch write to ${firstPath}`);
  }

  let committedBatches = 0;
  for (let offset = 0; offset < operations.length; offset += effectiveChunkSize) {
    const chunk = operations.slice(offset, offset + effectiveChunkSize);
    const chunkPath = chunk[0]?.reference?.path ?? firstPath;
    try {
      const batch = createBatch(firestoreDb);
      for (const op of chunk) {
        const sanitizedData = sanitizeForFirestore(op.data);
        if (op.options) {
          batch.set(op.reference, sanitizedData as any, op.options);
        } else {
          batch.set(op.reference, sanitizedData as any);
        }
      }
      await batch.commit();
      committedBatches += 1;

      if (typeof window !== 'undefined') {
        (window as any).lastFirestoreOp = {
          path: chunkPath,
          operationType: OperationType.WRITE,
          status: 'success',
          error: null,
          timestamp: new Date().toLocaleTimeString(),
        };
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, chunkPath);
    }
  }

  return committedBatches;
};

export type BatchWriteOperation<T extends DocumentData = DocumentData> =
  | {
      type: 'set';
      reference: DocumentReference<T>;
      data: WithFieldValue<T>;
      options?: SetOptions;
    }
  | {
      type: 'update';
      reference: DocumentReference<T>;
      data: UpdateData<T>;
    }
  | {
      type: 'delete';
      reference: DocumentReference<T>;
    };

export interface CommitBatchOperationsDeps {
  createBatch?: (
    firestoreDb: Firestore,
  ) => Pick<WriteBatch, 'set' | 'update' | 'commit'> & Partial<Pick<WriteBatch, 'delete'>>;
  waitForAuth?: () => Promise<void>;
  getUser?: () => unknown;
}

export const commitBatchOperations = async <T extends DocumentData = DocumentData>(
  firestoreDb: Firestore,
  operations: ReadonlyArray<BatchWriteOperation<T>>,
  chunkSize = FIRESTORE_BATCH_CHUNK_SIZE,
  deps?: CommitBatchOperationsDeps,
): Promise<number> => {
  if (operations.length === 0) {
    return 0;
  }

  const effectiveChunkSize = Math.max(1, Math.min(chunkSize, FIRESTORE_BATCH_CHUNK_SIZE));
  const waitAuth = deps?.waitForAuth ?? waitForAuthToBeReady;
  const resolveUser = deps?.getUser ?? getEffectiveUser;
  const createBatch = deps?.createBatch ?? fsWriteBatch;

  await waitAuth();
  const currentUser = resolveUser();
  const firstPath = operations[0]?.reference?.path ?? 'batch';

  if (!currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked batch write to ${firstPath}`);
  }

  let committedBatches = 0;
  for (let offset = 0; offset < operations.length; offset += effectiveChunkSize) {
    const chunk = operations.slice(offset, offset + effectiveChunkSize);
    const chunkPath = chunk[0]?.reference?.path ?? firstPath;
    try {
      const batch = createBatch(firestoreDb);
      for (const op of chunk) {
        if (op.type === 'delete') {
          if (typeof batch.delete !== 'function') {
            throw new Error(`[SafeFirestore] Batch implementation does not support delete for ${op.reference.path}`);
          }
          batch.delete(op.reference);
        } else {
          const sanitizedData = sanitizeForFirestore(op.data);
          if (op.type === 'set') {
            if (op.options) {
              batch.set(op.reference, sanitizedData as WithFieldValue<T>, op.options);
            } else {
              batch.set(op.reference, sanitizedData as WithFieldValue<T>);
            }
          } else {
            batch.update(op.reference, sanitizedData as UpdateData<T>);
          }
        }
      }
      await batch.commit();
      committedBatches += 1;

      if (typeof window !== 'undefined') {
        (window as unknown as Record<string, unknown>).lastFirestoreOp = {
          path: chunkPath,
          operationType: OperationType.WRITE,
          status: 'success',
          error: null,
          timestamp: new Date().toLocaleTimeString(),
        };
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, chunkPath);
    }
  }

  return committedBatches;
};

export const getDocs = async <T extends import('firebase/firestore').DocumentData>(
  query: import('firebase/firestore').Query<T>
): Promise<import('firebase/firestore').QuerySnapshot<T>> => {
  await waitForAuthToBeReady();
  const currentUser = getEffectiveUser();

  if (!currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked getDocs query.`);
  }

  try {
    return await withExponentialBackoff(() => fsGetDocs(query));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'query');
  }
};

