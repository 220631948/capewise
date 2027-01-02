/**
 * ============================================================
 * FILE: src/server/commercial/singleParcelWebhookFulfillment.ts
 * PURPOSE:
 *   Shared single-parcel PayFast ITN / commercial payment webhook fulfillment
 *   pipeline used by both POST /api/commercial/webhook/payment and the
 *   non-subscription branch of POST /api/billing/webhook.
 *
 * RESPONSIBILITIES:
 *   - Parse PayFast custom_str1..custom_str5 (erfNumber, suburb, profile, sg26, uid)
 *     and normalize erfNumber to its numeric form.
 *   - Short-circuit duplicate webhook deliveries idempotently without rebuilding
 *     PDFs or re-sending receipt emails.
 *   - Persist minimal terminal FAILED and CANCELLED records to commercial_transactions
 *     (without entitlement tokens, seal IDs, or PDFs) and return HTTP 200 so buyers
 *     immediately see the retry checkout flow and PayFast stops retrying.
 *   - Fail closed with HTTP 503 (SEAL_STORE_UNAVAILABLE / ARTIFACT_STORAGE_UNAVAILABLE)
 *     when Firestore or Azure Blob Storage is unavailable so PayFast retries the ITN.
 *   - Generate, seal, and upload the PDF dossier via fulfillAndStoreSealedDossier
 *     before marking commercial_transactions/{pspReference} PAID and issuing an
 *     entitlement token.
 *   - Record an append-only audit entry in TransactionLedger and dispatch the
 *     idempotent purchase receipt email only after a real sealId is persisted.
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for single-parcel webhook fulfillment called by
 *   server.ts route handlers after PSP signature verification.
 *
 * KEY ELEMENTS:
 *   - normalizeSingleParcelErfNumber
 *   - parseSingleParcelWebhookPayload
 *   - fulfillSingleParcelWebhookPayment
 *
 * DEPENDENCIES:
 *   - ./commercialArtifactService.ts (fulfillAndStoreSealedDossier, ArtifactBlobStore)
 *   - ./coctErfLookupService.ts (lookupLiveCoctErf)
 *   - ../../services/commercial/PaymentGatewayService.ts (PaymentGatewayService, DossierProfile)
 *   - ../../services/reports/ReportSealStore.ts (ReportSealStore)
 *   - ../../services/billing/TransactionLedger.ts (TransactionLedger)
 *
 * DATA FLOW:
 *   Input: Verified raw webhook body + server dependencies (db, gateway, blobStore, email dispatcher)
 *   Output: HTTP status + structured JSON response for the webhook endpoint
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to unify /api/commercial/webhook/payment and the
 *     non-subscription branch of /api/billing/webhook onto one shared fulfillment
 *     pipeline, eliminating unbacked dummySealId receipts and broken recovery lookups.
 *   - 2027-01-02: Persist terminal FAILED and CANCELLED PayFast ITN statuses to
 *     commercial_transactions and return HTTP 200 without granting entitlements.
 *
 * AI AGENT NOTES:
 *   - Callers MUST verify the PSP cryptographic webhook signature before calling
 *     fulfillSingleParcelWebhookPayment.
 *   - Never mark commercial_transactions PAID before fulfillAndStoreSealedDossier
 *     has uploaded the PDF blob and written /report_seals/{sealId}.
 * ============================================================
 */

import {
  fulfillAndStoreSealedDossier,
  type ArtifactBlobStore,
  type FulfillSealedDossierParams,
  type FulfillSealedDossierResult,
  type LiquorDossierFulfillmentConfig,
} from './commercialArtifactService.ts';
import type {
  LiquorLicenceType,
  LiquorVenueSubtype,
} from '../../services/permitwise/LiquorComplianceService.ts';
import { lookupLiveCoctErf } from './coctErfLookupService.ts';
import type {
  DossierProfile,
  PaymentGatewayService,
} from '../../services/commercial/PaymentGatewayService.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import { TransactionLedger } from '../../services/billing/TransactionLedger.ts';

export interface ParsedSingleParcelWebhook {
  normalizedStatus: string;
  pspReference: string;
  sessionId: string;
  amountZar: number;
  buyerEmail: string;
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
  sg26?: string;
  uid?: string;
  metadata?: Record<string, unknown>;
}

export interface DispatchReceiptEmailParams {
  transactionId: string;
  buyerEmail: string;
  sealId: string;
  shortCode?: string;
  entitlementToken: string;
  erfNumber?: string;
  suburb?: string;
  orderId?: string;
  orderReference?: string;
  amountZar?: number;
  alreadyProcessed?: boolean;
}

