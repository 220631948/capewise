/**
 * ============================================================
 * FILE: src/server/routes/commercialOrderStatusHelpers.ts
 * PURPOSE:
 *   Server-side persistence and status-projection helpers for commercial
 *   checkout webhooks and order status polling. Persists verified terminal
 *   non-paid webhook statuses (FAILED, CANCELLED) without overwriting
 *   existing PAID/PROCESSING transactions, and projects PII-free order
 *   status payloads for GET /api/commercial/orders/:reference/status.
 *
 * RESPONSIBILITIES:
 *   - Atomically persist FAILED and CANCELLED webhook records in
 *     commercial_transactions without entitlementToken, sealId, or PII
 *   - Guard against overwriting existing PAID or PROCESSING records by
 *     either document ID (pspReference/sessionId) or matching sessionId
 *   - Build PII-free GET /api/commercial/orders/:reference/status payloads
 *     that omit entitlementToken/sealId/downloadUrl for non-PAID orders
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts commercial webhook and order status routes, and
 *   directly exercised by HTTP and unit tests with in-memory Firestore stubs.
 *
 * KEY ELEMENTS:
 *   - persistTerminalCommercialWebhookStatus()
 *   - resolveCommercialOrderStatus()
 *   - CommercialOrderStatusPayload
 *
 * DEPENDENCIES:
 *   - ../../shared/commercialCheckoutContract.ts
 *
 * DATA FLOW:
 *   Input: Verified webhook metadata or validated order sessionId + Firestore db
 *   Output: Terminal persistence result or PII-free order status JSON payload
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for end-to-end checkout resilience and terminal
 *     webhook status persistence.
 *   - 2026-12-27: Replaced explicit any types with structural Firestore
 *     interfaces so ESLint stays within --max-warnings budget.
 *
 * AI AGENT NOTES:
 *   - Never include buyerEmail, uid, or raw Firestore fields in order status payloads.
 *   - Never include undefined keys in Firestore write payloads.
 * ============================================================
 */

import {
  parseCommercialOrderStatus,
  parseDossierProfile,
  type CommercialOrderStatus,
  type DossierProfile,
  type TerminalNonPaidOrderStatus,
} from '../../shared/commercialCheckoutContract.ts';

interface FirestoreDocSnapshotLike {
  readonly exists: boolean;
  data(): Record<string, unknown> | undefined;
}

interface FirestoreQueryDocSnapshotLike {
  data(): Record<string, unknown>;
}

interface FirestoreQuerySnapshotLike {
  readonly empty: boolean;
  readonly docs: ReadonlyArray<FirestoreQueryDocSnapshotLike>;
}

interface FirestoreQueryLike {
  limit(limit: number): {
    get(): Promise<FirestoreQuerySnapshotLike>;
  };
}

interface FirestoreDocRefLike {
  get(): Promise<FirestoreDocSnapshotLike>;
  set(data: Record<string, unknown>): unknown;
}

interface FirestoreTransactionLike<TDocRef> {
  get(docRef: TDocRef): Promise<FirestoreDocSnapshotLike>;
  set(docRef: TDocRef, data: Record<string, unknown>): unknown;
}

interface FirestoreCollectionLike<TDocRef extends FirestoreDocRefLike> {
  doc(id: string): TDocRef;
  where?(field: string, op: '==', value: unknown): FirestoreQueryLike;
}

export interface CommercialFirestoreDb<TDocRef extends FirestoreDocRefLike = FirestoreDocRefLike> {
  collection(name: string): FirestoreCollectionLike<TDocRef>;
  runTransaction?<T>(
    updateFunction: (transaction: FirestoreTransactionLike<NoInfer<TDocRef>>) => Promise<T>
  ): Promise<T>;
}

export interface CommercialReadonlyFirestoreDb {
  collection(name: string): {
    where(field: string, op: '==', value: unknown): FirestoreQueryLike;
  };
}

export interface TerminalWebhookPersistInput {
  status: TerminalNonPaidOrderStatus;
  pspReference?: string;
  sessionId?: string;
  erfNumber?: string;
  suburb?: string;
  profile: DossierProfile;
  nowIso?: string;
}

export interface TerminalWebhookPersistResult {
  success: true;
  alreadyProcessed?: boolean;
  existingStatus?: 'PAID' | 'PROCESSING';
  recordedTerminalStatus?: TerminalNonPaidOrderStatus;
}

export interface CommercialOrderStatusPayload {
  status: CommercialOrderStatus;
  sealId?: string;
  shortCode?: string;
  entitlementToken?: string;
  erfNumber?: string;
  suburb?: string;
  profile?: DossierProfile;
  downloadUrl?: string;
}

/**
 * Persist a verified FAILED or CANCELLED webhook status in commercial_transactions.
 * Never overwrites an existing PAID or PROCESSING transaction, and never writes
 * entitlementToken, sealId, or buyerEmail.
 */
export async function persistTerminalCommercialWebhookStatus<
  TDocRef extends FirestoreDocRefLike = FirestoreDocRefLike,
