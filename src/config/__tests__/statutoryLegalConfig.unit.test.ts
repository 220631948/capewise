/**
 * ============================================================
 * FILE: src/config/__tests__/statutoryLegalConfig.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/config/statutoryLegalConfig.ts verifying validated
 *   env parsing, CIPC/VAT/email format checks, placeholder rejection,
 *   SARS TAX INVOICE eligibility gating, VAT breakdown arithmetic, and
 *   fail-closed production readiness validation.
 *
 * RESPONSIBILITIES:
 *   - Verify missing/placeholder env values never fall back to fake CIPC/VAT/emails
 *   - Verify valid CIPC (YYYY/NNNNNN/NN), SARS VAT (4XXXXXXXXX), and email parsing
 *   - Verify canIssueTaxInvoice requires entityName, physicalAddress, and valid vatNumber
 *   - Verify validateStatutoryProductionReadiness fails closed in production and allows dev
 *   - Verify calculateStatutoryVatBreakdown computes accurate 15% ZAR VAT splits
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite discovered by npm run test:all / npm run test:discover.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getStatutoryLegalConfig,
  isValidCipcNumber,
  isValidSarsVatNumber,
  isValidStatutoryEmail,
  validateStatutoryProductionReadiness,
  calculateStatutoryVatBreakdown,
  INFORMATION_REGULATOR_SA,
} from '@/config/statutoryLegalConfig';

const VALID_ENV = {
  VITE_STATUTORY_ENTITY_NAME: 'CapeWise Intelligence (Pty) Ltd',
  VITE_STATUTORY_CIPC_NUMBER: '2025/123456/07',
  VITE_STATUTORY_PHYSICAL_ADDRESS: '12 Bree Street, Cape Town, 8001, South Africa',
  VITE_STATUTORY_INFO_OFFICER_NAME: 'Information Officer',
  VITE_STATUTORY_INFO_OFFICER_EMAIL: 'privacy@capewise.co.za',
  VITE_STATUTORY_VAT_NUMBER: '4123456789',
};

describe('statutoryLegalConfig', () => {
  it('returns incomplete config with no hardcoded placeholder CIPC, VAT, or email when env is empty', () => {
    const config = getStatutoryLegalConfig({});
    assert.strictEqual(config.entityName, null);
    assert.strictEqual(config.cipcNumber, null);
    assert.strictEqual(config.physicalAddress, null);
    assert.strictEqual(config.informationOfficerName, null);
    assert.strictEqual(config.informationOfficerEmail, null);
    assert.strictEqual(config.vatNumber, null);
    assert.strictEqual(config.isComplete, false);
    assert.strictEqual(config.isVatRegistered, false);
    assert.strictEqual(config.canIssueTaxInvoice, false);
    assert.deepEqual(config.missingFields, [
      'STATUTORY_ENTITY_NAME',
      'STATUTORY_CIPC_NUMBER',
      'STATUTORY_PHYSICAL_ADDRESS',
      'STATUTORY_INFO_OFFICER_NAME',
      'STATUTORY_INFO_OFFICER_EMAIL',
    ]);
  });

  it('parses valid statutory particulars and enables isComplete and canIssueTaxInvoice', () => {
    const config = getStatutoryLegalConfig(VALID_ENV);
    assert.strictEqual(config.entityName, 'CapeWise Intelligence (Pty) Ltd');
    assert.strictEqual(config.cipcNumber, '2025/123456/07');
    assert.strictEqual(config.physicalAddress, '12 Bree Street, Cape Town, 8001, South Africa');
    assert.strictEqual(config.postalAddress, '12 Bree Street, Cape Town, 8001, South Africa');
    assert.strictEqual(config.informationOfficerName, 'Information Officer');
    assert.strictEqual(config.informationOfficerEmail, 'privacy@capewise.co.za');
    assert.strictEqual(config.supportEmail, 'privacy@capewise.co.za');
    assert.strictEqual(config.vatNumber, '4123456789');
    assert.strictEqual(config.isComplete, true);
    assert.strictEqual(config.isVatRegistered, true);
    assert.strictEqual(config.canIssueTaxInvoice, true);
    assert.deepEqual(config.missingFields, []);
  });

  it('rejects placeholder tokens and malformed CIPC, VAT, and email values', () => {
    assert.strictEqual(isValidCipcNumber('0000/000000/00'), false);
    assert.strictEqual(isValidCipcNumber('TBD'), false);
    assert.strictEqual(isValidCipcNumber('2025/12345/07'), false);
    assert.strictEqual(isValidCipcNumber('2025/123456/07'), true);

    assert.strictEqual(isValidSarsVatNumber('4000000000'), false);
    assert.strictEqual(isValidSarsVatNumber('5123456789'), false);
    assert.strictEqual(isValidSarsVatNumber('412345678'), false);
    assert.strictEqual(isValidSarsVatNumber('4123456789'), true);

    assert.strictEqual(isValidStatutoryEmail('PENDING'), false);
    assert.strictEqual(isValidStatutoryEmail('not-an-email'), false);
    assert.strictEqual(isValidStatutoryEmail('io@capewise.co.za'), true);

    const config = getStatutoryLegalConfig({
      STATUTORY_ENTITY_NAME: 'TBD',
      STATUTORY_CIPC_NUMBER: '0000/000000/00',
      STATUTORY_PHYSICAL_ADDRESS: 'PENDING',
      STATUTORY_INFO_OFFICER_NAME: 'N/A',
      STATUTORY_INFO_OFFICER_EMAIL: 'invalid-email',
      STATUTORY_VAT_NUMBER: '4000000000',
    });
    assert.strictEqual(config.isComplete, false);
    assert.strictEqual(config.isVatRegistered, false);
    assert.strictEqual(config.canIssueTaxInvoice, false);
  });

  it('keeps canIssueTaxInvoice false when corporate details are valid but VAT number is absent', () => {
    const { VITE_STATUTORY_VAT_NUMBER: _omitted, ...envWithoutVat } = VALID_ENV;
    void _omitted;
    const config = getStatutoryLegalConfig(envWithoutVat);
    assert.strictEqual(config.isComplete, true);
    assert.strictEqual(config.isVatRegistered, false);
    assert.strictEqual(config.canIssueTaxInvoice, false);
  });

  it('fails closed in production when statutory fields or VAT are missing, and passes when configured', () => {
    const prodMissing = validateStatutoryProductionReadiness({
      env: { NODE_ENV: 'production' },
    });
    assert.strictEqual(prodMissing.ok, false);
    assert.strictEqual(prodMissing.code, 'STATUTORY_CONFIG_INCOMPLETE');
    assert.ok(prodMissing.missingFields.includes('STATUTORY_ENTITY_NAME'));

    const { VITE_STATUTORY_VAT_NUMBER: _omitted, ...envWithoutVat } = VALID_ENV;
    void _omitted;
    const prodMissingVat = validateStatutoryProductionReadiness({
      requireVat: true,
      env: { NODE_ENV: 'production', ...envWithoutVat },
    });
    assert.strictEqual(prodMissingVat.ok, false);
    assert.deepEqual(prodMissingVat.missingFields, ['STATUTORY_VAT_NUMBER']);

    const prodValid = validateStatutoryProductionReadiness({
      requireVat: true,
      env: { NODE_ENV: 'production', ...VALID_ENV },
    });
    assert.strictEqual(prodValid.ok, true);
    assert.strictEqual(prodValid.code, 'STATUTORY_CONFIG_OK');

    const devUnconfigured = validateStatutoryProductionReadiness({
      requireVat: true,
      env: { NODE_ENV: 'development' },
    });
    assert.strictEqual(devUnconfigured.ok, true);
  });

  it('calculates 15% SA VAT inclusive breakdown accurately and exposes official Information Regulator details', () => {
    const r199 = calculateStatutoryVatBreakdown(199);
    assert.strictEqual(r199.amountInclVatZar, 199);
    assert.strictEqual(r199.subtotalExclVatZar, 173.04);
    assert.strictEqual(r199.vatZar, 25.96);
    assert.strictEqual(r199.vatRatePercent, 15);

    assert.strictEqual(
      INFORMATION_REGULATOR_SA.popiaComplaintsEmail,
      'POPIAComplaints@inforegulator.org.za',
    );
    assert.strictEqual(
      INFORMATION_REGULATOR_SA.paiaComplaintsEmail,
      'PAIAComplaints@inforegulator.org.za',
    );
  });
});
