/**
 * ============================================================
 * FILE: src/server/commercial/commercialWebhookStatus.ts
 * PURPOSE:
 *   Pure normalization and Firestore persistence helpers for terminal
 *   non-complete commercial payment webhook statuses (FAILED / CANCELLED).
 *
 * RESPONSIBILITIES:
 *   - Normalize incoming PSP status strings (including CANCELED -> CANCELLED)
 *   - Guard existing PAID or COMPLETE commercial_transactions records as immutable
 *   - Persist verified FAILED and CANCELLED statuses keyed by sessionId and
 *     pspReference without issuing entitlement tokens, seals, or PDF artifacts
 *
 * ARCHITECTURE ROLE:
 *   Imported by POST /api/commercial/webhook/payment in server.ts and unit-tested
 *   directly against mock Firestore adapters without requiring a live emulator.
 *
 * KEY ELEMENTS:
 *   - normalizeCommercialWebhookStatus
 *   - isTerminalFailureStatus
 *   - isSettledTransactionStatus
 *   - recordTerminalWebhookStatus
 *
 * DEPENDENCIES:
 *   - None (duck-typed Firestore interface)
 *
 * DATA FLOW:
 *   Input: Verified webhook status fields + Firestore instance
 *   Output: Structured persistence result ({ status, recorded, alreadySettled })
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to persist verified FAILED and CANCELLED commercial
 *     payment webhooks while keeping settled PAID/COMPLETE orders immutable.
 *
 * AI AGENT NOTES:
 *   - Callers MUST verify cryptographic webhook signatures before invoking
 *     recordTerminalWebhookStatus.
 *   - Never write entitlementToken, sealId, paidAt, or expiresAt for terminal
 *     failure statuses.
 * ============================================================
 */

export type TerminalFailureStatus = 'FAILED' | 'CANCELLED';

export interface RecordTerminalWebhookParams {
  status: TerminalFailureStatus;
  pspReference: string;
  sessionId: string;
  amountZar: number;
  buyerEmail: string;
  erfNumber: string;
  suburb: string;
  profile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  uid?: string | null;
  sg26?: string | null;
}

export interface RecordTerminalWebhookResult {
  status: string;
  recorded: boolean;
  alreadySettled: boolean;
  docId?: string;
}

/**
 * Normalize PSP webhook status strings into uppercase canonical tokens.
 * Maps US spelling `CANCELED` to `CANCELLED` for consistent client handling.
 */
export function normalizeCommercialWebhookStatus(rawStatus: unknown): string {
  const normalized = String(rawStatus ?? '').trim().toUpperCase();
  if (normalized === 'CANCELED') {
    return 'CANCELLED';
  }
  return normalized;
}

export function isTerminalFailureStatus(status: string): status is TerminalFailureStatus {
  return status === 'FAILED' || status === 'CANCELLED';
}

export function isSettledTransactionStatus(status: unknown): boolean {
  const normalized = String(status ?? '').trim().toUpperCase();
  return normalized === 'PAID' || normalized === 'COMPLETE';
}

/**
 * Atomically persist a verified FAILED or CANCELLED webhook status in
 * `commercial_transactions` keyed by `pspReference || sessionId`, preserving
 * both `sessionId` and `pspReference` fields for status polling lookups.
 *
 * Existing PAID or COMPLETE records are strictly immutable and never overwritten.
 */
export async function recordTerminalWebhookStatus(
  db: any,
  params: RecordTerminalWebhookParams
): Promise<RecordTerminalWebhookResult> {
  const pspReference = params.pspReference.trim();
  const sessionId = params.sessionId.trim();
  const docId = pspReference || sessionId;

  if (!docId) {
    return {
      status: params.status,
      recorded: false,
      alreadySettled: false,
    };
  }

  const col = db.collection('commercial_transactions');

  // Guard against late FAILED/CANCELLED notices arriving under a different docId
  // when a settled PAID/COMPLETE record already exists for the same sessionId.
  if (sessionId && typeof col.where === 'function') {
    const bySession = await col.where('sessionId', '==', sessionId).limit(1).get();
    if (bySession && !bySession.empty) {
      const existingBySession = bySession.docs[0].data() as Record<string, any> | undefined;
      if (isSettledTransactionStatus(existingBySession?.status)) {
        return {
          status: String(existingBySession?.status),
          recorded: false,
          alreadySettled: true,
          docId: bySession.docs[0].id,
        };
      }
    }
  }

  const txRef = col.doc(docId);
  const terminalRecord = {
    pspReference: pspReference || docId,
    sessionId: sessionId || pspReference || docId,
    amountZar: params.amountZar,
    buyerEmail: params.buyerEmail,
    uid: params.uid || null,
    sg26: params.sg26 || null,
    erfNumber: params.erfNumber,
    suburb: params.suburb,
    profile: params.profile,
    status: params.status,
    updatedAt: new Date().toISOString(),
  };

  if (typeof db.runTransaction === 'function') {
    return db.runTransaction(async (transaction: any) => {
      const existingDoc = await transaction.get(txRef);
      if (existingDoc.exists) {
        const existingData = existingDoc.data() as Record<string, any> | undefined;
        if (isSettledTransactionStatus(existingData?.status)) {
          return {
            status: String(existingData?.status),
            recorded: false,
            alreadySettled: true,
            docId,
          };
        }
      }

      await transaction.set(txRef, terminalRecord);
      return {
        status: params.status,
        recorded: true,
        alreadySettled: false,
        docId,
      };
    });
  }

  const existingDoc = await txRef.get();
  if (existingDoc.exists) {
    const existingData = existingDoc.data() as Record<string, any> | undefined;
    if (isSettledTransactionStatus(existingData?.status)) {
      return {
        status: String(existingData?.status),
        recorded: false,
        alreadySettled: true,
        docId,
      };
    }
  }

  await txRef.set(terminalRecord);
  return {
    status: params.status,
    recorded: true,
    alreadySettled: false,
    docId,
  };
}
