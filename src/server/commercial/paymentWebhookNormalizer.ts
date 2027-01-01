/**
 * ============================================================
 * FILE: src/server/commercial/paymentWebhookNormalizer.ts
 * PURPOSE:
 *   Provider-agnostic webhook payload normalizer translating both PayFast ITN
 *   and Stripe Checkout webhook events into one canonical payment event contract.
 *
 * RESPONSIBILITIES:
 *   - Classify incoming verified webhooks into single_parcel, credit_pack,
 *     subscription, or ignored (verified non-fulfillment Stripe events).
 *   - Convert Stripe Checkout amount_total from minor units (cents) to ZAR.
 *   - Extract Stripe data.object.id, payment_intent, subscription, customer email,
 *     and metadata alongside legacy PayFast custom_str1..5 fields.
 *   - Normalize single-parcel erf numbers consistently across providers.
 *
 * ARCHITECTURE ROLE:
 *   Shared normalization layer used by POST /api/billing/webhook,
 *   POST /api/commercial/webhook/payment, and singleParcelWebhookFulfillment.ts.
 *
 * KEY ELEMENTS:
 *   - normalizeSingleParcelErfNumber
 *   - normalizePaymentWebhookEvent
 *   - NormalizedPaymentWebhookEvent
 *
 * DEPENDENCIES:
 *   - ../../services/billing/planCatalog.js (isPlanTier)
 *   - ../../services/billing/types.js (BillingCycle)
 *   - ../../services/commercial/PaymentGatewayService.ts (DossierProfile)
 *
 * DATA FLOW:
 *   Input: Parsed JSON or form-encoded webhook payload from a verified PSP request
 *   Output: Canonical NormalizedPaymentWebhookEvent for downstream fulfillment
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to unify PayFast ITN and Stripe checkout.session.completed
 *     webhook fulfillment across single-parcel, credit-pack, and subscription flows.
 *
 * AI AGENT NOTES:
 *   - Callers MUST verify the PSP cryptographic webhook signature on unmodified
 *     request bytes before passing payloads to normalizePaymentWebhookEvent.
 * ============================================================
 */

import { isPlanTier, type BillingCycle } from '../../services/billing/types.js';
import type { DossierProfile } from '../../services/commercial/PaymentGatewayService.ts';

export type PaymentWebhookKind = 'single_parcel' | 'credit_pack' | 'subscription' | 'ignored';

export interface NormalizedPaymentWebhookEvent {
  provider: 'stripe' | 'payfast';
  kind: PaymentWebhookKind;
  eventType?: string;
  normalizedStatus: string;
  pspReference: string;
  sessionId: string;
  amountZar: number;
  buyerEmail: string;
  // Workspace billing fields (credit_pack / subscription)
  tenantId: string;
  packId: string;
  planId: string;
  billingCycle: BillingCycle;
  subscriptionToken: string | null;
  // Single-parcel fields
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
  sg26?: string;
  uid?: string;
  metadata?: Record<string, unknown>;
}

const STRIPE_FULFILLMENT_EVENT_TYPES = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
]);

function normalizeDossierProfile(rawProfile: string): DossierProfile {
  if (rawProfile === 'TIER_3_LIQUOR_SITING') return 'TIER_3_LIQUOR_SITING';
  if (rawProfile === 'TIER_2_FEASIBILITY') return 'TIER_2_FEASIBILITY';
  return 'TIER_1_FACTUAL';
}

export function normalizeSingleParcelErfNumber(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^erf\s*/i, '')
    .trim();
}

function asPlainRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function isStripeWebhookEvent(rawBody: Record<string, unknown>, providerName?: string): boolean {
  const dataRecord = asPlainRecord(rawBody.data);
  const dataObject = dataRecord ? asPlainRecord(dataRecord.object) : undefined;
  if (!dataObject) {
    return providerName === 'stripe' && typeof rawBody.type === 'string';
  }
  if (providerName === 'stripe') return true;
  if (rawBody.object === 'event') return true;
  if (typeof rawBody.type === 'string' && rawBody.type.includes('.')) return true;
  if (typeof rawBody.id === 'string' && rawBody.id.startsWith('evt_')) return true;
  return false;
}

