/**
 * ============================================================
 * FILE: src/server/routes/taxInvoiceRoutes.ts
 * PURPOSE:
 *   Express route handlers for server-side SARS VAT Act Section 20
 *   PDF tax invoice downloads across both tenant subscription billing
 *   and self-serve commercial dossier orders.
 *
 * RESPONSIBILITIES:
 *   - GET /api/billing/invoices/:invoiceId/pdf: enforce strict tenant
 *     isolation against TransactionLedger, hydrate tenant billing profile,
 *     and stream A4 PDF tax invoice bytes
 *   - GET /api/commercial/orders/:reference/invoice.pdf: validate signed
 *     entitlement token before accessing Firestore, verify sealId binding,
 *     and stream A4 PDF tax invoice bytes without unauthorized PII exposure
 *   - Return HTTP 503 SUPPLIER_VAT_NOT_CONFIGURED when supplier VAT identity
 *     is missing from server environment configuration
 *
 * ARCHITECTURE ROLE:
 *   Mounted by server.ts behind tenant admin/billing middleware and
 *   commercial rate limiting.
 *
 * KEY ELEMENTS:
 *   - createBillingInvoicePdfHandler
 *   - createCommercialOrderInvoicePdfHandler
 *
 * DEPENDENCIES:
 *   - express (type-only)
 *   - ../../services/billing/TransactionLedger.ts
 *   - ../../services/billing/TaxInvoicePdfService.ts
 *
 * DATA FLOW:
 *   HTTP GET request -> auth/entitlement check -> Firestore lookup ->
 *   TaxInvoicePdfService -> application/pdf binary response
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for subscription and commercial PDF tax invoice routes.
 *   - 2026-12-31: Invoke verifyEntitlementToken unconditionally before user-controlled
 *     early returns and declare _next: NextFunction on route handlers to satisfy CodeQL.
 * ============================================================
 */

import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { TransactionLedger } from '../../services/billing/TransactionLedger.ts';
import {
  SupplierTaxConfigError,
  TaxInvoicePdfService,
  UnsettledTransactionError,
  isSettledTransactionStatus,
  sanitizeInvoiceFilename,
} from '../../services/billing/TaxInvoicePdfService.ts';
import type { PaymentTransactionRecord } from '../../services/billing/types.ts';

export interface TaxInvoiceFirestoreLike {
  collection: (name: string) => {
    doc: (id: string) => {
      get: () => Promise<{ exists?: boolean; data: () => unknown } | null | undefined>;
      set?: (data: PaymentTransactionRecord) => Promise<unknown>;
    };
    where: (
      field: string,
      op: '==',
      val: unknown
    ) => {
      limit: (count: number) => {
        get: () => Promise<{ empty: boolean; docs: Array<{ data: () => unknown }> }>;
      };
    };
  };
}

export interface BillingInvoicePdfRouteDeps {
  getDb: () => TaxInvoiceFirestoreLike | null | undefined;
  getAuthorizedTenantId: (res: Response) => string;
  sendSafeError: (res: Response, err: unknown, opts?: { message?: string }) => unknown;
  env?: Record<string, string | undefined>;
}

export interface EntitlementTokenVerification {
  valid: boolean;
  reason?: string;
  sealId?: string;
  buyerEmail?: string;
}

export interface CommercialOrderInvoicePdfRouteDeps {
  getDb: () => TaxInvoiceFirestoreLike | null | undefined;
  getPaymentGateway: () => {
    verifyEntitlementToken: (token: string) => EntitlementTokenVerification;
  } | null;
  planningError: (res: Response, err: unknown) => unknown;
  env?: Record<string, string | undefined>;
}

function sendPdfAttachment(res: Response, pdfBytes: Uint8Array, filename: string): Response {
  const safeFilename = sanitizeInvoiceFilename(filename);
  const buffer = Buffer.from(pdfBytes);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).send(buffer);
}

/**
 * Handler for GET /api/billing/invoices/:invoiceId/pdf.
 * Requires tenant admin + manage_billing middleware on mount.
 */
