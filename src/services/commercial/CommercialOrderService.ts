/**
 * ============================================================
 * FILE: src/services/commercial/CommercialOrderService.ts
 * PURPOSE:
 *   Server-side commercial dossier order lookup, ownership verification,
 *   canonical parcel matching, and Tier 1 -> Tier 2 upgrade credit resolution.
 *
 * RESPONSIBILITIES:
 *   - Normalize buyer emails and canonical parcel keys (sg26 or erfNumber + suburb)
 *   - Query PAID commercial_transactions for a verified user (uid or verified email)
 *   - Compute verified priorPaidAmountZar for Tier 2 upgrades (never trusting client input)
 *   - List purchased dossiers sorted newest first with upgrade eligibility metadata
 *   - Verify sealId ownership before minting fresh signed download tokens
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by Express routes in server.ts for commercial checkout,
 *   GET /api/commercial/orders/mine, and POST /api/commercial/orders/:sealId/refresh-download.
 *
 * KEY ELEMENTS:
 *   - VerifiedBuyerIdentity, ParcelLookupTarget, PurchasedDossierSummary
 *   - normalizeEmail, normalizeSg26, normalizeErfNumber, normalizeSuburb, doesOrderMatchParcel
 *   - findUserPaidOrders, findPriorTier1PaidAmountZar
 *   - listPurchasedDossiersForUser, verifyOrderOwnershipBySealId
 *
 * DEPENDENCIES:
 *   - ./PaymentGatewayService (DossierProfile)
 *
 * DATA FLOW:
 *   Input: Verified Firebase Auth identity ({ uid, verifiedEmail }), Firestore db, parcel/sealId
 *   Output: Verified prior Tier 1 credit, sorted purchased dossier summaries, ownership result
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to support R251 Tier 2 upgrade delta verification and
 *     persistent /app/library?tab=dossiers access with on-demand download token refresh.
 *
 * AI AGENT NOTES:
 *   - NEVER pass an unverified email into verifiedEmail; callers must check
 *     Firebase Auth decodedToken.email_verified === true first.
 *   - Use single-field Firestore .where() queries and filter status === 'PAID' in memory
 *     so no composite Firestore indexes are required.
 * ============================================================
 */

import type { DossierProfile } from './PaymentGatewayService.ts';

export interface VerifiedBuyerIdentity {
  uid: string | null;
  verifiedEmail: string | null;
}

export interface ParcelLookupTarget {
  sg26?: string | null;
  erfNumber?: string | null;
  suburb?: string | null;
}

export interface CommercialTransactionRecord {
  id: string;
  pspReference: string;
  sessionId: string | null;
  sealId: string;
  shortCode: string | null;
  erfNumber: string;
  suburb: string;
  sg26: string | null;
  profile: DossierProfile;
  amountZar: number;
  buyerEmail: string;
  uid: string | null;
  status: string;
  paidAt: string;
  expiresAt: string | null;
}

export interface PurchasedDossierSummary {
  orderId: string;
  sealId: string;
  shortCode: string;
  erfNumber: string;
  suburb: string;
  sg26: string | null;
  profile: DossierProfile;
  amountZar: number;
  paidAt: string;
  expiresAt: string | null;
  canUpgradeToTier2: boolean;
  upgradePriceZar: number | null;
  priorPaidAmountZar: number;
}

export interface PriorTier1LookupResult {
  priorPaidAmountZar: number;
  priorOrderId: string | null;
}

export type OrderOwnershipResult =
  | { ok: true; order: CommercialTransactionRecord }
  | { ok: false; status: 403 | 404; code: 'FORBIDDEN' | 'ORDER_NOT_FOUND' };

export interface CommercialOrderDb {
  collection: (name: string) => {
    where: (field: string, op: string, value: unknown) => {
      get: () => Promise<{
        empty: boolean;
        docs: Array<{ id: string; data: () => Record<string, unknown> }>;
      }>;
    };
  };
}

export interface SealShortCodeLookup {
  getSealByIdOrShortCode: (idOrCode: string) => Promise<{ shortCode?: string } | null>;
}