function normalizeStripeEvent(rawBody: Record<string, unknown>): NormalizedPaymentWebhookEvent {
  const rawEventType = typeof rawBody.type === 'string' ? rawBody.type.trim() : '';
  const dataRecord = asPlainRecord(rawBody.data);
  const session = dataRecord ? asPlainRecord(dataRecord.object) : undefined;

  // Verified non-fulfillment Stripe event types should be acknowledged with HTTP 200.
  if (rawEventType && !STRIPE_FULFILLMENT_EVENT_TYPES.has(rawEventType)) {
    return {
      provider: 'stripe',
      kind: 'ignored',
      eventType: rawEventType,
      normalizedStatus: 'IGNORED',
      pspReference: String(rawBody.id ?? '').trim(),
      sessionId: String(session?.id ?? '').trim(),
      amountZar: 0,
      buyerEmail: '',
      tenantId: '',
      packId: '',
      planId: '',
      billingCycle: 'monthly',
      subscriptionToken: null,
      erfNumber: '',
      suburb: 'Cape Town',
      profile: 'TIER_1_FACTUAL',
    };
  }

  if (!session) {
    return {
      provider: 'stripe',
      kind: 'ignored',
      eventType: rawEventType || undefined,
      normalizedStatus: 'IGNORED',
      pspReference: String(rawBody.id ?? '').trim(),
      sessionId: '',
      amountZar: 0,
      buyerEmail: '',
      tenantId: '',
      packId: '',
      planId: '',
      billingCycle: 'monthly',
      subscriptionToken: null,
      erfNumber: '',
      suburb: 'Cape Town',
      profile: 'TIER_1_FACTUAL',
    };
  }

  const metadata = asPlainRecord(session.metadata) ?? {};
  const customerDetails = asPlainRecord(session.customer_details);
  const sessionId = String(session.id ?? '').trim();
  const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent.trim() : '';
  const subscriptionId = typeof session.subscription === 'string' ? session.subscription.trim() : '';
  const pspReference = paymentIntentId || subscriptionId || sessionId || String(rawBody.id ?? '').trim();

  const rawAmountTotal = session.amount_total;
  let amountZar = 0;
  if (typeof rawAmountTotal === 'number' && Number.isFinite(rawAmountTotal)) {
    amountZar = rawAmountTotal / 100;
  } else if (typeof rawAmountTotal === 'string' && rawAmountTotal.trim() !== '') {
    const parsedMinor = Number(rawAmountTotal);
    amountZar = Number.isFinite(parsedMinor) ? parsedMinor / 100 : 0;
  }

  const buyerEmail = String(
    customerDetails?.email ??
      session.customer_email ??
      metadata.buyer_email ??
      metadata.buyerEmail ??
      ''
  ).trim();

  const rawPaymentStatus = typeof session.payment_status === 'string'
    ? session.payment_status.trim().toLowerCase()
    : '';
  let normalizedStatus: string;
  if (!rawPaymentStatus || rawPaymentStatus === 'paid' || rawPaymentStatus === 'no_payment_required') {
    normalizedStatus = 'COMPLETE';
  } else if (rawPaymentStatus === 'unpaid') {
    normalizedStatus = 'PENDING';
  } else {
    normalizedStatus = rawPaymentStatus.toUpperCase();
  }

  const customStr1 = String(metadata.custom_str1 ?? '').trim();
  const customStr2 = String(metadata.custom_str2 ?? '').trim();
  const customStr3 = String(metadata.custom_str3 ?? '').trim();
  const customStr4 = String(metadata.custom_str4 ?? '').trim();
  const customStr5 = String(metadata.custom_str5 ?? '').trim();

  const isCreditPack =
    customStr3 === 'credit_pack' ||
    metadata.kind === 'credit_pack' ||
    typeof metadata.packId === 'string' ||
    typeof metadata.pack_id === 'string';

  const isSubscription =
    !isCreditPack &&
    (session.mode === 'subscription' ||
      customStr3 === 'subscription' ||
      metadata.kind === 'subscription' ||
      Boolean(subscriptionId) ||
      (Boolean(customStr1) && isPlanTier(customStr2)));

  const kind: PaymentWebhookKind = isCreditPack
    ? 'credit_pack'
    : isSubscription
      ? 'subscription'
      : 'single_parcel';

  const tenantId = String(customStr1 || metadata.tenantId || metadata.tenant_id || '').trim();
  const packId = String(customStr2 || metadata.packId || metadata.pack_id || '').trim();
  const planId = String(customStr2 || metadata.planId || metadata.plan_id || '').trim();
  const billingCycle: BillingCycle =
    customStr4 === 'annual' ||
    metadata.billingCycle === 'annual' ||
    metadata.billing_cycle === 'annual'
      ? 'annual'
      : 'monthly';

  const erfNumber = normalizeSingleParcelErfNumber(
    metadata.erfNumber ?? metadata.erf_number ?? customStr1 ?? ''
  );
  const suburb = String(metadata.suburb ?? customStr2 ?? 'Cape Town').trim() || 'Cape Town';
  const rawProfile = String(metadata.profile ?? customStr3 ?? 'TIER_1_FACTUAL').trim();
  const profile = normalizeDossierProfile(rawProfile);
  const rawSg26 = String(metadata.sg26 ?? customStr4 ?? '').trim();
  const sg26 = rawSg26 || undefined;
  const rawUid = String(metadata.uid ?? metadata.anonymous_uid ?? customStr5 ?? '').trim();
  const uid = rawUid || undefined;

  return {
    provider: 'stripe',
    kind,
    eventType: rawEventType || 'checkout.session.completed',
    normalizedStatus,
    pspReference,
    sessionId,
    amountZar,
    buyerEmail,
    tenantId,
    packId,
    planId,
    billingCycle,
    subscriptionToken: subscriptionId || null,
    erfNumber,
    suburb,
    profile,
    sg26,
    uid,
    metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
  };
}

