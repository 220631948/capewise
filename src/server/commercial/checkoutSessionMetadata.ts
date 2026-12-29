/**
 * ============================================================
 * FILE: src/server/commercial/checkoutSessionMetadata.ts
 * PURPOSE:
 *   Persists and retrieves optional commercial checkout metadata (such as
 *   buyer-supplied GV2025 municipal valuation in ZAR) in Firestore keyed by
 *   sessionId / m_payment_id so PayFast custom_str1..4 fields are never
 *   overloaded.
 *
 * RESPONSIBILITIES:
 *   - Validate and store checkout session metadata under
 *     `commercial_checkout_sessions/{sessionId}`
 *   - Retrieve stored metadata during payment webhook fulfillment by
 *     `sessionId` or PayFast `m_payment_id` (`pf_{m_payment_id}` fallback)
 *   - Re-validate persisted `userSuppliedValuationZar` on read (fail-closed)
 *
 * ARCHITECTURE ROLE:
 *   Server-side persistence helper shared by
 *   `POST /api/commercial/checkout/snapshot` and
 *   `POST /api/commercial/webhook/payment` in `server.ts`.
 *
 * KEY ELEMENTS:
 *   - COMMERCIAL_CHECKOUT_SESSIONS_COLLECTION
 *   - CheckoutSessionMetadataRecord
 *   - saveCheckoutSessionMetadata
 *   - loadCheckoutSessionMetadata
 *
 * DEPENDENCIES:
 *   - ../../utils/municipalRatesCalculator (validateUserSuppliedValuationZar)
 *
 * DATA FLOW:
 *   Input: Firestore handle, sessionId / m_payment_id, validated checkout metadata
 *   Output: Persisted or retrieved CheckoutSessionMetadataRecord | null
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to carry optional buyer-supplied GV2025 valuation
 *     across checkout session creation and PayFast ITN webhook fulfillment
 *     without expanding signed PayFast custom_str fields.
 * ============================================================
 */

import { validateUserSuppliedValuationZar } from '../../utils/municipalRatesCalculator.js';

export const COMMERCIAL_CHECKOUT_SESSIONS_COLLECTION = 'commercial_checkout_sessions';

export interface CheckoutSessionMetadataRecord {
  sessionId: string;
  mPaymentId?: string;
  erfNumber: string;
  suburb: string;
  profile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  sg26?: string;
  userSuppliedValuationZar?: number;
  createdAt: string;
}

export interface SaveCheckoutSessionMetadataParams {
  sessionId: string;
  erfNumber: string;
  suburb: string;
  profile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  sg26?: string;
  userSuppliedValuationZar?: number;
  createdAt?: string;
}

function extractMPaymentIdFromSessionId(sessionId: string): string | undefined {
  const trimmed = sessionId.trim();
  if (trimmed.startsWith('pf_') && trimmed.length > 3) {
    return trimmed.slice(3);
  }
  if (trimmed.startsWith('mock_') && trimmed.length > 5) {
    return trimmed.slice(5);
  }
  return undefined;
}

/**
 * Persists validated commercial checkout session metadata keyed by `sessionId`.
 */
export async function saveCheckoutSessionMetadata(
  db: any,
  params: SaveCheckoutSessionMetadataParams
): Promise<CheckoutSessionMetadataRecord | null> {
  if (!db || typeof db.collection !== 'function') return null;
  const sessionId = String(params.sessionId || '').trim();
  if (!sessionId) return null;

  const validated = validateUserSuppliedValuationZar(params.userSuppliedValuationZar);
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  const mPaymentId = extractMPaymentIdFromSessionId(sessionId);
  const record: CheckoutSessionMetadataRecord = {
    sessionId,
    ...(mPaymentId ? { mPaymentId } : {}),
    erfNumber: String(params.erfNumber || '').trim(),
    suburb: String(params.suburb || '').trim(),
    profile: params.profile,
    ...(params.sg26 ? { sg26: String(params.sg26).trim() } : {}),
    ...(validated.value !== undefined ? { userSuppliedValuationZar: validated.value } : {}),
    createdAt: params.createdAt || new Date().toISOString(),
  };

  await db.collection(COMMERCIAL_CHECKOUT_SESSIONS_COLLECTION).doc(sessionId).set(record);
  return record;
}

/**
 * Loads previously stored checkout session metadata by `sessionId` or PayFast
 * `m_payment_id` (checking `sessionId`, `pf_{m_payment_id}`, and `m_payment_id`).
 * Re-validates `userSuppliedValuationZar` on read so malformed records never
 * enter the rates engine.
 */
export async function loadCheckoutSessionMetadata(
  db: any,
  lookup: { sessionId?: string; mPaymentId?: string }
): Promise<CheckoutSessionMetadataRecord | null> {
  if (!db || typeof db.collection !== 'function') return null;

  const candidateIds: string[] = [];
  const cleanSessionId = String(lookup.sessionId || '').trim();
  const cleanMPaymentId = String(lookup.mPaymentId || '').trim();

  if (cleanSessionId) candidateIds.push(cleanSessionId);
  if (cleanMPaymentId) {
    const pfKey = `pf_${cleanMPaymentId}`;
    if (!candidateIds.includes(pfKey)) candidateIds.push(pfKey);
    const mockKey = `mock_${cleanMPaymentId}`;
    if (!candidateIds.includes(mockKey)) candidateIds.push(mockKey);
    if (!candidateIds.includes(cleanMPaymentId)) candidateIds.push(cleanMPaymentId);
  }

  const col = db.collection(COMMERCIAL_CHECKOUT_SESSIONS_COLLECTION);
  for (const docId of candidateIds) {
    const snap = await col.doc(docId).get();
    if (snap && snap.exists) {
      const data = (snap.data() || {}) as Record<string, unknown>;
      const validated = validateUserSuppliedValuationZar(data.userSuppliedValuationZar);
      return {
        sessionId: String(data.sessionId || docId),
        ...(data.mPaymentId ? { mPaymentId: String(data.mPaymentId) } : {}),
        erfNumber: String(data.erfNumber || ''),
        suburb: String(data.suburb || ''),
        profile:
          data.profile === 'TIER_2_FEASIBILITY' ? 'TIER_2_FEASIBILITY' : 'TIER_1_FACTUAL',
        ...(data.sg26 ? { sg26: String(data.sg26) } : {}),
        ...(validated.ok && validated.value !== undefined
          ? { userSuppliedValuationZar: validated.value }
          : {}),
        createdAt: String(data.createdAt || ''),
      };
    }
  }

  return null;
}