export function createBillingInvoicePdfHandler(
  deps: BillingInvoicePdfRouteDeps
): RequestHandler {
  return async (req: Request, res: Response, _next: NextFunction) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(503).json({
        error: 'Database unavailable',
        code: 'DB_UNAVAILABLE',
      });
    }

    const tenantId = deps.getAuthorizedTenantId(res);
    const invoiceId = String(req.params.invoiceId || '').trim();
    if (!invoiceId || invoiceId.length > 128) {
      return res.status(400).json({
        error: 'Valid invoiceId is required',
        code: 'INVALID_INVOICE_ID',
      });
    }

    try {
      const ledger = new TransactionLedger({ db });
      let transaction: PaymentTransactionRecord | null = await ledger.getById(invoiceId);

      // Strict tenant isolation: never return or reveal another tenant's transaction
      if (transaction && transaction.tenantId !== tenantId) {
        transaction = null;
      }

      // Fallback lookup by invoiceNumber within the authorized tenant's records only
      if (!transaction) {
        const tenantTransactions = await ledger.listByTenant(tenantId, 100);
        transaction =
          tenantTransactions.find(
            (tx) =>
              tx.tenantId === tenantId &&
              (tx.id === invoiceId ||
                tx.invoiceNumber === invoiceId ||
                `CW-${tx.id.slice(-8).toUpperCase()}` === invoiceId)
          ) ?? null;
      }

      if (!transaction || transaction.tenantId !== tenantId) {
        return res.status(404).json({
          error: 'Invoice not found',
          code: 'INVOICE_NOT_FOUND',
        });
      }

      if (!isSettledTransactionStatus(transaction.status)) {
        return res.status(409).json({
          error: 'Tax invoice is only available for completed paid transactions',
          code: 'TRANSACTION_NOT_PAID',
        });
      }

      // Load tenant billing profile (legal entity name, VAT number, billing address)
      let tenantData: Record<string, unknown> | null = null;
      try {
        const tenantSnap = await db.collection('tenants').doc(tenantId).get();
        if (tenantSnap?.exists) {
          tenantData = (tenantSnap.data() as Record<string, unknown>) || null;
        }
      } catch {
        tenantData = null;
      }

      const pdfService = new TaxInvoicePdfService({ env: deps.env });
      const generated = await pdfService.generateForSubscription({
        transaction,
        tenant: {
          id: tenantId,
          name: typeof tenantData?.name === 'string' ? tenantData.name : undefined,
          billingLegalName:
            typeof tenantData?.billingLegalName === 'string'
              ? tenantData.billingLegalName
              : undefined,
          billingVatNumber:
            typeof tenantData?.billingVatNumber === 'string'
              ? tenantData.billingVatNumber
              : undefined,
          billingAddress:
            typeof tenantData?.billingAddress === 'string'
              ? tenantData.billingAddress
              : undefined,
          contactEmail:
            typeof tenantData?.contactEmail === 'string'
              ? tenantData.contactEmail
              : undefined,
        },
      });

      return sendPdfAttachment(res, generated.pdfBytes, generated.filename);
    } catch (err) {
      if (err instanceof SupplierTaxConfigError || err instanceof UnsettledTransactionError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      return deps.sendSafeError(res, err, {
        message: 'Failed to generate subscription tax invoice PDF',
      });
    }
  };
}

/**
 * Handler for GET /api/commercial/orders/:reference/invoice.pdf.
 * Requires a valid, non-expired entitlementToken bound to the order's sealId.
 */
