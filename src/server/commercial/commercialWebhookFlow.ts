/**
 * ============================================================
 * FILE: src/server/commercial/commercialWebhookFlow.ts
 * PURPOSE:
 *   Two-phase commercial payment webhook coordinator: claims an exclusive
 *   Firestore processing lease before PDF/blob fulfillment, then commits
 *   payment settlement and the canonical VAT-ready receipt atomically.
 *
 * RESPONSIBILITIES:
 *   - Reject missing/empty payment references with HTTP 400 before DB I/O
 *   - Acquire exclusive bounded-TTL processing lease before CoCT lookup,
 *     PDF generation, or blob upload
 *   - Return HTTP 503 with Retry-After when another request holds an active lease
 *   - Return stored winning sealId, entitlementToken, and downloadUrl on duplicate
 *     deliveries for already-settled payments (preventing TOKEN_SEAL_MISMATCH)
 *   - Release the lease on thrown fulfillment errors while allowing stale leases
 *     from crashed workers to expire and be reclaimed by gateway retries
 *
 * ARCHITECTURE ROLE:
 *   Server domain coordinator invoked by POST /api/commercial/webhook/payment
 *   in server.ts after webhook signature and status verification.
 *
 * KEY ELEMENTS:
 *   - CommercialWebhookFlowInput, CommercialWebhookFlowDeps, CommercialWebhookFlowResult
 *   - executeCommercialWebhookPayment
 *
 * DEPENDENCIES:
 *   - ../../services/commercial/PaymentGatewayService.js
 *
 * DATA FLOW:
 *   Input: Verified commercial webhook fields + gateway/enrichment/fulfillment deps
 *   Output: HTTP status, optional Retry-After header, and JSON response payload
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial two-phase claim lease + atomic ledger settlement coordinator.
 * ============================================================
 */

import type {
  DossierProfile,
  PaymentGatewayService,
} from '../../services/commercial/PaymentGatewayService.js';

export interface LiveParcelLookupResult {
  status: string;
  parcel?: {
    erfNumber?: string;
    suburb?: string;
    sg26Code?: string;
    extentM2?: number;
    zoning?: string;
    address?: string;
    coordinates?: [number, number];
  };
}

export interface CommercialWebhookFlowInput {
  pspReference: string;
  sessionId: string;
  amountZar: number;
  buyerEmail: string;
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
  sg26?: string;
  uid?: string;
  tenantId?: string;
  metadata?: Record<string, unknown>;
  leaseTtlMs?: number;
  now?: Date;
}

export interface CommercialWebhookFlowDeps {
  gateway: Pick<
    PaymentGatewayService,
    | 'claimWebhookProcessingLease'
    | 'releaseWebhookProcessingLease'
    | 'processWebhookPayment'
    | 'getProviderName'
  >;
  lookupLiveParcel?: (erfNumber: string, suburb: string) => Promise<LiveParcelLookupResult | null>;
  fulfillDossier: (input: {
    erfNumber: string;
    suburb: string;
    profile: DossierProfile;
    sg26Code?: string;
    extentM2?: number;
    zoningCode?: string;
    address?: string;
    coordinates?: [number, number];
    tenantId: string;
  }) => Promise<{
    sealRecord: {
      id: string;
      shortCode?: string;
      erfNumber: string;
      allotmentArea: string;
      parcelId?: string;
    };
  }>;
}

export interface CommercialWebhookFlowResult {
  httpStatus: 200 | 400 | 503;
  headers?: Record<string, string>;
  body: Record<string, unknown>;
}