export interface SingleParcelWebhookFulfillmentDeps {
  db: any;
  gateway: PaymentGatewayService;
  blobStore: ArtifactBlobStore | null;
  dispatchReceiptEmail: (params: DispatchReceiptEmailParams) => Promise<void>;
  lookupCoctErf?: typeof lookupLiveCoctErf;
  fulfillDossier?: (
    params: FulfillSealedDossierParams,
    deps: { sealStore: ReportSealStore; blobStore: ArtifactBlobStore }
  ) => Promise<FulfillSealedDossierResult>;
  firestoreTimeoutMs?: number;
}

export interface SingleParcelWebhookHttpResult {
  status: number;
  body: Record<string, unknown>;
}

const DEFAULT_FIRESTORE_TIMEOUT_MS = 10_000;

export function normalizeSingleParcelErfNumber(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^erf\s*/i, '')
    .trim();
}

export function parseSingleParcelWebhookPayload(
  rawBody: Record<string, unknown>
): ParsedSingleParcelWebhook {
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
  const erfNumber = normalizeSingleParcelErfNumber(
    rawBody.custom_str1 ?? rawBody.erfNumber ?? ''
  );
  const suburb = String(rawBody.custom_str2 ?? rawBody.suburb ?? 'Cape Town').trim() || 'Cape Town';
  const rawProfile = String(rawBody.custom_str3 ?? rawBody.profile ?? 'TIER_1_FACTUAL').trim();
  const profile: DossierProfile =
    rawProfile === 'TIER_3_LIQUOR_SITING'
      ? 'TIER_3_LIQUOR_SITING'
      : rawProfile === 'TIER_2_FEASIBILITY'
        ? 'TIER_2_FEASIBILITY'
        : 'TIER_1_FACTUAL';
  const rawSg26 = String(rawBody.custom_str4 ?? rawBody.sg26 ?? '').trim();
  const sg26 = rawSg26 || undefined;
  const rawUid = String(rawBody.custom_str5 ?? rawBody.uid ?? '').trim();
  const uid = rawUid || undefined;
  const metadata =
    rawBody.metadata && typeof rawBody.metadata === 'object' && !Array.isArray(rawBody.metadata)
      ? (rawBody.metadata as Record<string, unknown>)
      : undefined;

  return {
    normalizedStatus,
    pspReference,
    sessionId,
    amountZar,
    buyerEmail,
    erfNumber,
    suburb,
    profile,
    sg26,
    uid,
    metadata,
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('FIRESTORE_TIMEOUT')), timeoutMs);
    }),
  ]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

function isFirestoreTimeoutError(err: unknown): boolean {
  return err instanceof Error && err.message === 'FIRESTORE_TIMEOUT';
}

