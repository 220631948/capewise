/**
 * ============================================================
 * FILE: src/services/billing/invoiceNumberSequence.ts
 * PURPOSE:
 *   Shared Firestore transactional allocator for strictly monotonic
 *   sequential tax invoice numbers (e.g. CW-YYYYMM-000001) across
 *   subscriptions, credit packs, and commercial dossier orders.
 *
 * RESPONSIBILITIES:
 *   - Read and increment /invoice_sequences/global inside the caller's
 *     existing Firestore transaction before any writes are committed
 *   - Format allocated sequence numbers as CW-YYYYMM-NNNNNN (zero-padded
 *     to at least 6 digits) using UTC year/month
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side billing utility invoked by
 *   SubscriptionWebhookProcessor, CreditBalanceStore, and
 *   PaymentGatewayService inside their payment settlement transactions
 *   after idempotency checks pass.
 *
 * KEY ELEMENTS:
 *   - INVOICE_SEQUENCE_COLLECTION, INVOICE_SEQUENCE_DOC_ID
 *   - formatSequentialInvoiceNumber
 *   - allocateSequentialInvoiceNumber
 *
 * DEPENDENCIES:
 *   - None (injectable Firestore-like db and transaction interfaces)
 *
 * DATA FLOW:
 *   Input: Firestore-like db, active Firestore transaction, optional Date
 *   Output: Monotonic sequential invoice number string (e.g. CW-202612-000001)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created shared transactional sequential invoice number allocator.
 * ============================================================
 */

export const INVOICE_SEQUENCE_COLLECTION = 'invoice_sequences';
export const INVOICE_SEQUENCE_DOC_ID = 'global';

export interface InvoiceSequenceDbLike {
  collection: (name: string) => {
    doc: (id: string) => unknown;
  };
}

export interface InvoiceSequenceTransactionLike {
  get: (docRef: unknown) => Promise<{
    exists?: boolean;
    data: () => Record<string, unknown> | undefined | null;
  }>;
  set: (docRef: unknown, data: Record<string, unknown>, options?: { merge?: boolean }) => unknown;
}

/**
 * Formats a positive integer sequence value into a SARS-compliant
 * sequential invoice identifier: CW-YYYYMM-000001.
 */
export function formatSequentialInvoiceNumber(sequence: number, now: Date = new Date()): string {
  const safeSeq = Number.isFinite(sequence) && sequence >= 1 ? Math.floor(sequence) : 1;
  const yyyymm = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const padded = String(safeSeq).padStart(6, '0');
  return `CW-${yyyymm}-${padded}`;
}

/**
 * Atomically reads and increments the global invoice sequence counter inside
 * the caller's existing Firestore transaction.
 *
 * IMPORTANT: Callers MUST check idempotency (existing transaction/order doc)
 * BEFORE calling this helper so duplicate webhook replays never burn numbers,
 * and MUST complete all other transaction.get() reads before any writes.
 */
export async function allocateSequentialInvoiceNumber(
  db: InvoiceSequenceDbLike,
  transaction: InvoiceSequenceTransactionLike,
  now: Date = new Date()
): Promise<string> {
  const seqRef = db.collection(INVOICE_SEQUENCE_COLLECTION).doc(INVOICE_SEQUENCE_DOC_ID);
  const seqSnap = await transaction.get(seqRef);
  const existingData = seqSnap?.exists ? seqSnap.data() : null;
  const rawLast = Number(existingData?.lastSequence ?? 0);
  const lastSequence = Number.isFinite(rawLast) && rawLast >= 0 ? Math.floor(rawLast) : 0;
  const nextSequence = lastSequence + 1;

  await transaction.set(
    seqRef,
    {
      lastSequence: nextSequence,
      updatedAt: now.toISOString(),
    },
    { merge: true }
  );

  return formatSequentialInvoiceNumber(nextSequence, now);
}
