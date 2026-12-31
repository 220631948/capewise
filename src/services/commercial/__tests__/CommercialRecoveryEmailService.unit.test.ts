/**
 * ============================================================
 * FILE: src/services/commercial/__tests__/CommercialRecoveryEmailService.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying that CommercialRecoveryEmailService includes
 *   15% VAT breakdown (subtotal excl. VAT, VAT, gross total in ZAR)
 *   and PDF tax invoice download links in both purchase receipt and
 *   expired-link recovery emails.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CommercialRecoveryEmailService } from '../CommercialRecoveryEmailService.ts';

describe('CommercialRecoveryEmailService — VAT breakdown & tax invoice links', () => {
  const service = new CommercialRecoveryEmailService();

  it('includes 15% VAT split and PDF tax invoice link in purchase receipt emails', () => {
    const msg = service.buildReceiptEmailMessage({
      toEmail: 'buyer@firm.co.za',
      sealId: 'seal_abc_123',
      shortCode: 'CW-ABC123',
      downloadUrl: 'https://capewise.co.za/api/commercial/artifacts/seal_abc_123/download?token=abc',
      invoiceDownloadUrl:
        'https://capewise.co.za/api/commercial/orders/pf_ord_123/invoice.pdf?token=abc',
      verificationUrl: 'https://capewise.co.za/verify/seal_abc_123',
      erfNumber: '1234',
      suburb: 'Claremont',
      orderId: 'ord_123',
      amountZar: 450,
      expiresInHours: 24,
    });

    assert.ok(msg.text.includes('Subtotal (Excl. VAT): R391.30 ZAR'));
    assert.ok(msg.text.includes('VAT (15%): R58.70 ZAR'));
    assert.ok(msg.text.includes('Total Paid (Incl. VAT): R450.00 ZAR'));
    assert.ok(
      msg.text.includes('https://capewise.co.za/api/commercial/orders/pf_ord_123/invoice.pdf?token=abc')
    );

    assert.ok(msg.html.includes('Subtotal (Excl. VAT):</strong> R391.30 ZAR'));
    assert.ok(msg.html.includes('VAT (15%):</strong> R58.70 ZAR'));
    assert.ok(msg.html.includes('Total Paid (Incl. VAT):</strong> R450.00 ZAR'));
    assert.ok(msg.html.includes('Download Tax Invoice (PDF)'));
    assert.ok(
      msg.html.includes('https://capewise.co.za/api/commercial/orders/pf_ord_123/invoice.pdf?token=abc')
    );
  });

  it('includes both dossier and tax invoice PDF links in recovery emails when provided', () => {
    const msg = service.buildEmailMessage({
      toEmail: 'buyer@firm.co.za',
      sealId: 'seal_abc_123',
      shortCode: 'CW-ABC123',
      downloadUrl: 'https://capewise.co.za/api/commercial/artifacts/seal_abc_123/download?token=fresh',
      invoiceDownloadUrl:
        'https://capewise.co.za/api/commercial/orders/pf_ord_123/invoice.pdf?token=fresh',
      expiresInMinutes: 60,
    });

    assert.ok(
      msg.text.includes('https://capewise.co.za/api/commercial/artifacts/seal_abc_123/download?token=fresh')
    );
    assert.ok(
      msg.text.includes('https://capewise.co.za/api/commercial/orders/pf_ord_123/invoice.pdf?token=fresh')
    );
    assert.ok(msg.html.includes('Download your sealed PDF'));
    assert.ok(msg.html.includes('Download Tax Invoice (PDF)'));
  });
});