>(
  db: CommercialFirestoreDb<TDocRef>,
  input: TerminalWebhookPersistInput
): Promise<TerminalWebhookPersistResult> {
  const pspReference = input.pspReference?.trim() || '';
  const sessionId = input.sessionId?.trim() || '';
  const docId = pspReference || sessionId;
  if (!docId) {
    throw new Error('MISSING_TRANSACTION_REFERENCE');
  }

  const col = db.collection('commercial_transactions');

  // Guard against overwriting an existing PAID/PROCESSING record stored under a different docId for the same sessionId
  if (sessionId && typeof col.where === 'function') {
    const bySession = await col.where('sessionId', '==', sessionId).limit(5).get();
    if (!bySession.empty && Array.isArray(bySession.docs)) {
      for (const doc of bySession.docs) {
        const data = doc.data();
        const existingStatus = typeof data?.status === 'string' ? data.status.toUpperCase() : '';
        if (existingStatus === 'PAID' || existingStatus === 'PROCESSING') {
          return {
            success: true,
            alreadyProcessed: true,
            existingStatus,
          };
        }
      }
    }
  }

  const txRef = col.doc(docId);
  const writeTerminalRecord = async (
    getDoc: () => Promise<FirestoreDocSnapshotLike>,
    setDoc: (payload: Record<string, unknown>) => unknown
  ): Promise<TerminalWebhookPersistResult> => {
    const existingDoc = await getDoc();
    if (existingDoc.exists) {
      const existingData = existingDoc.data();
      const existingStatus =
        typeof existingData?.status === 'string' ? existingData.status.toUpperCase() : '';
      if (existingStatus === 'PAID' || existingStatus === 'PROCESSING') {
        return {
          success: true,
          alreadyProcessed: true,
          existingStatus,
        };
      }
    }

    const record: Record<string, unknown> = {
      status: input.status,
      erfNumber: input.erfNumber?.trim() || '',
      suburb: input.suburb?.trim() || '',
      profile: parseDossierProfile(input.profile),
      updatedAt: input.nowIso || new Date().toISOString(),
    };
    if (pspReference) {
      record.pspReference = pspReference;
    }
    if (sessionId) {
      record.sessionId = sessionId;
    }

    await setDoc(record);
    return {
      success: true,
      recordedTerminalStatus: input.status,
    };
  };

  if (typeof db.runTransaction === 'function') {
    return db.runTransaction(async (transaction) =>
      writeTerminalRecord(
        () => transaction.get(txRef),
        (payload) => transaction.set(txRef, payload)
      )
    );
  }

  return writeTerminalRecord(
    () => txRef.get(),
    (payload) => txRef.set(payload)
  );
}

/**
 * Resolve PII-free commercial order status payload by validated high-entropy sessionId.
 * Returns entitlementToken, sealId, shortCode, and downloadUrl ONLY when status is PAID.
 */
export async function resolveCommercialOrderStatus(
  db: CommercialReadonlyFirestoreDb,
  reference: string,
  lookupShortCode?: (sealId: string) => Promise<string | undefined>
): Promise<CommercialOrderStatusPayload> {
  const bySession = await db
    .collection('commercial_transactions')
    .where('sessionId', '==', reference)
    .limit(1)
    .get();

  const txData: Record<string, unknown> | null = !bySession.empty
    ? bySession.docs[0].data()
    : null;

  if (!txData) {
    return { status: 'PENDING' };
  }

  const orderStatus = parseCommercialOrderStatus(txData.status);
  const erfNumber = txData.erfNumber ? String(txData.erfNumber) : undefined;
  const suburb = txData.suburb ? String(txData.suburb) : undefined;
  const profile = txData.profile ? parseDossierProfile(txData.profile) : undefined;

  if (orderStatus !== 'PAID') {
    const nonPaidPayload: CommercialOrderStatusPayload = {
      status: orderStatus,
    };
    if (erfNumber) nonPaidPayload.erfNumber = erfNumber;
    if (suburb) nonPaidPayload.suburb = suburb;
    if (profile) nonPaidPayload.profile = profile;
    return nonPaidPayload;
  }

  const sealId = txData.sealId ? String(txData.sealId) : undefined;
  let shortCode: string | undefined = txData.shortCode ? String(txData.shortCode) : undefined;
  if (sealId && !shortCode && lookupShortCode) {
    shortCode = await lookupShortCode(sealId);
  }

  const entitlementToken = txData.entitlementToken ? String(txData.entitlementToken) : undefined;
  const paidPayload: CommercialOrderStatusPayload = {
    status: 'PAID',
  };
  if (sealId) paidPayload.sealId = sealId;
  if (shortCode) paidPayload.shortCode = shortCode;
  if (entitlementToken) paidPayload.entitlementToken = entitlementToken;
  if (erfNumber) paidPayload.erfNumber = erfNumber;
  if (suburb) paidPayload.suburb = suburb;
  if (profile) paidPayload.profile = profile;
  if (sealId && entitlementToken) {
    paidPayload.downloadUrl = `/api/commercial/artifacts/${sealId}/download?token=${encodeURIComponent(entitlementToken)}`;
  }

  return paidPayload;
}