export const TIER_1_BASE_PRICE_ZAR = 199;
export const TIER_2_BASE_PRICE_ZAR = 450;
export const SITE_SITING_QUALIFICATION_BASE_PRICE_ZAR = 950;

export function normalizeEmail(email?: string | null): string | null {
  if (typeof email !== 'string') return null;
  const trimmed = email.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeSg26(sg26?: string | null): string | null {
  if (typeof sg26 !== 'string') return null;
  const cleaned = sg26.trim().toUpperCase().replace(/\s+/g, '');
  return cleaned.length > 0 ? cleaned : null;
}

export function normalizeErfNumber(erfNumber?: string | null): string | null {
  if (typeof erfNumber !== 'string') return null;
  const cleaned = erfNumber
    .trim()
    .replace(/^erf\s+/i, '')
    .replace(/\s+/g, ' ')
    .toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

export function normalizeSuburb(suburb?: string | null): string | null {
  if (typeof suburb !== 'string') return null;
  const cleaned = suburb.trim().replace(/\s+/g, ' ').toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

export function normalizeParcelKey(target: ParcelLookupTarget): string | null {
  const sg26 = normalizeSg26(target.sg26);
  if (sg26) return `sg26:${sg26}`;
  const erf = normalizeErfNumber(target.erfNumber);
  const suburb = normalizeSuburb(target.suburb);
  if (erf && suburb) return `erf:${erf}|suburb:${suburb}`;
  return null;
}

/**
 * Determine whether two parcel descriptors refer to the same parcel.
 * Compares canonical sg26 when both sides have one; otherwise falls back to
 * normalized erfNumber + suburb.
 */
export function doesOrderMatchParcel(
  order: ParcelLookupTarget,
  target: ParcelLookupTarget
): boolean {
  const orderSg26 = normalizeSg26(order.sg26);
  const targetSg26 = normalizeSg26(target.sg26);
  if (orderSg26 && targetSg26) {
    return orderSg26 === targetSg26;
  }

  const orderErf = normalizeErfNumber(order.erfNumber);
  const targetErf = normalizeErfNumber(target.erfNumber);
  const orderSuburb = normalizeSuburb(order.suburb);
  const targetSuburb = normalizeSuburb(target.suburb);

  if (!orderErf || !targetErf || !orderSuburb || !targetSuburb) {
    return false;
  }

  return orderErf === targetErf && orderSuburb === targetSuburb;
}

function parseTransactionDoc(
  id: string,
  raw: Record<string, unknown>
): CommercialTransactionRecord | null {
  const status = typeof raw.status === 'string' ? raw.status.trim().toUpperCase() : '';
  const sealId = typeof raw.sealId === 'string' ? raw.sealId.trim() : '';
  const rawProfile = typeof raw.profile === 'string' ? raw.profile.trim() : '';
  const profile: DossierProfile =
    rawProfile === 'SITE_SITING_QUALIFICATION'
      ? 'SITE_SITING_QUALIFICATION'
      : rawProfile === 'TIER_3_LIQUOR_SITING'
        ? 'TIER_3_LIQUOR_SITING'
        : rawProfile === 'TIER_2_FEASIBILITY'
          ? 'TIER_2_FEASIBILITY'
          : 'TIER_1_FACTUAL';
  const amountZar = Number(raw.amountZar ?? 0);

  return {
    id,
    pspReference: typeof raw.pspReference === 'string' && raw.pspReference.trim() ? raw.pspReference.trim() : id,
    sessionId: typeof raw.sessionId === 'string' && raw.sessionId.trim() ? raw.sessionId.trim() : null,
    sealId,
    shortCode: typeof raw.shortCode === 'string' && raw.shortCode.trim() ? raw.shortCode.trim() : null,
    erfNumber: typeof raw.erfNumber === 'string' ? raw.erfNumber.trim() : '',
    suburb: typeof raw.suburb === 'string' ? raw.suburb.trim() : '',
    sg26: typeof raw.sg26 === 'string' && raw.sg26.trim() ? raw.sg26.trim() : null,
    profile,
    amountZar: Number.isFinite(amountZar) ? amountZar : 0,
    buyerEmail: typeof raw.buyerEmail === 'string' ? raw.buyerEmail.trim() : '',
    uid: typeof raw.uid === 'string' && raw.uid.trim() ? raw.uid.trim() : null,
    status,
    paidAt: typeof raw.paidAt === 'string' && raw.paidAt.trim() ? raw.paidAt.trim() : '',
    expiresAt: typeof raw.expiresAt === 'string' && raw.expiresAt.trim() ? raw.expiresAt.trim() : null,
  };
}

function comparePaidAtDesc(a: CommercialTransactionRecord, b: CommercialTransactionRecord): number {
  const timeA = a.paidAt ? Date.parse(a.paidAt) : 0;
  const timeB = b.paidAt ? Date.parse(b.paidAt) : 0;
  const safeA = Number.isFinite(timeA) ? timeA : 0;
  const safeB = Number.isFinite(timeB) ? timeB : 0;
  if (safeB !== safeA) return safeB - safeA;
  return b.id.localeCompare(a.id);
}

/**
 * Fetch all PAID commercial_transactions owned by the verified buyer identity
 * (matching uid or normalized verified email), deduplicated and sorted newest first.
 */
export async function findUserPaidOrders(
  db: CommercialOrderDb,
  identity: VerifiedBuyerIdentity
): Promise<CommercialTransactionRecord[]> {
  const uid = typeof identity.uid === 'string' && identity.uid.trim() ? identity.uid.trim() : null;
  const normalizedEmail = normalizeEmail(identity.verifiedEmail);
  if (!uid && !normalizedEmail) {
    return [];
  }

  const col = db.collection('commercial_transactions');
  const byId = new Map<string, CommercialTransactionRecord>();

  const queries: Array<Promise<{ empty: boolean; docs: Array<{ id: string; data: () => Record<string, unknown> }> }>> = [];
  if (uid) {
    queries.push(col.where('uid', '==', uid).get());
  }
  if (normalizedEmail) {
    queries.push(col.where('buyerEmail', '==', normalizedEmail).get());
    const rawTrimmed = identity.verifiedEmail?.trim();
    if (rawTrimmed && rawTrimmed !== normalizedEmail) {
      queries.push(col.where('buyerEmail', '==', rawTrimmed).get());
    }
  }

  const snapshots = await Promise.all(queries);
  for (const snap of snapshots) {
    if (!snap || snap.empty) continue;
    for (const doc of snap.docs) {
      const parsed = parseTransactionDoc(doc.id, doc.data() || {});
      if (!parsed || parsed.status !== 'PAID') continue;
      if (!byId.has(parsed.id)) {
        byId.set(parsed.id, parsed);
      }
    }
  }

  return Array.from(byId.values()).sort(comparePaidAtDesc);
}

/**
 * Look up a verified prior PAID TIER_1_FACTUAL order for the same buyer and parcel
 * to compute the server-verified priorPaidAmountZar for a TIER_2_FEASIBILITY upgrade.
 */
export async function findPriorTier1PaidAmountZar(
  db: CommercialOrderDb,
  identity: VerifiedBuyerIdentity,
  parcel: ParcelLookupTarget
): Promise<PriorTier1LookupResult> {
  if (!identity.uid && !normalizeEmail(identity.verifiedEmail)) {
    return { priorPaidAmountZar: 0, priorOrderId: null };
  }
  if (!normalizeParcelKey(parcel)) {
    return { priorPaidAmountZar: 0, priorOrderId: null };
  }

  const paidOrders = await findUserPaidOrders(db, identity);
  let bestAmount = 0;
  let bestOrderId: string | null = null;

  for (const order of paidOrders) {
    if (order.profile !== 'TIER_1_FACTUAL') continue;
    if (order.amountZar <= 0) continue;
    if (!doesOrderMatchParcel(order, parcel)) continue;

    const creditable = Math.min(TIER_1_BASE_PRICE_ZAR, order.amountZar);
    if (creditable > bestAmount) {
      bestAmount = creditable;
      bestOrderId = order.pspReference || order.id;
    }
  }

  return { priorPaidAmountZar: bestAmount, priorOrderId: bestOrderId };
}

/**
 * List all PAID commercial dossiers for the signed-in user, sorted newest first,
 * with Tier 2 upgrade eligibility computed per parcel.
 */
export async function listPurchasedDossiersForUser(
  db: CommercialOrderDb,
  identity: VerifiedBuyerIdentity,
  sealStore?: SealShortCodeLookup | null
): Promise<PurchasedDossierSummary[]> {
  const paidOrders = await findUserPaidOrders(db, identity);
  const tier2Orders = paidOrders.filter((o) => o.profile === 'TIER_2_FEASIBILITY');

  const results: PurchasedDossierSummary[] = [];

  for (const order of paidOrders) {
    if (!order.sealId) continue;

    let shortCode = order.shortCode;
    if (!shortCode && sealStore) {
      try {
        const seal = await sealStore.getSealByIdOrShortCode(order.sealId);
        if (seal?.shortCode) {
          shortCode = seal.shortCode;
        }
      } catch {
        // Non-fatal fallback to derived short code
      }
    }
    const resolvedShortCode =
      shortCode || `CW-${order.sealId.slice(0, 8).toUpperCase()}`;

    const hasTier2ForParcel =
      order.profile === 'TIER_2_FEASIBILITY' ||
      tier2Orders.some((t2) => doesOrderMatchParcel(t2, order));

    const canUpgradeToTier2 =
      order.profile === 'TIER_1_FACTUAL' && !hasTier2ForParcel;
    const priorPaidAmountZar =
      canUpgradeToTier2 && order.amountZar > 0
        ? Math.min(TIER_1_BASE_PRICE_ZAR, order.amountZar)
        : 0;
    const upgradePriceZar = canUpgradeToTier2
      ? Math.max(0, TIER_2_BASE_PRICE_ZAR - priorPaidAmountZar)
      : null;

    results.push({
      orderId: order.pspReference || order.id,
      sealId: order.sealId,
      shortCode: resolvedShortCode,
      erfNumber: order.erfNumber,
      suburb: order.suburb,
      sg26: order.sg26,
      profile: order.profile,
      amountZar: order.amountZar,
      paidAt: order.paidAt,
      expiresAt: order.expiresAt,
      canUpgradeToTier2,
      upgradePriceZar,
      priorPaidAmountZar,
    });
  }

  return results;
}

/**
 * Verify that the signed-in buyer owns a PAID commercial_transactions record
 * for the requested sealId (matched by uid or Firebase-verified email).
 */
export async function verifyOrderOwnershipBySealId(
  db: CommercialOrderDb,
  sealId: string,
  identity: VerifiedBuyerIdentity
): Promise<OrderOwnershipResult> {
  const cleanSealId = sealId.trim();
  if (!cleanSealId) {
    return { ok: false, status: 404, code: 'ORDER_NOT_FOUND' };
  }

  const uid = typeof identity.uid === 'string' && identity.uid.trim() ? identity.uid.trim() : null;
  const normalizedEmail = normalizeEmail(identity.verifiedEmail);

  const snap = await db
    .collection('commercial_transactions')
    .where('sealId', '==', cleanSealId)
    .get();

  if (!snap || snap.empty) {
    return { ok: false, status: 404, code: 'ORDER_NOT_FOUND' };
  }

  const paidMatches: CommercialTransactionRecord[] = [];
  for (const doc of snap.docs) {
    const parsed = parseTransactionDoc(doc.id, doc.data() || {});
    if (parsed && parsed.status === 'PAID') {
      paidMatches.push(parsed);
    }
  }

  if (paidMatches.length === 0) {
    return { ok: false, status: 404, code: 'ORDER_NOT_FOUND' };
  }

  const owned = paidMatches.find((order) => {
    if (uid && order.uid && order.uid === uid) return true;
    if (normalizedEmail && normalizeEmail(order.buyerEmail) === normalizedEmail) return true;
    return false;
  });

  if (!owned) {
    return { ok: false, status: 403, code: 'FORBIDDEN' };
  }

  return { ok: true, order: owned };
}
