/**
 * ============================================================
 * FILE: src/server/commercial/commercialWebhookStatus.ts
 * PURPOSE:
 *   Pure normalization and Firestore persistence helpers for verified
 *   terminal commercial payment webhook statuses (FAILED and CANCELLED).
 *
 * RESPONSIBILITIES:
 *   - Normalize incoming webhook status strings into 'FAILED' | 'CANCELLED' | null
 *   - Persist verified FAILED and CANCELLED statuses to commercial_transactions
 *     so GET /api/commercial/orders/:reference/status reports them immediately
 *   - Keep already-settled PAID or COMPLETE transaction records immutable
 *
 * ARCHITECTURE ROLE:
 *   Server-side helper invoked by POST /api/commercial/webhook/payment in
 *   server.ts strictly AFTER fail-closed cryptographic signature verification.
 *
 * KEY ELEMENTS:
 *   - TerminalCommercialWebhookStatus
 *   - normalizeTerminalWebhookStatus
 *   - persistTerminalCommercialWebhookStatus
 *
 * DEPENDENCIES:
 *   - Firestore-compatible db interface (duck-typed for unit testability)
 *
 * DATA FLOW:
 *   Input: Verified webhook metadata (pspReference, sessionId, status, parcel fields)
 *   Output: Structured persistence result preserving immutability of settled records
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to persist signed FAILED and CANCELLED commercial
 *     payment notices while protecting settled PAID/COMPLETE transactions.
 * ============================================================
 */

export type TerminalCommercialWebhookStatus = 'FAILED' | 'CANCELLED';

export interface PersistTerminalWebhookParams {
  pspReference: string;
  sessionId: string;
  status: TerminalCommercialWebhookStatus;
  amountZar: number;
  buyerEmail: string;
  erfNumber: string;
  suburb: string;
  profile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  sg26?: string;
}

export interface PersistTerminalWebhookResult {
  persisted: boolean;
  alreadySettled: boolean;
  status: string;
  orderId?: string;
}

const SETTLED_STATUSES = new Set(['PAID', 'COMPLETE']);

export function normalizeTerminalWebhookStatus(rawStatus: string): TerminalCommercialWebhookStatus | null {
  const normalized = String(rawStatus || '').trim().toUpperCase();
  if (normalized === 'FAILED') return 'FAILED';
  if (normalized === 'CANCELLED' || normalized === 'CANCELED') return 'CANCELLED';
  return null;
}

function isSettledStatus(status: unknown): boolean {
  return SETTLED_STATUSES.has(String(status || '').trim().toUpperCase());
}

export async function persistTerminalCommercialWebhookStatus(
  db: any,
  params: PersistTerminalWebhookParams
): Promise<PersistTerminalWebhookResult> {
  const docId = params.pspReference || params.sessionId;
  if (!docId) {
    return {
      persisted: false,
      alreadySettled: false,
      status: params.status,
    };
  }

  const col = db.collection('commercial_transactions');

  // Guard against overwriting a settled transaction indexed by sessionId under a different docId
  if (params.sessionId && typeof col.where === 'function') {
    const bySession = await col.where('sessionId', '==', params.sessionId).limit(5).get();
    if (bySession && !bySession.empty && Array.isArray(bySession.docs)) {
      for (const existing of bySession.docs) {
        const existingData = existing.data() as Record<string, any> | undefined;
        if (existingData && isSettledStatus(existingData.status)) {
          return {
            persisted: false,
            alreadySettled: true,
            status: String(existingData.status),
            orderId: existingData.orderId || existingData.pspReference || existing.id,
          };
        }
      }
    }
  }

  const txRef = col.doc(docId);
  const recordPayload = {
    pspReference: params.pspReference || docId,
    sessionId: params.sessionId || null,
    amountZar: params.amountZar,
    buyerEmail: params.buyerEmail,
    erfNumber: params.erfNumber,
    suburb: params.suburb,
    profile: params.profile,
    sg26: params.sg26 || null,
    status: params.status,
    updatedAt: new Date().toISOString(),
  };

  if (typeof db.runTransaction === 'function') {
    return db.runTransaction(async (transaction: any) => {
      const existingDoc = await transaction.get(txRef);
      if (existingDoc.exists) {
        const existingData = existingDoc.data() as Record<string, any> | undefined;
        if (existingData && isSettledStatus(existingData.status)) {
          return {
            persisted: false,
            alreadySettled: true,
            status: String(existingData.status),
            orderId: existingData.orderId || existingData.pspReference || docId,
          };
        }
      }
      await transaction.set(txRef, recordPayload, { merge: true });
      return {
        persisted: true,
        alreadySettled: false,
        status: params.status,
        orderId: docId,
      };
    });
  }

  const existingDoc = await txRef.get();
  if (existingDoc.exists) {
    const existingData = existingDoc.data() as Record<string, any> | undefined;
    if (existingData && isSettledStatus(existingData.status)) {
      return {
        persisted: false,
        alreadySettled: true,
        status: String(existingData.status),
        orderId: existingData.orderId || existingData.pspReference || docId,
      };
    }
  }
  await txRef.set(recordPayload, { merge: true });
  return {
    persisted: true,
    alreadySettled: false,
    status: params.status,
    orderId: docId,
  };
}