export async function fulfillSingleParcelWebhookPayment(
  rawBody: Record<string, unknown>,
  deps: SingleParcelWebhookFulfillmentDeps
): Promise<SingleParcelWebhookHttpResult> {
  const parsed = parseSingleParcelWebhookPayload(rawBody);
  const timeoutMs = deps.firestoreTimeoutMs ?? DEFAULT_FIRESTORE_TIMEOUT_MS;

  const isTerminalFailureStatus =
    parsed.normalizedStatus === 'FAILED' || parsed.normalizedStatus === 'CANCELLED';

  if (parsed.normalizedStatus !== 'COMPLETE' && !isTerminalFailureStatus) {
    return {
      status: 400,
      body: { error: 'PAYMENT_NOT_COMPLETE', code: 'PAYMENT_NOT_COMPLETE' },
    };
  }

  if (!parsed.pspReference) {
    return {
      status: 400,
      body: { error: 'Missing payment reference', code: 'MISSING_PSP_REFERENCE' },
    };
  }

  if (!deps.db) {
    return {
      status: 503,
      body: { error: 'Seal ledger is unreachable', code: 'SEAL_STORE_UNAVAILABLE' },
    };
  }

  try {
    // Idempotency fast-path: return existing entitlement without regenerating PDF or resending email.
    const existingTx = await withTimeout<{
      exists?: boolean;
      data: () => Record<string, unknown> | undefined;
    }>(
      deps.db.collection('commercial_transactions').doc(parsed.pspReference).get(),
      timeoutMs
    );
    if (existingTx?.exists) {
      const existingData = existingTx.data() as Record<string, unknown>;
      if (existingData?.status === 'PAID' || existingData?.status === 'PROCESSING') {
        const existingSealId =
          typeof existingData.sealId === 'string' && existingData.sealId.trim()
            ? existingData.sealId.trim()
            : undefined;
        return {
          status: 200,
          body: {
            received: true,
            success: true,
            alreadyProcessed: true,
            message: 'Transaction already processed',
            entitlementToken: existingData.entitlementToken,
            sealId: existingSealId,
            shortCode: existingData.shortCode,
            orderId: existingData.orderId || existingData.pspReference || parsed.pspReference,
            downloadUrl: existingSealId
              ? `/api/commercial/artifacts/${existingSealId}/download`
              : undefined,
          },
        };
      }
    }

    if (isTerminalFailureStatus) {
      const existingData = existingTx?.exists
        ? (existingTx.data() as Record<string, unknown> | undefined)
        : undefined;
      if (existingData?.status === parsed.normalizedStatus) {
        return {
          status: 200,
          body: {
            received: true,
            success: false,
            alreadyProcessed: true,
            status: parsed.normalizedStatus,
            orderId: existingData.orderId || existingData.pspReference || parsed.pspReference,
          },
        };
      }

      const nowIso = new Date().toISOString();
      const terminalRecord: Record<string, unknown> = {
        pspReference: parsed.pspReference,
        sessionId: parsed.sessionId || parsed.pspReference,
        status: parsed.normalizedStatus,
        amountZar: Number.isFinite(parsed.amountZar) ? parsed.amountZar : 0,
        erfNumber: parsed.erfNumber,
        suburb: parsed.suburb,
        profile: parsed.profile,
        ...(parsed.sg26 ? { sg26: parsed.sg26 } : {}),
        ...(parsed.uid ? { uid: parsed.uid } : {}),
        createdAt:
          typeof existingData?.createdAt === 'string' && existingData.createdAt
            ? existingData.createdAt
            : nowIso,
        updatedAt: nowIso,
      };

      await withTimeout(
        deps.db
          .collection('commercial_transactions')
          .doc(parsed.pspReference)
          .set(terminalRecord),
        timeoutMs
      );

      return {
        status: 200,
        body: {
          received: true,
          success: false,
          alreadyProcessed: false,
          status: parsed.normalizedStatus,
          orderId: parsed.pspReference,
        },
      };
    }

    if (!deps.blobStore) {
      return {
        status: 503,
        body: {
          error: 'Artifact storage is not configured on this server',
          code: 'ARTIFACT_STORAGE_UNAVAILABLE',
        },
      };
    }

    // Enrich with live CoCT parcel metadata when available (non-fatal if upstream times out).
    const lookupErf = deps.lookupCoctErf ?? lookupLiveCoctErf;
    let liveParcel: Awaited<ReturnType<typeof lookupLiveCoctErf>> | null = null;
    if (parsed.erfNumber) {
      try {
        liveParcel = await lookupErf(parsed.erfNumber, parsed.suburb);
      } catch {
        liveParcel = null;
      }
    }
    const matchedParcel = liveParcel?.status === 'found' ? liveParcel.parcel : null;

    const resolvedErfNumber =
      normalizeSingleParcelErfNumber(matchedParcel?.erfNumber || parsed.erfNumber) ||
      parsed.erfNumber;
    const resolvedSuburb = (matchedParcel?.suburb || parsed.suburb || 'Cape Town').trim();
    const resolvedSg26 = parsed.sg26 || matchedParcel?.sg26Code || undefined;

    const allowedSubtypes = new Set<LiquorVenueSubtype>([
      'restaurant_bar',
      'hotel_lounge',
      'place_of_entertainment',
      'tavern',
      'liquor_shop',
      'micro_manufacturer_taproom',
    ]);

    let resolvedMetadata: Record<string, unknown> | undefined = parsed.metadata;
    if (
      parsed.profile === 'TIER_3_LIQUOR_SITING' &&
      !resolvedMetadata &&
      parsed.sessionId &&
      deps.db
    ) {
      try {
        const sessionDoc = await withTimeout<{
          exists?: boolean;
          data: () => Record<string, unknown> | undefined;
        }>(
          deps.db.collection('commercial_checkout_sessions').doc(parsed.sessionId).get(),
          timeoutMs
        );
        const sessionData = sessionDoc?.exists ? sessionDoc.data() : undefined;
        if (
          sessionData?.metadata &&
          typeof sessionData.metadata === 'object' &&
          !Array.isArray(sessionData.metadata)
        ) {
          resolvedMetadata = sessionData.metadata as Record<string, unknown>;
        }
      } catch {
        // Non-fatal: fall back to default WCLA screening configuration.
      }
    }

    const liquorConfig: LiquorDossierFulfillmentConfig | undefined =
      parsed.profile === 'TIER_3_LIQUOR_SITING'
        ? {
            licenceType:
              resolvedMetadata?.licenceType === 'off_consumption'
                ? ('off_consumption' as LiquorLicenceType)
                : ('on_consumption' as LiquorLicenceType),
            venueSubtype:
              typeof resolvedMetadata?.venueSubtype === 'string' &&
              allowedSubtypes.has(resolvedMetadata.venueSubtype as LiquorVenueSubtype)
                ? (resolvedMetadata.venueSubtype as LiquorVenueSubtype)
                : undefined,
            closingHour24:
              typeof resolvedMetadata?.closingHour24 === 'number' &&
              Number.isFinite(resolvedMetadata.closingHour24)
                ? resolvedMetadata.closingHour24
                : undefined,
            sundayTradingRequested: Boolean(resolvedMetadata?.sundayTradingRequested),
          }
        : undefined;

    const sealStore = new ReportSealStore({ db: deps.db });
    const fulfillDossier = deps.fulfillDossier ?? fulfillAndStoreSealedDossier;
    const fulfilled = await withTimeout(
      fulfillDossier(
        {
          erfNumber: resolvedErfNumber,
          suburb: resolvedSuburb,
          profile: parsed.profile,
          sg26Code: resolvedSg26,
          extentM2: matchedParcel?.extentM2,
          zoningCode: matchedParcel?.zoning,
          address: matchedParcel?.address,
          coordinates: matchedParcel?.coordinates,
          tenantId: parsed.uid ? `tenant_${parsed.uid}` : 'public',
          generatedByUserId: parsed.uid,
          ...(liquorConfig ? { liquorConfig } : {}),
        },
        { sealStore, blobStore: deps.blobStore }
      ),
      timeoutMs
    );

    const verifiedSealId = String(fulfilled.sealRecord?.id || '').trim();
    if (!verifiedSealId) {
      return {
        status: 503,
        body: { error: 'Seal ledger is unreachable', code: 'SEAL_STORE_UNAVAILABLE' },
      };
    }

    const persistedErfNumber =
      normalizeSingleParcelErfNumber(fulfilled.sealRecord.erfNumber) || resolvedErfNumber;
    const persistedSuburb = fulfilled.sealRecord.allotmentArea || resolvedSuburb;
    const persistedSg26 = resolvedSg26 || fulfilled.sealRecord.parcelId;

    const paymentPayload = {
      pspReference: parsed.pspReference,
      sessionId: parsed.sessionId || parsed.pspReference,
      amountZar: parsed.amountZar,
      status: 'COMPLETE' as const,
      buyerEmail: parsed.buyerEmail || 'buyer@example.com',
      erfNumber: persistedErfNumber,
      suburb: persistedSuburb,
      profile: parsed.profile,
      uid: parsed.uid,
      sg26: persistedSg26,
      sealId: verifiedSealId,
      shortCode: fulfilled.sealRecord.shortCode,
      metadata: parsed.metadata,
    };

    const result = await withTimeout(
      deps.gateway.processWebhookPayment(paymentPayload),
      timeoutMs
    );

    // Record in TransactionLedger for append-only audit trail (idempotent on gatewayPaymentId)
    try {
      const ledger = new TransactionLedger({ db: deps.db });
      await ledger.recordTransaction({
        id: `tx_${paymentPayload.pspReference}`,
        gatewayPaymentId: paymentPayload.pspReference,
        tenantId: paymentPayload.uid ? `tenant_${paymentPayload.uid}` : 'unknown',
        amountZar: paymentPayload.amountZar,
        currency: 'ZAR',
        status: paymentPayload.status,
        buyerEmail: paymentPayload.buyerEmail,
        erfNumber: paymentPayload.erfNumber,
        suburb: paymentPayload.suburb,
        profile: paymentPayload.profile,
        sealId: verifiedSealId,
        createdAt: new Date().toISOString(),
      } as any);
    } catch (ledgerErr) {
      // Ledger write failure must not fail the webhook response
      console.warn('[WEBHOOK_LEDGER] Failed to record transaction:', ledgerErr);
    }

    if (
      result.success &&
      !result.alreadyProcessed &&
      result.entitlementToken &&
      verifiedSealId &&
      parsed.buyerEmail
    ) {
      await deps.dispatchReceiptEmail({
        transactionId: result.orderId || parsed.pspReference,
        buyerEmail: parsed.buyerEmail,
        sealId: verifiedSealId,
        shortCode: fulfilled.sealRecord.shortCode,
        entitlementToken: result.entitlementToken,
        erfNumber: persistedErfNumber,
        suburb: persistedSuburb,
        orderId: result.orderId || parsed.pspReference,
        orderReference: parsed.sessionId || result.orderId || parsed.pspReference,
        amountZar: parsed.amountZar,
        alreadyProcessed: result.alreadyProcessed,
      });
    }

    return {
      status: 200,
      body: {
        received: true,
        success: result.success,
        alreadyProcessed: result.alreadyProcessed,
        message: result.message,
        entitlementToken: result.entitlementToken,
        sealId: verifiedSealId,
        shortCode: fulfilled.sealRecord.shortCode,
        orderId: result.orderId,
        downloadUrl: `/api/commercial/artifacts/${verifiedSealId}/download`,
      },
    };
  } catch (err: unknown) {
    if (isFirestoreTimeoutError(err)) {
      return {
        status: 503,
        body: { error: 'Seal ledger is unreachable', code: 'SEAL_STORE_UNAVAILABLE' },
      };
    }
    throw err;
  }
}
