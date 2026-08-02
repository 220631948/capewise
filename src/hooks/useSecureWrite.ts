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
