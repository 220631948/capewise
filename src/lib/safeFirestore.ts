/* eslint-disable no-restricted-imports */
import { 
  setDoc as fsSetDoc, 
  addDoc as fsAddDoc, 
  updateDoc as fsUpdateDoc,
  DocumentReference,
  CollectionReference,
  WithFieldValue,
  SetOptions,
  UpdateData
} from 'firebase/firestore';
/* eslint-enable no-restricted-imports */
import { sanitizeForFirestore } from './firestoreUtils';
import { auth } from './firebase';
import { authReadyPromise } from '../contexts/AuthContext';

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

export async function waitForAuthToBeReady() {
  await authReadyPromise;
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errMsg = error instanceof Error ? error.message : String(error);
  
  // Try to parse out cached custom claims and token generation time if available
  let claims: Record<string, any> = {};
  let tokenAgeMs: number | null = null;
  try {
    const st = localStorage.getItem('capewise_last_token_refresh');
    if (st) {
      tokenAgeMs = Date.now() - parseInt(st, 10);
    }
    const claimsStr = localStorage.getItem('capewise_cached_claims');
    if (claimsStr) {
      claims = JSON.parse(claimsStr);
    }
  } catch(e) {
    // Ignore parse errors from localStorage silently
  }

  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: (auth.currentUser as any)?.tenantId,
      claims,
      tokenAgeMs,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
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

  const verboseErrorMessage = `[SafeFirestore Error] Operation: ${operationType}, Path: ${path || 'unknown'}, UID: ${auth.currentUser?.uid || 'none'}, Tenant ID: ${(auth.currentUser as any)?.tenantId || 'none'}. Details: ${errMsg}`;
  
  if (process.env.NODE_ENV !== 'production' || (typeof window !== 'undefined' && window.location.hostname === 'localhost')) {
    if (errMsg.includes('permission-denied') || errMsg.includes('Permission Denied') || errMsg.includes('permission') || errMsg.includes('Restricted')) {
      console.group(`%c[SafeFirestore Security Diagnostic] Permission Denied Detected!`, 'color: #f97316; font-weight: bold; font-size: 12px;');
      console.log(`%cOperation: %c${operationType}`, 'color: #94a3b8; font-weight: bold;', 'color: #f1f5f9;');
      console.log(`%cPath:      %c${path || 'unknown'}`, 'color: #94a3b8; font-weight: bold;', 'color: #38bdf8; font-family: monospace;');
      console.log(`%cMessage:   %c${errMsg}`, 'color: #94a3b8; font-weight: bold;', 'color: #fca5a5;');
      console.log(`%cUser UID:  %c${auth.currentUser?.uid || 'Not Authenticated'}`, 'color: #94a3b8; font-weight: bold;', 'color: #fb7185;');
      console.log(`%cDetails:`, 'color: #94a3b8; font-weight: bold;', errInfo);
      console.groupEnd();
    }
  }

  console.error(verboseErrorMessage, JSON.stringify(errInfo));
  throw new Error(verboseErrorMessage);
}

function getEffectiveTenantId(user: any): string | null {
  if (!user) return null;
  if (user.tenantId) return user.tenantId;
  try {
    const claimsStr = typeof window !== 'undefined' ? localStorage.getItem('capewise_cached_claims') : null;
    if (claimsStr) {
      const parsed = JSON.parse(claimsStr);
      return parsed.tenantId || parsed.tenant_id || null;
    }
  } catch (e) {
    // ignore
  }
  return null;
}

function checkIsSuperAdmin(user: any): boolean {
  if (!user) return false;
  let claims: any = {};
  try {
    const claimsStr = typeof window !== 'undefined' ? localStorage.getItem('capewise_cached_claims') : null;
    if (claimsStr) claims = JSON.parse(claimsStr);
  } catch (e) {
    // Ignore invalid JSON in localStorage
  }

  const isSuperClaim = user.superadmin === true || 
                       user.role === 'super_admin' || 
                       user.role === 'superadmin' ||
                       claims.role === 'super_admin' ||
                       claims.role === 'superadmin' ||
                       claims.superadmin === true ||
                       claims.isSuperAdmin === true;
  const emailIsAdmin = user.email === 'fdavids0214@gmail.com' || 
                       user.email === 'fdavids02147@gmail.com' || 
                       user.email === 'ferdidavids8@gmail.com' || 
                       user.email === 'admin@system.local' ||
                       claims.email === 'fdavids0214@gmail.com' ||
                       claims.email === 'fdavids02147@gmail.com' ||
                       claims.email === 'ferdidavids8@gmail.com' ||
                       claims.email === 'admin@system.local';
  return isSuperClaim || emailIsAdmin;
}