export function createCommercialOrderInvoicePdfHandler(
  deps: CommercialOrderInvoicePdfRouteDeps
): RequestHandler {
  return async (req: Request, res: Response, _next: NextFunction) => {
    try {
      const gateway = deps.getPaymentGateway();
      if (!gateway) {
        return res.status(503).json({
          error: 'Payment gateway not configured',
          code: 'PSP_NOT_CONFIGURED',
        });
      }

      const reference = String(req.params.reference || '').trim();
      const token = String(req.query.token || '').trim();
      const verification = gateway.verifyEntitlementToken(token);

      if (!reference || reference.length > 160) {
        return res.status(400).json({
          error: 'Valid order reference is required',
          code: 'INVALID_REFERENCE',
        });
      }

      if (!token) {
        return res.status(401).json({
          error: 'Entitlement token required',
          code: 'TOKEN_REQUIRED',
        });
      }

      if (!verification.valid) {
        if (verification.reason === 'TOKEN_EXPIRED') {
          return res.status(403).json({
            error: 'Tax invoice download link has expired. Request a fresh link on the Report Recovery page.',
            code: 'TOKEN_EXPIRED',
            reason: 'TOKEN_EXPIRED',
            recoveryPath: `/support/report-recovery?reason=TOKEN_EXPIRED&orderRef=${encodeURIComponent(reference)}`,
          });
        }
        return res.status(401).json({
          error: 'Entitlement token is invalid or expired',
          code: 'TOKEN_INVALID_OR_EXPIRED',
          reason: verification.reason,
        });
      }

      const db = deps.getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Order store unavailable',
          code: 'ORDER_STORE_UNAVAILABLE',
        });
      }

      const txCollection = db.collection('commercial_transactions');
      let txData: Record<string, unknown> | null = null;

      // Primary lookup by high-entropy sessionId
      const bySession = await txCollection
        .where('sessionId', '==', reference)
        .limit(1)
        .get();
      if (bySession && !bySession.empty && bySession.docs?.length > 0) {
        txData = bySession.docs[0].data() as Record<string, unknown>;
      }

      // Secondary lookup by orderId / document ID (safe because token is already cryptographically verified)
      if (!txData && typeof txCollection.doc === 'function') {
        const directSnap = await txCollection.doc(reference).get();
        if (directSnap?.exists) {
          txData = directSnap.data() as Record<string, unknown>;
        }
      }

      if (!txData) {
        return res.status(404).json({
          error: 'Order not found',
          code: 'ORDER_NOT_FOUND',
        });
      }

      // Strictly enforce sealId binding between token and order record
      const orderSealId = txData.sealId ? String(txData.sealId).trim() : '';
      if (!verification.sealId || !orderSealId || verification.sealId !== orderSealId) {
        return res.status(403).json({
          error: 'Entitlement token does not match this order',
          code: 'TOKEN_ORDER_MISMATCH',
        });
      }

      // Enforce buyerEmail match when present on both token and order
      const tokenEmail = String(verification.buyerEmail || '').trim().toLowerCase();
      const orderEmail = String(txData.buyerEmail || '').trim().toLowerCase();
      if (tokenEmail && orderEmail && tokenEmail !== orderEmail) {
        return res.status(403).json({
          error: 'Entitlement token does not match this order',
          code: 'TOKEN_ORDER_MISMATCH',
        });
      }

      if (String(txData.status || '').toUpperCase() !== 'PAID') {
        return res.status(409).json({
          error: 'Tax invoice is only available for completed paid orders',
          code: 'ORDER_NOT_PAID',
        });
      }

      const rawAmount = Number(txData.amountZar);
      const fallbackAmount = txData.profile === 'TIER_2_FEASIBILITY' ? 450 : 199;
      const amountZar =
        Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : fallbackAmount;

      const pdfService = new TaxInvoicePdfService({ env: deps.env });
      const generated = await pdfService.generateForCommercialOrder({
        reference,
        orderId: typeof txData.orderId === 'string' ? txData.orderId : undefined,
        pspReference: typeof txData.pspReference === 'string' ? txData.pspReference : undefined,
        sealId: orderSealId,
        shortCode: typeof txData.shortCode === 'string' ? txData.shortCode : undefined,
        amountZar,
        status: String(txData.status || 'PAID'),
        buyerEmail: typeof txData.buyerEmail === 'string' ? txData.buyerEmail : undefined,
        buyerName: typeof txData.buyerName === 'string' ? txData.buyerName : undefined,
        erfNumber: typeof txData.erfNumber === 'string' ? txData.erfNumber : undefined,
        suburb: typeof txData.suburb === 'string' ? txData.suburb : undefined,
        profile: typeof txData.profile === 'string' ? txData.profile : undefined,
        paidAt: typeof txData.paidAt === 'string' ? txData.paidAt : undefined,
        createdAt: typeof txData.createdAt === 'string' ? txData.createdAt : undefined,
        invoiceNumber:
          typeof txData.invoiceNumber === 'string' ? txData.invoiceNumber : undefined,
        gatewayId: typeof txData.gatewayId === 'string' ? txData.gatewayId : 'PAYFAST',
      });

      const filenameBase = txData.shortCode
        ? `capewise-tax-invoice-${txData.shortCode}`
        : `capewise-tax-invoice-${generated.filename}`;
      return sendPdfAttachment(res, generated.pdfBytes, filenameBase);
    } catch (err) {
      if (err instanceof SupplierTaxConfigError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      return deps.planningError(res, err);
    }
  };
}
