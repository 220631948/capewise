/**
 * ============================================================
 * FILE: src/services/billing/__tests__/TaxInvoicePdfService.unit.test.ts
 * PURPOSE:
 *   Unit tests for TaxInvoicePdfService verifying SARS Section 20 PDF
 *   tax invoice generation, 15% VAT arithmetic, supplier configuration
 *   fail-closed handling, and PdfDocumentEngine draw telemetry.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SupplierTaxConfigError,
  TaxInvoicePdfService,
  UnsettledTransactionError,
  buildCommercialOrderTaxInvoiceInput,
  buildSubscriptionTaxInvoiceInput,
  generateTaxInvoicePdf,
  isSettledTransactionStatus,
  resolveSupplierTaxProfile,
} from '@/services/billing/TaxInvoicePdfService';
import { calculateVatBreakdownZar } from '@/services/billing/planCatalog';

const TEST_SUPPLIER_ENV = {
  CAPEWISE_LEGAL_NAME: 'CapeWise Urban Property Intelligence (Pty) Ltd',
  CAPEWISE_COMPANY_REG_NUMBER: '2024/123456/07',
  CAPEWISE_VAT_NUMBER: '4123456789',
  CAPEWISE_PHYSICAL_ADDRESS: '123 Adderley Street, Cape Town, 8001, South Africa',
  CAPEWISE_BILLING_EMAIL: 'billing@capewise.co.za',
};

describe('TaxInvoicePdfService', () => {
  it('fails closed with SupplierTaxConfigError when CAPEWISE_VAT_NUMBER is missing', async () => {
    assert.throws(
      () => resolveSupplierTaxProfile({ CAPEWISE_LEGAL_NAME: 'CapeWise (Pty) Ltd' }),
      (err: unknown) =>
        err instanceof SupplierTaxConfigError &&
        err.code === 'SUPPLIER_VAT_NOT_CONFIGURED' &&
        err.statusCode === 503
    );

    const service = new TaxInvoicePdfService({ env: {} });
    await assert.rejects(
      () =>
        service.generateForCommercialOrder({
          reference: 'pf_ord_test123',
          amountZar: 199,
          profile: 'TIER_1_FACTUAL',
        }),
      (err: unknown) =>
        err instanceof SupplierTaxConfigError && err.code === 'SUPPLIER_VAT_NOT_CONFIGURED'
    );
  });

  it('computes accurate 15% VAT breakdowns for standard CapeWise ZAR tiers', () => {
    const tiers = [199, 299, 450, 660, 1990];
    for (const gross of tiers) {
      const vat = calculateVatBreakdownZar(gross);
      assert.equal(vat.grossZar, gross);
      assert.equal(vat.vatRate, 0.15);
      assert.equal(Math.round((vat.subtotalZar + vat.vatZar) * 100) / 100, gross);
      assert.ok(vat.vatZar > 0);
      assert.ok(vat.subtotalZar < gross);
    }
    // Spot check R450.00 -> R391.30 ex VAT + R58.70 VAT
    const r450 = calculateVatBreakdownZar(450);
    assert.equal(r450.subtotalZar, 391.3);
    assert.equal(r450.vatZar, 58.7);
  });

  it('generates a valid %PDF- subscription tax invoice containing SARS Section 20 fields and tenant billing profile', async () => {
    const service = new TaxInvoicePdfService({ env: TEST_SUPPLIER_ENV });
    const result = await service.generateForSubscription({
      transaction: {
        id: 'tx_sub_2026_001',
        gatewayPaymentId: 'pf_99887766',
        tenantId: 'tenant_tablebay',
        amountZar: 660,
        status: 'succeeded',
        gatewayId: 'payfast',
        createdAt: '2026-12-15T10:30:00.000Z',
        planId: 'team',
        invoiceNumber: 'CW-2026-0001',
        description: 'CapeWise Team Plan (Monthly)',
        currency: 'ZAR',
      },
      tenant: {
        id: 'tenant_tablebay',
        name: 'Table Bay Analysts',
        billingLegalName: 'Table Bay Property Advisory (Pty) Ltd',
        billingVatNumber: '4987654321',
        billingAddress: '14 Long Street, Cape Town, 8001',
        contactEmail: 'accounts@tablebay.co.za',
      },
    });

    // Verify valid PDF header bytes (%PDF-)
    const header = Buffer.from(result.pdfBytes.slice(0, 5)).toString('ascii');
    assert.equal(header, '%PDF-');
    assert.ok(result.pdfBytes.length > 1000);
    assert.equal(result.filename, 'CW-2026-0001.pdf');

    const drawnText = result.drawRecords.map((r) => r.text).join('\n');
    assert.ok(drawnText.includes('TAX INVOICE'), 'must render prominent TAX INVOICE heading');
    assert.ok(drawnText.includes('CW-2026-0001'), 'must include sequential invoice number');
    assert.ok(drawnText.includes('2026-12-15'), 'must include issue date');
    assert.ok(drawnText.includes('4123456789'), 'must include supplier VAT registration number');
    assert.ok(drawnText.includes('2024/123456/07'), 'must include supplier company reg number');
    assert.ok(
      drawnText.includes('Table Bay Property Advisory (Pty) Ltd'),
      'must include saved tenant legal entity name'
    );
    assert.ok(drawnText.includes('4987654321'), 'must include saved tenant VAT number');
    assert.ok(drawnText.includes('14 Long Street'), 'must include saved tenant billing address');
    assert.ok(drawnText.includes('CapeWise Team Plan'), 'must include line item description');
    assert.ok(drawnText.includes('573'), 'must include subtotal excluding VAT (R573.91)');
    assert.ok(drawnText.includes('86'), 'must include 15% VAT amount (R86.09)');
    assert.ok(drawnText.includes('660'), 'must include gross total in ZAR (R660.00)');
  });

  it('generates a valid %PDF- commercial dossier tax invoice for R450 Feasibility Dossier', async () => {
    const service = new TaxInvoicePdfService({ env: TEST_SUPPLIER_ENV });
    const result = await service.generateForCommercialOrder({
      reference: 'pf_ord_abcdef1234567890abcdef1234567890',
      pspReference: 'pf_445566',
      sealId: 'seal_sha256_abc',
      shortCode: 'CW-FEAS01',
      amountZar: 450,
      status: 'PAID',
      buyerEmail: 'planner@devco.co.za',
      erfNumber: '12345',
      suburb: 'Sea Point',
      profile: 'TIER_2_FEASIBILITY',
      paidAt: '2026-12-20T08:15:00.000Z',
    });

    const header = Buffer.from(result.pdfBytes.slice(0, 5)).toString('ascii');
    assert.equal(header, '%PDF-');

    const drawnText = result.drawRecords.map((r) => r.text).join(' ');
    assert.ok(drawnText.includes('TAX INVOICE'));
    assert.ok(drawnText.includes('CW-INV-CWFEAS01'));
    assert.ok(drawnText.includes('planner@devco.co.za'));
    assert.ok(drawnText.includes('Erf 12345, Sea Point'));
    assert.ok(drawnText.includes('391'));
    assert.ok(drawnText.includes('58'));
    assert.ok(drawnText.includes('450'));
  });

  it('builds consistent input models for subscription and commercial invoices', () => {
    const supplier = resolveSupplierTaxProfile(TEST_SUPPLIER_ENV);
    const subInput = buildSubscriptionTaxInvoiceInput({
      transaction: {
        id: 'tx_12345678',
        gatewayPaymentId: 'gw_1',
        tenantId: 't1',
        amountZar: 299,
        status: 'succeeded',
        gatewayId: 'payfast',
        createdAt: '2026-12-01T00:00:00.000Z',
        planId: 'pro',
      },
      supplier,
    });
    assert.equal(subInput.invoiceNumber, 'CW-12345678');
    assert.equal(subInput.totalZar, 299);
    assert.equal(subInput.subtotalZar, 260);
    assert.equal(subInput.vatZar, 39);

    const commInput = buildCommercialOrderTaxInvoiceInput({
      order: {
        reference: 'pf_ord_12345678',
        amountZar: 199,
        profile: 'TIER_1_FACTUAL',
        erfNumber: '9001',
        suburb: 'Claremont',
      },
      supplier,
    });
    assert.equal(commInput.totalZar, 199);
    assert.equal(commInput.subtotalZar, 173.04);
    assert.equal(commInput.vatZar, 25.96);
    assert.ok(commInput.lineItems[0].description.includes('Erf 9001, Claremont'));
  });

  it('rejects unsettled transaction statuses in generateForSubscription and generateTaxInvoicePdf so TOTAL AMOUNT PAID (ZAR) is never rendered', async () => {
    const service = new TaxInvoicePdfService({ env: TEST_SUPPLIER_ENV });
    const supplier = resolveSupplierTaxProfile(TEST_SUPPLIER_ENV);

    assert.equal(isSettledTransactionStatus('succeeded'), true);
    assert.equal(isSettledTransactionStatus('COMPLETE'), true);
    assert.equal(isSettledTransactionStatus('paid'), true);
    assert.equal(isSettledTransactionStatus('pending'), false);
    assert.equal(isSettledTransactionStatus('failed'), false);
    assert.equal(isSettledTransactionStatus(undefined), false);

    for (const badStatus of ['pending', 'failed'] as const) {
      await assert.rejects(
        () =>
          service.generateForSubscription({
            transaction: {
              id: 'tx_unsettled_1',
              gatewayPaymentId: 'pf_bad',
              tenantId: 'tenant-1',
              amountZar: 299,
              status: badStatus,
              gatewayId: 'payfast',
              createdAt: '2026-12-15T10:00:00.000Z',
              planId: 'pro',
            },
          }),
        (err: unknown) =>
          err instanceof UnsettledTransactionError &&
          err.code === 'TRANSACTION_NOT_PAID' &&
          err.statusCode === 409
      );

      assert.throws(
        () =>
          buildSubscriptionTaxInvoiceInput({
            transaction: {
              id: 'tx_unsettled_2',
              gatewayPaymentId: 'pf_bad',
              tenantId: 'tenant-1',
              amountZar: 299,
              status: badStatus,
              gatewayId: 'payfast',
              createdAt: '2026-12-15T10:00:00.000Z',
              planId: 'pro',
            },
            supplier,
          }),
        (err: unknown) =>
          err instanceof UnsettledTransactionError && err.code === 'TRANSACTION_NOT_PAID'
      );

      await assert.rejects(
        () =>
          generateTaxInvoicePdf({
            invoiceNumber: 'CW-202612-000099',
            issueDateIso: '2026-12-15T10:00:00.000Z',
            status: badStatus.toUpperCase(),
            paymentReference: 'pf_bad',
            paymentGateway: 'PAYFAST',
            supplier,
            customer: { tenantId: 'tenant-1' },
            lineItems: [
              {
                description: 'CapeWise Pro Plan',
                quantity: 1,
                unitPriceExclZar: 260,
                vatZar: 39,
                totalInclZar: 299,
              },
            ],
            subtotalZar: 260,
            vatZar: 39,
            totalZar: 299,
          }),
        (err: unknown) =>
          err instanceof UnsettledTransactionError && err.code === 'TRANSACTION_NOT_PAID'
      );
    }

    // Legacy commercial order with stored sequential invoiceNumber uses it instead of fallback
    const sequentialComm = buildCommercialOrderTaxInvoiceInput({
      order: {
        reference: 'pf_ord_seq_1',
        amountZar: 450,
        status: 'PAID',
        invoiceNumber: 'CW-202612-000003',
        profile: 'TIER_2_FEASIBILITY',
      },
      supplier,
    });
    assert.equal(sequentialComm.invoiceNumber, 'CW-202612-000003');
  });
});