export const setDoc = async <T extends import('firebase/firestore').DocumentData>(
  reference: DocumentReference<T>,
  data: WithFieldValue<T>,
  options?: SetOptions
): Promise<void> => {
  await waitForAuthToBeReady();
  const tenantId = getEffectiveTenantId(auth.currentUser);
  const isSuper = checkIsSuperAdmin(auth.currentUser);
  
  // Allow writing to users/ collection even if tenantId is missing, because that's part of onboarding.
  const isUserDoc = reference.path.startsWith('users/') || reference.path.startsWith('user_profiles/') || reference.path.startsWith('layer_preferences/');
  const isUtilityDoc = reference.path.startsWith('diagnostics/') || reference.path.startsWith('impersonation_logs/');
  
  if (!auth.currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked write to ${reference.path}`);
  }

  const sanitizedData = sanitizeForFirestore(data);
  console.log(`[safeFirestore] setDoc write start on path: "${reference.path}" | User UID: "${auth.currentUser?.uid}" | Tenant ID Claim: "${tenantId || 'none'}"`);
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
  const tenantId = getEffectiveTenantId(auth.currentUser);
  const isSuper = checkIsSuperAdmin(auth.currentUser);

  if (!auth.currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked write to ${reference.path}`);
  }

  const sanitizedData = sanitizeForFirestore(data);
  console.log(`[safeFirestore] addDoc write start on path: "${reference.path}" | User UID: "${auth.currentUser?.uid}" | Tenant ID Claim: "${tenantId || 'none'}"`);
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
  const tenantId = getEffectiveTenantId(auth.currentUser);
  const isSuper = checkIsSuperAdmin(auth.currentUser);

  if (!auth.currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked write to ${reference.path}`);
  }

  const sanitizedData = sanitizeForFirestore(data);
  console.log(`[safeFirestore] updateDoc write start on path: "${reference.path}" | User UID: "${auth.currentUser?.uid}" | Tenant ID Claim: "${tenantId || 'none'}"`);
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
                          errMsg.includes('unavailable');

      if (!isTransient || retries >= maxRetries) {
        throw error;
      }

      const backoffMs = baseDelayMs * Math.pow(2, retries);
      console.warn(`[SafeFirestore] Transient error: "${errMsg}". Retrying in ${backoffMs}ms... (Attempt ${retries + 1}/${maxRetries})`);
      await delay(backoffMs);
      retries++;
    }
  }
}

export const getDoc = async <T extends import('firebase/firestore').DocumentData>(
  reference: DocumentReference<T>
): Promise<import('firebase/firestore').DocumentSnapshot<T>> => {
  await waitForAuthToBeReady();
  const tenantId = getEffectiveTenantId(auth.currentUser);
  const isSuper = checkIsSuperAdmin(auth.currentUser);

  if (!auth.currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked getDoc to ${reference.path}`);
  }

  const { getDoc: fsGetDoc } = await import('firebase/firestore');
  try {
    return await withExponentialBackoff(() => fsGetDoc(reference));
  } catch (error) {
    return handleFirestoreError(error, OperationType.GET, reference.path) as any;
  }
};

export const getDocs = async <T extends import('firebase/firestore').DocumentData>(
  query: import('firebase/firestore').Query<T>
): Promise<import('firebase/firestore').QuerySnapshot<T>> => {
  await waitForAuthToBeReady();
  const tenantId = getEffectiveTenantId(auth.currentUser);
  const isSuper = checkIsSuperAdmin(auth.currentUser);

  if (!auth.currentUser) {
    throw new Error(`[SafeFirestore] Unauthenticated. Blocked getDocs query.`);
  }

  const { getDocs: fsGetDocs } = await import('firebase/firestore');
  try {
    return await withExponentialBackoff(() => fsGetDocs(query));
  } catch (error) {
    return handleFirestoreError(error, OperationType.GET, 'query') as any;
  }
};