function normalizePayFastEvent(rawBody: Record<string, unknown>): NormalizedPaymentWebhookEvent {
  const normalizedStatus = String(rawBody.payment_status ?? rawBody.status ?? '')
    .trim()
    .toUpperCase();
  const pspReference = String(
    rawBody.pf_payment_id ?? rawBody.pspReference ?? rawBody.m_payment_id ?? ''
  ).trim();
  const rawMPaymentId = String(rawBody.m_payment_id ?? '').trim();
  const derivedSessionId = rawMPaymentId
    ? rawMPaymentId.startsWith('pf_')
      ? rawMPaymentId
      : `pf_${rawMPaymentId}`
    : '';
  const sessionId = String(rawBody.sessionId ?? derivedSessionId).trim();
  const amountZar = Number(rawBody.amount_gross ?? rawBody.amountZar ?? 0);
  const buyerEmail = String(rawBody.email_address ?? rawBody.buyerEmail ?? '').trim();

  const isCreditPack = rawBody.custom_str3 === 'credit_pack';
  const isSubscription =
    !isCreditPack &&
    (rawBody.custom_str3 === 'subscription' ||
      String(rawBody.subscription_type || '') === '1' ||
      (typeof rawBody.custom_str1 === 'string' && isPlanTier(rawBody.custom_str2)));

  const kind: PaymentWebhookKind = isCreditPack
    ? 'credit_pack'
    : isSubscription
      ? 'subscription'
      : 'single_parcel';

  const tenantId = String(rawBody.custom_str1 || rawBody.tenantId || '').trim();
  const packId = String(rawBody.custom_str2 || rawBody.packId || '').trim();
  const planId = String(rawBody.custom_str2 || rawBody.planId || '').trim();
  const billingCycle: BillingCycle =
    rawBody.custom_str4 === 'annual' ||
    rawBody.billingCycle === 'annual' ||
    String(rawBody.frequency || '') === '6'
      ? 'annual'
      : 'monthly';
  const subscriptionToken = typeof rawBody.token === 'string' ? rawBody.token : null;

  const erfNumber = normalizeSingleParcelErfNumber(rawBody.custom_str1 ?? rawBody.erfNumber ?? '');
  const suburb = String(rawBody.custom_str2 ?? rawBody.suburb ?? 'Cape Town').trim() || 'Cape Town';
  const rawProfile = String(rawBody.custom_str3 ?? rawBody.profile ?? 'TIER_1_FACTUAL').trim();
  const profile = normalizeDossierProfile(rawProfile);
  const rawSg26 = String(rawBody.custom_str4 ?? rawBody.sg26 ?? '').trim();
  const sg26 = rawSg26 || undefined;
  const rawUid = String(rawBody.custom_str5 ?? rawBody.uid ?? '').trim();
  const uid = rawUid || undefined;
  const metadata = asPlainRecord(rawBody.metadata);

  return {
    provider: 'payfast',
    kind,
    normalizedStatus,
    pspReference,
    sessionId,
    amountZar,
    buyerEmail,
    tenantId,
    packId,
    planId,
    billingCycle,
    subscriptionToken,
    erfNumber,
    suburb,
    profile,
    sg26,
    uid,
    metadata,
  };
}

export function normalizePaymentWebhookEvent(
  rawBody: Record<string, unknown>,
  providerName?: string
): NormalizedPaymentWebhookEvent {
  if (isStripeWebhookEvent(rawBody, providerName)) {
    return normalizeStripeEvent(rawBody);
  }
  return normalizePayFastEvent(rawBody);
}