export async function executeCommercialWebhookPayment(
  input: CommercialWebhookFlowInput,
  deps: CommercialWebhookFlowDeps
): Promise<CommercialWebhookFlowResult> {
  const pspReference = String(input.pspReference || '').trim();
  if (!pspReference) {
    return {
      httpStatus: 400,
      body: {
        error: 'Missing payment reference',
        code: 'MISSING_PAYMENT_REFERENCE',
      },
    };
  }

  const resolvedTenantId =
    (input.tenantId && input.tenantId.trim()) ||
    (input.uid ? `tenant_${input.uid}` : 'public');

  // Phase 1: Atomically claim an exclusive processing lease before any enrichment,
  // PDF generation, or blob upload.
  const lease = await deps.gateway.claimWebhookProcessingLease({
    pspReference,
    sessionId: input.sessionId,
    amountZar: input.amountZar,
    buyerEmail: input.buyerEmail,
    uid: input.uid,
    sg26: input.sg26,
    erfNumber: input.erfNumber,
    suburb: input.suburb,
    profile: input.profile,
    leaseTtlMs: input.leaseTtlMs,
    now: input.now,
  });

  if (lease.outcome === 'INVALID_REFERENCE') {
    return {
      httpStatus: 400,
      body: {
        error: 'Missing payment reference',
        code: 'MISSING_PAYMENT_REFERENCE',
      },
    };
  }

  if (lease.outcome === 'ALREADY_PAID') {
    return {
      httpStatus: 200,
      body: {
        success: true,
        alreadyProcessed: true,
        message: 'Transaction already processed',
        entitlementToken: lease.entitlementToken,
        sealId: lease.sealId,
        shortCode: lease.shortCode,
        orderId: lease.orderId,
        downloadUrl: lease.sealId
          ? `/api/commercial/artifacts/${lease.sealId}/download`
          : undefined,
      },
    };
  }

  if (lease.outcome === 'IN_PROGRESS') {
    return {
      httpStatus: 503,
      headers: {
        'Retry-After': String(lease.retryAfterSeconds),
      },
      body: {
        success: false,
        retryable: true,
        error: 'Payment fulfillment already in progress',
        code: 'PAYMENT_FULFILLMENT_IN_PROGRESS',
        retryAfterSeconds: lease.retryAfterSeconds,
      },
    };
  }

  try {
    // Enrich with live CoCT parcel metadata when available (non-fatal if upstream times out)
    let liveParcel: LiveParcelLookupResult | null = null;
    if (input.erfNumber && deps.lookupLiveParcel) {
      try {
        liveParcel = await deps.lookupLiveParcel(input.erfNumber, input.suburb);
      } catch {
        liveParcel = null;
      }
    }
    const matchedParcel = liveParcel?.status === 'found' ? liveParcel.parcel : null;

    const fulfilled = await deps.fulfillDossier({
      erfNumber: matchedParcel?.erfNumber || input.erfNumber,
      suburb: matchedParcel?.suburb || input.suburb,
      profile: input.profile,
      sg26Code: matchedParcel?.sg26Code || input.sg26,
      extentM2: matchedParcel?.extentM2,
      zoningCode: matchedParcel?.zoning,
      address: matchedParcel?.address,
      coordinates: matchedParcel?.coordinates,
      tenantId: resolvedTenantId,
    });

    // Phase 2: Commit payment settlement + canonical VAT-ready receipt atomically.
    const result = await deps.gateway.processWebhookPayment({
      pspReference,
      sessionId: input.sessionId,
      amountZar: input.amountZar,
      status: 'COMPLETE',
      buyerEmail: input.buyerEmail,
      erfNumber: fulfilled.sealRecord.erfNumber,
      suburb: fulfilled.sealRecord.allotmentArea,
      profile: input.profile,
      uid: input.uid,
      tenantId: resolvedTenantId,
      gatewayId: deps.gateway.getProviderName() || 'payfast',
      sg26: fulfilled.sealRecord.parcelId,
      sealId: fulfilled.sealRecord.id,
      shortCode: fulfilled.sealRecord.shortCode,
      leaseToken: lease.leaseToken,
      now: input.now,
      metadata: input.metadata,
    });

    if (result.inProgress) {
      const retryAfter = result.retryAfterSeconds ?? 5;
      return {
        httpStatus: 503,
        headers: {
          'Retry-After': String(retryAfter),
        },
        body: {
          success: false,
          retryable: true,
          error: 'Payment fulfillment already in progress',
          code: 'PAYMENT_FULFILLMENT_IN_PROGRESS',
          retryAfterSeconds: retryAfter,
        },
      };
    }

    // Always return the winning settled sealId so downloadUrl and entitlementToken match.
    const winningSealId = result.sealId || fulfilled.sealRecord.id;
    const winningShortCode = result.shortCode || fulfilled.sealRecord.shortCode;

    return {
      httpStatus: 200,
      body: {
        success: result.success,
        alreadyProcessed: result.alreadyProcessed,
        message: result.message,
        entitlementToken: result.entitlementToken,
        sealId: winningSealId,
        shortCode: winningShortCode,
        orderId: result.orderId,
        invoiceNumber: result.invoiceNumber,
        downloadUrl: winningSealId
          ? `/api/commercial/artifacts/${winningSealId}/download`
          : undefined,
      },
    };
  } catch (err) {
    await deps.gateway
      .releaseWebhookProcessingLease(pspReference, lease.leaseToken)
      .catch(() => undefined);
    throw err;
  }
}
